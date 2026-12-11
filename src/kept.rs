//! Kept chats: every talk you had with an AI on this computer, kept as files you own.
//! Copilot keeps each session as an event log (`~/.copilot/session-state/<id>/events.jsonl`, `$COPILOT_HOME` if set)
//! that only its own window can show. This reads those logs (never changes them) and keeps each talk as one Brainstem
//! chat file in `<home>/chats/kept/`: `{"session_id", "title", "turns": [{"role", "content"}]}`, the shape any
//! Brainstem's Import button opens (Claude Code's logs, `~/.claude/projects/<folder>/<id>.jsonl`, `$CLAUDE_CONFIG_DIR` if set,
//! and each `~/.claude-accounts/<name>/projects`, are kept the same way, with `"source": "claude-code"`) and the shape Keeper's "your life is the test" reads. Each new or grown talk is one
//! Record line. Throwaway runs (a session working in the system's temporary folder, such as the creature's own mind
//! calls) and helper sub-agents are left out: only what a person said and what was said back.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const FOLDER: &str = "kept";

/// One talk read from a log.
#[derive(Debug, Clone, PartialEq)]
pub struct Talk { pub source: &'static str, pub id: String, pub title: String, pub started: String, pub updated: String, pub turns: Vec<Value> }

/// The folder kept chats go in.
pub fn dir(home: &Path) -> PathBuf { home.join("chats").join(FOLDER) }

/// Where Copilot keeps its sessions.
pub fn copilot_sessions() -> PathBuf {
    std::env::var_os("COPILOT_HOME").map(PathBuf::from).unwrap_or_else(|| crate::needs::home().join(".copilot")).join("session-state")
}

fn yaml_field(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|l| l.strip_prefix(key).and_then(|r| r.strip_prefix(':')).map(|v| v.trim().trim_matches(['"', '\'']).to_string())).filter(|v| !v.is_empty())
}

fn throwaway(cwd: &str) -> bool {
    let t = std::env::temp_dir();
    let t = t.to_string_lossy();
    let t = t.trim_end_matches('/');
    let under = |p: &str| p == t || p.starts_with(&format!("{t}/"));
    // macOS shows the same temporary folders as /var/... and /private/var/..., /tmp and /private/tmp.
    under(cwd) || under(cwd.trim_start_matches("/private")) || under(&format!("/private{cwd}"))
        || ["/tmp", "/private/tmp"].iter().any(|t| cwd == *t || cwd.starts_with(&format!("{t}/")))
}

/// Read one Copilot session folder. None when it holds no talk worth keeping.
pub fn read_copilot(folder: &Path) -> Option<Talk> {
    let meta = std::fs::read_to_string(folder.join("workspace.yaml")).unwrap_or_default();
    if yaml_field(&meta, "cwd").is_some_and(|c| throwaway(&c)) { return None; }
    let log = std::fs::read_to_string(folder.join("events.jsonl")).ok()?;
    let (mut turns, mut said, mut started, mut updated) = (Vec::<Value>::new(), Vec::<String>::new(), String::new(), String::new());
    let flush = |turns: &mut Vec<Value>, said: &mut Vec<String>| if !said.is_empty() { turns.push(json!({"role": "assistant", "content": said.join("\n\n")})); said.clear(); };
    for line in log.lines() {
        let Ok(ev) = serde_json::from_str::<Value>(line) else { continue };
        if !ev["agentId"].is_null() { continue; }
        let at = ev["timestamp"].as_str().unwrap_or("");
        let text = ev["data"]["content"].as_str().unwrap_or("").trim();
        match ev["type"].as_str().unwrap_or("") {
            "session.start" if started.is_empty() => started = at.to_string(),
            "user.message" if !text.is_empty() => {
                flush(&mut turns, &mut said);
                turns.push(json!({"role": "user", "content": text, "timestamp": at}));
                updated = at.to_string();
            }
            "assistant.message" if !text.is_empty() && !turns.is_empty() => { said.push(text.to_string()); updated = at.to_string(); }
            _ => {}
        }
    }
    flush(&mut turns, &mut said);
    let first = turns.first()?["content"].as_str()?.lines().next().unwrap_or("").chars().take(60).collect::<String>();
    let id = folder.file_name()?.to_string_lossy().to_string();
    let title = yaml_field(&meta, "name").unwrap_or(first);
    if started.is_empty() { started = turns[0]["timestamp"].as_str().unwrap_or("").to_string(); }
    Some(Talk { source: "copilot", id, title, started, updated, turns })
}

/// Where Claude Code keeps its talks: `$CLAUDE_CONFIG_DIR/projects` (else `~/.claude/projects`) and each `~/.claude-accounts/<name>/projects`.
pub fn claude_projects() -> Vec<PathBuf> {
    let home = crate::needs::home();
    let mut v = vec![std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| home.join(".claude")).join("projects")];
    if let Ok(d) = std::fs::read_dir(home.join(".claude-accounts")) {
        let mut more: Vec<PathBuf> = d.filter_map(Result::ok).map(|e| e.path().join("projects")).filter(|p| p.is_dir()).collect();
        more.sort();
        v.extend(more);
    }
    v.dedup();
    v
}

/// Every Claude Code talk log under `roots`: `<root>/<project folder>/<id>.jsonl`. Helper sub-agent logs live deeper and are left out.
pub fn claude_logs(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = roots.iter().flat_map(|r| std::fs::read_dir(r).into_iter().flatten().filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()))
        .flat_map(|p| std::fs::read_dir(p).into_iter().flatten().filter_map(Result::ok).map(|e| e.path()))
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "jsonl")).collect();
    v.sort();
    v
}

fn short(s: &str, n: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() > n { format!("{}...", one.chars().take(n).collect::<String>()) } else { one }
}

/// Read one Claude Code talk log. None when it holds no talk worth keeping. Tool steps go on the answer turn as `agent_logs`.
pub fn read_claude(file: &Path) -> Option<Talk> {
    let log = std::fs::read_to_string(file).ok()?;
    let (mut turns, mut said, mut logs) = (Vec::<Value>::new(), Vec::<String>::new(), Vec::<String>::new());
    let (mut started, mut updated, mut id, mut title, mut cwd) = (String::new(), String::new(), String::new(), None::<String>, None::<String>);
    let flush = |turns: &mut Vec<Value>, said: &mut Vec<String>, logs: &mut Vec<String>| {
        if said.is_empty() && logs.is_empty() { return; }
        let mut t = json!({"role": "assistant", "content": said.join("\n\n")});
        if !logs.is_empty() { t["agent_logs"] = json!(logs.join("\n")); }
        turns.push(t); said.clear(); logs.clear();
    };
    for line in log.lines() {
        let Ok(ev) = serde_json::from_str::<Value>(line) else { continue };
        let kind = ev["type"].as_str().unwrap_or("");
        if kind == "custom-title" || kind == "summary" && title.is_none() {
            if let Some(t) = ev["customTitle"].as_str().or(ev["summary"].as_str()).filter(|t| !t.trim().is_empty()) { title = Some(t.trim().to_string()); }
            continue;
        }
        if kind != "user" && kind != "assistant" { continue; }
        if ev["isSidechain"].as_bool() == Some(true) || ev["isMeta"].as_bool() == Some(true) || ev["isCompactSummary"].as_bool() == Some(true) { continue; }
        if cwd.is_none() { cwd = ev["cwd"].as_str().map(String::from); }
        if id.is_empty() { id = ev["sessionId"].as_str().unwrap_or("").to_string(); }
        let at = ev["timestamp"].as_str().unwrap_or("");
        if started.is_empty() { started = at.to_string(); }
        let content = &ev["message"]["content"];
        let blocks: Vec<Value> = match content { Value::String(s) => vec![json!({"type": "text", "text": s})], Value::Array(a) => a.clone(), _ => vec![] };
        if kind == "user" {
            let mut text = vec![];
            for b in &blocks {
                match b["type"].as_str().unwrap_or("") {
                    "text" => {
                        let t = b["text"].as_str().unwrap_or("").trim();
                        // Slash commands and their printouts are the tool talking to itself, not the person.
                        if !t.is_empty() && !["<command-", "<local-command-", "<system-reminder>", "Caveat:"].iter().any(|p| t.starts_with(p)) { text.push(t.to_string()); }
                    }
                    "tool_result" if !turns.is_empty() => {
                        let r = match &b["content"] { Value::String(s) => s.clone(), Value::Array(a) => a.iter().filter_map(|x| x["text"].as_str()).collect::<Vec<_>>().join("\n"), _ => String::new() };
                        logs.push(format!("  -> {}", short(&r, 400)));
                    }
                    _ => {}
                }
            }
            if !text.is_empty() {
                flush(&mut turns, &mut said, &mut logs);
                turns.push(json!({"role": "user", "content": text.join("\n\n"), "timestamp": at}));
                updated = at.to_string();
            }
        } else if !turns.is_empty() {
            for b in &blocks {
                match b["type"].as_str().unwrap_or("") {
                    "text" => { let t = b["text"].as_str().unwrap_or("").trim(); if !t.is_empty() { said.push(t.to_string()); } }
                    "tool_use" => logs.push(format!("[{}] {}", b["name"].as_str().unwrap_or("tool"), short(&b["input"].to_string(), 400))),
                    _ => {}
                }
            }
            updated = at.to_string();
        }
    }
    if cwd.as_deref().is_some_and(throwaway) { return None; }
    flush(&mut turns, &mut said, &mut logs);
    let first = turns.first()?["content"].as_str()?.lines().next().unwrap_or("").chars().take(60).collect::<String>();
    if id.is_empty() { id = file.file_stem()?.to_string_lossy().to_string(); }
    Some(Talk { source: "claude-code", id, title: title.unwrap_or(first), started, updated, turns })
}

fn file_name(t: &Talk) -> String {
    let clean: String = t.title.chars().map(|c| if c.is_alphanumeric() || " -_".contains(c) { c } else { ' ' }).collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect::<String>();
    format!("{} {} ({}).json", t.started.get(..10).unwrap_or("undated"), if clean.is_empty() { "chat" } else { &clean }, t.id.chars().take(8).collect::<String>())
}

/// The kept file for this talk: the one already kept under its id (a renamed talk keeps its file), else a new name.
fn target(kept: &Path, t: &Talk) -> PathBuf {
    let tag = format!("({}).json", t.id.chars().take(8).collect::<String>());
    std::fs::read_dir(kept).ok().into_iter().flatten().filter_map(Result::ok).map(|e| e.path())
        .find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().ends_with(&tag))
            && std::fs::read(p).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).is_some_and(|v| v["session_id"] == t.id.as_str()))
        .unwrap_or_else(|| kept.join(file_name(t)))
}

fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; o.mode(0o600); }
    std::io::Write::write_all(&mut o.open(&tmp)?, bytes)?;
    std::fs::rename(&tmp, path)
}

/// What one keep did.
#[derive(Debug, Clone, PartialEq)]
pub enum Kept { New(String, usize, PathBuf), Grew(String, usize, PathBuf) }

/// Keep every talk in `sessions` (Copilot's session folder) that started on or after `since` (YYYY-MM-DD, or all).
/// Unchanged talks are left alone; new and grown ones are written and get one Record line each.
pub fn keep(home: &Path, sessions: &Path, since: Option<&str>) -> Result<Vec<Kept>, String> {
    let mut folders = session_folders(sessions);
    folders.sort();
    keep_these(home, &folders, since, read_copilot)
}

/// The same for Claude Code: keep every talk under `roots` (its projects folders).
pub fn keep_claude(home: &Path, roots: &[PathBuf], since: Option<&str>) -> Result<Vec<Kept>, String> {
    keep_these(home, &claude_logs(roots), since, read_claude)
}

fn session_folders(sessions: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(sessions).map(|d| d.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default()
}

fn keep_these(home: &Path, folders: &[PathBuf], since: Option<&str>, read: fn(&Path) -> Option<Talk>) -> Result<Vec<Kept>, String> {
    let kept = dir(home);
    std::fs::create_dir_all(&kept).map_err(|e| format!("I couldn't make {}: {e}", kept.display()))?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&kept, std::fs::Permissions::from_mode(0o700)); }
    let mut done = vec![];
    for f in folders {
        let Some(t) = read(f) else { continue };
        if since.is_some_and(|s| t.started.get(..10).unwrap_or("") < s) { continue; }
        let path = target(&kept, &t);
        let body = json!({"source": t.source, "session_id": t.id, "title": t.title, "started": t.started, "updated_at": t.updated, "turns": t.turns});
        let bytes = serde_json::to_vec_pretty(&body).map_err(|e| e.to_string())?;
        let before = std::fs::read(&path).ok();
        if before.as_deref() == Some(&bytes[..]) { continue; }
        write_private(&path, &bytes).map_err(|e| format!("I couldn't keep {}: {e}", path.display()))?;
        let n = t.turns.len();
        let tool = if t.source == "copilot" { "Copilot" } else { "Claude Code" };
        let what = if before.is_some() { format!("Kept more of your {tool} chat \"{}\" ({n} turns)", t.title) } else { format!("Kept your {tool} chat \"{}\" ({n} turns)", t.title) };
        let _ = crate::record::log_in(home, &crate::record::Event::new(t.source, "kept", &what).refs(&[path.display().to_string()]));
        done.push(if before.is_some() { Kept::Grew(t.title, n, path) } else { Kept::New(t.title, n, path) });
    }
    Ok(done)
}

/// How often the running app looks for changed chats.
pub const EVERY: std::time::Duration = std::time::Duration::from_secs(120);

/// Keeps chats over and over, cheaply: a talk is read again only when its log changed since the last look.
#[derive(Default)]
pub struct Keeper { seen: std::collections::HashMap<PathBuf, std::time::SystemTime> }

impl Keeper {
    pub fn new() -> Self { Self::default() }
    /// One look: keep only the talks whose log changed. Nothing changed: nothing is read or written.
    pub fn pass(&mut self, home: &Path, sessions: &Path, since: Option<&str>) -> Result<Vec<Kept>, String> {
        let mut changed = vec![];
        for f in session_folders(sessions) {
            let Ok(m) = std::fs::metadata(f.join("events.jsonl")).and_then(|m| m.modified()) else { continue };
            if self.seen.get(&f) != Some(&m) { changed.push((f, m)); }
        }
        if changed.is_empty() { return Ok(vec![]); }
        changed.sort();
        let folders: Vec<PathBuf> = changed.iter().map(|(f, _)| f.clone()).collect();
        let done = keep_these(home, &folders, since, read_copilot)?;
        self.seen.extend(changed);
        Ok(done)
    }
    /// The same look over Claude Code's projects folders.
    pub fn pass_claude(&mut self, home: &Path, roots: &[PathBuf], since: Option<&str>) -> Result<Vec<Kept>, String> {
        let changed: Vec<(PathBuf, std::time::SystemTime)> = claude_logs(roots).into_iter()
            .filter_map(|f| std::fs::metadata(&f).and_then(|m| m.modified()).ok().map(|m| (f, m)))
            .filter(|(f, m)| self.seen.get(f) != Some(m)).collect();
        if changed.is_empty() { return Ok(vec![]); }
        let files: Vec<PathBuf> = changed.iter().map(|(f, _)| f.clone()).collect();
        let done = keep_these(home, &files, since, read_claude)?;
        self.seen.extend(changed);
        Ok(done)
    }
}

/// While the app runs: a quiet thread of its own that keeps changed chats every `EVERY`. Never asks a model.
pub fn start_keeping(home: PathBuf) {
    if std::env::var_os("OPENRAPPTER_NO_KEEP_CHATS").is_some() { return; }
    std::thread::spawn(move || {
        let mut k = Keeper::new();
        loop {
            let _ = k.pass(&home, &copilot_sessions(), None);
            let _ = k.pass_claude(&home, &claude_projects(), None);
            std::thread::sleep(EVERY);
        }
    });
}

/// `--keep-chats [--since YYYY-MM-DD|all] [--from <Copilot session folder>] [--from-claude <Claude projects folder>] [--watch [--every <seconds>]]`.
/// Keeps both tools' talks; `--since all` (or no `--since`) keeps the whole history. Some(exit code) when `--keep-chats` was given.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--keep-chats") { return None; }
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).filter(|a| !a.starts_with("--"));
    let since = after("--since").map(String::as_str).filter(|s| *s != "all");
    if since.is_some_and(|s| s.len() != 10 || s.as_bytes().get(4) != Some(&b'-')) { eprintln!("--since takes a day like 2026-12-11, or all"); return Some(2); }
    let from = after("--from").map(PathBuf::from).unwrap_or_else(copilot_sessions);
    let claude = after("--from-claude").map(|p| vec![PathBuf::from(p)]).unwrap_or_else(claude_projects);
    let say = |d: &[Kept]| for x in d { match x { Kept::New(t, n, _) => println!("Kept \"{t}\" ({n} turns)."), Kept::Grew(t, n, _) => println!("Kept more of \"{t}\" ({n} turns).") } };
    if args.iter().any(|a| a == "--watch") {
        let every = after("--every").and_then(|s| s.parse::<u64>().ok()).map(std::time::Duration::from_secs).unwrap_or(EVERY).min(EVERY);
        println!("Keeping your chats as they change, looking every {} seconds. Stop with Ctrl-C.", every.as_secs());
        let mut k = Keeper::new();
        loop {
            for r in [k.pass(home, &from, since), k.pass_claude(home, &claude, since)] {
                match r { Ok(d) => say(&d), Err(e) => eprintln!("{e}") }
            }
            std::thread::sleep(every);
        }
    }
    let both = keep(home, &from, since).and_then(|a| keep_claude(home, &claude, since).map(|b| (a, b)));
    match both {
        Ok((a, b)) if a.is_empty() && b.is_empty() => { println!("Nothing new to keep. Your chats are in {}.", dir(home).display()); Some(0) }
        Ok((a, b)) => {
            say(&a);
            say(&b);
            println!("Copilot: {} kept. Claude Code: {} kept.", a.len(), b.len());
            println!("They are in {}. Open one in any Brainstem with its Import button.", dir(home).display());
            Some(0)
        }
        Err(e) => { eprintln!("{e}"); Some(1) }
    }
}
