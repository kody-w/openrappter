//! The Record: one plain, append-only log of what happened on this computer, kept by you.
//! `<home>/record/YYYY-MM-DD.jsonl`, one JSON line per event: {time, who, what, kind, undo, refs}.
//! Lessons paid for by others: Rewind/Limitless shut its recorder with two weeks' notice, so the record is an open
//! file you own that outlives this program; T3 Code had no export and telemetry you could not turn off, so the
//! record exports to one JSON or Markdown file, and nothing here ever leaves the machine.
//! Past lines are never rewritten or deleted. A line that will not read is skipped and counted, never a crash.
use crate::needs::NeedAnswer;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Event {
    /// When, on this computer's clock, as `YYYY-MM-DDTHH:MM:SS+HH:MM`.
    pub time: String,
    /// Which AI did it, or "openrappter", or "you".
    pub who: String,
    /// What happened, in plain words.
    pub what: String,
    /// job, card, tidy, permission or find.
    pub kind: String,
    /// How to reverse it, if it can be (a card action such as `jobs:undo:<id>`), else empty.
    #[serde(default)] pub undo: String,
    /// Files touched.
    #[serde(default)] pub refs: Vec<String>,
}

impl Event {
    pub fn new(who: &str, kind: &str, what: &str) -> Self {
        Event { time: local(crate::jobs::now()), who: who.into(), what: what.into(), kind: kind.into(), undo: String::new(), refs: vec![] }
    }
    pub fn undo(mut self, how: &str) -> Self { self.undo = how.into(); self }
    pub fn refs(mut self, r: &[String]) -> Self { self.refs = r.to_vec(); self }
    /// The day file this event belongs to (`YYYY-MM-DD`, from its time).
    pub fn day(&self) -> &str { self.time.get(..10).unwrap_or("unknown") }
}

/// Seconds since 1970 as `YYYY-MM-DDTHH:MM:SSZ`.
pub fn iso(secs: f64) -> String { at(secs, 0) }

/// Seconds since 1970 at a clock `offset` seconds from UTC: `YYYY-MM-DDTHH:MM:SS+HH:MM` (`Z` when 0).
pub fn at(secs: f64, offset: i64) -> String {
    let s = secs as i64 + offset; let days = s.div_euclid(86400); let t = s.rem_euclid(86400);
    let (y, m, d) = civil(days);
    let z = if offset == 0 { "Z".to_string() } else { format!("{}{:02}:{:02}", if offset < 0 { '-' } else { '+' }, offset.abs() / 3600, offset.abs() % 3600 / 60) };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}{z}", t / 3600, t % 3600 / 60, t % 60)
}

/// This computer's clock, seconds from UTC (`date +%z`; UTC when it cannot tell).
pub fn offset() -> i64 {
    #[cfg(not(windows))]
    if let Ok(o) = std::process::Command::new("date").arg("+%z").output() { if let Some(v) = parse_offset(&String::from_utf8_lossy(&o.stdout)) { return v; } }
    #[cfg(windows)]
    {   // Asking takes a moment there, so it is asked again every ten minutes only.
        static KNOWN: std::sync::Mutex<Option<(std::time::Instant, i64)>> = std::sync::Mutex::new(None);
        let mut k = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((t, v)) = *k { if t.elapsed().as_secs() < 600 { return v; } }
        let v = std::process::Command::new("powershell").args(["-NoProfile", "-Command", "[int][TimeZoneInfo]::Local.GetUtcOffset([DateTime]::Now).TotalSeconds"]).output().ok()
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok()).unwrap_or(0);
        *k = Some((std::time::Instant::now(), v));
        return v;
    }
    #[allow(unreachable_code)]
    0
}

/// `-0500` or `+0530` as seconds.
pub fn parse_offset(s: &str) -> Option<i64> {
    let s = s.trim(); if s.len() != 5 { return None; }
    let sign = match &s[..1] { "+" => 1, "-" => -1, _ => return None };
    Some(sign * (s[1..3].parse::<i64>().ok()? * 3600 + s[3..5].parse::<i64>().ok()? * 60))
}

/// Seconds since 1970 on this computer's clock.
pub fn local(secs: f64) -> String { at(secs, offset()) }

fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719468; let era = z.div_euclid(146097); let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153; let d = doy - (153 * mp + 2) / 5 + 1; let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}

/// The record folder of one creature home.
pub fn dir(home: &Path) -> PathBuf { home.join("record") }

/// The usual creature home (`~/.openrappter`), or `OPENRAPPTER_HOME` when a copy was given its own (`--box`),
/// so a test or picture copy never writes into the owner's Record.
pub fn default_home() -> PathBuf {
    match std::env::var("OPENRAPPTER_HOME") { Ok(h) if !h.is_empty() => PathBuf::from(h), _ => crate::needs::home().join(".openrappter") }
}

/// Add one event to the usual record. Anyone may call this (jobs, night shift, Find). Never fails loudly.
pub fn log(event: Event) { let _ = log_in(&default_home(), &event); }

/// Add one event to the record of `home`: appended, then flushed to disk (fsync). Past lines are never touched.
pub fn log_in(home: &Path, event: &Event) -> std::io::Result<()> {
    let d = dir(home);
    std::fs::create_dir_all(&d)?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(d.join(format!("{}.jsonl", event.day())))?;
    let mut line = serde_json::to_string(event).map_err(std::io::Error::other)?;
    line.push('\n');
    f.write_all(line.as_bytes())?;
    f.sync_all()
}

/// What reading gave back: the events, and how many lines would not read.
#[derive(Debug, Default, PartialEq)]
pub struct Read { pub events: Vec<Event>, pub skipped: usize }

/// Read lines of one file's text. A line that is not an event is counted, never a crash.
pub fn parse(text: &str) -> Read {
    let mut r = Read::default();
    for l in text.lines() {
        if l.trim().is_empty() { continue; }
        match serde_json::from_str::<Event>(l) { Ok(e) => r.events.push(e), Err(_) => r.skipped += 1 }
    }
    r
}

/// `7d`, `24h`, `30m` as seconds. A bare number is days.
pub fn since_secs(s: &str) -> Option<f64> {
    let s = s.trim();
    let (n, unit) = match s.char_indices().last()? { (i, c) if c.is_ascii_alphabetic() => (&s[..i], c), _ => (s, 'd') };
    let n: f64 = n.parse().ok()?;
    Some(n * match unit { 'd' => 86400.0, 'h' => 3600.0, 'm' => 60.0, _ => return None })
}

/// Every event from `from_day` (`YYYY-MM-DD`) on, oldest first.
pub fn read_from(home: &Path, from_day: &str) -> Read {
    let mut days: Vec<PathBuf> = std::fs::read_dir(dir(home)).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    days.retain(|p| p.extension().is_some_and(|x| x == "jsonl") && p.file_stem().is_some_and(|s| s.to_string_lossy().as_ref() >= from_day));
    days.sort();
    let mut all = Read::default();
    for p in days {
        let r = parse(&std::fs::read_to_string(&p).unwrap_or_default());
        all.events.extend(r.events); all.skipped += r.skipped;
    }
    all
}

/// Events at or after `secs_ago` seconds before now.
pub fn read_since(home: &Path, secs_ago: f64) -> Read {
    let cut = local(crate::jobs::now() - secs_ago);
    let mut r = read_from(home, &cut[..10]);
    r.events.retain(|e| e.time >= cut);
    r
}

/// The command that reverses an event: a card action becomes `openrappter --card <action>`; a full command stays.
pub fn undo_command(undo: &str) -> String { if undo.starts_with("openrappter ") { undo.into() } else { format!("openrappter --card {undo}") } }

/// One plain line for an event: `14:03  Claude Code  Filed 3 things in Downloads  (undo: nightly:undo:...)`.
pub fn plain(e: &Event) -> String {
    let t = e.time.get(11..16).unwrap_or("");
    let mut s = format!("{} {t}  {:<12} {}", e.day(), e.who, e.what);
    if !e.refs.is_empty() { s.push_str(&format!("  [{}]", e.refs.join(", "))); }
    if !e.undo.is_empty() { s.push_str(&format!("  (undo: {})", undo_command(&e.undo))); }
    s
}

/// The whole read in plain words, with the skipped count when there is one.
pub fn plain_all(r: &Read) -> String {
    let mut out: Vec<String> = r.events.iter().map(plain).collect();
    if out.is_empty() { out.push("Nothing in the record for that time.".into()); }
    if r.skipped > 0 { out.push(if r.skipped == 1 { "(1 line could not be read and was skipped.)".into() } else { format!("({} lines could not be read and were skipped.)", r.skipped) }); }
    out.join("\n")
}

/// One Markdown file: a heading and one bullet per event.
pub fn markdown(r: &Read) -> String {
    let mut s = String::from("# The Record\n\nWhat happened on this computer, kept by you.\n\n");
    for e in &r.events {
        s.push_str(&format!("- **{} {}** {} ({}): {}", e.day(), e.time.get(11..16).unwrap_or(""), e.who, e.kind, e.what));
        if !e.refs.is_empty() { s.push_str(&format!(". Files: {}", e.refs.join(", "))); }
        if !e.undo.is_empty() { s.push_str(&format!(". Undo: `{}`", undo_command(&e.undo))); }
        s.push('\n');
    }
    if r.skipped > 0 { s.push_str(&format!("\n{} line(s) could not be read and were skipped.\n", r.skipped)); }
    s
}

/// One JSON file: {"format": "openrappter-record/1", "events": [...], "skipped": n}.
pub fn json(r: &Read) -> Value {
    serde_json::json!({"format": "openrappter-record/1", "events": r.events, "skipped": r.skipped})
}

/// One CSV table (time, who, kind, what, undo, refs): opens in any spreadsheet and loads into any database.
pub fn csv(r: &Read) -> String {
    let q = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
    let mut s = String::from("time,who,kind,what,undo,refs\n");
    for e in &r.events {
        s.push_str(&[q(&e.time), q(&e.who), q(&e.kind), q(&e.what), q(&e.undo), q(&e.refs.join("; "))].join(","));
        s.push('\n');
    }
    s
}

/// "Record as a table": the whole Record as one table in one database file, opened read-only on this computer only.
/// The database is rebuilt from the Record each time (the Record's own files are never touched). Uses the
/// computer's own `sqlite3`, and Datasette when it is installed; without them the CSV table is the answer.
/// Returns what to tell the person.
pub fn query(home: &Path, open: bool) -> String {
    let r = read_since(home, 3650.0 * 86400.0);
    let dir = home.join("query");
    if std::fs::create_dir_all(&dir).is_err() { return "I couldn't make the folder for the table.".into(); }
    let (table, db) = (dir.join("record.csv"), dir.join("record.db"));
    if std::fs::write(&table, csv(&r)).is_err() { return "I couldn't write the table.".into(); }
    let n = r.events.len();
    let _ = std::fs::remove_file(&db);
    let made = std::process::Command::new("sqlite3").arg(&db).arg(".mode csv").arg(format!(".import '{}' record", table.display()))
        .stdin(std::process::Stdio::null()).output().map(|o| o.status.success()).unwrap_or(false);
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
        for f in [&table, &db] { let _ = std::fs::set_permissions(f, std::fs::Permissions::from_mode(0o600)); } }
    if !made && !open { return format!("Your Record is one table of {n} rows: {}", table.display()); }
    if !open { return format!("Your Record is one database of {n} rows: {}", db.display()); }
    // Read-only (immutable), this computer only (127.0.0.1), any free port, and it opens the browser itself.
    if !crate::no_ui::allow_or_say(&format!("opened the table {}", table.display())) { return format!("Your Record is one table of {n} rows: {}", table.display()); }
    let up = std::process::Command::new("datasette").arg("-i").arg(&db).args(["--host", "127.0.0.1", "--port", "0", "--open"])
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().is_ok();
    if up { format!("Opened your Record ({n} rows) to query. It is read-only and stays on this computer.") }
    // Hardly anybody has that program: then the table opens in theirs, for spreadsheets.
    else if crate::at_once::open(&table) { format!("Opened your Record as a table of {n} rows.") }
    else { format!("Your Record is one table of {n} rows: {}", table.display()) }
}

/// Write the export: Markdown when the path ends `.md`, a table when it ends `.csv`, else JSON.
pub fn export(r: &Read, to: &Path) -> std::io::Result<()> {
    let body = if to.extension().is_some_and(|x| x == "csv") { csv(r) } else if to.extension().is_some_and(|x| x == "md") { markdown(r) } else { serde_json::to_string_pretty(&json(r)).unwrap_or_default() };
    std::fs::write(to, body)
}

/// The event an answered card makes: a Claude Code permission card is a permission, any other a card.
pub fn from_answer(a: &NeedAnswer, title: &str, source: &str) -> Event {
    let who = match a.by.as_deref() { Some("default") => "openrappter".to_string(), Some(b) => b.to_string(), None => "you".to_string() };
    let kind = if source == "claude-code" { "permission" } else { "card" };
    let asked = if source == "claude-code" { "Claude Code asked" } else { "A card asked" };
    let mut e = Event::new(&who, kind, &format!("{asked} \"{title}\" Answer: {}", a.label));
    e.time = local(a.answered);
    e
}

/// Bring every answered card in the needs box into the record, once each (remembered in `record/.answers-seen`).
/// Returns how many were added. Cheap to call again.
pub fn sweep_answers(home: &Path) -> usize {
    let needs = home.join("needs");
    let seen_file = dir(home).join(".answers-seen");
    let seen: HashSet<String> = std::fs::read_to_string(&seen_file).unwrap_or_default().lines().map(String::from).collect();
    let mut files: Vec<PathBuf> = std::fs::read_dir(&needs).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    files.retain(|p| p.to_string_lossy().ends_with(".answer.json"));
    files.sort();
    let mut added = vec![];
    for p in files {
        let Ok(a) = serde_json::from_slice::<NeedAnswer>(&std::fs::read(&p).unwrap_or_default()) else { continue };
        let key = format!("{}@{}", a.id, a.answered);
        if seen.contains(&key) { continue; }
        let card: Value = std::fs::read(needs.join(format!("{}.json", a.id))).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        let title = card["title"].as_str().unwrap_or(&a.id).to_string();
        let source = card["source"].as_str().unwrap_or("").to_string();
        if log_in(home, &from_answer(&a, &title, &source)).is_ok() { added.push(key); }
    }
    if !added.is_empty() {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&seen_file) {
            let _ = f.write_all(format!("{}\n", added.join("\n")).as_bytes());
        }
    }
    added.len()
}

/// `--record`, `--record --since 7d`, `--record --export <file>`, `--record --query [--no-open]`. Some(exit code) when `--record` was given.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--record") { return None; }
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1));
    sweep_answers(home);
    let r = match after("--since") {
        Some(s) => match since_secs(s) { Some(secs) => read_since(home, secs), None => { eprintln!("--since takes 7d, 24h or 30m"); return Some(2); } },
        None => read_from(home, &local(crate::jobs::now())[..10]),
    };
    if args.iter().any(|a| a == "--query") { println!("{}", query(home, !args.iter().any(|a| a == "--no-open"))); return Some(0); }
    if let Some(to) = after("--export") {
        return Some(match export(&r, Path::new(to)) {
            Ok(()) => { println!("Wrote {} event{} to {to}.", r.events.len(), if r.events.len() == 1 { "" } else { "s" }); 0 }
            Err(e) => { eprintln!("Could not write {to}: {e}"); 1 }
        });
    }
    if crate::tell::json_wanted(args) { println!("{}", json(&r)); return Some(0); }
    let mut lines: Vec<String> = wins_line(&wins(home, 7.0)).into_iter().collect();
    lines.extend(r.events.iter().map(said));
    if r.events.is_empty() { lines.push("Nothing in the record for that time.".into()); }
    if r.skipped > 0 { lines.push(format!("{} line{} could not be read and {} skipped.", r.skipped, if r.skipped == 1 { "" } else { "s" }, if r.skipped == 1 { "was" } else { "were" })); }
    let waiting = crate::inbox::waiting(home).len();
    let t = crate::tell::Tell { lines, ..Default::default() }.saved(&dir(home))
        .next(if waiting > 0 { "openrappter inbox" } else if r.events.is_empty() { "pack list" } else { "openrappter --record --since 7d" });
    println!("{}", t.plain());
    Some(0)
}

/// The person's wins over the last `days` days, counted from the Record: plans and drafts made (files saved by pack,
/// hatch, draft and plan events), items approved in the inbox, and tasks ticked (`- [x]`) in those saved files.
#[derive(Debug, Default, PartialEq)]
pub struct Wins { pub plans: usize, pub drafts: usize, pub approved: usize, pub tasks_done: usize }

pub fn wins(home: &Path, days: f64) -> Wins {
    let r = read_since(home, days * 86400.0);
    let mut seen = HashSet::new();
    let mut w = Wins::default();
    for e in &r.events {
        if e.kind == "approved" { w.approved += 1; continue; }
        if !["pack", "hatch", "draft", "plan"].contains(&e.kind.as_str()) { continue; }
        for f in &e.refs {
            if !seen.insert(f.clone()) { continue; }
            let p = Path::new(f);
            if !p.is_file() { continue; }
            let name = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            if name.contains("plan") { w.plans += 1; } else { w.drafts += 1; }
            let text = std::fs::read_to_string(p).unwrap_or_default();
            w.tasks_done += text.lines().filter(|l| { let t = l.trim_start().trim_start_matches(['-', '*']).trim_start(); t.starts_with("[x]") || t.starts_with("[X]") }).count();
        }
    }
    w
}

/// "This week: 3 plans, 2 drafts, 2 approved, 14 tasks done." None when there is nothing yet.
pub fn wins_line(w: &Wins) -> Option<String> {
    let n = |k: usize, one: &str, many: &str| format!("{k} {}", if k == 1 { one } else { many });
    let mut parts = vec![];
    if w.plans > 0 { parts.push(n(w.plans, "plan", "plans")); }
    if w.drafts > 0 { parts.push(n(w.drafts, "draft", "drafts")); }
    if w.approved > 0 { parts.push(format!("{} approved", w.approved)); }
    if w.tasks_done > 0 { parts.push(n(w.tasks_done, "task done", "tasks done")); }
    (!parts.is_empty()).then(|| format!("This week: {}.", parts.join(", ")))
}

/// One sentence for an event, for a person: `21:03 Daily Ops Pack: ran Daily Ops Pack on todo.txt. Files: ~/...`.
pub fn said(e: &Event) -> String {
    let mut s = format!("{} {}: {}", e.time.get(11..16).unwrap_or(""), e.who, e.what.trim_end_matches('.'));
    s.push('.');
    if !e.refs.is_empty() { s.push_str(&format!(" Files: {}.", e.refs.iter().map(|r| crate::tell::short_path(Path::new(r))).collect::<Vec<_>>().join(", "))); }
    if !e.undo.is_empty() { s.push_str(&format!(" To undo: {}.", undo_command(&e.undo))); }
    s
}
