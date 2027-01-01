//! The first minutes with OpenRappter (docs/onboarding.md): pick a starter pack in two taps (or "just ask me"),
//! optionally give it something you're working on, watch the pack do a sample task, hatch it, and see its first task
//! run on your own content, side by side with what one helper alone would have handed back.
//!
//! Everything stays on this computer. Choices and the time to the first "wow" are logged in
//! `<home>/onboarding/log.jsonl`; nothing is sent anywhere. The pack is written as a Synapse-style folder
//! (`<home>/synapse/homes/<guid>/card.json` + `soul.md`, `<home>/synapse/synapse/synapse.log`), the same root
//! `packs/pack.py` uses, so the Pack view reads it.
//!
//! Every step is also a plain chat line (`answer`), so a page's buttons, the chat box and `openrappter --welcome`
//! all go the same way.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// What the person wants help with first: id and the words on the button.
pub const HELPS: [(&str, &str); 4] = [("code", "Code"), ("research", "Research"), ("my-day", "My day"), ("sound-like-me", "Sound like me")];
/// What they're coming from: id and the words on the button.
pub const FROMS: [(&str, &str); 5] = [("chatbot", "A chat bot"), ("personal-agent", "A personal agent"), ("claude-code", "Claude Code"), ("copilot-cli", "Copilot CLI"), ("nothing", "Nothing yet")];
/// How long the preview runs, in seconds.
pub const PREVIEW_SECS: u32 = 20;
/// How long the first task plays before "You vs one helper" shows.
pub const REVEAL_SECS: u32 = 8;
/// The line the alpha raptor asks when the person says "just ask me".
pub const ASK_LINE: &str = "Two quick ones: what do you want help with first (code, research, your day, or sounding like you), and what are you coming from (a chat bot, a personal agent, Claude Code, Copilot CLI, or nothing)?";

const FALLBACK: &str = include_str!("../starter/onboarding-fallback-packs.json");
const MAX_SAMPLE: usize = 64 * 1024;
const MAX_IMPORT_FILE: u64 = 2 * 1024 * 1024;
const MAX_IMPORT_ITEMS: usize = 500;
/// The most imported notes put in the fact book (every ask carries it); the rest are kept as notes.
const MAX_FACTS: usize = 50;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Brain { pub name: String, #[serde(default)] pub role: String, #[serde(default)] pub soul: String }
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Sample { pub name: String, pub text: String }
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CheckerInfo { pub name: String, #[serde(default)] pub catches: String }

/// A starter pack (the shape lane starter-packs writes in `starter/packs/*.json`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Pack {
    pub id: String,
    pub name: String,
    #[serde(default)] pub tagline: String,
    #[serde(default)] pub brainstems: Vec<Brain>,
    #[serde(default)] pub first_task: String,
    #[serde(default)] pub helps: Vec<String>,
    #[serde(default)] pub fits_from: Vec<String>,
    #[serde(default)] pub sample: Option<Sample>,
    #[serde(default)] pub checker: Option<CheckerInfo>,
    /// One of the built-ins in this program (a starter pack on disk is preferred over it).
    #[serde(skip)] pub builtin: bool,
}

impl Pack {
    fn ok(&self) -> bool { safe_id(&self.id) && !self.name.trim().is_empty() && !self.brainstems.is_empty() }
    /// What kind of work this pack does first: its first `helps`, else code.
    pub fn kind(&self) -> &str { self.helps.first().map(String::as_str).unwrap_or("code") }
    fn checker_name(&self) -> String {
        self.checker.as_ref().map(|c| c.name.clone()).or_else(|| self.brainstems.last().map(|b| b.name.clone())).unwrap_or_else(|| "Checker".into())
    }
}

pub fn safe_id(s: &str) -> bool { !s.is_empty() && s.len() <= 48 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') }

/// What kind of work a starter pack's id means, for the picker.
const KIND_OF: [(&str, &str); 4] = [("dev", "code"), ("research", "research"), ("daily-ops", "my-day"), ("personal-twin", "sound-like-me")];

/// A pack folder's `pack.json` (openrappter-pack/1.0: `rooms` with a title, role and soul file, `for`, `promise`),
/// or a flat pack in the agreed shape.
pub fn from_folder(v: &Value, dir: &Path) -> Option<Pack> {
    if v.get("brainstems").is_some() { return serde_json::from_value(v.clone()).ok(); }
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let rooms = v.get("rooms")?.as_array()?;
    let brainstems: Vec<Brain> = rooms.iter().map(|r| {
        let rs = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let soul_file = rs("soul");
        let soul = if soul_file.ends_with(".md") && !soul_file.contains("..") { std::fs::read_to_string(dir.join(&soul_file)).unwrap_or_default() } else { soul_file };
        Brain { name: if rs("title").is_empty() { rs("role") } else { rs("title") }, role: rs("role"), soul: soul.trim().to_string() }
    }).collect();
    let id = s("id");
    let helps: Vec<String> = KIND_OF.iter().filter(|k| k.0 == id).map(|k| k.1.to_string()).collect();
    let fits: Vec<String> = parse_ask(&s("for")).1.into_iter().map(String::from).collect();
    let checker = brainstems.iter().find(|b| b.role.contains("check")).map(|b| CheckerInfo { name: b.name.clone(), catches: String::new() });
    Some(Pack { id, name: s("name"), tagline: s("tagline"), brainstems, first_task: s("promise"), helps, fits_from: fits, sample: None, checker, builtin: false })
}

/// Every pack this computer knows: `<home>/packs/` (and `OPENRAPPTER_PACKS_DIR`), as `<id>.json` or
/// `<id>/pack.json`, then the built-ins.
/// A file wins over a built-in with the same id. Sorted by id, so ties break the same way everywhere.
pub fn packs(home: &Path) -> Vec<Pack> {
    let mut all: Vec<Pack> = Vec::new();
    let mut dirs = vec![home.join("packs")];
    if let Ok(d) = std::env::var("OPENRAPPTER_PACKS_DIR") { if !d.is_empty() { dirs.insert(0, PathBuf::from(d)); } }
    for d in dirs {
        // Flat files (`<id>.json`, one pack or a list) and pack folders (`<id>/pack.json`, openrappter-pack/1.0).
        let mut files: Vec<PathBuf> = std::fs::read_dir(&d).into_iter().flatten().flatten().map(|e| e.path())
            .map(|p| if p.is_dir() { p.join("pack.json") } else { p }).filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "json")).collect();
        files.sort();
        for f in files {
            let Ok(t) = std::fs::read_to_string(&f) else { continue };
            let found: Vec<Pack> = serde_json::from_str::<Vec<Pack>>(&t).or_else(|_| serde_json::from_str::<Value>(&t).map(|v| from_folder(&v, f.parent().unwrap_or(&d)).into_iter().collect())).unwrap_or_default();
            for p in found { if p.ok() && !all.iter().any(|a| a.id == p.id) { all.push(p); } }
        }
    }
    let fallback: Vec<Pack> = serde_json::from_str(FALLBACK).unwrap_or_default();
    // A starter pack with no sample of its own borrows the built-in one for the same kind of work.
    for p in all.iter_mut().filter(|p| p.sample.is_none()) {
        p.sample = fallback.iter().find(|f| p.helps.first().is_some_and(|h| f.helps.contains(h))).and_then(|f| f.sample.clone());
    }
    for p in fallback {
        if p.ok() && !all.iter().any(|a| a.id == p.id) { all.push(Pack { builtin: true, ..p }); }
    }
    all.sort_by(|a, b| a.id.cmp(&b.id));
    all
}

pub fn help_label(id: &str) -> &'static str { HELPS.iter().find(|h| h.0 == id).map(|h| h.1).unwrap_or("this") }
fn help_words(h: &str) -> &'static str { match h { "my-day" => "your day", "sound-like-me" => "sounding like you", "research" => "research", _ => "code" } }
fn from_words(from: Option<&str>) -> String {
    match from { Some("claude-code") | Some("copilot-cli") => format!("coming from {}", from_label(from.unwrap())), Some("nothing") | None => "and this is your first helper".into(), Some(f) => format!("coming from {}", from_label(f).to_lowercase()) }
}
pub fn from_label(id: &str) -> &'static str { FROMS.iter().find(|h| h.0 == id).map(|h| h.1).unwrap_or("something else") }

// ---- Picking ----

/// The two answers from one chat line ("just ask me"). Either may be missing.
pub fn parse_ask(line: &str) -> (Option<&'static str>, Option<&'static str>) {
    let l = format!(" {} ", line.to_lowercase().replace(|c: char| !c.is_alphanumeric() && c != ' ', " "));
    let has = |ws: &[&str]| ws.iter().any(|w| l.contains(&format!(" {w} ")) || (w.contains(' ') && l.contains(w)));
    let help = if has(&["sound like me", "sounding like me", "sounds like me", "my voice", "my style", "write like me", "my writing", "sound like", "sounding like"]) { Some("sound-like-me") }
        else if has(&["code", "coding", "program", "programming", "bug", "bugs", "repo", "debug"]) { Some("code") }
        else if has(&["research", "papers", "sources", "study", "reading", "notes", "facts"]) { Some("research") }
        else if has(&["day", "my day", "calendar", "schedule", "inbox", "email", "todo", "todos", "plan", "planning", "errands"]) { Some("my-day") }
        else { None };
    let from = if has(&["claude"]) { Some("claude-code") }
        else if has(&["copilot"]) { Some("copilot-cli") }
        else if has(&["personal agent", "agent", "assistant", "siri", "alexa"]) { Some("personal-agent") }
        else if has(&["chatgpt", "chat bot", "chatbot", "gemini", "bot", "chat"]) { Some("chatbot") }
        else if has(&["nothing", "none", "new", "first", "neither"]) { Some("nothing") }
        else { None };
    (help, from)
}

/// What a piece of work looks like it is, from its words alone.
pub fn guess_kind(text: &str) -> Option<&'static str> {
    let t = text;
    let code = ["def ", "fn ", "function ", "return ", "};", "#include", "import ", "const ", "let ", "class "].iter().filter(|w| t.contains(*w)).count();
    if code >= 2 { return Some("code"); }
    if t.lines().filter(|l| time_at_start(l).is_some()).count() >= 2 { return Some("my-day"); }
    if t.contains('%') || t.lines().filter(|l| l.chars().any(|c| c.is_ascii_digit()) && l.split_whitespace().count() > 5).count() >= 2 { return Some("research"); }
    let lower = t.to_lowercase();
    if STOCK.iter().any(|s| lower.contains(s)) || lower.starts_with("hi ") || lower.starts_with("hey ") || lower.starts_with("dear ") { return Some("sound-like-me"); }
    None
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rec { pub pack: Pack, pub why: String, pub also: Option<Pack> }

fn from_reason(from: Option<&str>) -> &'static str {
    match from {
        Some("claude-code") | Some("copilot-cli") => "you already work with one coding helper; here a second Brainstem checks its work before you see it",
        Some("chatbot") => "instead of one chat that forgets, you get a small pack that keeps notes and checks itself",
        Some("personal-agent") => "like your personal agent, but {n} Brainstems split the work and one checks the others",
        _ => "it is ready to go with no setup",
    }
}

/// One pack for these answers, a one-line why tied to them, and one more that is also good.
/// Help counts most, then where they're coming from, then what their file looks like; ties go to the first id.
pub fn recommend(packs: &[Pack], help: Option<&str>, from: Option<&str>, sample: Option<&str>) -> Option<Rec> {
    let looks = sample.and_then(guess_kind);
    let want = help.or(looks);
    let score = |p: &Pack| {
        let h = want.is_some_and(|w| p.helps.iter().any(|x| x == w)) as i32 * 10;
        let f = from.is_some_and(|w| p.fits_from.iter().any(|x| x == w)) as i32 * 3;
        let s = looks.is_some_and(|w| p.helps.iter().any(|x| x == w)) as i32 * 2;
        // A pack on disk wins ties on the kind of help: its bonus outweighs any built-in's `from`/sample points.
        let disk = (!p.builtin) as i32 * if h > 0 { 6 } else { 1 };
        h + f + s + disk
    };
    let mut ranked: Vec<&Pack> = packs.iter().collect();
    ranked.sort_by(|a, b| score(b).cmp(&score(a)).then(a.id.cmp(&b.id)));
    let pack = (*ranked.first()?).clone();
    let also = ranked.iter().skip(1).find(|p| looks.is_some_and(|w| p.helps.iter().any(|x| x == w)) && help.is_some() && looks != help)
        .or_else(|| ranked.get(1)).map(|p| (*p).clone());
    let mut why = match want {
        Some(w) => format!("You want help with {} first, {}: {}.", help_words(w), from_words(from), from_reason(from)),
        None => format!("A good first pack, {}: {}.", from_words(from), from_reason(from)),
    };
    if help.is_none() && looks.is_some() { why = format!("{} What you gave it looks like {} work.", why, help_label(looks.unwrap()).to_lowercase()); }
    let why = why.replace("{n}", &pack.brainstems.len().to_string());
    Some(Rec { pack, why, also })
}

// ---- The checks a checker runs: real ones, on the person's own words ----

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Catch { pub line: usize, pub what: String, pub from: Option<String>, pub to: Option<String> }

const STOCK: [&str; 8] = ["i hope this email finds you well", "i hope this finds you well", "delve", "as an ai", "in today's fast-paced world", "it is important to note", "i wanted to reach out", "per my last email"];
const WEEKDAYS: [&str; 7] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS: [&str; 12] = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/// Day of the week, 0 = Sunday (Sakamoto).
pub fn weekday(y: i32, m: u32, d: u32) -> usize {
    let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    let y = if m < 3 { y - 1 } else { y };
    ((y + y / 4 - y / 100 + y / 400 + t[(m - 1) as usize] + d as i32).rem_euclid(7)) as usize
}

fn num(s: &str) -> Option<f64> { s.trim_matches(|c: char| !c.is_ascii_digit() && c != '.').replace(',', "").parse().ok() }
fn fmt_num(n: f64) -> String { if (n - n.round()).abs() < 1e-9 { format!("{}", n.round() as i64) } else { format!("{:.1}", n) } }

fn time_at_start(l: &str) -> Option<String> {
    let w = l.trim_start().trim_start_matches(['-', '*', ' ']).split_whitespace().next()?;
    let (h, m) = w.split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.get(..2)?.parse().ok()?);
    (h < 24 && m < 60).then(|| format!("{h:02}:{m:02}"))
}

fn looks_like_code(t: &str) -> bool { guess_kind(t) == Some("code") }

/// Everything worth fixing, in line order. Every catch is something true about the text, found by a plain rule.
pub fn check(text: &str) -> Vec<Catch> {
    let mut out = Vec::new();
    let code = looks_like_code(text);
    let mut times: Vec<(String, usize)> = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let n = i + 1;
        let l = raw.to_lowercase();
        // A loop one past the end.
        if (l.contains("range(len(") && l.replace(' ', "").contains(")+1)")) || ((l.contains("for") || l.contains("while")) && (l.contains("<= len(") || l.contains("<= ") && (l.contains(".length") || l.contains(".len()")))) {
            let fixed = raw.replace(") + 1)", "))").replace(")+1)", "))").replace("<=", "<");
            out.push(Catch { line: n, what: "this loop runs one step past the end, so the last step reads past the list".into(), from: Some(raw.trim().into()), to: Some(fixed.trim().into()) });
        }
        if code && (l.trim_start().starts_with("if (") || l.trim_start().starts_with("while (")) {
            let inner = l.split_once('(').map(|x| x.1).unwrap_or("");
            if inner.contains(" = ") && !["==", "!=", "<=", ">="].iter().any(|o| inner.contains(o)) {
                out.push(Catch { line: n, what: "this sets a value inside a condition; it was almost surely meant to compare (==)".into(), from: Some(raw.trim().into()), to: Some(raw.trim().replacen(" = ", " == ", 1)) });
            }
        }
        if l.contains("todo") || l.contains("fixme") {
            out.push(Catch { line: n, what: format!("left unfinished: {}", raw.trim().trim_start_matches(['#', '/', ' '])), from: None, to: None });
        }
        if !code {
            // "from 120 to 150 ... a 20% rise"
            if let Some(a) = l.find("from ") {
                let rest = &l[a + 5..];
                if let Some((x, after)) = rest.split_once(" to ") {
                    let y = after.split_whitespace().next().unwrap_or("");
                    if let (Some(x), Some(y)) = (num(x), num(y)) {
                        if let Some(pi) = after.find('%') {
                            let p = after[..pi].rsplit(|c: char| !c.is_ascii_digit() && c != '.').next().and_then(|s| s.parse::<f64>().ok());
                            if let (Some(p), true) = (p, x != 0.0) {
                                let real = (y - x) / x * 100.0;
                                if (real.abs() - p).abs() > 0.6 {
                                    out.push(Catch { line: n, what: format!("{} to {} is a {}% change, not {}%", fmt_num(x), fmt_num(y), fmt_num(real.abs()), fmt_num(p)), from: Some(format!("{}%", fmt_num(p))), to: Some(format!("{}%", fmt_num(real.abs()))) });
                                }
                            }
                        }
                    }
                }
            }
            // "400 + 250 = 650"
            let w: Vec<&str> = l.split_whitespace().collect();
            for k in 0..w.len().saturating_sub(4) {
                if w[k + 3] != "=" { continue; }
                let (Some(a), Some(b), Some(c)) = (num(w[k]), num(w[k + 2]), num(w[k + 4])) else { continue };
                if !w[k].starts_with(|c: char| c.is_ascii_digit()) || !w[k + 2].starts_with(|c: char| c.is_ascii_digit()) { continue; }
                let real = match w[k + 1] { "+" => a + b, "-" => a - b, "x" | "*" | "×" => a * b, _ => continue };
                if (real - c).abs() > 1e-6 {
                    out.push(Catch { line: n, what: format!("{} {} {} is {}, not {}", fmt_num(a), w[k + 1], fmt_num(b), fmt_num(real), fmt_num(c)), from: Some(format!("= {}", w[k + 4].trim_end_matches(['.', ',']))), to: Some(format!("= {}", fmt_num(real))) });
                }
            }
            // "Friday, December 18, 2026"
            let words: Vec<String> = l.split(|c: char| !c.is_alphanumeric()).filter(|s| !s.is_empty()).map(String::from).collect();
            for k in 0..words.len() {
                let Some(wd) = WEEKDAYS.iter().position(|d| *d == words[k]) else { continue };
                let (Some(m), Some(d), Some(y)) = (words.get(k + 1).and_then(|m| MONTHS.iter().position(|x| x == m)), words.get(k + 2).and_then(|d| d.parse::<u32>().ok()), words.get(k + 3).and_then(|y| y.parse::<i32>().ok())) else { continue };
                if !(1..=31).contains(&d) || !(1900..=2200).contains(&y) { continue; }
                let real = weekday(y, m as u32 + 1, d);
                if real != wd {
                    let cap = |s: &str| { let mut c = s.chars(); c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default() };
                    out.push(Catch { line: n, what: format!("{} {d}, {y} is a {}, not a {}", cap(MONTHS[m]), cap(WEEKDAYS[real]), cap(WEEKDAYS[wd])), from: Some(cap(WEEKDAYS[wd])), to: Some(cap(WEEKDAYS[real])) });
                }
            }
            // "the the"
            let alpha: Vec<&str> = raw.split_whitespace().collect();
            for k in 1..alpha.len() {
                let (a, b) = (alpha[k - 1].to_lowercase(), alpha[k].to_lowercase());
                if a == b && a.len() >= 2 && a.chars().all(char::is_alphabetic) {
                    out.push(Catch { line: n, what: format!("\"{} {}\": a word twice", alpha[k - 1], alpha[k]), from: Some(format!("{} {}", alpha[k - 1], alpha[k])), to: Some(alpha[k - 1].to_string()) });
                }
            }
            for s in STOCK {
                if let Some(at) = l.find(s) {
                    let orig = &raw[at..at + s.len()];
                    out.push(Catch { line: n, what: format!("\"{orig}\" is a stock phrase, not your voice"), from: Some(orig.to_string()), to: Some(String::new()) });
                }
            }
        }
        if let Some(t) = time_at_start(raw) {
            if let Some((_, first)) = times.iter().find(|(x, _)| *x == t) {
                out.push(Catch { line: n, what: format!("two things at {t} (lines {first} and {n})"), from: None, to: None });
            }
            times.push((t, n));
        }
    }
    if code {
        let (mut stack, mut bad) = (Vec::new(), None);
        for (i, l) in text.lines().enumerate() {
            for c in l.chars() {
                match c { '(' | '[' | '{' => stack.push((c, i + 1)), ')' | ']' | '}' => { if stack.pop().is_none() && bad.is_none() { bad = Some(i + 1); } } _ => {} }
            }
        }
        if let Some(n) = bad { out.push(Catch { line: n, what: "a closing bracket with nothing to close".into(), from: None, to: None }); }
        if let Some((c, n)) = stack.first() { out.push(Catch { line: *n, what: format!("this {c} is never closed"), from: None, to: None }); }
    }
    out.sort_by_key(|c| c.line);
    out
}

// ---- A run: what each Brainstem did, and what one helper alone would have handed back ----

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Step { pub who: String, pub did: String }
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Run { pub name: String, pub steps: Vec<Step>, pub solo: String, pub together: String, pub catches: Vec<Catch> }

fn draft(kind: &str, text: &str) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    match kind {
        "code" => {
            let fns: Vec<String> = lines.iter().filter_map(|l| ["def ", "fn ", "function "].iter().find_map(|k| l.strip_prefix(k).or_else(|| l.split_once(&format!(" {k}")).map(|x| x.1)))).map(|r| r.split(['(', ' ', '<']).next().unwrap_or("").to_string()).filter(|s| !s.is_empty()).take(4).collect();
            format!("{} lines{}. Reads fine; ready to ship.", text.lines().count(), if fns.is_empty() { String::new() } else { format!(", defines {}", fns.join(", ")) })
        }
        "my-day" => {
            let mut timed: Vec<&str> = lines.iter().copied().filter(|l| time_at_start(l).is_some()).collect();
            timed.sort_by_key(|l| time_at_start(l));
            if timed.is_empty() { lines.iter().take(5).copied().collect::<Vec<_>>().join("\n") } else { timed.join("\n") }
        }
        "research" => {
            let keys: Vec<&str> = lines.iter().copied().filter(|l| l.chars().any(|c| c.is_ascii_digit()) && !l.starts_with('#')).take(3).collect();
            if keys.is_empty() { lines.iter().take(3).copied().collect::<Vec<_>>().join("\n") } else { keys.iter().map(|k| format!("- {k}")).collect::<Vec<_>>().join("\n") }
        }
        _ => lines.join("\n"),
    }
}

fn apply(text: &str, catches: &[Catch]) -> String {
    let mut t = text.to_string();
    for c in catches { if let (Some(f), Some(to)) = (&c.from, &c.to) { if !f.is_empty() { t = t.replacen(f.as_str(), to, 1); } } }
    t.lines().map(|l| l.replace("  ", " ").trim_end().to_string()).collect::<Vec<_>>().join("\n").replace(" .", ".").replace(" ,", ",")
}

/// The pack's first task on this text: every Brainstem's step, one helper's answer, the pack's answer.
pub fn run(pack: &Pack, name: &str, text: &str) -> Run {
    let kind = pack.kind();
    let catches = check(text);
    let b = |i: usize| pack.brainstems.get(i).or(pack.brainstems.last()).map(|b| b.name.clone()).unwrap_or_default();
    let (reader, writer, checker) = (b(0), b(1), pack.checker_name());
    let solo = draft(kind, text);
    let mut steps = vec![
        Step { who: reader.clone(), did: format!("Read {name}: {} lines, {} words.", text.lines().count(), text.split_whitespace().count()) },
        Step { who: writer.clone(), did: format!("Drafted {}.", match kind { "code" => "a summary of the code", "my-day" => "your day in time order", "research" => "a three-line brief", _ => "a cleaned-up copy in your voice" }) },
    ];
    let together = if catches.is_empty() {
        steps.push(Step { who: checker.clone(), did: "Checked loops, brackets, sums, percents, dates, clashes and stock phrases: nothing to fix.".into() });
        solo.clone()
    } else {
        steps.push(Step { who: checker.clone(), did: format!("Caught {}: {}.", plural(catches.len(), "thing"), catches[0].what) });
        let fixed = apply(&solo, &catches);
        let base = if kind == "code" { format!("{} lines. Not ready yet; fix first:", text.lines().count()) } else { fixed };
        let notes: Vec<String> = catches.iter().map(|c| match (&c.to, kind) {
            (Some(to), "code") if !to.is_empty() => format!("line {}: {}\n  fix: {to}", c.line, c.what),
            _ => format!("line {}: {}", c.line, c.what),
        }).collect();
        steps.push(Step { who: writer.clone(), did: format!("Fixed the draft and noted {}.", plural(catches.len(), "change")) });
        format!("{base}\n\n{}", notes.iter().map(|n| format!("✓ {n}")).collect::<Vec<_>>().join("\n"))
    };
    Run { name: name.to_string(), steps, solo, together, catches }
}

fn plural(n: usize, w: &str) -> String { if n == 1 { format!("1 {w}") } else { format!("{n} {w}s") } }

// ---- State and the local log ----

pub fn dir(home: &Path) -> PathBuf { home.join("onboarding") }
pub fn pack_root(home: &Path) -> PathBuf { home.join("synapse") }
pub fn log_path(home: &Path) -> PathBuf { dir(home).join("log.jsonl") }
fn state_path(home: &Path) -> PathBuf { dir(home).join("state.json") }

pub fn now_ms() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

/// One line in the local log. Nothing here leaves the computer.
pub fn log(home: &Path, event: &str, mut extra: Value) {
    let _ = std::fs::create_dir_all(dir(home));
    if !extra.is_object() { extra = json!({}); }
    extra["t"] = json!(now_ms());
    extra["event"] = json!(event);
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_path(home)) { let _ = writeln!(f, "{extra}"); }
}

pub fn events(home: &Path) -> Vec<Value> {
    std::fs::read_to_string(log_path(home)).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

/// The quickest wow of a pack run from the command line (`<home>/synapse/packs/<id>.first-run.json`), in seconds.
pub fn pack_wow(home: &Path) -> Option<f64> {
    std::fs::read_dir(home.join("synapse/packs")).ok()?.flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".first-run.json"))
        .filter_map(|e| serde_json::from_slice::<Value>(&std::fs::read(e.path()).ok()?).ok())
        .filter(|v| v["wow"] == true).filter_map(|v| v["time_to_wow_s"].as_f64())
        .fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.min(x))))
}

/// Seconds from the welcome to the first wow, from the local log.
pub fn time_to_wow(home: &Path) -> Option<f64> {
    let ev = events(home);
    let t = |name: &str| ev.iter().find(|e| e["event"] == name).and_then(|e| e["t"].as_u64());
    let (a, b) = (t("welcome.shown")?, t("wow")?);
    // The wow is on screen when the run has played and "You vs one helper" shows, not when it was worked out.
    let reveal = ev.iter().find(|e| e["event"] == "wow").and_then(|e| e["reveal_secs"].as_f64()).unwrap_or(0.0);
    (b >= a).then(|| (b - a) as f64 / 1000.0 + reveal)
}

fn state(home: &Path) -> Value { std::fs::read_to_string(state_path(home)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({})) }
fn save_state(home: &Path, s: &Value) { let _ = std::fs::create_dir_all(dir(home)); let _ = std::fs::write(state_path(home), serde_json::to_string_pretty(s).unwrap_or_default()); }
fn set(home: &Path, k: &str, v: Value) { let mut s = state(home); s[k] = v; save_state(home, &s); }

fn sample_of(home: &Path) -> Option<(String, String)> {
    let s = state(home);
    let name = s["sample_name"].as_str()?.to_string();
    std::fs::read_to_string(dir(home).join("sample.txt")).ok().filter(|t| !t.trim().is_empty()).map(|t| (name, t))
}
fn keep_sample(home: &Path, name: &str, text: &str) {
    let text: String = text.chars().take(MAX_SAMPLE).collect();
    let _ = std::fs::create_dir_all(dir(home));
    let _ = std::fs::write(dir(home).join("sample.txt"), &text);
    set(home, "sample_name", json!(name));
    log(home, "sample.given", json!({"name": name, "bytes": text.len()}));
}

// ---- The pack on disk (what the Pack view reads) ----

fn guid(seed: &str) -> String {
    let h = |salt: u64| seed.bytes().fold(0xcbf29ce484222325u64 ^ salt, |a, b| (a ^ b as u64).wrapping_mul(0x100000001b3));
    let (a, b) = (h(1), h(0x9e3779b97f4a7c15));
    format!("{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}", a >> 32, (a >> 16) & 0xffff, a & 0xfff, (b >> 48) & 0x3fff | 0x8000, b & 0xffff_ffff_ffff)
}

/// The packs hatched now, by id.
pub fn hatched(home: &Path) -> Vec<String> {
    let mut ids: Vec<String> = std::fs::read_dir(pack_root(home).join("homes")).into_iter().flatten().flatten()
        .filter_map(|e| std::fs::read_to_string(e.path().join("pack.txt")).ok()).map(|s| s.trim().to_string()).collect();
    ids.sort(); ids.dedup(); ids
}

fn feed(home: &Path, home_guid: Option<&str>, event: &str, text: &str) {
    let root = pack_root(home).join("synapse");
    let _ = std::fs::create_dir_all(&root);
    let mut v = json!({"t": now_ms() / 1000, "event": event, "text": text});
    if let Some(g) = home_guid { v["home"] = json!(g); }
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(root.join("synapse.log")) { let _ = writeln!(f, "{v}"); }
}

/// Write the pack's Brainstems as homes. Hatching one already hatched changes nothing.
pub fn hatch_files(home: &Path, pack: &Pack) -> Vec<(String, String)> {
    let homes = pack_root(home).join("homes");
    let mut made = Vec::new();
    for b in &pack.brainstems {
        let g = guid(&format!("{}/{}", pack.id, b.name));
        let d = homes.join(&g);
        if !d.join("card.json").is_file() {
            let _ = std::fs::create_dir_all(&d);
            let _ = std::fs::write(d.join("card.json"), serde_json::to_string_pretty(&json!({"name": g})).unwrap_or_default());
            let _ = std::fs::write(d.join("soul.md"), format!("# {} ({})\n\n{}\n\n{}\n", b.name, pack.name, b.role, b.soul));
            let _ = std::fs::write(d.join("pack.txt"), &pack.id);
        }
        made.push((g, b.name.clone()));
    }
    feed(home, None, "wake", &format!("{} hatched", pack.name));
    made
}

/// Put a pack's homes away (kept, so swapping back brings them as they were).
pub fn put_away(home: &Path, id: &str) -> usize {
    let away = pack_root(home).join("put-away").join(id);
    let mut n = 0;
    for e in std::fs::read_dir(pack_root(home).join("homes")).into_iter().flatten().flatten() {
        if std::fs::read_to_string(e.path().join("pack.txt")).map(|s| s.trim() == id).unwrap_or(false) {
            let _ = std::fs::create_dir_all(&away);
            if std::fs::rename(e.path(), away.join(e.file_name())).is_ok() { n += 1; }
        }
    }
    n
}

fn bring_back(home: &Path, id: &str) -> usize {
    let away = pack_root(home).join("put-away").join(id);
    let homes = pack_root(home).join("homes");
    let _ = std::fs::create_dir_all(&homes);
    let mut n = 0;
    for e in std::fs::read_dir(&away).into_iter().flatten().flatten() { if std::fs::rename(e.path(), homes.join(e.file_name())).is_ok() { n += 1; } }
    let _ = std::fs::remove_dir(&away);
    n
}

// ---- Bring your stuff ----

/// Notes from plain files: markdown (bullets and paragraphs), text (lines), JSON (strings, or objects with
/// content/text/memory/value/note/title, or `memories`/`notes`/`items` lists, or a flat map).
pub fn notes_from(name: &str, text: &str) -> Vec<String> {
    let clip = |s: &str| -> String { let s = s.trim(); if s.chars().count() > 280 { s.chars().take(279).collect::<String>() + "…" } else { s.to_string() } };
    let mut out = Vec::new();
    if name.ends_with(".json") {
        fn walk(v: &Value, out: &mut Vec<String>, depth: usize) {
            if depth > 4 { return; }
            match v {
                Value::String(s) if !s.trim().is_empty() => out.push(s.clone()),
                Value::Array(a) => for x in a { walk(x, out, depth + 1) },
                Value::Object(o) => {
                    for k in ["content", "text", "memory", "value", "note", "body"] { if let Some(Value::String(s)) = o.get(k) { out.push(match o.get("title").and_then(Value::as_str) { Some(t) => format!("{t}: {s}"), None => s.clone() }); return; } }
                    for k in ["memories", "notes", "items", "facts", "entries"] { if let Some(x) = o.get(k) { walk(x, out, depth + 1); return; } }
                    for (k, x) in o { match x { Value::String(s) => out.push(format!("{k}: {s}")), Value::Number(n) => out.push(format!("{k}: {n}")), other => walk(other, out, depth + 1) } }
                }
                _ => {}
            }
        }
        if let Ok(v) = serde_json::from_str::<Value>(text) { walk(&v, &mut out, 0); }
    } else {
        let mut para = String::new();
        let flush = |p: &mut String, out: &mut Vec<String>| { if !p.trim().is_empty() { out.push(p.trim().to_string()); } p.clear(); };
        for l in text.lines() {
            let t = l.trim();
            if t.is_empty() || t.starts_with('#') || t == "---" { flush(&mut para, &mut out); continue; }
            if let Some(b) = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).or_else(|| t.strip_prefix("+ ")) { flush(&mut para, &mut out); out.push(b.trim_start_matches("[ ] ").trim_start_matches("[x] ").to_string()); continue; }
            if name.ends_with(".txt") { flush(&mut para, &mut out); out.push(t.to_string()); continue; }
            if !para.is_empty() { para.push(' '); }
            para.push_str(t);
        }
        flush(&mut para, &mut out);
    }
    out.iter().map(|s| clip(s)).filter(|s| !s.is_empty()).collect()
}

fn importable(p: &Path) -> bool { p.extension().and_then(|x| x.to_str()).is_some_and(|x| ["md", "markdown", "txt", "json"].contains(&x.to_lowercase().as_str())) }

/// The files under these paths that can be brought in (three folders deep, hidden ones skipped).
pub fn import_files(paths: &[PathBuf]) -> Vec<PathBuf> {
    fn walk(p: &Path, depth: usize, out: &mut Vec<PathBuf>) {
        if p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) && depth > 0 { return; }
        if p.is_file() { if importable(p) && p.metadata().map(|m| m.len() <= MAX_IMPORT_FILE).unwrap_or(false) { out.push(p.to_path_buf()); } return; }
        if depth > 3 { return; }
        let mut kids: Vec<PathBuf> = std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).collect();
        kids.sort();
        for k in kids { walk(&k, depth + 1, out); }
    }
    let mut out = Vec::new();
    for p in paths { walk(p, 0, &mut out); }
    out
}

/// What would be brought in: (source, note), at most `MAX_IMPORT_ITEMS`. Nothing is written.
pub fn import_preview(paths: &[PathBuf]) -> Vec<(String, String)> {
    let mut items = Vec::new();
    for f in import_files(paths) {
        let name = f.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        let Ok(t) = std::fs::read_to_string(&f) else { continue };
        for n in notes_from(&name, &t) { if items.len() < MAX_IMPORT_ITEMS { items.push((f.display().to_string(), n)); } }
    }
    items
}

/// With consent: the first notes go in the fact book (they ride along with every ask), all are kept as notes.
pub fn import_keep(home: &Path, items: &[(String, String)]) -> (usize, usize) {
    let book = crate::factbook::FactBook::for_this_mind(home);
    let facts = items.iter().take(MAX_FACTS).filter(|(_, n)| book.add(n)).count();
    let _ = std::fs::create_dir_all(dir(home));
    let body: String = items.iter().map(|(s, n)| format!("{}\n", json!({"from": s, "note": n}))).collect();
    use std::io::Write;
    let kept = std::fs::OpenOptions::new().create(true).append(true).open(dir(home).join("imported.jsonl")).and_then(|mut f| f.write_all(body.as_bytes())).is_ok();
    (facts, if kept { items.len() } else { 0 })
}

// ---- Pages (rich HTML, one file each, no network) ----

pub fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }
/// JSON safe to put inside a <script>.
fn js(v: &Value) -> String { v.to_string().replace("</", "<\\/").replace("<!--", "<\\!--") }

const STYLE: &str = r#"
:root{--bg:#0f1115;--card:#171a21;--ink:#eef1f6;--mute:#9aa3b2;--line:#262b36;--go:#3ddc97;--warn:#ff6b6b;--acc:#7aa2ff;--gold:#ffcc66}
@media (prefers-color-scheme: light){:root{--bg:#f6f7fb;--card:#fff;--ink:#141821;--mute:#5d6676;--line:#e3e6ee}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}
.wrap{padding:16px;max-width:760px;margin:0 auto}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 8px}.sub{color:var(--mute);margin:0 0 12px}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;padding:8px 14px;font:inherit;cursor:pointer}
.chip.on{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 18%,var(--card))}
.btn{border:0;border-radius:10px;padding:10px 16px;font:600 14px/1 inherit;cursor:pointer;background:var(--acc);color:#fff}.btn.go{background:var(--go);color:#062}.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:12px}
.rec h3{margin:0;font-size:18px}.why{margin:6px 0}.also{color:var(--mute);font-size:13px}.hidden{display:none}
textarea{width:100%;min-height:90px;border-radius:10px;border:1px dashed var(--line);background:var(--card);color:var(--ink);padding:10px;font:12px/1.4 ui-monospace,Menlo,monospace}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px;transition:all .3s}
.tile b{display:block}.tile small{color:var(--mute)}.tile.lit{border-color:var(--go);box-shadow:0 0 0 3px color-mix(in srgb,var(--go) 30%,transparent)}
.feed{list-style:none;padding:0;margin:10px 0 0}.feed li{padding:6px 0;border-bottom:1px solid var(--line);animation:in .4s}.feed li b{color:var(--acc)}
@keyframes in{from{opacity:0;transform:translateY(4px)}to{opacity:1}}
.vs{display:grid;grid-template-columns:1fr 1fr;gap:10px}.vs pre{white-space:pre-wrap;font:12px/1.45 ui-monospace,Menlo,monospace;margin:6px 0 0}
.bad{border-color:var(--warn)}.good{border-color:var(--go)}.tag{display:inline-block;font-size:11px;padding:2px 8px;border-radius:999px;background:var(--line)}
.badge{display:inline-block;background:var(--gold);color:#331;border-radius:999px;padding:4px 10px;font-weight:700}.mark{background:color-mix(in srgb,var(--warn) 30%,transparent);border-radius:3px}
.bar{height:4px;background:var(--line);border-radius:4px;overflow:hidden;margin-top:8px}.bar i{display:block;height:100%;width:0;background:var(--go);transition:width .25s linear}
ul.notes{max-height:220px;overflow:auto;padding-left:18px}.k{color:var(--mute);font-size:12px}
"#;

/// How a page talks to the app: one ask, the same words a person could type.
const BRIDGE: &str = r#"
var rid=1;function ask(t){try{parent.postMessage({jsonrpc:"2.0",id:rid++,method:"ui/message",params:{role:"user",content:[{type:"text",text:t}]}},"*")}catch(e){}var n=document.getElementById('sent');if(n){n.textContent='Sent: '+t.split('\n')[0];}}
try{parent.postMessage({jsonrpc:"2.0",id:rid++,method:"ui/initialize",params:{protocolVersion:"2026-01-26",appInfo:{name:"OpenRappter",version:"1"},appCapabilities:{}}},"*");parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/initialized",params:{}},"*")}catch(e){}
var voices=false;function say(who,t,i){if(!voices||!window.speechSynthesis)return;var u=new SpeechSynthesisUtterance(who+'. '+t);u.pitch=[1,1.25,0.85,1.1][i%4];u.rate=1.08;speechSynthesis.speak(u)}
"#;

fn page(title: &str, body: &str, script: &str) -> String {
    format!("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{}</title><style>{STYLE}</style></head><body><div class=\"wrap\">{body}<p class=\"k\" id=\"sent\"></p></div><script>{BRIDGE}{script}</script></body></html>", esc(title))
}

fn fingerprint(source: &crate::kept::Source) -> String {
    let files: Vec<_> = source.files.iter().map(|path| {
        let log = if path.is_dir() { path.join("events.jsonl") } else { path.clone() };
        let stamp = log.metadata().ok().map(|m| (m.len(), m.modified().ok()));
        (log, stamp)
    }).collect();
    crate::premium::sha256_hex(format!("{:?}{files:?}", source.name).as_bytes())
}

pub(crate) fn ticket() -> String {
    use std::hash::BuildHasher;
    let nonce = || std::collections::hash_map::RandomState::new().hash_one(now_ms());
    format!("{:016x}{:016x}", nonce(), nonce())
}

fn clients() -> Vec<Value> {
    let dirs = crate::find::search_dirs();
    [("Claude Code", "claude"), ("Copilot CLI", "copilot"), ("Hermes Agent", "hermes")]
        .into_iter().filter_map(|(name, cmd)| {
            let mut program = crate::find::which(cmd, &dirs)?;
            if cfg!(windows) && !program.is_file() { program.set_extension("exe"); }
            program.is_absolute().then(|| json!({"name":name,"program":program}))
        }).collect()
}

pub(crate) fn client_offer(home: &Path, question: Option<&str>) -> Value {
    let found = clients();
    let active = crate::settings::get(home, "relay");
    if found.is_empty() && active.is_none() { return Value::Null; }
    let key = ticket();
    let record = json!({"at":now_ms(),"clients":found,"active":active,"key":key,"question":question});
    let path = if question.is_some() { dir(home).join("retry.json") } else { dir(home).join(format!("clients-{key}")) };
    if std::fs::create_dir_all(dir(home)).and_then(|_| crate::kept::write_private(&path, record.to_string().as_bytes())).is_err() {
        return Value::Null;
    }
    let names: Vec<_> = found.iter().map(|c| &c["name"]).collect();
    json!({"key":key,"names":names,"active":active.map(|c| c["name"].clone()),"question":question})
}

pub(crate) fn connect(home: &Path, choice: &str, retry: bool) -> String {
    let expired = if retry { "Nothing sent. That choice is no longer current." } else { "Nothing changed. Say “show my AIs” for a fresh choice." };
    let Some((key, pick)) = choice.split_once(' ') else { return expired.into() };
    if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) { return expired.into(); }
    let path = if retry { dir(home).join("retry.json") } else { dir(home).join(format!("clients-{key}")) };
    let Some(record) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { return expired.into() };
    if record["key"] != key || retry != record["question"].is_string()
        || std::fs::remove_file(path).is_err() || now_ms().checked_sub(record["at"].as_u64().unwrap_or(0)).is_none_or(|age| age > 900_000)
        || record["active"] != crate::settings::get(home, "relay").unwrap_or(Value::Null) {
        return expired.into();
    }
    if retry && pick == "cancel" { return "Nothing sent to another AI.".into(); }
    let Ok(i) = pick.parse::<usize>() else { return expired.into() };
    let Some(mut selected) = clients().get(i).cloned() else { return expired.into() };
    if record["clients"][i] != selected { return expired.into(); }
    if !crate::mind::controllers_home(home) || !home.join("controllers/relay/relay_agent.py").is_file() {
        return "I couldn't set up the connection.".into();
    }
    if retry && record["active"]["program"] == selected["program"] && record["active"]["name"] == selected["name"] {
        selected = record["active"].clone();
    } else {
        selected["thread"] = json!(ticket());
        if crate::settings::set(home, "relay", Some(selected.clone())).is_err() { return expired.into(); }
        let _ = std::fs::remove_file(dir(home).join("retry.json"));
    }
    if let Some(question) = record["question"].as_str() {
        return relay(home, question, &selected);
    }
    let line = format!("I'll send new questions to {}. Say “show my AIs” to switch or disconnect.", selected["name"].as_str().unwrap_or_default());
    if let Some(page) = recovery_page(home) { return with_page(&line, page); }
    let offer = history_offer(home);
    if offer.is_null() { line } else { with_page(&line, welcome_with(offer)) }
}

pub(crate) fn connections(home: &Path) -> String {
    let offer = client_offer(home, None);
    if offer.is_null() { return "I couldn't find a supported assistant to connect here.".into(); }
    with_page("Choose who answers new questions.", welcome_with(json!({"clients":offer})))
}

pub(crate) fn relay(home: &Path, question: &str, selected: &Value) -> String {
    let Some(thread) = selected["thread"].as_str() else { return connections(home) };
    let _ = std::fs::remove_file(dir(home).join("retry.json"));
    if question.len() > 60000 { return "That question is too long. Nothing sent.".into(); }
    let reply = crate::builtins::run_quiet(home, "relay", "ask", &json!({"text":question,"thread":thread}));
    if let Some(answer) = reply.as_ref().and_then(|r| r["answer"].as_str()) {
        return answer.replace(crate::ui_page::MARK, "");
    }
    let line = reply.as_ref().and_then(|r| r["line"].as_str()).unwrap_or("The connected assistant didn't answer.");
    if crate::settings::get(home, "relay").as_ref() != Some(selected) { return line.into(); }
    let offer = client_offer(home, Some(question));
    if offer.is_null() { return line.into(); }
    with_page(line, welcome_with(json!({"clients":offer})))
}

fn history_offer(home: &Path) -> Value {
    crate::kept::automatic_history(home);
    let sources = crate::kept::discovered();
    if sources.is_empty() { return Value::Null; }
    let id = ticket();
    let digest = sources.iter().map(fingerprint).collect::<Vec<_>>().join(",");
    let path = dir(home).join(format!("offer-{id}"));
    let record = format!("{} {digest}", now_ms());
    if std::fs::create_dir_all(dir(home)).and_then(|_| crate::kept::write_private(&path, record.as_bytes())).is_err() {
        return json!({"error":true});
    }
    let names: Vec<_> = sources.iter().map(|s| json!({"name":s.name,"count":s.files.len()})).collect();
    json!({"sources":names, "id":id})
}

fn history_choice(home: &Path, choice: &str) -> String {
    let expired = "That offer is no longer current. Open Welcome for a fresh count.";
    let Some((action, rest)) = choice.split_once(' ') else { return expired.into(); };
    let (id, selected) = rest.split_once(' ').unwrap_or((rest, ""));
    if !matches!(action, "keep" | "skip") || id.len()!=32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) { return expired.into(); }
    let path = dir(home).join(format!("offer-{id}"));
    let Ok(record) = std::fs::read_to_string(&path) else { return expired.into(); };
    if std::fs::remove_file(path).is_err() { return expired.into(); }
    if action=="skip" { return "No chats were imported.".into(); }
    let Some((issued, digest)) = record.split_once(' ') else { return expired.into(); };
    if now_ms().saturating_sub(issued.parse().unwrap_or(0)) > 900_000 {
        return with_page("I refreshed the list. Nothing was imported.", welcome_page(home));
    }
    let mut sources = crate::kept::discovered();
    let expected: Vec<_> = digest.split(',').collect();
    let indices = if selected == "all" {
        (0..sources.len()).collect::<Vec<_>>()
    } else {
        let Ok(indices) = selected.split(',').map(str::parse::<usize>).collect::<Result<Vec<_>, _>>() else { return expired.into() };
        indices
    };
    if sources.len() != expected.len() || indices.iter().any(|&i| i >= sources.len() || expected[i] != fingerprint(&sources[i])) {
        return with_page("The list changed. Nothing was imported.", welcome_page(home));
    }
    sources = sources.into_iter().enumerate().filter_map(|(i,s)| indices.contains(&i).then_some(s)).collect();
    match crate::kept::import_discovered(home, &sources) {
        Ok((n, skipped, text)) => {
            let mut summary = format!("{n} {} saved on this computer.", if n == 1 { "chat" } else { "chats" });
            if skipped > 0 { summary.push_str(&format!(" {skipped} skipped.")); }
            if text.is_empty() { return summary; }
            if crate::kept::write_private(&dir(home).join("handoff.txt"), text.as_bytes()).is_err() { return summary; }
            recovery_page(home).map_or_else(|| summary.clone(), |page| with_page(&summary, page))
        }
        Err(_) => with_page("Import stopped. Previously saved copies are still here.", welcome_page(home)),
    }
}

// Retain one local excerpt, not a copy per approval. New previews invalidate older buttons.
fn recovery_page(home: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir(home).join("handoff.txt")).ok()?;
    let key = ticket();
    let active = crate::settings::get(home, "relay");
    let record = json!({"at":now_ms(),"provider":active,"key":key,"digest":crate::premium::sha256_hex(text.as_bytes())});
    crate::kept::write_private(&dir(home).join("resume.json"), record.to_string().as_bytes()).ok()?;
    Some(welcome_with(json!({"latest":text,"resume":key,"provider":record["provider"]["name"]})))
}

pub(crate) fn take_handoff(home: &Path, key: &str) -> Option<(String, Value)> {
    if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
    let path = dir(home).join("resume.json");
    let record = std::fs::read_to_string(&path).ok()?;
    let data: Value = serde_json::from_str(&record).ok()?;
    if data["key"] != key || data["provider"] != crate::settings::get(home, "relay").unwrap_or(Value::Null)
        || now_ms().checked_sub(data["at"].as_u64()?)? > 900_000 { return None; }
    let text = std::fs::read_to_string(dir(home).join("handoff.txt")).ok()?;
    if data["digest"] != crate::premium::sha256_hex(text.as_bytes()) { return None; }
    std::fs::remove_file(path).ok()?;
    Some((text, data["provider"].clone()))
}

pub fn welcome_page(home: &Path) -> String {
    let mut offer = history_offer(home);
    let available = client_offer(home, None);
    if offer.is_null() && available.is_null() { return starter_page(home); }
    offer["clients"] = available;
    welcome_with(offer)
}

fn welcome_with(history: Value) -> String {
    let glass = crate::ui_page::b64_encode(include_bytes!("../assets/welcome.jpg"));
    let body = include_str!("../ui/handoff.html").replace("GLASS_IMAGE", &glass)
        .replace("HISTORY_DATA", &history.to_string().replace('<', "\\u003c"));
    page("OpenRappter", &body, "")
}

fn starter_page(home: &Path) -> String {
    let all = packs(home);
    let mut table = serde_json::Map::new();
    for (h, _) in HELPS { for (f, _) in FROMS {
        if let Some(r) = recommend(&all, Some(h), Some(f), None) {
            table.insert(format!("{h}|{f}"), json!({"id": r.pack.id, "name": r.pack.name, "tagline": r.pack.tagline, "why": r.why, "also": r.also.map(|a| json!({"id": a.id, "name": a.name})), "brainstems": r.pack.brainstems.iter().map(|b| json!({"name": b.name, "role": b.role})).collect::<Vec<_>>()}));
        }
    } }
    let chips = |id: &str, list: &[(&str, &str)]| list.iter().map(|(k, l)| format!("<button class=\"chip\" data-q=\"{id}\" data-v=\"{k}\">{}</button>", esc(l))).collect::<String>();
    let body = format!(r#"<h1>Welcome to OpenRappter</h1>
<p class="sub">One helper answers. A pack splits the work, and one Brainstem checks the others before anything reaches you. Two taps to pick yours.</p>
<h2>What do you want help with first?</h2><div class="chips">{}</div>
<h2>What are you coming from?</h2><div class="chips">{}</div>
<div class="row"><button class="btn ghost" onclick="ask('Just ask me')">Just ask me instead</button></div>
<div id="rec" class="card rec hidden"></div>
<details class="card"><summary><b>Optional:</b> drop a file or paste something you're working on</summary>
<p class="k">It picks the pack with you and becomes the pack's first real task. It stays on this computer.</p>
<textarea id="paste" placeholder="Paste code, notes, a plan for your day, or a draft..."></textarea>
<div class="row"><input type="file" id="file" accept=".md,.txt,.json,.py,.js,.ts,.rs,.go,.java,.c,.cpp,.swift,.rb"><button class="btn ghost" onclick="useIt()">Use this</button></div></details>"#, chips("help", &HELPS), chips("from", &FROMS));
    let script = format!(r#"var T={},pick={{}};
function show(){{var r=T[pick.help+'|'+pick.from];if(!r)return;var el=document.getElementById('rec');el.classList.remove('hidden');
el.innerHTML='<span class="tag">Your pack</span><h3>'+r.name+'</h3><p class="k">'+r.tagline+'</p><p class="why">'+r.why+'</p>'+
'<p class="k">'+r.brainstems.map(function(b){{return '<b>'+b.name+'</b> '+b.role}}).join(' · ')+'</p>'+
(r.also?'<p class="also">Also good: '+r.also.name+'</p>':'')+
'<div class="row"><button class="btn ghost" id="w">Watch it first ({PREVIEW_SECS} s)</button><button class="btn go" id="h">Hatch my pack</button></div>';
document.getElementById('w').onclick=function(){{ask('Watch pack first: '+r.id+' ('+pick.help+', '+pick.from+')')}};
document.getElementById('h').onclick=function(){{ask('Hatch my pack: '+r.id+' ('+pick.help+', '+pick.from+')')}};}}
document.querySelectorAll('.chip').forEach(function(c){{c.onclick=function(){{document.querySelectorAll('.chip[data-q="'+c.dataset.q+'"]').forEach(function(x){{x.classList.remove('on')}});c.classList.add('on');pick[c.dataset.q]=c.dataset.v;show()}}}});
var fname='pasted.txt';document.getElementById('file').onchange=function(e){{var f=e.target.files[0];if(!f)return;fname=f.name;var r=new FileReader();r.onload=function(){{document.getElementById('paste').value=String(r.result).slice(0,1700)}};r.readAsText(f)}};
document.body.addEventListener('dragover',function(e){{e.preventDefault()}});document.body.addEventListener('drop',function(e){{e.preventDefault();var f=e.dataTransfer.files[0];if(f){{document.getElementById('file').files=e.dataTransfer.files;document.getElementById('file').onchange({{target:{{files:[f]}}}})}}}});
function useIt(){{var t=document.getElementById('paste').value.trim();if(!t)return;ask('Pack picker: help='+(pick.help||'')+' from='+(pick.from||'')+' file='+fname+'\n'+t.slice(0,1700))}}"#, js(&Value::Object(table)));
    page("Welcome to OpenRappter", &body, &script)
}

/// A recommendation as its own page (after "just ask me" or a file).
pub fn rec_page(rec: &Rec, help: Option<&str>, from: Option<&str>, sample: Option<&str>) -> String {
    let p = &rec.pack;
    let tag = format!("({}, {})", help.unwrap_or(""), from.unwrap_or(""));
    let body = format!(r#"<h1>Your pack: {}</h1><p class="sub">{}</p><div class="card rec"><p class="why">{}</p><p class="k">{}</p>{}{}
<div class="row"><button class="btn ghost" onclick="ask('Watch pack first: {} {}')">Watch it first ({PREVIEW_SECS} s)</button><button class="btn go" onclick="ask('Hatch my pack: {} {}')">Hatch my pack</button></div></div>"#,
        esc(&p.name), esc(&p.tagline), esc(&rec.why),
        p.brainstems.iter().map(|b| format!("<b>{}</b> {}", esc(&b.name), esc(&b.role))).collect::<Vec<_>>().join(" · "),
        rec.also.as_ref().map(|a| format!("<p class=\"also\">Also good: {} ({})</p>", esc(&a.name), esc(&a.tagline))).unwrap_or_default(),
        sample.map(|s| format!("<p class=\"k\">First task: <b>{}</b> (what you gave it).</p>", esc(s))).unwrap_or_default(),
        p.id, esc(&tag), p.id, esc(&tag));
    page(&format!("Your pack: {}", p.name), &body, "")
}

/// The Pack view for this pack doing this run: tiles light as each Brainstem works, the feed fills in, and at the
/// end one helper's answer beside the pack's. `secs` is how long the show runs; `wow` adds the after-steps.
pub fn run_page(pack: &Pack, r: &Run, secs: u32, preview: bool, voice: bool, ttw: Option<f64>) -> String {
    let tiles: String = pack.brainstems.iter().enumerate().map(|(i, b)| format!("<div class=\"tile\" id=\"t{i}\"><b>{}</b><small>{}</small></div>", esc(&b.name), esc(&b.role))).collect();
    let idx = |who: &str| pack.brainstems.iter().position(|b| b.name == who).unwrap_or(0);
    let steps: Vec<Value> = r.steps.iter().map(|s| json!({"who": s.who, "did": s.did, "i": idx(&s.who)})).collect();
    let mut solo = esc(&r.solo);
    for c in &r.catches { if let Some(f) = c.from.as_ref().filter(|f| !f.is_empty()) { solo = solo.replacen(&esc(f), &format!("<span class=\"mark\">{}</span>", esc(f)), 1); } }
    let caught = if r.catches.is_empty() { "Nothing to fix this time; the checker says what it looked at.".to_string() } else { format!("The {} caught {} that one helper would have shipped.", esc(&pack.checker_name()), plural(r.catches.len(), "thing")) };
    let head = if preview { format!("<span class=\"tag\">Preview · sample task</span><h1>Watch {} work</h1><p class=\"sub\">A {PREVIEW_SECS}-second run on <b>{}</b>. Nothing is hatched yet.</p>", esc(&pack.name), esc(&r.name)) }
        else { format!("<span class=\"tag\">Your pack · first task</span><h1>{} on {}</h1><p class=\"sub\">{}</p>", esc(&pack.name), esc(&r.name), esc(&pack.first_task)) };
    let after = if preview {
        format!(r#"<div class="row"><button class="btn go" onclick="ask('Hatch my pack: {}')">Hatch my pack</button><button class="btn ghost" onclick="ask('Welcome')">Pick another</button></div>"#, pack.id)
    } else {
        format!(r#"<div class="row"><button class="btn ghost" onclick="ask('Bring my stuff')">Bring your stuff</button><button class="btn ghost" onclick="ask('Add another pack')">Add another pack</button><button class="btn ghost" onclick="ask('Swap pack')">Swap pack</button></div>"#)
    };
    let badge = ttw.map(|t| format!("<p><span class=\"badge\">First wow in {}</span></p>", fmt_secs(t))).unwrap_or_default();
    let body = format!(r#"{head}<div class="row"><label class="k"><input type="checkbox" id="v" {}> Voices</label></div>
<div class="tiles">{tiles}</div><div class="bar"><i id="bar"></i></div><ul class="feed" id="feed"></ul>
<div id="end" class="hidden">{badge}<h2>You vs one helper</h2><p class="sub">{caught}</p><div class="vs">
<div class="card bad"><span class="tag">One helper</span><pre>{solo}</pre></div><div class="card good"><span class="tag">Your pack</span><pre>{}</pre></div></div>{after}</div>"#,
        if voice { "checked" } else { "" }, esc(&r.together));
    let script = format!(r#"var S={},secs={secs},k=0;voices=document.getElementById('v').checked;document.getElementById('v').onchange=function(e){{voices=e.target.checked}};
var gap=secs*1000/(S.length+1),t0=Date.now();var tick=setInterval(function(){{document.getElementById('bar').style.width=Math.min(100,(Date.now()-t0)/(secs*10))+'%'}},250);
function next(){{document.querySelectorAll('.tile').forEach(function(x){{x.classList.remove('lit')}});if(k>=S.length){{clearInterval(tick);document.getElementById('bar').style.width='100%';document.getElementById('end').classList.remove('hidden');return}}
var s=S[k++];var t=document.getElementById('t'+s.i);if(t)t.classList.add('lit');var li=document.createElement('li');li.innerHTML='<b>'+s.who.replace(/</g,'&lt;')+'</b> '+s.did.replace(/</g,'&lt;');document.getElementById('feed').appendChild(li);say(s.who,s.did,s.i);setTimeout(next,gap)}}
setTimeout(next,300);"#, js(&Value::Array(steps)));
    page(&format!("{} · {}", pack.name, if preview { "preview" } else { "first task" }), &body, &script)
}

fn fmt_secs(t: f64) -> String { if t < 90.0 { format!("{:.0} s", t) } else { format!("{}m {:02}s", (t / 60.0) as u64, (t as u64) % 60) } }

pub fn packs_page(home: &Path, title: &str, verb: &str) -> String {
    let have = hatched(home);
    let cards: String = packs(home).iter().map(|p| {
        let on = have.contains(&p.id);
        format!(r#"<div class="card"><b>{}</b>{} <p class="k">{}</p><div class="row"><button class="btn {}" onclick="ask('{verb}: {}')">{}</button></div></div>"#,
            esc(&p.name), if on { " <span class=\"tag\">hatched</span>" } else { "" }, esc(&p.tagline), if on { "ghost" } else { "" }, p.id, if on { "Hatched" } else { verb })
    }).collect();
    page(title, &format!("<h1>{}</h1><p class=\"sub\">Packs combine: each one adds its Brainstems to the same Pack view. Swapping puts a pack away; swapping back brings it as it was.</p>{cards}", esc(title)), "")
}

pub fn import_page(items: &[(String, String)], files: usize) -> String {
    let list: String = items.iter().take(40).map(|(s, n)| format!("<li>{} <span class=\"k\">{}</span></li>", esc(n), esc(Path::new(s).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default().as_str()))).collect();
    let body = if items.is_empty() {
        r#"<h1>Bring your stuff</h1><p class="sub">Notes and memory from plain files: markdown, text or JSON exports. Say <b>bring my stuff from</b> and a file or folder, or paste below. Nothing is read until you say where, and nothing is kept until you say yes.</p>
<textarea id="p" placeholder="Paste notes, one per line..."></textarea><div class="row"><button class="btn" onclick="var t=document.getElementById('p').value.trim();if(t)ask('Bring my stuff:\n'+t.slice(0,1800))">Preview</button></div>"#.to_string()
    } else {
        format!(r#"<h1>Bring your stuff</h1><p class="sub">Found <b>{}</b> in {}. Here is what would be kept; nothing is written until you say yes.</p><div class="card"><ul class="notes">{list}</ul>{}</div>
<p class="k">The first {MAX_FACTS} go in your fact book, so every Brainstem knows them; all are kept as notes on this computer.</p>
<div class="row"><button class="btn go" onclick="ask('Bring my stuff: yes')">Yes, keep these</button><button class="btn ghost" onclick="ask('Bring my stuff: no')">No thanks</button></div>"#,
            plural(items.len(), "note"), plural(files, "file"), if items.len() > 40 { format!("<p class=\"k\">…and {} more.</p>", items.len() - 40) } else { String::new() })
    };
    page("Bring your stuff", &body, "")
}

// ---- The steps, as chat lines ----

/// The words before the mark, and the page after it: what `answer` gives back.
pub fn split(said: &str) -> (String, Option<String>) {
    match said.split_once(crate::ui_page::MARK) { Some((w, p)) => (w.trim().to_string(), Some(p.to_string())), None => (said.to_string(), None) }
}
fn with_page(words: &str, html: String) -> String { format!("{words}\n{}{html}", crate::ui_page::MARK) }

fn find_pack(home: &Path, id: &str) -> Option<Pack> {
    let all = packs(home);
    let id = id.trim().split([' ', '(']).next().unwrap_or("").trim();
    all.iter().find(|p| p.id == id).or_else(|| all.iter().find(|p| p.name.eq_ignore_ascii_case(id))).cloned()
}
fn tagged(rest: &str) -> (Option<&'static str>, Option<&'static str>) {
    let inner = rest.split_once('(').and_then(|x| x.1.split_once(')')).map(|x| x.0).unwrap_or("");
    let mut it = inner.split(',').map(str::trim);
    let (h, f) = (it.next().unwrap_or(""), it.next().unwrap_or(""));
    (HELPS.iter().find(|x| x.0 == h).map(|x| x.0), FROMS.iter().find(|x| x.0 == f).map(|x| x.0))
}

fn rest_after<'a>(text: &'a str, lower: &str, prefix: &str) -> Option<&'a str> { lower.starts_with(prefix).then(|| text[prefix.len()..].trim_start_matches([':', ' ']).trim()) }

/// The welcome, once, on the very first launch of a new install. True when it was queued now.
pub fn first_launch(home: &Path) -> bool {
    let marker = dir(home).join("welcomed");
    if marker.exists() || home.join("chats").read_dir().map(|mut d| d.next().is_some()).unwrap_or(false) { return false; }
    let _ = std::fs::create_dir_all(dir(home));
    crate::kept::automatic_history(home);
    let _ = std::fs::write(&marker, now_ms().to_string());
    log(home, "welcome.shown", json!({"how": "first launch"}));
    let file = dir(home).join("pages").join("welcome.html");
    let _ = std::fs::create_dir_all(file.parent().unwrap());
    std::fs::write(&file, welcome_page(home)).is_ok() && crate::ui_page::show_later(home, &file).is_ok()
}

/// The opening shows in its place (opening.rs): the welcome is there when asked for (`welcome`), and not by itself.
pub fn opening_instead(home: &Path) {
    let marker = dir(home).join("welcomed");
    if marker.exists() { return; }
    let _ = std::fs::create_dir_all(dir(home));
    crate::kept::automatic_history(home);
    let _ = std::fs::write(&marker, now_ms().to_string());
    log(home, "opening.shown", json!({"how": "first launch"}));
}

/// A chat line that is an onboarding step, answered here with no mind. None: not one of ours.
pub fn answer(home: &Path, text: &str) -> Option<String> {
    let t = text.trim();
    let lower = t.to_lowercase();
    let first = lower.lines().next().unwrap_or("").trim_end_matches(['.', '!']).to_string();
    let voice = crate::voice::is_on(home);

    if matches!(lower.as_str(), "resume saved chat" | "pick up where i left off") {
        return Some(match recovery_page(home) {
            Some(page) => with_page("Here's where you left off.", page),
            None => with_page("Let's find the chat you want to continue.", welcome_page(home)),
        });
    }
    if first == "show my ais" { return Some(connections(home)); }
    if first == "disconnect my ai" && lower == first {
        if crate::settings::set(home, "relay", None).is_err() { return Some("I couldn't disconnect.".into()); }
        let _ = std::fs::remove_file(dir(home).join("relay-context.json"));
        let _ = std::fs::remove_file(dir(home).join("retry.json"));
        return Some("Disconnected. Your saved chats are still here.".into());
    }
    if let Some(choice) = lower.strip_prefix("connect assistant: ") {
        return Some(connect(home, choice, false));
    }
    if let Some(choice) = lower.strip_prefix("retry question: ") {
        return Some(connect(home, choice, true));
    }
    if let Some(choice) = lower.strip_prefix("local chats: ") {
        return Some(history_choice(home, choice));
    }

    if ["welcome", "pick a starter pack", "show me the welcome", "start over"].contains(&first.as_str()) {
        if !events(home).iter().any(|e| e["event"] == "welcome.shown") { log(home, "welcome.shown", json!({"how": "asked"})); }
        set(home, "asking", json!(false));
        if first == "pick a starter pack" || first == "start over" {
            return Some(with_page("Here are the starter packs.", starter_page(home)));
        }
        return Some(with_page("Welcome to OpenRappter.", welcome_page(home)));
    }
    if first == "just ask me" {
        set(home, "asking", json!(true));
        log(home, "picker.ask_me", json!({}));
        return Some(ASK_LINE.to_string());
    }
    if let Some(rest) = rest_after(t, &first, "pack picker") {
        let (head, sample) = rest.split_once('\n').map(|(a, b)| (a, Some(b))).unwrap_or((rest, None));
        let kv = |k: &str| head.split_whitespace().find_map(|w| w.strip_prefix(&format!("{k}="))).filter(|v| !v.is_empty()).map(str::to_string);
        let (help, from) = (kv("help").and_then(|h| HELPS.iter().find(|x| x.0 == h).map(|x| x.0)), kv("from").and_then(|h| FROMS.iter().find(|x| x.0 == h).map(|x| x.0)));
        let name = kv("file").filter(|f| !f.contains(['/', '\\'])).unwrap_or_else(|| "pasted.txt".into());
        if let Some(s) = sample.filter(|s| !s.trim().is_empty()) { keep_sample(home, &name, s); }
        return Some(recommend_reply(home, help, from, "taps"));
    }
    if state(home)["asking"] == true {
        set(home, "asking", json!(false));
        let (help, from) = parse_ask(t);
        if help.is_some() || from.is_some() { return Some(recommend_reply(home, help, from, "asked")); }
    }
    if let Some(rest) = rest_after(t, &first, "watch pack first") {
        let pack = find_pack(home, rest)?;
        let (name, text) = pack.sample.as_ref().map(|s| (s.name.clone(), s.text.clone())).unwrap_or_else(|| ("a sample".into(), pack.first_task.clone()));
        let r = run(&pack, &name, &text);
        log(home, "preview.watched", json!({"pack": pack.id, "catches": r.catches.len()}));
        return Some(with_page(&format!("Here's {} on a sample task. Nothing is hatched until you say so.", pack.name), run_page(&pack, &r, PREVIEW_SECS, true, voice, None)));
    }
    if let Some(rest) = rest_after(t, &first, "hatch my pack").or_else(|| rest_after(t, &first, "add another pack").filter(|r| !r.is_empty())).or_else(|| rest_after(t, &first, "add pack")) {
        let adding = !first.starts_with("hatch");
        let Some(pack) = find_pack(home, rest) else { return Some(with_page("Which one? Here are the packs.", packs_page(home, "Pick a pack", "Hatch my pack"))) };
        let (help, from) = tagged(rest);
        if help.is_some() || from.is_some() { log(home, "picked", json!({"help": help, "from": from, "pack": pack.id, "how": "taps"})); }
        bring_back(home, &pack.id);
        let made = hatch_files(home, &pack);
        log(home, if adding { "added" } else { "hatched" }, json!({"pack": pack.id, "brainstems": made.len(), "with": hatched(home)}));
        let mine = sample_of(home);
        let (name, text, theirs) = match &mine { Some((n, t)) => (n.clone(), t.clone(), true), None => pack.sample.as_ref().map(|s| (s.name.clone(), s.text.clone(), false)).unwrap_or_else(|| ("a sample".into(), pack.first_task.clone(), false)) };
        let r = run(&pack, &name, &text);
        for (s, (g, _)) in r.steps.iter().zip(made.iter().cycle()) {
            let g = made.iter().find(|(_, n)| *n == s.who).map(|x| x.0.as_str()).unwrap_or(g);
            feed(home, Some(g), "chat", &s.did);
        }
        let first_wow = !events(home).iter().any(|e| e["event"] == "wow");
        log(home, "first_task.ran", json!({"pack": pack.id, "on": if theirs { "theirs" } else { "sample" }, "catches": r.catches.len()}));
        if first_wow { log(home, "wow", json!({"pack": pack.id, "catches": r.catches.len(), "on": if theirs { "theirs" } else { "sample" }, "reveal_secs": REVEAL_SECS})); }
        let ttw = if first_wow { time_to_wow(home) } else { None };
        if let Some(s) = ttw { set(home, "time_to_wow_secs", json!(s)); }
        let words = format!("{} {}. First task on {}: {}", pack.name, if adding { "joined your pack" } else { "hatched" }, name,
            if r.catches.is_empty() { "nothing to fix.".to_string() } else { format!("the {} caught it: {}.", pack.checker_name(), r.catches[0].what) });
        return Some(with_page(&words, run_page(&pack, &r, REVEAL_SECS, false, voice, ttw)));
    }
    if first == "add another pack" { return Some(with_page("Packs combine. Pick one to add.", packs_page(home, "Add another pack", "Add another pack"))); }
    if first == "swap pack" { return Some(with_page("Pick the pack to swap to. The one you have now is put away, not deleted.", packs_page(home, "Swap pack", "Swap pack"))); }
    if let Some(rest) = rest_after(t, &first, "swap pack") {
        let pack = find_pack(home, rest)?;
        // Swapping back to a pack that was put away together with others brings the whole combined pack back.
        let mut st = state(home);
        let mut group: Vec<String> = st["put_away_with"][&pack.id].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
        if !group.contains(&pack.id) { group.insert(0, pack.id.clone()); }
        let from: Vec<String> = hatched(home).into_iter().filter(|h| !group.contains(h)).collect();
        for h in &from { put_away(home, h); feed(home, None, "sleep", &format!("{h} put away")); }
        let mut away = st["put_away_with"].as_object().cloned().unwrap_or_default();
        for g in &group { away.remove(g); }
        for h in &from { away.insert(h.clone(), json!(from)); }
        st["put_away_with"] = json!(away);
        save_state(home, &st);
        for g in &group {
            bring_back(home, g);
            if let Some(p) = if *g == pack.id { Some(pack.clone()) } else { find_pack(home, g) } { hatch_files(home, &p); }
        }
        log(home, "swapped", json!({"from": from, "to": pack.id, "with": group}));
        return Some(format!("Swapped to {}. {} put away; say \"swap pack: {}\" to bring it back as it was.", pack.name, if from.is_empty() { "Nothing was".to_string() } else { from.join(", ") }, from.first().map(String::as_str).unwrap_or(&pack.id)));
    }
    if first == "bring my stuff" { return Some(with_page("Bring notes and memory from plain files. Nothing is kept until you say yes.", import_page(&[], 0))); }
    if let Some(rest) = rest_after(t, &first, "bring my stuff") {
        let r = rest.trim_start_matches("from").trim();
        if r.eq_ignore_ascii_case("yes") {
            let pending: Vec<(String, String)> = std::fs::read_to_string(dir(home).join("pending.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
            if pending.is_empty() { return Some("There's nothing waiting to be kept. Say \"bring my stuff from\" and a file or folder first.".into()); }
            let (facts, notes) = import_keep(home, &pending);
            let _ = std::fs::remove_file(dir(home).join("pending.json"));
            log(home, "imported", json!({"notes": notes, "facts": facts}));
            return Some(format!("Kept {}; {} in your fact book so every Brainstem knows them.", plural(notes, "note"), facts));
        }
        if r.eq_ignore_ascii_case("no") { let _ = std::fs::remove_file(dir(home).join("pending.json")); log(home, "import.declined", json!({})); return Some("Nothing was kept.".into()); }
        let (items, files) = if let Some((_, pasted)) = rest.split_once('\n') {
            (notes_from("pasted.txt", pasted).into_iter().map(|n| ("pasted".to_string(), n)).collect::<Vec<_>>(), 1)
        } else {
            let paths: Vec<PathBuf> = r.split(',').map(|p| p.trim().trim_matches(['"', '\''])).filter(|p| !p.is_empty()).map(|p| match p.strip_prefix("~/") { Some(x) => crate::needs::home().join(x), None => PathBuf::from(p) }).collect();
            (import_preview(&paths), import_files(&paths).len())
        };
        let _ = std::fs::create_dir_all(dir(home));
        let _ = std::fs::write(dir(home).join("pending.json"), serde_json::to_string(&items).unwrap_or_default());
        log(home, "import.previewed", json!({"notes": items.len(), "files": files}));
        if items.is_empty() { return Some("I found no notes there. I read markdown, text and JSON exports.".into()); }
        return Some(with_page(&format!("Found {} in {}. Nothing is kept until you say yes.", plural(items.len(), "note"), plural(files, "file")), import_page(&items, files)));
    }
    None
}

fn recommend_reply(home: &Path, help: Option<&'static str>, from: Option<&'static str>, how: &str) -> String {
    let sample = sample_of(home);
    let all = packs(home);
    let Some(rec) = recommend(&all, help, from, sample.as_ref().map(|s| s.1.as_str())) else { return "I have no packs to offer yet.".into() };
    log(home, "picked", json!({"help": help, "from": from, "how": how}));
    log(home, "recommended", json!({"pack": rec.pack.id, "also": rec.also.as_ref().map(|a| a.id.clone())}));
    let words = format!("I'd start with {}. {}{}", rec.pack.name, rec.why, rec.also.as_ref().map(|a| format!(" Also good: {}.", a.name)).unwrap_or_default());
    with_page(&words, rec_page(&rec, help, from, sample.as_ref().map(|s| s.0.as_str())))
}

/// A file's text, or for a folder the text of its readable files (names first), up to 256 KB in all.
fn read_file_or_folder(p: &Path) -> std::io::Result<String> {
    if !p.is_dir() { return std::fs::read_to_string(p); }
    let mut files = vec![];
    let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d)?.flatten() {
            let q = e.path();
            if e.file_name().to_string_lossy().starts_with('.') { continue; }
            if q.is_dir() { stack.push(q); } else { files.push(q); }
        }
    }
    files.sort();
    let mut out = String::new();
    for f in &files {
        if out.len() > 256 * 1024 { break; }
        if let Ok(t) = std::fs::read_to_string(f) {
            out.push_str(&format!("--- {}\n{t}\n", f.strip_prefix(p).unwrap_or(f).display()));
        }
    }
    Ok(out)
}

/// `openrappter --welcome [step...]`: the same steps from the command line. Pages are written to
/// `<home>/onboarding/pages/` and their paths printed.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--welcome")?;
    let rest: Vec<&str> = args[i + 1..].iter().map(String::as_str).collect();
    let file_arg = rest.iter().position(|a| *a == "--file").and_then(|k| rest.get(k + 1)).map(PathBuf::from);
    let words: Vec<&str> = rest.iter().copied().take_while(|a| *a != "--file").filter(|a| *a != "--json").collect();
    let line = match words.as_slice() {
        [] => "welcome".to_string(),
        ["history", action @ ("keep" | "skip"), id, selection @ ..] => format!("local chats: {action} {id} {}", selection.join(" ")),
        ["stats"] => {
            let ev = events(home);
            let runs: Vec<&Value> = ev.iter().filter(|e| e["event"] == "pack.run").collect();
            let mut used: Vec<String> = vec![];
            for e in &runs { if let Some(p) = e["pack"].as_str() { if !used.iter().any(|u| u == p) { used.push(p.into()); } } }
            let waiting = crate::inbox::waiting(home).len();
            let w = crate::record::wins(home, 7.0);
            if crate::tell::json_wanted(args) {
                println!("{}", json!({"time_to_wow_secs": time_to_wow(home), "hatched": hatched(home), "events": ev.len(), "log": log_path(home),
                    "pack_runs": runs.len(), "packs_used": used, "inbox": waiting,
                    "week": {"plans": w.plans, "drafts": w.drafts, "approved": w.approved, "tasks_done": w.tasks_done}}));
                return Some(0);
            }
            let mut t = crate::tell::Tell { lines: crate::record::wins_line(&w).into_iter().collect(), ..Default::default() }.line(&format!("Pack runs: {}{}", runs.len(), if used.is_empty() { ".".to_string() } else { format!(" ({}).", used.join(", ")) }));
            let h = hatched(home);
            if !h.is_empty() { t = t.line(&format!("Packs hatched here: {}.", h.join(", "))); }
            t = t.line(&match time_to_wow(home).or_else(|| pack_wow(home)) { Some(s) => format!("Time to first wow: {s:.1} seconds."), None => "No first wow yet.".into() });
            t = t.line(&format!("Waiting in your inbox: {waiting}."));
            t.saved(&log_path(home)).next(if waiting > 0 { "openrappter inbox" } else if runs.is_empty() { "pack list" } else { "openrappter --record" }).print(false);
            return Some(0);
        }
        ["pick", h, f] => format!("pack picker: help={h} from={f}"),
        ["ask", line @ ..] => { set(home, "asking", json!(true)); line.join(" ") }
        ["watch", id] => format!("watch pack first: {id}"),
        ["hatch", id] => format!("hatch my pack: {id}"),
        ["add", id] => format!("add another pack: {id}"),
        ["swap", id] => format!("swap pack: {id}"),
        ["import", "yes"] => "bring my stuff: yes".into(),
        ["import", "no"] => "bring my stuff: no".into(),
        ["import", paths @ ..] => format!("bring my stuff from {}", paths.join(", ")),
        _ => { eprintln!("openrappter --welcome [pick <help> <from> [--file F] | ask <words> | watch <pack> | hatch <pack> | add <pack> | swap <pack> | import <path>... | import yes|no | stats]"); return Some(2); }
    };
    let line = match (&file_arg, words.first()) {
        (Some(f), Some(&"pick")) => match read_file_or_folder(f) {
            Ok(t) => format!("{line} file={}\n{t}", f.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()),
            Err(_) => { eprintln!("I couldn't read {}. Point --file at a text file or a folder.", f.display()); return Some(1); }
        },
        _ => line,
    };
    if words.is_empty() && !events(home).iter().any(|e| e["event"] == "welcome.shown") { log(home, "welcome.shown", json!({"how": "command line"})); }
    let said = match answer(home, &line) {
        Some(s) => s,
        // A known step with words it can't place (a pack name it doesn't have, or a wish): say so and show the packs.
        None if matches!(words.first(), Some(&"ask" | &"watch" | &"swap")) => {
            let what = words[1..].join(" ");
            let Some(list) = answer(home, "pick a starter pack") else { eprintln!("I have no packs to offer yet."); return Some(1) };
            let (w, p) = split(&list);
            let head = if what.is_empty() { "Say which pack.".to_string() }
                else if words[0] == "ask" { format!("I can't answer \"{what}\" here without a mind, but a starter pack may do it.") }
                else { format!("I don't have a pack called \"{what}\" yet.") };
            format!("{head} {w}{}",
                p.map(|h| format!("\n{}{h}", crate::ui_page::MARK)).unwrap_or_default())
        }
        None => { eprintln!("That isn't a step I know."); return Some(2) }
    };
    let (w, p) = split(&said);
    println!("{w}");
    if let Some(html) = p {
        let name = words.first().copied().unwrap_or("welcome");
        let out = dir(home).join("pages").join(format!("{}-{}.html", events(home).len(), name));
        let _ = std::fs::create_dir_all(out.parent().unwrap());
        if crate::kept::write_private(&out, html.as_bytes()).is_ok() { println!("Saved to: {}", crate::tell::short_path(&out)); }
    }
    if matches!(words.first(), Some(&"ask" | &"watch" | &"swap")) && w.contains("Here are the starter packs") { println!("Next: openrappter --welcome pick <what you want help with> <where your stuff is>, or pack list"); }
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weekdays_are_right() {
        assert_eq!(WEEKDAYS[weekday(2026, 12, 18)], "friday");
        assert_eq!(WEEKDAYS[weekday(2026, 3, 3)], "tuesday");
        assert_eq!(WEEKDAYS[weekday(2000, 2, 29)], "tuesday");
    }

    #[test]
    fn guids_are_stable_and_shaped() {
        let g = guid("code-crew/Reader");
        assert_eq!(g, guid("code-crew/Reader"));
        assert_ne!(g, guid("code-crew/Checker"));
        assert_eq!(g.len(), 36);
        assert!(crate::synapse::parse_card(&json!({"name": g}).to_string()).is_ok());
    }
}
