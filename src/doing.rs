//! What each AI is doing right now, from the tools' own hooks (Claude Code and Codex CLI call a command on each
//! event, with one JSON message on stdin). No model tokens are spent and nothing is sent anywhere: each message
//! updates one small file here. Also: errors graded so only serious ones become a card, and background services
//! (Docker) that stopped. Lessons: syslog's severity ladder and pager fatigue (grade at the source, interrupt a
//! person only above a line they chose, and say "0 errors" is not an error); the idea of watching hooks comes from
//! GENERAL009/Agent-Office (MIT), built here natively with none of its office.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Grade { Info, Minor, Moderate, Major, Critical }

impl Grade {
    pub fn word(self) -> &'static str { match self { Grade::Info => "info", Grade::Minor => "minor", Grade::Moderate => "moderate", Grade::Major => "major", Grade::Critical => "critical" } }
    pub fn parse(s: &str) -> Option<Grade> { [Grade::Info, Grade::Minor, Grade::Moderate, Grade::Major, Grade::Critical].into_iter().find(|g| g.word() == s.trim()) }
    pub fn bump(self) -> Grade { match self { Grade::Info => Grade::Minor, Grade::Minor => Grade::Moderate, Grade::Moderate => Grade::Major, _ => Grade::Critical } }
}

// ---- The grading rules are Agent-Office's own (plugin/office/severity.mjs, MIT), used as they are and checked
// against that project's own test cases (tests/doing.rs). This file is the only place that knows them: to change
// the rules, change this one section. Written without a pattern library so the program stays one small file. ----

fn is_w(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' }
/// `needle` in `hay` with a word edge wherever the needle itself starts or ends with a word character.
fn word(hay: &str, needle: &str) -> bool { word_at(hay, needle).is_some() }
fn word_at(hay: &str, needle: &str) -> Option<usize> {
    let (h, n) = (hay.as_bytes(), needle.as_bytes());
    if n.is_empty() || h.len() < n.len() { return None; }
    (0..=h.len() - n.len()).find(|&i| &h[i..i + n.len()] == n
        && (!is_w(n[0]) || i == 0 || !is_w(h[i - 1]))
        && (!is_w(n[n.len() - 1]) || i + n.len() == h.len() || !is_w(h[i + n.len()])))
}
fn any(hay: &str, needles: &[&str]) -> bool { needles.iter().any(|n| word(hay, n)) }
/// A word, then optional spaces, then one of `seps`, then optional spaces, then one of `vals` ending at a word edge.
fn key_val(l: &str, key: &str, seps: &[u8], vals: &[&str]) -> bool {
    let b = l.as_bytes();
    let mut from = 0;
    while let Some(i) = l[from..].find(key).map(|i| i + from) {
        from = i + 1;
        if i > 0 && is_w(b[i - 1]) { continue; }
        let mut j = i + key.len();
        while j < b.len() && b[j].is_ascii_whitespace() { j += 1; }
        if j >= b.len() || !seps.contains(&b[j]) { continue; }
        j += 1;
        while j < b.len() && b[j].is_ascii_whitespace() { j += 1; }
        if vals.iter().any(|v| l[j..].starts_with(v) && (j + v.len() == b.len() || !is_w(b[j + v.len()]))) { return true; }
    }
    false
}

fn not_error(l: &str) -> bool {
    any(l, &["0 error", "0 errors", "0 failure", "0 failures", "0 failed"])
        || ["no error ", "no errors ", "no issue ", "no issues ", "no problem ", "no problems "].iter().any(|n| word_at(l, n.trim_end()).is_some_and(|i| l[i + n.len() - 1..].starts_with(' ')))
        || key_val(l, "error", b":=", &["0"]) || key_val(l, "errors", b":=", &["0"])
        || any(l, &["without error", "without errors", "without failure", "without failures"])
        || ["error", "error_", "error-"].iter().any(|p| ["handler", "page", "boundary", "reporting", "log", "logger"].iter().any(|x| word(l, &format!("{p}{x}"))))
        || ["error", "error_", "error-"].iter().any(|p| ["code", "codes"].iter().any(|c| key_val(l, &format!("{p}{c}"), b":=", &["0", "none"])))
        || any(l, &["onerror", "on_error", "handleerror", "handle_error", "catcherror", "catch_error"])
        || word_at(l, "successfully").is_some_and(|i| any(&l[i..], &["recovered", "retried"]))
}

const DB: &[&str] = &[":5432", ":3306", ":27017", ":6379", "postgres", "mysql", "mongo", "redis", "database"];
fn db_at(l: &str) -> Option<usize> { DB.iter().filter_map(|d| l.find(d)).chain(word_at(l, "db")).min() }

fn critical(t: &str, l: &str) -> bool {
    let bracket = |w: &str| t.match_indices('[').any(|(i, _)| { let r = t[i + 1..].trim_start(); r.starts_with(w) && !r[w.len()..].bytes().next().is_some_and(is_w) });
    bracket("critical") || word_at(t, "critical").is_some_and(|i| t[i + 8..].trim_start().bytes().next().is_some_and(|c| b":]/|".contains(&c)))
        || word(t, "level=critical") || word(t, "CRITICAL")
        || any(l, &["fatal", "fatal error", "level=fatal"])
        || word(t, "PANIC") || word(t, "panic:") || word(t, "panicked at")
        || any(l, &["oomkilled", "out of memory", "outofmemoryerror", "cannot allocate memory", "segmentation fault", "segfault", "sigsegv", "core dumped"])
        || any(l, &["password authentication failed", "invalidpassworderror", "access denied for user", "authentication failed for user"])
        || ["role \"", "database \""].iter().any(|k| word_at(l, k).is_some_and(|i| l[i + k.len()..].split_once('"').is_some_and(|(name, rest)| !name.is_empty() && { let r = rest.trim_start(); r.starts_with("does not exist") })))
        || any(l, &["unrecoverable error", "kernel panic", "data corruption"])
        || word_at(l, "econnrefused").is_some_and(|i| db_at(&l[i..]).is_some())
        || db_at(l).is_some_and(|i| any(&l[i..], &["econnrefused", "connection refused", "could not connect"]) || word_at(&l[i..], "connection to server").is_some_and(|j| word(&l[i + j..], "failed")))
}

/// An access-log line ("GET /api/x 500", "\"POST /a HTTP/1.1\" 503 12"): its status code.
fn http_code(t: &str) -> Option<u32> {
    let toks: Vec<&str> = t.split_whitespace().collect();
    for (i, tok) in toks.iter().enumerate() {
        let m = tok.trim_start_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_');
        if !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].contains(&m) || toks.get(i + 1).is_none() { continue; }
        let mut k = i + 2;
        if toks.get(k).is_some_and(|x| x.starts_with("HTTP/")) { k += 1; }
        if let Some(c) = toks.get(k) { let d: String = c.chars().take_while(|c| c.is_ascii_digit()).collect();
            if d.len() == 3 && !c[3..].bytes().next().is_some_and(is_w) { return d.parse().ok(); } }
    }
    None
}

fn major(t: &str, l: &str) -> bool {
    let b = t.as_bytes();
    // "IndexError: …", "java.lang.NullPointerException: …": a capitalised name ending in Error: or Exception:
    let named = (0..b.len()).any(|i| b[i].is_ascii_uppercase() && (i == 0 || b" \t\n.:]".contains(&b[i - 1])) && {
        let end = (i..b.len()).find(|&j| !is_w(b[j])).unwrap_or(b.len());
        let name = &t[i..end];
        end < b.len() && b[end] == b':' && ((name.ends_with("Error") && name.len() > 5) || (name.ends_with("Exception") && name.len() > 9))
    });
    let frame = t.starts_with(|c: char| c.is_whitespace()) && t.trim_start().starts_with("at ") && t.contains(" (") && t.trim_end().ends_with(')') && {
        let inner = t.trim_end().trim_end_matches(')'); let mut p = inner.rsplitn(3, ':');
        matches!((p.next(), p.next(), p.next()), (Some(a), Some(b), Some(_)) if !a.is_empty() && !b.is_empty() && a.bytes().all(|c| c.is_ascii_digit()) && b.bytes().all(|c| c.is_ascii_digit())) };
    let exit = ["exit code ", "exited code ", "exit with code ", "exited with code ", "exit status ", "exited status ", "exit with status ", "exited with status "].iter()
        .any(|p| l.match_indices(p).any(|(i, _)| (i == 0 || !is_w(l.as_bytes()[i - 1])) && l[i + p.len()..].bytes().next().is_some_and(|c| (b'1'..=b'9').contains(&c))));
    t.contains("Traceback (most recent call last)")
        || any(l, &["unhandled exception", "unhandled rejection", "unhandled promise rejection", "unhandled error", "uncaught exception", "uncaught error", "uncaught typeerror"])
        || l.match_indices("unhandledpromiserejection").any(|(i, _)| i == 0 || !is_w(l.as_bytes()[i - 1]))
        || named || any(l, &["stacktrace", "stack trace"]) || frame || exit
        || any(l, &["command failed", "killed by signal", "terminated by signal", "crash", "crashed"])
}

fn moderate(t: &str, l: &str) -> bool {
    let bracket = l.match_indices('[').any(|(i, _)| { let r = l[i + 1..].trim_start(); r.starts_with("error") && r[5..].trim_start().bytes().next().is_some_and(|c| c == b']' || c == b'/') });
    word(l, "error") || bracket || word(l, "level=error") || l.match_indices("err!").any(|(i, _)| i == 0 || !is_w(l.as_bytes()[i - 1]))
        || any(l, &["failed", "failure", "exception"]) || any(t, &["ECONNREFUSED", "ECONNRESET", "EADDRINUSE", "ENOENT", "EACCES"])
}

fn minor(l: &str) -> bool {
    let bracket = l.match_indices('[').any(|(i, _)| { let r = l[i + 1..].trim_start(); ["warning", "warn"].iter().any(|w| r.starts_with(w) && r[w.len()..].trim_start().bytes().next().is_some_and(|c| c == b']' || c == b'/')) });
    any(l, &["warn", "warning", "level=warn", "level=warning"]) || bracket
        || any(l, &["deprecated", "deprecation", "retry", "retrying", "retries", "backoff"])
        || any(l, &["timeout", "time out", "timedout", "timed out", "timesout", "times out", "slow query", "slow request"])
}

/// How serious one line of output is. "0 errors" and the like are not errors at all.
pub fn grade(text: &str) -> Grade {
    if text.trim().is_empty() { return Grade::Info; }
    // Several lines: the worst line decides.
    if text.lines().count() > 1 { return text.lines().map(grade).max().unwrap_or(Grade::Info); }
    let l = text.to_lowercase();
    let crit = critical(text, &l);
    if not_error(&l) && !crit { return Grade::Info; }
    if crit { return Grade::Critical; }
    if let Some(code) = http_code(text) { return if code >= 500 { Grade::Moderate } else if code >= 400 && code != 404 { Grade::Minor } else { Grade::Info }; }
    if major(text, &l) { Grade::Major } else if moderate(text, &l) { Grade::Moderate } else if minor(&l) { Grade::Minor } else { Grade::Info }
}

/// The shape of a line with the parts that change each time taken out (times, numbers, ids), so the same trouble
/// said twice is seen as the same.
pub fn normalize(line: &str) -> String {
    let mut out = String::new();
    for tok in line.split_whitespace() {
        if !out.is_empty() { out.push(' '); }
        let b = tok.as_bytes();
        let mut i = 0;
        while i < b.len() {
            // A long run of id letters and digits (a uuid, a hash) is one id, whatever it says.
            let run = (i..b.len()).find(|&k| !(b[k].is_ascii_hexdigit() || b[k] == b'-')).unwrap_or(b.len());
            if run - i >= 12 && (i == 0 || !b[i - 1].is_ascii_alphanumeric()) { out.push_str("<id>"); i = run; continue; }
            if b[i].is_ascii_digit() { out.push('#'); while i < b.len() && b[i].is_ascii_digit() { i += 1; } continue; }
            let ch = tok[i..].chars().next().unwrap(); out.push(ch); i += ch.len_utf8();
        }
    }
    out.chars().take(240).collect()
}

/// How serious a background service's state is (their `serviceSeverity`): stopped cleanly is nothing to say.
pub fn service_grade(state: &str, status: &str) -> Grade {
    let s = status.to_lowercase();
    match state {
        "exited" | "dead" => if s.contains("exited (0)") { Grade::Info } else { Grade::Critical },
        "restarting" => Grade::Major,
        _ if s.contains("unhealthy") => Grade::Major,
        _ => Grade::Info,
    }
}

/// One window (session) of one AI tool.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Doing {
    pub tool: String,
    #[serde(default)] pub account: String,
    #[serde(default)] pub working: bool,
    #[serde(default)] pub helpers: i64,
    /// The last thing it used (a tool's name), never the words of the work itself.
    #[serde(default)] pub last: String,
    #[serde(default)] pub seen: f64,
    /// The same trouble seen again and again is worse than once.
    #[serde(default)] pub trouble: String,
    #[serde(default)] pub trouble_count: u32,
    #[serde(default)] pub trouble_since: f64,
    #[serde(default)] pub carded: f64,
}

pub fn tool_name(tool: &str) -> &'static str { match tool { "codex" => "Codex CLI", "copilot" => "GitHub Copilot CLI", _ => "Claude Code" } }
fn who(d: &Doing) -> String { if d.account.is_empty() || d.account == "main" { tool_name(&d.tool).to_string() } else { format!("{} ({})", tool_name(&d.tool), d.account) } }

fn dir(home: &Path) -> PathBuf { home.join("doing") }
fn safe(s: &str) -> String { s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(64).collect() }

/// What one hook message means: what to write in the Record (helpers coming and going), and a card if it is serious.
#[derive(Debug, Default, PartialEq)]
pub struct Told { pub record: Option<String>, pub card: Option<String> }

/// The line a person chose: trouble at or above it becomes a card. Major unless they said otherwise (the borrowed default).
pub fn level(home: &Path) -> Grade { std::fs::read_to_string(dir(home).join("level")).ok().and_then(|s| Grade::parse(&s)).unwrap_or(Grade::Major) }

/// Take one hook message (the tool's own JSON), update that window's small file, and say what it means.
pub fn intake(home: &Path, tool: &str, account: &str, text: &str, now: f64) -> Told {
    let Ok(v) = serde_json::from_str::<Value>(text) else { return Told::default() };
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("");
    let (hook, session) = (s("hook_event_name"), safe(s("session_id")));
    if hook.is_empty() || session.is_empty() { return Told::default() }
    let file = dir(home).join(format!("{}-{session}.json", safe(tool)));
    // One hook process per event, and helpers start together: only one may read and write a window's file at a time.
    // If the lock cannot be had, the message waits in a side file and the next writer counts it: never written without the lock.
    let waiting = file.with_extension("wait");
    let Ok(_lock) = crate::file_lock::FileLock::take(&file.with_extension("lock"), std::time::Duration::from_secs(60)) else {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&waiting) { let _ = f.write_all(format!("{}\n", v).as_bytes()); }
        return Told::default();
    };
    let drained = file.with_extension(format!("wait-{}-{}", std::process::id(), UNIQUE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    if std::fs::rename(&waiting, &drained).is_ok() {
        for line in std::fs::read_to_string(&drained).unwrap_or_default().lines() {
            if let Ok(q) = serde_json::from_str::<Value>(line) { apply(home, tool, account, &file, &q, now); }
        }
        let _ = std::fs::remove_file(&drained);
    }
    apply(home, tool, account, &file, &v, now)
}

/// One message applied to its window's file, with the window's lock held.
fn apply(home: &Path, tool: &str, account: &str, file: &Path, v: &Value, now: f64) -> Told {
    let file = file.to_path_buf();
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("");
    let hook = s("hook_event_name");
    let mut d: Doing = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    d.tool = tool.into(); d.account = account.into(); d.seen = now;
    let mut told = Told::default();
    let helper = { let t = s("agent_type"); if t.is_empty() { "a helper".to_string() } else { format!("a helper ({})", t.chars().take(40).collect::<String>()) } };
    let mut trouble: Option<(Grade, String)> = None;
    match hook {
        "SessionStart" => { d.working = false; d.helpers = 0; }
        "UserPromptSubmit" => d.working = true,
        "PreToolUse" | "PostToolUse" => { d.working = true; d.last = s("tool_name").chars().take(40).collect();
            if hook == "PostToolUse" { if let Some(e) = v.get("tool_response").and_then(|r| r.get("stderr")).and_then(Value::as_str).filter(|e| !e.trim().is_empty()) { trouble = Some((grade(e), last_line(e))); } } }
        "PostToolUseFailure" => { d.working = true; let e = s("error");
            let base = if s("tool_name") == "Bash" && e.starts_with("Exit code") { Grade::Major } else { Grade::Moderate };
            trouble = Some((base.max(grade(e)), last_line(e))); }
        "StopFailure" => { d.working = false; trouble = Some((Grade::Major.max(grade(s("error"))), last_line(s("error")))); }
        "SubagentStart" => { d.working = true; d.helpers += 1; told.record = Some(format!("{} started {helper}", who(&d))); }
        "SubagentStop" => { d.helpers = (d.helpers - 1).max(0); told.record = Some(format!("{}: {helper} finished", who(&d))); }
        "Stop" | "Interrupt" => d.working = false,
        "SessionEnd" => { let _ = std::fs::remove_file(&file); return told; }
        _ => {}
    }
    if let Some((mut g, line)) = trouble.filter(|(g, _)| *g > Grade::Info) {
        // The same trouble five times in two minutes goes up one step.
        let shape = normalize(&line);
        if d.trouble == shape && now - d.trouble_since < 120.0 { d.trouble_count += 1; } else { d.trouble = shape; d.trouble_count = 1; d.trouble_since = now; }
        if d.trouble_count >= 5 { g = g.bump(); }
        // At most one card per window every ten minutes: a person is interrupted once, not once per line.
        if g >= level(home) && now - d.carded > 600.0 {
            d.carded = now;
            told.card = Some(format!("{} hit a serious problem: {}", who(&d), if line.is_empty() { "it stopped with an error".into() } else { line }));
        }
    }
    let tmp = file.with_extension(format!("tmp-{}-{}", std::process::id(), UNIQUE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    if std::fs::write(&tmp, serde_json::to_string(&d).unwrap_or_default()).is_ok() { let _ = std::fs::rename(tmp, &file); }
    told
}

static UNIQUE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);


fn last_line(e: &str) -> String { e.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect() }

/// Every window that said something in the last day. Older files are cleared away.
pub fn read(home: &Path, now: f64) -> Vec<Doing> {
    let mut v = vec![];
    for e in std::fs::read_dir(dir(home)).into_iter().flatten().flatten() {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("json") { continue; }
        let Some(d) = std::fs::read_to_string(&p).ok().and_then(|t| serde_json::from_str::<Doing>(&t).ok()) else { continue };
        if now - d.seen > 86400.0 { let _ = std::fs::remove_file(&p); continue; }
        v.push(d);
    }
    v
}

/// One line per AI that is working right now ("Claude Code: working in 2 windows, 3 helpers"). A window that has
/// said nothing for 15 minutes is not counted as working. Nothing at all when nobody is working.
pub fn lines(all: &[Doing], now: f64) -> Vec<String> {
    let mut groups: Vec<(String, usize, i64)> = vec![];
    for d in all.iter().filter(|d| d.working && now - d.seen < 900.0) {
        let w = who(d);
        match groups.iter_mut().find(|g| g.0 == w) { Some(g) => { g.1 += 1; g.2 += d.helpers; } None => groups.push((w, 1, d.helpers)) }
    }
    groups.sort();
    groups.into_iter().map(|(w, n, h)| format!("{w}: working{}{}", if n > 1 { format!(" in {n} windows") } else { String::new() },
        match h { 0 => String::new(), 1 => ", 1 helper".into(), h => format!(", {h} helpers") })).collect()
}

/// Background services from `docker ps -a --format '{{.Names}}\t{{.State}}\t{{.Status}}'`: (name, state).
pub fn services(text: &str) -> Vec<(String, String)> {
    text.lines().filter_map(|l| { let mut p = l.split('\t'); let (n, st, status) = (p.next()?.trim().to_string(), p.next()?.trim().to_lowercase(), p.next().unwrap_or(""));
        // What is said about a service follows its grade: one that finished cleanly is not "stopped" trouble.
        let state = if service_grade(&st, status) == Grade::Info { "fine".to_string() } else if st == "exited" || st == "dead" { "exited".into() } else if st == "restarting" { st } else { "unhealthy".into() };
        Some((n, state)) }).filter(|(n, _)| !n.is_empty()).collect()
}

/// "Docker: 2 services stopped (api, db)". Nothing when all are running, or there are none.
pub fn stopped_line(all: &[(String, String)]) -> Option<String> {
    let names = |want: &[&str]| all.iter().filter(|(_, s)| want.contains(&s.as_str())).map(|(n, _)| n.clone()).collect::<Vec<_>>();
    let (down, loops) = (names(&["exited", "dead"]), names(&["restarting"]));
    let say = |v: &[String], what: &str| format!("{} {} {what} ({})", v.len(), if v.len() == 1 { "service" } else { "services" }, v.iter().take(4).cloned().collect::<Vec<_>>().join(", "));
    let sick = names(&["unhealthy"]);
    if down.is_empty() && loops.is_empty() && !sick.is_empty() { return Some(format!("Docker: {}", say(&sick, if sick.len() == 1 { "is not healthy" } else { "are not healthy" }))); }
    match (down.is_empty(), loops.is_empty()) {
        (true, true) => None,
        (false, true) => Some(format!("Docker: {}", say(&down, "stopped"))),
        (true, false) => Some(format!("Docker: {}", say(&loops, if loops.len() == 1 { "keeps restarting" } else { "keep restarting" }))),
        (false, false) => Some(format!("Docker: {}, {}", say(&down, "stopped"), say(&loops, if loops.len() == 1 { "keeps restarting" } else { "keep restarting" }))),
    }
}

/// Ask Docker, waiting at most three seconds (it hangs when its engine is off). None when Docker is not here.
pub fn docker_look() -> Option<Vec<(String, String)>> {
    let mut c = std::process::Command::new("docker").args(["ps", "-a", "--format", "{{.Names}}\t{{.State}}\t{{.Status}}"])
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn().ok()?;
    let end = std::time::Instant::now() + std::time::Duration::from_secs(3);
    loop {
        match c.try_wait() { Ok(Some(s)) if s.success() => break, Ok(Some(_)) | Err(_) => return None, Ok(None) => {} }
        if std::time::Instant::now() > end { let _ = c.kill(); let _ = c.wait(); return None; }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let mut out = String::new();
    std::io::Read::read_to_string(c.stdout.as_mut()?, &mut out).ok()?;
    Some(services(&out))
}

/// `ps` elapsed time ("31:07", "02:10:05", "01-07:12:19") in seconds.
fn elapsed(t: &str) -> Option<u64> {
    let (days, rest) = match t.split_once('-') { Some((d, r)) => (d.parse::<u64>().ok()?, r), None => (0, t) };
    let mut secs = 0u64;
    for part in rest.split(':') { secs = secs * 60 + part.parse::<u64>().ok()?; }
    Some(days * 86400 + secs)
}

const AI_TOOLS: &[&str] = &["claude", "codex", "copilot", "gemini"];
/// Jobs that finish in seconds or minutes when all is well. A server or an app is never one of these.
const SHORT_JOBS: &[&str] = &["grep", "egrep", "fgrep", "rg", "ugrep", "find", "tar", "zip", "unzip", "curl", "wget", "rsync", "scp", "git", "sed", "awk", "sort", "du", "cp", "mv"];

/// Short jobs an AI tool started that are still running after a day: (name, seconds), longest first.
/// From `ps -Ao pid=,ppid=,etime=,comm=`. Only looks; nothing is ever stopped here.
pub fn left_running(ps: &str) -> Vec<(String, u64)> { left_running_ids(ps, after()).into_iter().map(|(_, n, s)| (n, s)).collect() }

/// How long is too long: a day, unless a proof run says otherwise (`OPENRAPPTER_LEFT_AFTER=<seconds>`).
/// The shorter time counts only together with the one job the proof names; without that it stays a day, so a
/// proof can never offer to stop anybody's real work (it did once, on 2026-12-06).
fn after() -> u64 { if only().is_none() { return 86400; } std::env::var("OPENRAPPTER_LEFT_AFTER").ok().and_then(|s| s.parse().ok()).unwrap_or(86400) }
fn only() -> Option<u32> { std::env::var("OPENRAPPTER_LEFT_ONLY").ok().and_then(|s| s.trim().parse::<u32>().ok()).filter(|p| *p > 1) }

/// The same, with each job's number: (pid, name, seconds), longest first.
pub fn left_running_ids(ps: &str, after: u64) -> Vec<(u32, String, u64)> {
    let rows: Vec<(u32, u32, u64, String)> = ps.lines().filter_map(|l| { let mut p = l.split_whitespace();
        let (pid, ppid, t) = (p.next()?.parse().ok()?, p.next()?.parse().ok()?, elapsed(p.next()?)?);
        let comm = p.collect::<Vec<_>>().join(" "); Some((pid, ppid, t, comm.rsplit('/').next().unwrap_or("").to_string())) }).collect();
    let by: std::collections::HashMap<u32, (u32, &str)> = rows.iter().map(|r| (r.0, (r.1, r.3.as_str()))).collect();
    let from_ai = |mut pid: u32| { for _ in 0..12 { let Some((parent, name)) = by.get(&pid) else { return false }; if AI_TOOLS.contains(name) { return true; } if *parent <= 1 { return false; } pid = *parent; } false };
    let mut v: Vec<(u32, String, u64)> = rows.iter().filter(|r| r.2 > after && SHORT_JOBS.contains(&r.3.as_str()) && from_ai(r.1)).map(|r| (r.0, r.3.clone(), r.2)).collect();
    // A proof run may name the one job it is allowed to see (`OPENRAPPTER_LEFT_ONLY=<pid>`), so it can never touch another.
    if let Some(only) = only() { v.retain(|r| r.0 == only); }
    v.sort_by(|a, b| b.2.cmp(&a.2));
    v
}

fn how_long(secs: u64) -> String { if secs >= 172800 { format!("{} days", secs / 86400) } else if secs >= 7200 { format!("{} hours", secs / 3600) } else if secs >= 120 { format!("{} minutes", secs / 60) } else { format!("{secs} seconds") } }

/// One card per forgotten job, asked once: "A grep job an AI started 31 hours ago is still running. Stop it?"
/// Returns how many new cards were made.
pub fn offer_stop(home: &Path, ps: &str) -> usize {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    let dir = home.join("needs");
    let asked: Vec<String> = std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    let mut n = 0;
    let keep = daemons(ps_args().as_deref().unwrap_or(""));
    for (pid, name, secs) in left_running_ids(ps, after()) {
        // A watcher a helper keeps on purpose (git's fsmonitor daemon) is not a forgotten job: stopping it only made
        // the helper start a new one, and a new card came back each time (2026-12-13).
        if keep.contains(&pid) { continue; }
        let id = format!("doing-left-{pid}");
        if asked.iter().any(|f| f.starts_with(&id)) { continue; }
        NeedsQueue::new(Some(dir.clone())).add(&Need::new(&id, &format!("A {name} job a helper started {} ago is still running. Stop it?", how_long(secs)),
            vec![NeedOption::new("Stop it").action(&format!("doing:stop:{pid}:{name}")), NeedOption::new("Leave it").action("doing:leave:")]).source("openrappter-accounts").created(crate::jobs::now()));
        n += 1;
    }
    n
}

/// Is that forgotten job still there? None when the list of running programs could not be read: then nothing is
/// known, and "it had already finished" would be a guess.
pub fn still_running(ps: Option<&str>, pid: u32, name: &str, after: u64) -> Option<bool> {
    Some(left_running_ids(ps?, after).into_iter().any(|(p, n, _)| p == pid && n == name))
}

/// The person pressed "Stop it". The job is stopped only if it is still the same forgotten job; the AI that
/// started it is never touched. `rest` is "<pid>:<name>".
pub fn stop(home: &Path, rest: &str) -> String {
    let Some((pid, name)) = rest.split_once(':').and_then(|(p, n)| Some((p.parse::<u32>().ok()?, n))) else { return "I couldn't tell which job that was.".into() };
    match still_running(ps_look().as_deref(), pid, name, after()) {
        None => return "I couldn't check if it was still running, so I stopped nothing. Try again in a moment.".into(),
        Some(false) => return "It had already finished. Nothing to stop.".into(),
        Some(true) => {}
    }
    let ok = std::process::Command::new("kill").arg(pid.to_string()).status().map(|s| s.success()).unwrap_or(false);
    if !ok { return "I couldn't stop it.".into(); }
    // Say "stopped" only when it is gone: a signal sent is not a job ended.
    std::thread::sleep(std::time::Duration::from_millis(800));
    if still_running(ps_look().as_deref(), pid, name, after()) == Some(true) { return "I asked it to stop, but it is still running.".into(); }
    let _ = crate::record::log_in(home, &crate::record::Event::new("you", "tidy", &format!("Stopped a {name} job a helper had left running")));
    "Stopped it. The helper that started it was not touched.".into()
}

/// The creature's own look, at most a few times an hour: make a card for each forgotten job.
pub fn look_for_left_running(home: &Path) -> usize { ps_look().map(|p| offer_stop(home, &p)).unwrap_or(0) }

/// "1 job a helper started has been running for over a day (grep, 31 hours)". Nothing when there are none.
pub fn left_running_line(v: &[(String, u64)]) -> Option<String> {
    let (name, secs) = v.first()?;
    let long = how_long(*secs);
    Some(if v.len() == 1 { format!("1 job a helper started has been running for over a day ({name}, {long})") } else { format!("{} jobs helpers started have been running for over a day (longest: {name}, {long})", v.len()) })
}

/// Programs meant to run for a long time, by their full command line: git's file-monitor daemon and the like.
pub fn daemons(args: &str) -> std::collections::HashSet<u32> {
    args.lines().filter_map(|l| {
        let l = l.trim_start(); let (pid, rest) = l.split_once(' ')?;
        (rest.contains("fsmonitor--daemon") || rest.contains(" daemon run") || rest.ends_with(" daemon")).then(|| pid.parse().ok()).flatten()
    }).collect()
}

fn ps_args() -> Option<String> {
    let o = std::process::Command::new("ps").args(["-Ao", "pid=,args="]).stdin(std::process::Stdio::null()).output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).into_owned())
}

fn ps_look() -> Option<String> {
    let o = std::process::Command::new("ps").args(["-Ao", "pid=,ppid=,etime=,comm="]).stdin(std::process::Stdio::null()).output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).into_owned())
}

/// What to say when no line came back. "Nobody is working" is only true when the AI tools report in; when none has
/// said anything in the last day, the honest answer is that it cannot see them.
pub fn nobody_words(heard: bool) -> &'static str {
    if heard { "No helper is working right now." } else { "I can't see what your helpers are doing: none of them has told me anything in the last day." }
}

/// The lines Find adds: who is working, what the controllers did in the last fifteen minutes, services that stopped, and short jobs left running for over a day.
pub fn find_lines(home: &Path, now: f64) -> Vec<String> {
    let mut v = lines(&read(home, now), now);
    v.extend(crate::activity::look(now));
    v.extend(docker_look().and_then(|s| stopped_line(&s)));
    #[cfg(unix)] v.extend(ps_look().and_then(|p| left_running_line(&left_running(&p))));
    v
}

/// `--hook <tool> [--account <name>] [--event <name>]` (reads one message on stdin, prints nothing, never fails the tool) and `--doing`.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).filter(|v| !v.starts_with("--"));
    if let Some(tool) = after("--hook") {
        let mut text = String::new();
        let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut text);
        // A tool that does not name the event in its message (Copilot CLI) names it on the command line instead.
        if let Some(ev) = after("--event") {
            if let Ok(mut v) = serde_json::from_str::<Value>(&text) {
                if v.get("hook_event_name").is_none() { if let Some(o) = v.as_object_mut() { o.insert("hook_event_name".into(), Value::String(ev.clone())); } text = v.to_string(); }
            }
        }
        let now = crate::jobs::now();
        let told = intake(home, tool, after("--account").map(String::as_str).unwrap_or(""), &text, now);
        if let Some(r) = told.record { let _ = crate::record::log_in(home, &crate::record::Event::new(tool_name(tool), "helper", &r)); }
        if let Some(c) = told.card {
            use crate::needs::{Need, NeedOption, NeedsQueue};
            let _ = crate::record::log_in(home, &crate::record::Event::new(tool_name(tool), "problem", &c));
            NeedsQueue::new(Some(home.join("needs"))).add(&Need::new(&format!("doing-problem-{}", now as u64), &c, vec![NeedOption::new("Thanks").action("accounts:thanks:")]).source("openrappter-accounts").created(now));
        }
        return Some(0);
    }
    if args.iter().any(|a| a == "--doing") {
        let now = crate::jobs::now();
        let mut l = find_lines(home, now);
        let done: Vec<String> = crate::record::read_since(home, 86400.0).events.iter()
            .filter(|e| ["pack", "hatch", "skill", "draft", "plan", "approved"].contains(&e.kind.as_str())).map(crate::record::said).collect();
        if crate::tell::json_wanted(args) {
            println!("{}", serde_json::json!({"working": l, "done_today": done, "inbox": crate::inbox::waiting(home).len()}));
            return Some(0);
        }
        if l.is_empty() { l.push(nobody_words(!read(home, now).is_empty()).to_string()); }
        if !done.is_empty() { l.push(format!("Finished in the last day ({}):", done.len())); l.extend(done.iter().cloned()); }
        let waiting = crate::inbox::waiting(home).len();
        let t = crate::tell::Tell { lines: l, ..Default::default() };
        let t = if waiting > 0 { t.line(&format!("{waiting} waiting for your yes.")).next("openrappter inbox") } else if done.is_empty() { t.next("pack list") } else { t.next("openrappter --record") };
        t.print(false);
        return Some(0);
    }
    None
}


#[cfg(test)]
mod daemon_tests {
    #[test]
    fn git_file_watchers_are_not_forgotten_jobs() {
        // 2026-12-13: "A git job a helper started 24 hours ago" was git's fsmonitor daemon; each Stop made a new one.
        let args = "76804 /usr/bin/git -c core.fsmonitor= fsmonitor--daemon run\n812 /usr/bin/git fetch origin\n";
        let d = super::daemons(args);
        assert!(d.contains(&76804));
        assert!(!d.contains(&812), "a real stuck fetch is still offered");
    }
}
