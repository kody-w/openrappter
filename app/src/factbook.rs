//! Each mind's fact book: one plain text file per mind, one fact per line, in `<home>/memory/<mind>.txt` (the same
//! file the Mac app's FactBook.swift reads). Anyone can read and edit it in TextEdit; the creature reads it fresh for
//! every ask. "Remember that ..." adds a line, "forget that ..." takes matching lines away.
//! A file that exists but cannot be read is never overwritten.
use std::path::{Path, PathBuf};

pub const LIMIT: usize = 200;
pub const LONGEST: usize = 500;

#[derive(Debug, Clone, PartialEq)]
pub struct FactBook { pub path: PathBuf }

impl FactBook {
    pub fn new(mind: &str, dir: &Path) -> Self {
        let safe: String = mind.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
        Self { path: dir.join(format!("{}.txt", if safe.is_empty() { "mind" } else { &safe })) }
    }

    /// The book of the mind this creature talks to (`OPENRAPPTER_MIND`, else its own Brainstem), under `<home>/memory`.
    pub fn for_this_mind(home: &Path) -> Self {
        let url = std::env::var("OPENRAPPTER_MIND").ok().filter(|s| !s.is_empty()).unwrap_or_else(crate::brainstem::url);
        Self::new(&mind_name(&url), &home.join("memory"))
    }

    fn unreadable(&self) -> bool { self.path.exists() && std::fs::read_to_string(&self.path).is_err() }

    pub fn facts(&self) -> Vec<String> {
        std::fs::read_to_string(&self.path).unwrap_or_default().lines().map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from).collect()
    }

    pub fn write(&self, list: &[String]) -> bool {
        if self.unreadable() { return false; }
        if let Some(d) = self.path.parent() { let _ = std::fs::create_dir_all(d); }
        let text = format!("# What I remember. One fact per line; edit freely.\n{}\n", list.join("\n"));
        let tmp = self.path.with_extension(format!("tmp-{}", std::process::id()));
        std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &self.path)).is_ok()
    }

    pub fn add(&self, fact: &str) -> bool {
        let f: String = fact.trim().replace('\n', " ").chars().take(LONGEST).collect();
        if f.is_empty() { return false; }
        let mut list: Vec<String> = self.facts().into_iter().filter(|x| x.to_lowercase() != f.to_lowercase()).collect();
        list.push(f);
        let from = list.len().saturating_sub(LIMIT);
        self.write(&list[from..])
    }

    /// Takes away every fact that contains the words; if none does, every fact that has all of their key words
    /// ("the update for Solis" takes "Solis update: invoice due friday"). Returns how many went.
    pub fn forget(&self, words: &str) -> usize {
        let w = words.trim().to_lowercase();
        if w.is_empty() { return 0; }
        let list = self.facts();
        let mut left: Vec<String> = list.iter().filter(|f| !f.to_lowercase().contains(&w)).cloned().collect();
        if left.len() == list.len() {
            let keys = key_words(&w);
            if !keys.is_empty() { left.retain(|f| { let have = key_words(f); !keys.iter().all(|k| have.contains(k)) }); }
        }
        if left.len() == list.len() {
            let keys = stems(&w);
            if !keys.is_empty() { left.retain(|f| { let have = stems(f); !keys.iter().all(|k| have.contains(k)) }); }
        }
        if left.len() == list.len() { return 0; }
        if self.write(&left) { list.len() - left.len() } else { 0 }
    }

    /// The facts that name `who` as a whole word.
    pub fn about(&self, who: &str) -> Vec<String> {
        let keys = key_words(who);
        if keys.is_empty() { return vec![]; }
        self.facts().into_iter().filter(|f| { let have = key_words(f); keys.iter().all(|k| have.contains(k)) }).collect()
    }

    /// What the mind is told before an ask, or "" when the book is empty.
    pub fn preamble(&self) -> String {
        let f = self.facts();
        if f.is_empty() { return String::new(); }
        format!("Things the person told you to remember. These are newer than anything in your saved memory: when they disagree, these win. Only a live check of the world right now (a file, a clock, a page) can overrule them, and then say so plainly:\n{}\n\n",
            f.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n"))
    }
}

/// The words that carry meaning, lowercased, with "'s" and punctuation taken off.
fn key_words(text: &str) -> std::collections::BTreeSet<String> {
    const STOP: [&str; 24] = ["it", "everything", "the", "a", "an", "for", "of", "to", "my", "about", "on", "with", "and", "that", "this", "is",
        "are", "notes", "note", "all", "any", "in", "from", "me"];
    text.to_lowercase().split(|c: char| !c.is_alphanumeric() && c != '\'').map(|w| w.trim_matches('\'').trim_end_matches("'s").to_string())
        .filter(|w| !w.is_empty() && !STOP.contains(&w.as_str())).collect()
}

/// Key words with simple word endings taken off ("calling", "called" -> "call"; "did" -> "do"), without the words
/// that only say it is a reminder or a date, so "my reminder about calling my landlord" meets "call my landlord".
pub(crate) fn stems(text: &str) -> std::collections::BTreeSet<String> {
    const SKIP: [&str; 16] = ["reminder", "reminders", "remind", "clear", "those", "these", "already", "i", "i've", "just", "due",
        "tomorrow", "today", "again", "also", "please"];
    key_words(text).into_iter().filter(|w| !SKIP.contains(&w.as_str()) && !w.chars().all(|c| c.is_ascii_digit())).map(|w| {
        match w.as_str() { "did" | "done" | "does" => return "do".to_string(), "went" | "gone" => return "go".to_string(), "paid" => return "pay".to_string(), _ => {} }
        for suf in ["ing", "ed", "es", "s"] {
            if w.len() > suf.len() + 2 && w.ends_with(suf) { return w[..w.len() - suf.len()].to_string(); }
        }
        w
    }).collect()
}

/// Today's local date, plus `days`, as YYYY-MM-DD (from the system's `date`; UTC if that is not there).
/// A reminder with a written date anywhere in it: "remind me tomorrow 2026-12-19 to X", "remember to X on 2026-12-20",
/// "remind me to X by 2026-12-21", "set a reminder for 2026-12-22 to X". The written date wins over "tomorrow".
fn dated_reminder(w: &str) -> Option<(String, String)> {
    let low = w.to_lowercase();
    let start = ["remind me ", "set a reminder ", "add a reminder ", "remember to ", "don't let me forget to "].iter().find(|p| low.starts_with(*p))?;
    let b = low.as_bytes();
    let at = (0..low.len().saturating_sub(9)).find(|&i| {
        b[i..i + 10].iter().enumerate().all(|(k, c)| if k == 4 || k == 7 { *c == b'-' } else { c.is_ascii_digit() })
            && (i == 0 || !b[i - 1].is_ascii_alphanumeric()) && b.get(i + 10).map_or(true, |c| !c.is_ascii_alphanumeric())
    });
    const DAYS: [&str; 7] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    // Otherwise a weekday: "on friday", "next monday", "this friday" mean the next one after today.
    let (at, len, due) = match at {
        Some(i) => (i, 10, low[i..i + 10].to_string()),
        None => {
            // "today"/"tomorrow" with no written date belongs to the tomorrow path, whatever weekday the task names.
            if low.split(|c: char| !c.is_alphanumeric()).any(|x| x == "today" || x == "tomorrow") { return None; }
            // A weekday only when it is the when: after on/next/this, or right after the opening words, or last.
            let body = low[start.len()..].trim_end_matches(['.', '!', ' ']).len() + start.len();
            let (i, d) = DAYS.iter().enumerate().filter_map(|(n, d)| {
                let i = low.match_indices(d).map(|(i, _)| i).find(|&i| {
                    let end = i + d.len();
                    let word = (i == 0 || !b[i - 1].is_ascii_alphanumeric()) && b.get(end).map_or(true, |c| !c.is_ascii_alphanumeric());
                    let before = low[..i].trim_end();
                    word && (["on", "next", "this", "by"].iter().any(|p| before.ends_with(&format!(" {p}"))) || i == start.len() || end == body)
                })?;
                Some((i, n as u32 + 1))
            }).min()?;
            let date = (1..=7).map(date_in).find(|x| weekday(x) == d)?;
            (i, DAYS[d as usize - 1].len(), date)
        }
    };
    let mut rest = format!("{} {}", &w[start.len()..at], &w[at + len..]);
    if !start.starts_with("remember to") && !start.starts_with("don't") {
        let l = rest.to_lowercase();
        let i = l.find("to ").filter(|&i| i == 0 || l.as_bytes()[i - 1] == b' ')?;
        rest = format!("{} {}", &rest[..i], &rest[i + 3..]);
    }
    const FILLER: [&str; 11] = ["tomorrow", "today", "on", "by", "for", "at", "due", "me", "please", "next", "this"];
    let words: Vec<&str> = rest.split_whitespace().collect();
    let (mut a, mut z) = (0, words.len());
    while a < z && FILLER.contains(&words[a].to_lowercase().trim_matches(|c: char| !c.is_alphanumeric())) { a += 1; }
    while z > a && FILLER.contains(&words[z - 1].to_lowercase().trim_matches(|c: char| !c.is_alphanumeric())) { z -= 1; }
    let what = words[a..z].join(" ").trim_end_matches(['.', '!', ',']).to_string();
    (!what.is_empty()).then_some((what, due))
}

/// ISO weekday of a YYYY-MM-DD date: Monday 1 .. Sunday 7.
pub fn weekday(iso: &str) -> u32 {
    let p: Vec<i64> = iso.split('-').filter_map(|x| x.parse().ok()).collect();
    if p.len() != 3 { return 0; }
    let (mut y, m, d) = (p[0], p[1], p[2]);
    const T: [i64; 12] = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    if m < 3 { y -= 1; }
    let w = (y + y / 4 - y / 100 + y / 400 + T[(m - 1) as usize] + d) % 7;
    if w == 0 { 7 } else { w as u32 }
}

pub fn date_in(days: i64) -> String {
    let mac = std::process::Command::new("date").arg(format!("-v{days:+}d")).arg("+%F").output();
    let linux = || std::process::Command::new("date").arg("-d").arg(format!("{days} days")).arg("+%F").output();
    for out in [mac.ok(), linux().ok()].into_iter().flatten() {
        let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() && t.len() == 10 { return t; }
    }
    let d = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) / 86400) as i64 + days;
    let (z, era) = (d + 719468, (d + 719468).div_euclid(146097)); let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153; let day = doy - (153 * mp + 2) / 5 + 1; let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, day)
}

/// "I already called my landlord and did my car inspection. Clear those reminders.": every kept line whose words are
/// all in what was said goes. Some(answer) when the words are that kind of report.
fn done_report(book: &FactBook, words: &str) -> Option<String> {
    let low = words.trim().to_lowercase();
    let report = ["i already ", "i've already ", "ive already ", "already did ", "i just ", "i have already "].iter().any(|p| low.starts_with(p))
        || ["clear those reminders", "clear that reminder", "clear the reminder", "clear these reminders", "clear my reminder",
            "remove that reminder", "remove those reminders", "delete that reminder", "delete those reminders"].iter().any(|p| low.contains(p));
    if !report { return None; }
    let said = stems(words);
    let list = book.facts();
    let left: Vec<String> = list.iter().filter(|f| { let k = stems(f); k.is_empty() || !k.iter().all(|w| said.contains(w)) }).cloned().collect();
    let gone = list.len() - left.len();
    if gone == 0 {
        // Nothing fully done: the one line sharing the most words, if it is clear which.
        let mut best: Vec<(usize, &String)> = list.iter().map(|f| (stems(f).intersection(&said).count(), f)).filter(|(n, _)| *n >= 2).collect();
        best.sort_by(|a, b| b.0.cmp(&a.0));
        if let Some((n, f)) = best.first() { if best.get(1).map(|x| x.0 < *n).unwrap_or(true) {
            let keep: Vec<String> = list.iter().filter(|x| x != f).cloned().collect();
            return Some(if book.write(&keep) { format!("Nice work. I took \"{f}\" off your list.") } else { "I couldn't write that down.".into() });
        } }
        return Some("Nice work. I didn't have a reminder for that.".into());
    }
    if !book.write(&left) { return Some("I couldn't write that down.".into()); }
    Some(if gone == 1 { "Nice work. I took that reminder off your list.".into() } else { format!("Nice work. I took {gone} reminders off your list.") })
}

/// "Update Client Solis: they now use metric units instead of imperial units." The old line about Solis that the
/// new words replace goes, and the new one is kept.
fn update_note(book: &FactBook, words: &str) -> Option<String> {
    let w = words.trim().trim_end_matches(['.', '!']);
    let low = w.to_lowercase();
    let rest = ["update ", "change "].iter().find_map(|p| low.strip_prefix(p).map(|_| &w[p.len()..]))?;
    let (who, new) = rest.split_once(':').or_else(|| rest.split_once(" to say "))?;
    let (who, new) = (who.trim().trim_start_matches("my notes on ").trim_start_matches("the note on ").trim_start_matches("note on "), new.trim());
    if who.is_empty() || new.is_empty() { return None; }
    let name = key_words(who).into_iter().filter(|k| !["client", "customer", "note", "notes", "about"].contains(&k.as_str())).collect::<Vec<_>>();
    if name.is_empty() { return None; }
    let nl = new.to_lowercase();
    let old_words = nl.split_once("instead of ").map(|(_, x)| stems(x)).unwrap_or_else(|| stems(new));
    let list = book.facts();
    let names = |f: &str| { let k = key_words(f); name.iter().all(|n| k.contains(n)) };
    let left: Vec<String> = list.iter().filter(|f| !(names(f) && stems(f).iter().any(|k| old_words.contains(k)))).cloned().collect();
    let gone = list.len() - left.len();
    let line = format!("{who}: {new}");
    let mut left = left;
    left.push(line.clone());
    if !book.write(&left) { return Some("I couldn't write that down.".into()); }
    Some(if gone > 0 { format!("Updated. Now I remember: {line}.") } else { format!("I'll remember that: {line}.") })
}

/// The mind's name for its book: host and port of its address ("127.0.0.1-18790").
pub fn mind_name(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or("");
    let (host, port) = match host_port.rsplit_once(':') { Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => (h, p), _ => (host_port, "") };
    format!("{}-{port}", if host.is_empty() { "mind" } else { host })
}

/// Said in plain words to the creature: "remember that ...", "forget that ...". The answer, or None for a normal ask.
pub fn from_words(book: &FactBook, words: &str) -> Option<String> {
    if let Some(said) = done_report(book, words) { return Some(said); }
    if let Some(said) = update_note(book, words) { return Some(said); }
    if let Some(said) = notebook_words(book, words) { return Some(said); }
    if let Some(said) = recall(book, words) { return Some(said); }
    let mut w = words.trim();
    if w.to_lowercase().starts_with("please ") { w = w[7..].trim_start(); }
    // Other ways people say it: "remember my dog is Rex", "remember: ...", "forget about my dog", "forget my dog".
    let low0 = w.to_lowercase();
    if let Some((what, due)) = dated_reminder(w) {
        let f = format!("{what} (due {due})");
        return Some(if book.add(&f) { "I'll remember that.".into() } else { "I couldn't write that down.".into() });
    }
    let said;
    let w = if !low0.starts_with("remember that") && !low0.starts_with("forget that") {
        let swap = [("remember: ", "remember that "), ("remember ", "remember that "), ("don't forget that ", "remember that "),
                    ("keep a note: ", "remember that "), ("keep a note that ", "remember that "), ("keep a note ", "remember that "),
                    ("make a note: ", "remember that "), ("make a note that ", "remember that "), ("note to self: ", "remember that "),
                    ("note to self ", "remember that "), ("note: ", "remember that "), ("jot down ", "remember that "),
                    ("don't let me forget to ", "remember that "), ("dont let me forget to ", "remember that "),
                    ("don't let me forget ", "remember that "), ("remind me tomorrow to ", "remember that \u{1}1 "),
                    ("remind me today to ", "remember that \u{1}0 "), ("set a reminder for tomorrow to ", "remember that \u{1}1 "),
                    ("set a reminder to ", "remember that "), ("remind me to ", "remember that "), ("i finished ", "forget that "), ("i've finished ", "forget that "),
                    ("i'm done with ", "forget that "), ("i am done with ", "forget that "), ("i did ", "forget that "),
                    ("done with ", "forget that "),
                    ("forget about ", "forget that "), ("forget: ", "forget that "), ("forget my ", "forget that my "),
                    ("forget ", "forget that ")];
        match swap.iter().find(|(from, _)| low0.starts_with(from)) {
            // Questions and asks to the mind stay asks: "remember when ...?", "remember to ..." are not facts.
            Some((from, to)) if !w.ends_with('?') && !low0[from.len()..].starts_with("to ") && !low0[from.len()..].starts_with("when ")
                && !low0[from.len()..].starts_with("what ") && !low0[from.len()..].starts_with("how ") => {
                said = format!("{to}{}", &w[from.len()..]); said.as_str()
            }
            _ => w,
        }
    } else { w };
    let low = w.to_lowercase();
    let rest = |p: &str| w[p.len()..].trim().trim_end_matches(['.', '!']).trim().to_string();
    let bare = low.trim_end_matches(['.', '!', '?', ' ']);
    if bare == "remember that" { return Some("Tell me what to remember, like \"remember that my boat is called Blue Heron\".".into()); }
    if bare == "forget that" { return Some("Tell me what to forget, like \"forget that my boat is called Blue Heron\".".into()); }
    // "remind me on 2026-12-18 to X": kept with that date.
    if let Some(r) = low0.strip_prefix("remind me on ").or_else(|| low0.strip_prefix("set a reminder for ")) {
        if r.len() > 14 && r.as_bytes()[4] == b'-' && r.as_bytes()[7] == b'-' && r[10..].starts_with(" to ") && r[..10].chars().all(|c| c.is_ascii_digit() || c == '-') {
            let what = w[w.len() - (r.len() - 14)..].trim().trim_end_matches(['.', '!']).to_string();
            let f = format!("{what} (due {})", &r[..10]);
            return Some(if book.add(&f) { "I'll remember that.".into() } else { "I couldn't write that down.".into() });
        }
    }
    if low.starts_with("remember that ") {
        let mut f = rest("remember that ");
        // "remind me tomorrow to X" is kept with its real date: "X (due 2026-12-13)".
        if let Some(r) = f.strip_prefix('\u{1}') {
            let (n, x) = r.split_at(1);
            let x = x.trim().trim_end_matches(" tomorrow").trim_end_matches(" today").to_string();
            f = format!("{x} (due {})", date_in(n.parse().unwrap_or(1)));
        }
        return Some(if book.add(&f) { "I'll remember that.".into() } else { "I couldn't write that down.".into() });
    }
    if low.starts_with("forget that ") {
        let done = ["i finished ", "i've finished ", "i'm done with ", "i am done with ", "i did ", "done with "].iter().any(|p| low0.starts_with(p));
        return Some(match (book.forget(&rest("forget that ")), done) {
            (0, true) => return None, (0, false) => "I didn't have that written down.".into(),
            (_, true) => "Nice work. I took it off your list.".into(), (1, false) => "Forgotten.".into(), (n, false) => format!("Forgotten: {n} things.") });
    }
    None
}

/// The notebook in plain words: "what do you remember about me" reads the book back; "that's wrong, it's green"
/// fixes the newest fact (or the fact about the same thing: "that's wrong, my favorite color is green").
fn w_is_question(low: &str) -> bool {
    low.trim_end().ends_with('?') || ["what ", "do i ", "any ", "show ", "list ", "which ", "have i "].iter().any(|p| low.starts_with(p))
}

fn notebook_words(book: &FactBook, words: &str) -> Option<String> {
    let low = words.trim().to_lowercase();
    let bare = low.trim_end_matches(['.', '!', '?', ' ']);
    const ASKS: [&str; 20] = ["what do you remember about me", "what do you remember", "what do you know about me",
        "what have you remembered", "what did i tell you to remember", "show me what you remember",
        "what are my notes", "show my notes", "show me my notes", "list my notes", "my notes", "read my notes",
        "what's on my list", "what is on my list", "show my list", "show me my list", "what's my list",
        "what did i ask you to remember", "what have i told you", "list what you remember"];
    // "What are Acme's notes?", "what do you remember about Acme", "notes on Acme": only the ones that name it.
    let who = ["what are ", "show me ", "show ", "list ", "read "].iter().find_map(|p| bare.strip_prefix(p))
        .and_then(|r| r.strip_suffix("'s notes").or_else(|| r.strip_suffix(" notes")))
        .or_else(|| ["what do you remember about ", "what do you know about ", "what do i have on ", "what did i tell you about ",
            "notes about ", "notes on ", "notes for ", "my notes about ", "my notes on ", "my notes for "].iter().find_map(|p| bare.strip_prefix(p)))
        .map(|w| w.trim().trim_start_matches("the ").to_string())
        .filter(|w| !w.is_empty() && !["my", "me", "your", "all", "all my", "all the"].contains(&w.as_str()));
    if let Some(who) = who {
        let f = book.about(&who);
        if f.is_empty() { return Some(format!("I don't have anything written down about {who}.")); }
        return Some(format!("Here's what I have about {who}:\n{}", f.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")));
    }
    const REMINDER_ASKS: [&str; 9] = ["what are my reminders", "my reminders", "show my reminders", "show me my reminders",
        "list my reminders", "what reminders do i have", "any reminders", "do i have any reminders", "what am i reminded of"];
    let asks_reminders = REMINDER_ASKS.contains(&bare) || (bare.contains("reminder") && w_is_question(&low)
        && !["chore", "plan", "task", "to-do", "todo", "remind me", "set a", "clear", "forget", "delete", "remove"].iter().any(|x| bare.contains(x)));
    if asks_reminders {
        let f: Vec<String> = book.facts().into_iter().filter(|x| x.contains("(due ") || x.starts_with("tomorrow:") || x.starts_with("to do:")).collect();
        if f.is_empty() { return Some("No reminders yet. Say, like \"remind me tomorrow to call the bank\".".into()); }
        return Some(format!("Your reminders:\n{}", f.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")));
    }
    if ASKS.contains(&bare) {
        let f = book.facts();
        if f.is_empty() { return Some("Nothing yet. Tell me, like \"remember that my favorite color is green\".".into()); }
        return Some(format!("Here's what I remember:\n{}\nTo fix one, say \"that's wrong, it's ...\".",
            f.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")));
    }
    let fix = ["that's wrong, ", "that's wrong ", "that is wrong, ", "that's not right, "].iter()
        .find(|p| low.starts_with(*p)).map(|p| words.trim()[p.len()..].trim().trim_end_matches(['.', '!']).trim().to_string())?;
    if fix.is_empty() { return None; }
    let mut list = book.facts();
    let subject = |f: &str| f.to_lowercase().rsplit_once(" is ").map(|(a, _)| a.trim().to_string());
    let fl = fix.to_lowercase();
    let value = ["it's ", "it is ", "its "].iter().find(|p| fl.starts_with(*p)).map(|p| fix[p.len()..].trim().to_string());
    // "that's wrong, <a kept line> is done": the line is finished, so it comes off the list.
    let done = ["is done", "is finished", "is complete", "is completed", "done"].iter()
        .find_map(|d| fl.strip_suffix(*d).map(|x| x.trim().trim_end_matches([',', '-']).trim().to_string())).filter(|x| !x.is_empty());
    if let Some(what) = done {
        if let Some(i) = list.iter().rposition(|f| f.to_lowercase() == what).or_else(|| list.iter().rposition(|f| f.to_lowercase().contains(&what))) {
            let gone = list.remove(i);
            return Some(if book.write(&list) { format!("Done: I took \"{gone}\" off the list.") } else { "I couldn't write that down.".into() });
        }
    }
    let at = match &value {
        Some(_) => list.iter().rposition(|f| f.to_lowercase().contains(" is ")),
        None => { let s = subject(&fix)?; list.iter().rposition(|f| subject(f).as_deref() == Some(s.as_str())) }
    };
    let Some(i) = at else {
        return Some(if list.is_empty() { "I don't have anything written down to fix yet.".into() } else { "I couldn't tell which thing to fix. Say it whole, like \"that's wrong, my favorite color is green\".".into() });
    };
    list[i] = match value { Some(v) => { let (a, _) = list[i].rsplit_once(" is ").unwrap_or((&list[i], "")); format!("{a} is {v}") } None => fix };
    let new = list[i].clone();
    Some(if book.write(&list) { format!("Fixed. Now I remember: {new}.") } else { "I couldn't write that down.".into() })
}

#[cfg(test)]
mod notebook_words_tests {
    use super::*;
    #[test]
    fn read_back_and_fix() {
        let dir = std::env::temp_dir().join(format!("fb-nb-{}", std::process::id()));
        let book = FactBook::new("m", &dir);
        assert!(from_words(&book, "What do you remember about me?").unwrap().starts_with("Nothing yet"));
        book.add("my favorite color is blue"); book.add("my dog is named Rex");
        let all = from_words(&book, "what do you remember about me?").unwrap();
        assert!(all.contains("- my favorite color is blue") && all.contains("- my dog is named Rex"));
        assert_eq!(from_words(&book, "That's wrong, my favorite color is green.").as_deref(), Some("Fixed. Now I remember: my favorite color is green."));
        assert_eq!(from_words(&book, "that's wrong, it's Max").as_deref(), Some("Fixed. Now I remember: my dog is Max."));
        assert_eq!(book.facts(), vec!["my favorite color is green".to_string(), "my dog is Max".to_string()]);
        assert_eq!(from_words(&book, "no, thanks"), None);
        book.add("errand 017 call mom"); book.add("errand 042 renew passport");
        assert!(from_words(&book, "that's wrong, errand 017 call mom is done").unwrap().starts_with("Done:"));
        assert_eq!(from_words(&book, "forget errand 042 renew passport").as_deref(), Some("Forgotten."));
        for w in ["keep a note: call unit 4", "remind me tomorrow to fix unit 5 boiler", "note to self: unit 6 keys", "don't let me forget to send unit 7 lease"] {
            assert_eq!(from_words(&book, w).as_deref(), Some("I'll remember that."), "{w}");
        }
        assert!(book.facts().contains(&format!("fix unit 5 boiler (due {})", date_in(1))));
        assert_eq!(from_words(&book, "remind me on 2026-12-18 to email accountant re Q4").as_deref(), Some("I'll remember that."));
        assert!(book.facts().contains(&"email accountant re Q4 (due 2026-12-18)".to_string()));
        for (say, kept) in [("Remind me tomorrow 2026-12-19 to wash and pack my scrubs for my shift", "wash and pack my scrubs for my shift (due 2026-12-19)"),
                            ("Remember to wash my car on 2026-12-20", "wash my car (due 2026-12-20)"),
                            ("remind me to renew my badge by 2026-12-21", "renew my badge (due 2026-12-21)"),
                            ("Set a reminder for 2026-12-22 to pack scrubs.", "pack scrubs (due 2026-12-22)")] {
            assert_eq!(from_words(&book, say).as_deref(), Some("I'll remember that."), "{say}");
            assert!(book.facts().contains(&kept.to_string()), "{say} -> {:?}", book.facts());
        }
        assert_eq!(from_words(&book, "remind me to pay hosting invoice on 2026-12-22").as_deref(), Some("I'll remember that."));
        assert!(book.facts().contains(&"pay hosting invoice (due 2026-12-22)".to_string()), "{:?}", book.facts());
        assert_eq!(from_words(&book, "remind me on friday to pay rent").as_deref(), Some("I'll remember that."));
        let fri = (1..=7).map(date_in).find(|d| weekday(d) == 5).unwrap();
        assert!(book.facts().contains(&format!("pay rent (due {fri})")), "{:?}", book.facts());
        let t = date_in(1);
        for (say, kept) in [("remind me tomorrow to prep for friday's meeting", format!("prep for friday's meeting (due {t})")),
                            ("remind me tomorrow to email the monday team", format!("email the monday team (due {t})"))] {
            from_words(&book, say);
            assert!(book.facts().contains(&kept), "{say} -> {:?}", book.facts());
        }
        let mon = (1..=7).map(date_in).find(|d| weekday(d) == 1).unwrap();
        from_words(&book, "remind me to water plants next monday");
        assert!(book.facts().contains(&format!("water plants (due {mon})")), "{:?}", book.facts());
        let r = from_words(&book, "Do I have any reminders for today?").expect("asking about reminders needs no mind");
        assert!(r.contains("pack scrubs (due 2026-12-22)"), "{r}");
        let r = from_words(&book, "What are my reminders?").expect("reminders are read back with no mind");
        assert!(r.contains("email accountant re Q4 (due 2026-12-18)"), "{r}");
        assert_eq!(from_words(&book, "I finished fix unit 5 boiler").as_deref(), Some("Nice work. I took it off your list."));
        assert!(!book.facts().iter().any(|f| f.contains("unit 5 boiler")));
        book.add("Acme update: invoice due friday for Acme"); book.add("Solis update: invoice due friday for Solis");
        let acme = from_words(&book, "What are Acme's notes?").unwrap();
        assert!(acme.contains("Acme update") && !acme.contains("Solis"), "{acme}");
        assert_eq!(from_words(&book, "Forget the update for Solis").as_deref(), Some("Forgotten."));
        assert!(!book.facts().iter().any(|f| f.contains("Solis")));
        assert!(from_words(&book, "what are my notes?").unwrap().contains("Acme update"));
        from_words(&book, "Remind me tomorrow to call my landlord and do my car inspection");
        from_words(&book, "Remind me tomorrow to do meal prep");
        assert!(from_words(&book, "I already called my landlord and did my car inspection. Clear those reminders.").unwrap().starts_with("Nice work"));
        assert!(!book.facts().iter().any(|f| f.contains("landlord")) && book.facts().iter().any(|f| f.contains("meal prep")));
        from_words(&book, "remind me to call my landlord");
        assert_eq!(from_words(&book, "Forget my reminder about calling my landlord").as_deref(), Some("Forgotten."));
        book.add("Solis uses imperial units");
        assert!(from_words(&book, "Update Client Solis: they now use metric units instead of imperial units.").unwrap().starts_with("Updated"));
        assert!(!book.facts().iter().any(|f| f.contains("imperial units") && !f.contains("metric")));
        let notes = from_words(&book, "what are my notes?").unwrap();
        assert!(notes.contains("my dog is Max") && !notes.contains("errand 017") && !notes.contains("errand 042"));
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod bare_words {
    use super::*;
    #[test]
    fn remember_or_forget_with_nothing_asks_what_and_writes_nothing() {
        let dir = std::env::temp_dir().join(format!("fb-bare-{}", std::process::id()));
        let book = FactBook::new("m", &dir);
        assert!(from_words(&book, "remember that").unwrap().starts_with("Tell me what to remember"));
        assert!(from_words(&book, "Remember that.").unwrap().starts_with("Tell me what to remember"));
        assert!(from_words(&book, "forget that").unwrap().starts_with("Tell me what to forget"));
        assert!(book.facts().is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn remember_and_forget_without_that() {
        let dir = std::env::temp_dir().join(format!("fb-nothat-{}", std::process::id()));
        let book = FactBook::new("m", &dir);
        assert_eq!(from_words(&book, "Please remember my dog is named Rex.").as_deref(), Some("I'll remember that."));
        assert_eq!(book.facts(), vec!["my dog is named Rex".to_string()]);
        assert_eq!(from_words(&book, "forget about my dog").as_deref(), Some("Forgotten."));
        assert!(book.facts().is_empty());
        assert_eq!(from_words(&book, "remember to buy milk"), None);
        assert_eq!(from_words(&book, "remember when we met?"), None);
        assert_eq!(from_words(&book, "Do you remember my dog?"), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// "What is my favorite color?" answered from the facts the person asked me to keep, word for word, no model needed.
/// Only an exact kept fact answers; anything else goes on (never a guess).
pub fn recall(book: &FactBook, words: &str) -> Option<String> {
    let low = words.trim().trim_end_matches(['?', '.', '!']).to_lowercase();
    let subject = ["what is my ", "what's my ", "whats my ", "who is my ", "where is my "].iter().find_map(|p| low.strip_prefix(p))?.trim().to_string();
    if subject.is_empty() { return None; }
    let key = format!("my {subject} is ");
    let fact = book.facts().into_iter().rev().find(|f| f.to_lowercase().contains(&key))?;
    let value = fact[fact.to_lowercase().find(&key)? + key.len()..].trim().trim_end_matches('.');
    Some(format!("Your {subject} is {value}."))
}

/// Kept notes about what the ask names, quoted as written, with no model: the ask's names ("Acme") or two of its
/// longer words must be in the note. Only the person's own words come back, never a guess.
pub fn recall_about(book: &FactBook, words: &str) -> Option<String> {
    const SKIP: &[&str] = &["what", "whats", "where", "when", "which", "who", "how", "the", "are", "is", "my", "me", "about", "tell", "do", "you", "know", "does", "and", "for", "with", "from", "this", "that", "your", "have", "please", "can", "remember"];
    let clean = |w: &str| w.trim_matches(|c: char| !c.is_alphanumeric()).trim_end_matches("'s").trim_end_matches("\u{2019}s").to_lowercase();
    let toks: Vec<(bool, String)> = words.split_whitespace().enumerate()
        .map(|(i, w)| (i > 0 && w.chars().next().map(char::is_uppercase).unwrap_or(false), clean(w)))
        .filter(|(_, w)| w.len() >= 3 && !SKIP.contains(&w.as_str())).collect();
    if toks.is_empty() { return None; }
    let has = |fact: &str, w: &str| fact.split(|c: char| !c.is_alphanumeric()).any(|x| x.eq_ignore_ascii_case(w));
    let hits: Vec<String> = book.facts().into_iter().filter(|f| {
        toks.iter().any(|(name, w)| *name && has(f, w)) || toks.iter().filter(|(_, w)| w.len() >= 4 && has(f, w)).count() >= 2
    }).collect();
    if hits.is_empty() { return None; }
    Some(format!("From your notes: {}", hits.iter().rev().take(3).rev().map(|f| f.trim_end_matches('.').to_string() + ".").collect::<Vec<_>>().join(" ")))
}
