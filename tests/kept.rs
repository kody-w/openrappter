use openrappter::kept::*;
use std::path::{Path, PathBuf};

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("or-kept-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d
}

#[test]
fn fresh_installs_stay_selected_only_after_welcome_and_first_chat() {
    let home = tmp("selected");
    assert!(!automatic_history(&home));
    std::fs::write(home.join("onboarding/welcomed"), "1").unwrap();
    std::fs::create_dir_all(home.join("chats")).unwrap();
    std::fs::write(home.join("chats/day.json"), "{}").unwrap();
    assert!(!automatic_history(&home));
}

#[test]
fn existing_installations_keep_their_watcher() {
    let home = tmp("existing");
    std::fs::create_dir_all(home.join("chats")).unwrap();
    std::fs::write(home.join("chats/day.json"), "{}").unwrap();
    assert!(automatic_history(&home));
}

/// A Copilot session folder. `cwd` is where the session worked.
fn session(root: &Path, id: &str, cwd: &str, name: Option<&str>, lines: &[&str]) {
    let d = root.join(id);
    std::fs::create_dir_all(&d).unwrap();
    let mut meta = format!("id: {id}\ncwd: {cwd}\n");
    if let Some(n) = name { meta.push_str(&format!("name: {n}\n")); }
    std::fs::write(d.join("workspace.yaml"), meta).unwrap();
    std::fs::write(d.join("events.jsonl"), lines.join("\n")).unwrap();
}

const START: &str = r#"{"type":"session.start","timestamp":"2026-12-11T10:00:00Z","data":{}}"#;
fn user(t: &str, at: &str) -> String { format!(r#"{{"type":"user.message","timestamp":"{at}","data":{{"content":"{t}"}}}}"#) }
fn said(t: &str) -> String { format!(r#"{{"type":"assistant.message","timestamp":"2026-12-11T10:00:05Z","data":{{"content":"{t}"}}}}"#) }
fn helper(t: &str) -> String { format!(r#"{{"type":"assistant.message","agentId":"sub-1","timestamp":"2026-12-11T10:00:06Z","data":{{"content":"{t}"}}}}"#) }

#[test]
fn keeps_what_was_said_and_leaves_out_helpers_throwaways_and_the_log() {
    let (home, sessions) = (tmp("home"), tmp("sessions"));
    let (u1, s1, s2, h, u2, s3) = (user("where are my chats?", "2026-12-11T10:00:01Z"), said("Looking."), said("Found them."), helper("internal step"), user("thanks", "2026-12-11T10:01:00Z"), said("Any time."));
    let lines = [START, "not json", &u1, &s1, &h, &s2, &u2, &s3];
    session(&sessions, "aaaaaaaa-1111", "/Users/me/project", Some("Missing chats"), &lines);
    let temp = std::env::temp_dir().join("tmp.probe").display().to_string();
    session(&sessions, "bbbbbbbb-2222", &temp, None, &[START, &user("Calculate 6 times 7", "2026-12-11T10:00:01Z"), &said("42")]);
    session(&sessions, "dddddddd-4444", "/private/tmp", None, &[START, &user("Reply with exactly three words", "2026-12-11T10:00:01Z"), &said("ok")]);
    let log_before = std::fs::read(sessions.join("aaaaaaaa-1111/events.jsonl")).unwrap();

    let done = keep(&home, &sessions, None).unwrap();
    assert_eq!(done.len(), 1, "the throwaway session is not kept");
    let Kept::New(title, n, path) = &done[0] else { panic!("expected a new keep") };
    assert_eq!((title.as_str(), *n), ("Missing chats", 4));
    assert!(path.starts_with(dir(&home)));
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(v["session_id"], "aaaaaaaa-1111");
    assert_eq!(v["turns"][1]["content"], "Looking.\n\nFound them.", "replies in one turn are joined; helper steps left out");
    assert_eq!(v["turns"][0]["role"], "user");
    assert_eq!(std::fs::read(sessions.join("aaaaaaaa-1111/events.jsonl")).unwrap(), log_before, "Copilot's log is never changed");
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(path).unwrap().permissions().mode() & 0o777, 0o600); }

    assert!(keep(&home, &sessions, None).unwrap().is_empty(), "unchanged talks are left alone");
    let record = std::fs::read_dir(home.join("record")).unwrap().filter_map(Result::ok).map(|e| std::fs::read_to_string(e.path()).unwrap()).collect::<String>();
    assert_eq!(record.matches("\"kept\"").count(), 1, "one Record line per new keep");

    let archive = std::fs::read(path).unwrap();
    session(&sessions, "aaaaaaaa-1111", "/Users/me/project", Some("Missing chats"), &[START, &u1, &s1, &s2, &u2, &said("Any")]);
    assert!(keep(&home, &sessions, None).unwrap().is_empty());
    assert_eq!(std::fs::read(path).unwrap(), archive);

    let more = user("one more", "2026-12-11T10:02:00Z");
    session(&sessions, "aaaaaaaa-1111", "/Users/me/project", Some("Missing chats, renamed"), &[START, &u1, &s1, &u2, &s3, &more]);
    let grew = keep(&home, &sessions, None).unwrap();
    assert!(matches!(&grew[..], [Kept::Grew(_, 5, p)] if p == path), "a grown talk updates its own file, even when renamed");
    assert_eq!(std::fs::read_dir(dir(&home)).unwrap().count(), 1);
}

#[test]
fn since_leaves_out_older_talks_and_cli_checks_the_day() {
    let (home, sessions) = (tmp("since-home"), tmp("since-sessions"));
    session(&sessions, "cccccccc-3333", "/Users/me", None, &[START, &user("hello", "2026-12-11T10:00:01Z"), &said("hi")]);
    assert!(keep(&home, &sessions, Some("2026-12-12")).unwrap().is_empty());
    assert_eq!(keep(&home, &sessions, Some("2026-12-11")).unwrap().len(), 1);
    let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert_eq!(cli(&home, &args(&["openrappter", "--keep-chats", "--since", "yesterday"])), Some(2));
    assert_eq!(cli(&home, &args(&["openrappter", "--record"])), None);
}

#[test]
fn keeping_again_reads_only_changed_talks() {
    let (home, sessions) = (tmp("again-home"), tmp("again-sessions"));
    let u1 = user("first talk", "2026-12-11T10:00:01Z");
    session(&sessions, "bbbbbbbb-2222", "/Users/me/a", None, &[START, &u1]);
    let mut k = Keeper::new();
    assert_eq!(k.pass(&home, &sessions, None).unwrap().len(), 1);
    // Nothing changed: nothing done.
    assert!(k.pass(&home, &sessions, None).unwrap().is_empty());
    // The talk grows: kept again.
    std::thread::sleep(std::time::Duration::from_millis(20));
    let u2 = user("more", "2026-12-11T10:02:00Z");
    session(&sessions, "bbbbbbbb-2222", "/Users/me/a", None, &[START, &u1, &u2]);
    let f = sessions.join("bbbbbbbb-2222").join("events.jsonl");
    let later = std::time::SystemTime::now() + std::time::Duration::from_secs(5);
    std::fs::File::options().write(true).open(&f).unwrap().set_modified(later).unwrap();
    let d = k.pass(&home, &sessions, None).unwrap();
    assert!(matches!(&d[..], [Kept::Grew(_, 2, _)]), "{d:?}");
    // A throwaway run is still left out.
    let temp = std::env::temp_dir().join("tmp.probe").display().to_string();
    session(&sessions, "cccccccc-3333", &temp, None, &[START, &u1]);
    assert!(k.pass(&home, &sessions, None).unwrap().is_empty());
    assert!(EVERY <= std::time::Duration::from_secs(120));
}

/// A Claude Code talk log at `<root>/<project>/<id>.jsonl`.
fn claude_log(root: &Path, project: &str, id: &str, lines: &[String]) -> PathBuf {
    let d = root.join(project);
    std::fs::create_dir_all(&d).unwrap();
    let f = d.join(format!("{id}.jsonl"));
    std::fs::write(&f, lines.join("\n")).unwrap();
    f
}
fn cl(kind: &str, id: &str, cwd: &str, extra: &str, content: serde_json::Value) -> String {
    let mut v: serde_json::Value = serde_json::from_str(&format!(r#"{{"type":"{kind}","sessionId":"{id}","timestamp":"2026-12-10T09:00:00Z","isSidechain":false{extra}}}"#)).unwrap();
    v["cwd"] = serde_json::json!(cwd);
    v["message"] = serde_json::json!({"role": kind, "content": content});
    v.to_string()
}

#[test]
fn claude_code_talks_are_kept_with_tool_steps_and_without_helpers_or_throwaways() {
    use serde_json::json;
    let (home, root) = (tmp("claude-home"), tmp("claude-projects"));
    let id = "eeeeeeee-5555";
    let cwd = "/Users/me/app";
    let lines = vec![
        r#"{"type":"summary","summary":"Fixing the build"}"#.to_string(),
        cl("user", id, cwd, r#","isMeta":true"#, json!("Caveat: meta line")),
        cl("user", id, cwd, "", json!("why does the build fail?")),
        cl("assistant", id, cwd, "", json!([{"type": "thinking", "thinking": "hidden"}, {"type": "text", "text": "Let me look."}, {"type": "tool_use", "name": "Bash", "input": {"command": "cargo build"}}])),
        cl("user", id, cwd, "", json!([{"type": "tool_result", "content": [{"type": "text", "text": "error: missing semicolon"}]}])),
        cl("assistant", id, cwd, r#","isSidechain":true"#, json!([{"type": "text", "text": "sub-agent chatter"}])),
        cl("user", id, cwd, r#","isSidechain":true"#, json!("sub-agent prompt")),
        cl("assistant", id, cwd, "", json!([{"type": "text", "text": "A semicolon is missing."}])),
        "not json".to_string(),
    ];
    let f = claude_log(&root, "-Users-me-app", id, &lines);
    let before = std::fs::read(&f).unwrap();
    // A helper's own log, one folder deeper, is not a talk.
    claude_log(&root.join("-Users-me-app").join(id), "subagents", "agent-1", &[cl("user", "x", cwd, "", json!("helper"))]);
    let temp = std::env::temp_dir().join("probe").display().to_string();
    claude_log(&root, "-tmp-probe", "ffffffff-6666", &[cl("user", "ffffffff-6666", &temp, "", json!("say ok")), cl("assistant", "ffffffff-6666", &temp, "", json!([{"type": "text", "text": "ok"}]))]);

    let done = keep_claude(&home, std::slice::from_ref(&root), None).unwrap();
    assert_eq!(done.len(), 1, "{done:?}");
    let Kept::New(title, n, path) = &done[0] else { panic!() };
    assert_eq!((title.as_str(), *n), ("Fixing the build", 2));
    assert!(path.file_name().unwrap().to_string_lossy().starts_with("2026-12-10 Fixing the build (eeeeeeee)"));
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(v["source"], "claude-code");
    assert_eq!(v["session_id"], id);
    assert_eq!(v["turns"][0]["content"], "why does the build fail?");
    assert_eq!(v["turns"][1]["content"], "Let me look.\n\nA semicolon is missing.");
    let logs = v["turns"][1]["agent_logs"].as_str().unwrap();
    assert!(logs.contains("[Bash]") && logs.contains("cargo build") && logs.contains("missing semicolon"), "{logs}");
    assert!(!v.to_string().contains("sub-agent") && !v.to_string().contains("hidden"));
    assert_eq!(std::fs::read(&f).unwrap(), before, "Claude's log is never changed");
    assert!(keep_claude(&home, std::slice::from_ref(&root), None).unwrap().is_empty(), "unchanged talks are left alone");

    let mut k = Keeper::new();
    assert!(k.pass_claude(&home, std::slice::from_ref(&root), None).unwrap().is_empty(), "already kept and unchanged");
    assert!(k.pass_claude(&home, std::slice::from_ref(&root), None).unwrap().is_empty());
    let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let empty = tmp("claude-empty-copilot");
    assert_eq!(cli(&home, &args(&["openrappter", "--keep-chats", "--since", "all", "--from", &empty.display().to_string(), "--from-claude", &root.display().to_string()])), Some(0));
}
