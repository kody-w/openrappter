//! The five built-in controllers answer through the app itself, with no account and no mind: free space, tidy, a slow
//! computer, what is here, accounts, the record, who answers, teaching, adapting, keeping and undoing. Limited
//! intelligence is the starting point, so these must work before any sign-in. One yes at a time: an offer that needs
//! the person's yes is kept as the one pending offer (for ten minutes); their next "yes" answers it.
//! When the device has accounts in its pool, every other ask goes through the switch controller, so the companion's
//! chat keeps every turn and the account that answered it.
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;

/// The one small program that runs a controller action and prints its answer. Standard library only.
const RUN: &str = r#"
import importlib.util, json, os, sys
c, action, home = sys.argv[1:]
args = json.load(sys.stdin)
root = os.path.join(home, "controllers", c); sys.path.insert(0, root)
f = os.path.join(root, c.replace("-", "_") + "_agent.py")
s = importlib.util.spec_from_file_location("builtin_" + c.replace("-", "_"), f); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
cls = [v for k, v in vars(m).items() if k.endswith("Agent") and k != "BasicAgent" and isinstance(v, type) and v.__module__ == m.__name__][0]
r = cls().perform(action=action, **args)
print(json.dumps(json.loads(r) if isinstance(r, str) else r))
"#;

/// Run one controller action. None when the controller is not here or did not answer.
pub fn run(home: &Path, controller: &str, action: &str, args: &Value) -> Option<Value> {
    let got = run_quiet(home, controller, action, args);
    // A controller that answered leaves its record in the saved chat, as an agent call does, so a claim like
    // "I found 1 other Brainstem" can be checked against what ran (the switch keeps the mind's own records).
    if controller != "switch" {
        if let Some(v) = &got { note_switch_logs(&ran_record(controller, action, v)); }
    }
    got
}

/// Run one controller action without a line in the saved chat: for the app's own background upkeep.
pub fn run_quiet(home: &Path, controller: &str, action: &str, args: &Value) -> Option<Value> {
    if !home.join("controllers").join(controller).is_dir() { return None; }
    let mut c = crate::layers::py_cmd(crate::layers::python());
    c.env("PYTHONDONTWRITEBYTECODE", "1").arg("-B").arg("-c").arg(RUN).arg(controller).arg(action).arg(home);
    let out = crate::procs::run_within_input(&mut c, args.to_string().as_bytes(), Duration::from_secs(900))?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    text.lines().rev().find_map(|l| serde_json::from_str::<Value>(l).ok())
}

/// A pool with at least one account and a cloud model: then the mind's memory is the one notebook.
pub fn pool_has_cloud(home: &Path) -> bool {
    std::fs::read_dir(home.join("accounts")).map(|mut d| d.next().is_some()).unwrap_or(false) && cloud_model(home)
}

/// One line for the saved chat: which controller ran on this computer, and what it said back.
pub fn ran_record(controller: &str, action: &str, v: &Value) -> String {
    let said: String = v["line"].as_str().or(v["summary"].as_str()).unwrap_or("").chars().take(300).collect();
    format!("On this computer: {controller} {action} ran. {said}").trim_end().to_string()
}

fn pending_path(home: &Path) -> std::path::PathBuf { home.join("pending-offer.json") }

fn keep_pending(home: &Path, controller: &str, action: &str, args: &Value) {
    if let Some(old) = std::fs::read_to_string(pending_path(home)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        if old["action"] != json!(action) || old["controller"] != json!(controller) { fate(home, &old, "replaced"); }
    }
    let p = json!({"controller": controller, "action": action, "args": args, "at": now(), "id": format!("{}-{}", now(), action)});
    let _ = std::fs::write(pending_path(home), p.to_string());
    fate(home, &p, "offered");
}

/// The fate of every proposal (offered, kept, declined, undone, expired), one line each, so the record can say how many were kept.
fn fate(home: &Path, p: &Value, what: &str) {
    use std::io::Write;
    let line = json!({"id": p["id"], "controller": p["controller"], "action": p["action"], "fate": what, "at": now()});
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(home.join("offers.jsonl")) { let _ = writeln!(f, "{line}"); }
}

/// "Of N things I offered, you kept K."
pub fn fates_line(home: &Path) -> String {
    let rows: Vec<Value> = std::fs::read_to_string(home.join("offers.jsonl")).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
    let last: std::collections::BTreeMap<String, String> = rows.iter().map(|r| (r["id"].as_str().unwrap_or("").to_string(), r["fate"].as_str().unwrap_or("").to_string())).collect();
    let n = last.len(); let count = |f: &str| last.values().filter(|v| v.as_str() == f).count();
    if n == 0 { return "I have not offered you anything yet.".into(); }
    format!("Of {n} things I offered, you kept {}. You said no to {}, {} timed out, and you undid {}. {} still wait for your yes.",
            count("kept"), count("declined"), count("expired"), count("undone"), count("offered"))
}

/// Default-on limits. Settings can make them tighter, never looser.
pub const CAPS: &[(&str, u64, &str)] = &[("adapt_tries", 3, "ways I try when I adapt a controller"),
    ("mind_starts_per_hour", 4, "times an hour I start a thinking part"), ("downloads_without_yes", 0, "downloads without your yes")];

fn caps_path(home: &Path) -> std::path::PathBuf { home.join("caps.json") }

pub fn set_cap(home: &Path, words: &str) -> Option<String> {
    let l = words.to_lowercase();
    let (key, _, what) = CAPS.iter().find(|(k, _, w)| l.contains(&k.replace('_', " ")) || l.contains(w))?;
    let want: u64 = l.split(|c: char| !c.is_ascii_digit()).find(|t| !t.is_empty())?.parse().ok()?;
    let mut caps: Value = std::fs::read_to_string(caps_path(home)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    let now_cap = caps[*key].as_u64().unwrap_or_else(|| CAPS.iter().find(|c| c.0 == *key).map(|c| c.1).unwrap_or(0));
    if want > now_cap { return Some(format!("I keep the safe limit of {now_cap} {what}. I can only make a limit tighter.")); }
    caps[*key] = json!(want); let _ = std::fs::write(caps_path(home), caps.to_string());
    Some(format!("Done. Now I allow at most {want} {what}."))
}

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// The one offer waiting for a yes. Ok(None): none. Err: it timed out (and is marked so).
fn take_pending(home: &Path) -> Result<Option<Value>, ()> {
    let Some(v) = std::fs::read_to_string(pending_path(home)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return Ok(None) };
    let _ = std::fs::remove_file(pending_path(home));
    if now().saturating_sub(v["at"].as_u64().unwrap_or(0)) > WAIT_SECS { fate(home, &v, "expired"); return Err(()); }
    Ok(Some(v))
}

/// The wait line goes before a closing question, so the question stays the last thing the person reads.
fn with_wait(out: &str) -> String {
    if out.ends_with('?') {
        if let Some(i) = out[..out.len() - 1].rfind(|c| c == '.' || c == '!') { return format!("{} {WAIT_LINE}{}", &out[..=i], &out[i + 1..]); }
    }
    format!("{out} {WAIT_LINE}")
}

const WAIT_SECS: u64 = 600;
const WAIT_LINE: &str = "I wait 10 minutes for your yes, and nothing happens without it.";

fn says_yes(t: &str) -> bool {
    let w = t.trim().trim_end_matches(['.', '!']).to_lowercase();
    ["done", "i'm done", "i am done", "signed in", "i signed in", "yes", "yes please", "yes, do it", "do it", "keep it", "yes, keep it", "ok", "okay", "sure", "go ahead"].contains(&w.as_str())
        || w.starts_with("yes,") || w.starts_with("yes ")
}

fn says_no(t: &str) -> bool { matches!(t.trim().trim_end_matches('.').to_lowercase().as_str(), "no" | "not now" | "no thanks") }

/// What a built-in ask maps to: (controller, action, args, whether its answer waits for a yes).
fn route(t: &str) -> Option<(&'static str, &'static str, Value)> {
    let l = t.to_lowercase();
    let has = |w: &[&str]| w.iter().any(|x| l.contains(x));
    // A trigger phrase inside a longer, many-part message is not a command (climb 2026-12-13).
    let focus = focused(&l);
    let after = |key: &str| -> String { l.find(key).map(|i| t[i + key.len()..].trim().trim_start_matches(':').trim().to_string()).unwrap_or_default() };
    if l.starts_with("is this plain") || l.starts_with("check plain words") || l.starts_with("check this line") {
        let text = t.splitn(2, ':').nth(1).unwrap_or("").trim().to_string();
        return Some(("teach", "check", json!({"text": text})));
    }
    if has(&["sign me in", "sign in to copilot", "sign in with github", "log me in"]) { return Some(("switch", "sign_in", json!({}))); }
    if matches!(l.trim().trim_end_matches('.'), "done" | "i'm done" | "i signed in" | "am i signed in") { return Some(("switch", "signed_in", json!({}))); }
    if has(&["fit yourself", "how i use this"]) { return Some(("teach", "first_look", json!({}))); }
    if l.starts_with("teach me") || l.contains("teach yourself") || l.contains("learn this job") {
        let src = ["teach me a new job", "teach me", "teach yourself", "learn this job"].iter().map(|k| after(k)).find(|s| !s.is_empty()).unwrap_or_default();
        return Some(("teach", "learn", json!({"source": src})));
    }
    if l.starts_with("grow ") && l.contains("with") {
        let name = l.split_whitespace().nth(1).unwrap_or("").trim_end_matches(':').to_string();
        return Some(("teach", "grow", json!({"name": name, "source": after("with"), "kind": "doc"})));
    }
    if has(&["undo"]) {
        let c = ["tidy", "find", "record", "switch", "teach"].iter().find(|c| l.contains(*c)).copied().unwrap_or("tidy");
        return Some(("teach", "undo", json!({"controller": c})));
    }
    if has(&["adapt ", "photographer", "fit tidy"]) {
        let c = ["find", "record", "switch", "teach"].iter().find(|c| l.contains(&format!("adapt {c}"))).copied().unwrap_or("tidy");
        return Some(("teach", "adapt", json!({"controller": c, "wish": t})));
    }
    if has(&["what's on this computer", "what is on this computer", "whats on this computer"]) { return Some(("find", "scan", json!({}))); }
    let kal = l.trim().trim_end_matches(['.', '?', '!']);
    if kal == "kaleidoscope" || (kal.starts_with("kaleidoscope ") && kal[13..].trim().chars().all(|c| c.is_ascii_digit())) {
        return Some(("record", "replay", json!({"text": if kal == "kaleidoscope" { "kaleidoscope 1".to_string() } else { kal.to_string() }})));
    }
    if has(&["what did you learn", "what have you learned"]) { return Some(("record", "today", json!({}))); }
    if l.starts_with("replay ") { return Some(("record", "replay", json!({"text": after("replay")}))); }
    if focus && has(&["what ais", "which ais", "what assistants", "which assistants"]) { return Some(("find", "scan", json!({}))); }
    if focus && has(&["sign-ins", "signed in", "my accounts", "what accounts", "which accounts"]) { return Some(("find", "accounts", json!({}))); }
    if focus && has(&["other account", "switch account", "next account"]) { return Some(("switch", "swap", json!({}))); }
    if focus && has(&["who answers", "who is answering"]) { return Some(("switch", "which", json!({}))); }
    if focus && has(&["set up a helper", "set up the helper", "helper on this computer", "on-device helper", "on device helper"]) && !has(&["ask the helper"]) {
        return Some(("switch", "check", json!({})));
    }
    if has(&["how much space do you use", "how much disk do you use", "your footprint", "how big are you", "how much room do you use"]) { return Some(("tidy", "footprint", json!({}))); }
    if focus && has(&["what fills", "what is filling", "what takes up"]) { return Some(("tidy", "what_fills", json!({}))); }
    // A named group: "clear the app caches", "free up the old installers", "clear the browser caches".
    // The one-scan report and the person's per-item sort (rule 3808).
    if focus && has(&["what can i clear", "what could i clear", "what can you clear", "tidy report"]) { return Some(("tidy", "report", json!({}))); }
    if focus && has(&["map my disk", "what is on my disk", "what's on my disk", "where did my space go"]) { return Some(("tidy", "map", json!({}))); }
    let nums: Vec<u64> = l.split(|c: char| !c.is_ascii_digit()).filter_map(|x| x.parse().ok()).collect();
    if (l.starts_with("clear ") || l.starts_with("delete ")) && !nums.is_empty() && l.chars().filter(|c| c.is_alphabetic()).count() < 12 {
        return Some(("tidy", "choose", json!({"nums": nums})));
    }
    if l.starts_with("keep ") && nums.len() == 1 && l.chars().filter(|c| c.is_alphabetic()).count() < 10 { return Some(("tidy", "keep_item", json!({"n": nums[0]}))); }
    if let Some(rest) = l.strip_prefix("keep ").or_else(|| l.strip_prefix("never offer ")) {
        let path = t[t.len() - rest.len()..].trim().trim_end_matches('.').to_string();
        if path.contains('/') || path.contains('\\') || path.starts_with('~') { return Some(("tidy", "keep", json!({"path": path}))); }
    }
    for (words, kind) in [("coding tool leftovers", "ai-leftovers"), ("app caches", "caches"), ("old installers", "old-installers"), ("browser caches", "browser-caches"), ("old temp", "old-temp"),
                          ("the trash", "trash"), ("recycle bin", "recycle")] {
        if focus && l.contains(words) && (l.contains("clear") || l.contains("free") || l.contains("move") || l.contains("empty") || l.contains("delete")) {
            return Some(("tidy", "tidy", json!({"only": kind})));
        }
    }
    if has(&["tidy up", "clean up", "free up"]) { return Some(("tidy", "tidy", json!({}))); }
    // To look from now on is more than to look once. Nothing here comes back by itself, so a single look may not answer as if it did.
    if has(&["keep an eye", "keep watch", "keep track", "watch my disk", "watch the disk", "watch disk", "watch my free", "watch my computer", "guard my", "monitor ", "notify me", "alert me", "warn me", "warn when", "tell me when", "tell me as soon", "tell me once", "let me know when", "let me know as soon",
             "let me know whether", "every day", "every morning", "every evening", "every night", "every hour", "every week", "each day", "each morning", "from now on"]) { return None; }
    if has(&["free space", "disk space", "space left", "room left", "how much space", "how much room"]) {
        return Some(("tidy", "health", json!({})));
    }
    if has(&["frozen", "is slow", "so slow", "running slow"]) { return Some(("tidy", "slow", json!({}))); }
    if has(&["free help", "left this month", "usage left"]) { return Some(("tidy", "usage", json!({}))); }
    None
}

/// What the person reads, from a controller's answer.
fn words(controller: &str, action: &str, r: &Value) -> String {
    if controller == "teach" && action == "check" {
        let flags: Vec<String> = r["flags"].as_array().map(|a| a.iter().filter_map(|f| f.as_str().map(String::from)).collect()).unwrap_or_default();
        return if r["ok"].as_bool() == Some(true) { "That line is plain.".into() } else { format!("Not plain yet: {}.", flags.join("; ")) };
    }
    let mut s = r["line"].as_str().unwrap_or("").to_string();
    if controller == "teach" && action == "learn" { if let Some(b) = r["badge"].as_str() { if !s.contains(b) { s = format!("{s} {b}"); } } }
    if s.is_empty() { s = "I did that.".into(); }
    s
}

/// Does this answer wait for the person's yes, and if so what runs on yes?
fn waits(controller: &str, action: &str, args: &Value, r: &Value) -> Option<(&'static str, &'static str, Value)> {
    let state = r["state"].as_str().unwrap_or("");
    let mut a = args.clone();
    match (controller, action, state) {
        ("teach", "learn", "plan") | ("teach", "first_look", "needs_yes") | ("teach", "adapt", "tests_for_yes") => {
            a["yes"] = json!("yes"); Some(("teach", if action == "learn" { "learn" } else if action == "adapt" { "adapt" } else { "first_look" }, a))
        }
        ("teach", "adapt", "waiting_for_yes") => Some(("teach", "keep", json!({"controller": args["controller"], "yes": "yes"}))),
        ("teach", "first_look", _) if r["uses"].as_array().map(|u| !u.is_empty()).unwrap_or(false) => Some(("teach", "keep", json!({"controller": "tidy", "yes": "yes"}))),
        ("switch", "check", _) if r["ready"].as_bool() == Some(false) && r["fits"].is_string() => Some(("switch", "setup", json!({"yes": "yes", "wait": true}))),
        ("switch", "sign_in", "code") => Some(("switch", "signed_in", json!({}))),
        ("switch", "signed_in", "pending") => Some(("switch", "signed_in", json!({}))),
        ("tidy", "choose", "chosen") => Some(("tidy", "clear_items", json!({"nums": r["nums"], "yes": "yes"}))),
        ("tidy", "health", _) => r["room"]["offers"].as_array().and_then(|o| o.first()).map(|o| ("tidy", "clear", json!({"what": o["what"], "yes": "yes"}))),
        ("tidy", "tidy", _) => r["offers"].as_array().and_then(|o| match args["only"].as_str() {
            Some(k) => o.iter().find(|x| x["what"] == json!(k)),
            None => o.first(),
        }).map(|o| ("tidy", "clear", json!({"what": o["what"], "yes": "yes"}))),
        _ => None,
    }
}

/// Uninstall, after a yes: stop the minds it started, remove every file it wrote outside its folder (listed in
/// installed.jsonl), then its own folder. Nothing else on the computer is touched.
pub fn uninstall(home: &Path, yes: bool) -> String {
    if !yes {
        let p = json!({"controller": "openrappter", "action": "uninstall", "args": {}, "at": now(), "id": format!("{}-uninstall", now())});
        let _ = std::fs::write(pending_path(home), p.to_string()); fate(home, &p, "offered");
        let outside: Vec<String> = std::fs::read_to_string(home.join("installed.jsonl")).unwrap_or_default().lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter_map(|v| v["path"].as_str().map(String::from)).collect();
        let others = match outside.len() { 0 => String::new(), 1 => " and 1 other thing I added".into(), n => format!(" and {n} other things I added") };
        return format!("I will remove my own folder (.openrappter in your home){others}. Your own files stay. {WAIT_LINE}");
    }
    for m in std::fs::read_dir(home.join("minds")).into_iter().flatten().flatten() {
        if let Some(pid) = std::fs::read_to_string(m.path()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["pid"].as_u64()) {
            #[cfg(unix)] { let _ = std::process::Command::new("kill").arg("-TERM").arg(format!("-{pid}")).status(); let _ = std::process::Command::new("kill").arg(pid.to_string()).status(); }
            #[cfg(windows)] { let _ = std::process::Command::new("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).status(); }
        }
    }
    for l in std::fs::read_to_string(home.join("installed.jsonl")).unwrap_or_default().lines() {
        if let Some(p) = serde_json::from_str::<Value>(l).ok().and_then(|v| v["path"].as_str().map(std::path::PathBuf::from)) {
            if p.is_dir() { let _ = std::fs::remove_dir_all(&p); } else { let _ = std::fs::remove_file(&p); }
            if let Some(parent) = p.parent() { let _ = std::fs::remove_dir(parent); }   // only if now empty
        }
    }
    std::thread::sleep(std::time::Duration::from_millis(500));
    let ok = std::fs::remove_dir_all(home).is_ok() || !home.exists();
    if ok { "I removed everything I added. Your own files stay as they were.".into() } else { "I removed most of what I added, but a file was in use. Ask me again in a minute.".into() }
}

/// True when the ask goes straight to a tool (a controller action), like "Is this plain: ...": its answer is the
/// tool's own line and nothing is added to it.
pub fn is_direct(asked: &str) -> bool { route(asked).is_some() }

/// Once, on the first answer of a new install with no Copilot sign-in: offer it, the regular Brainstem's first step.
pub fn first_offer(home: &Path, reply: &str) -> Option<String> {
    let mark = home.join("offered-sign-in");
    if mark.exists() { return None; }
    if reply.contains("github.com/login/device") || reply.to_lowercase().contains("copilot sign-in") { let _ = std::fs::write(&mark, "1"); return None; }
    let _ = std::fs::create_dir_all(home); let _ = std::fs::write(&mark, "1");
    // A helper as the mind (Copilot CLI, Claude Code) is signed in already: never ask for a second sign-in.
    let signed = crate::helper_mind::chosen(home).is_some() || crate::brainstem::has_sign_in();
    let first_win = "Try one thing now: say what fills my disk, and I show you the biggest folders.";
    Some(if signed { first_win.into() } else { format!("For full help, sign in with your GitHub Copilot: say sign me in. Until then I still tell the time, keep notes and look after this computer. {first_win}") })
}

/// The app's own answer for a built-in ask, or for any ask when the device has an account pool. None: not ours.
thread_local! {
    /// The agent_logs of the last answer the account pool (switch) gave on this thread, for the saved chat.
    static SWITCH_LOGS: std::cell::RefCell<String> = std::cell::RefCell::new(String::new());
}

/// Keep the agent_logs of a pool answer for this thread's next saved turn.
pub fn note_switch_logs(logs: &str) { SWITCH_LOGS.with(|l| *l.borrow_mut() = logs.to_string()); }

/// The agent_logs the last pool answer on this thread carried (once: taking them clears them).
pub fn take_switch_logs() -> String { SWITCH_LOGS.with(|l| std::mem::take(&mut *l.borrow_mut())) }

/// A shortcut word is an order to this app only when the whole ask is short (a command) or names the app itself.
/// "My friend told me to uninstall Zoom ... what's in Downloads?" is not "uninstall yourself" (climb 2026-12-13:
/// it offered to remove itself and waited for a yes).
/// Whose conversation this ask belongs to. Background senders (the card steward, scripted rounds) set
/// OPENRAPPTER_COMPANION so their turns never fill the owner's own history (2026-12-13: 14 of the owner's last 20
/// remembered asks were card traffic, and its style leaked into his answers).
pub fn companion() -> String {
    std::env::var("OPENRAPPTER_COMPANION").ok().map(|c| c.trim().to_lowercase())
        .filter(|c| !c.is_empty() && c.len() <= 32 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'))
        .unwrap_or_else(|| "default".into())
}

/// One focused request: a single sentence of at most 12 words, or one that names the app.
pub fn focused(l: &str) -> bool {
    let sentences = l.split(|c| matches!(c, '.' | '?' | '!' | ';' | '\n')).filter(|s| s.split_whitespace().count() > 1).count();
    (l.split_whitespace().count() <= 12 && sentences <= 1) || meant_for_me(l)
}

pub fn meant_for_me(l: &str) -> bool {
    let words = l.split_whitespace().count();
    words <= 6 || ["openrappter", "yourself", "your abilities", "your own", "this app", "you have", "do you have"].iter().any(|w| l.contains(w))
}

pub fn answer(home: &Path, asked: &str) -> Option<String> {
    let _ = take_switch_logs();   // each ask starts with no record: one left by a card or job never sticks to it
    SWITCH_LOGS.with(|l| l.borrow_mut().clear());
    if says_no(asked) && pending_path(home).exists() {
        if let Ok(Some(p)) = take_pending(home) { fate(home, &p, "declined"); }
        return Some("OK, I left it as it is.".into());
    }
    if says_yes(asked) {
        match take_pending(home) {
            Err(()) => return Some("That offer timed out after 10 minutes, so I did nothing. Ask me again.".into()),
            Ok(Some(p)) if p["controller"] == json!("openrappter") => { fate(home, &p, "kept"); return Some(uninstall(home, true)); }
            Ok(Some(p)) => {
                let (c, a, args) = (p["controller"].as_str()?.to_string(), p["action"].as_str()?.to_string(), p["args"].clone());
                let r = run(home, &c, &a, &args)?;
                let next = waits(&c, &a, &args, &r).filter(|(c2, a2, _)| !(*c2 == c && *a2 == a));
                if !(a == "signed_in" && r["state"] == json!("pending")) { fate(home, &p, if next.is_some() { "accepted" } else { "kept" }); }
                let mut out = words(&c, &a, &r);
                if let Some((c2, a2, args2)) = next { keep_pending(home, c2, a2, &args2); out = with_wait(&out); }
                return Some(out);
            }
            Ok(None) => {}
        }
    }
    let l = asked.to_lowercase();
    // "Something's wrong": a report with nothing private in it, and one card to send it (trouble.rs).
    if crate::trouble::is_report_ask(asked) { return Some(crate::trouble::answer(home)); }
    if l.contains("uninstall") && meant_for_me(&l) { return Some(uninstall(home, false)); }
    // The estate: the other Brainstems on this computer, each offered again on a card (estate.rs).
    if crate::estate::is_find_ask(asked) { return Some(crate::estate::answer(home)); }
    if crate::estate::is_own_ask(asked) { return crate::estate::apply(home, "estate:own:"); }
    if crate::feed::is_feed_ask(asked) { return Some(crate::feed::answer(home)); }
    // Ability shelves: how many it has, and one step back.
    if l.contains("abilities") && !l.contains("undo") && meant_for_me(&l) {
        let a = crate::shelves::agents_dir(home);
        return Some(if a.is_dir() { crate::shelves::line(&a) } else { "I have no abilities yet. Sign in, and I set up my own.".into() });
    }
    if l.contains("undo") && (l.contains("shelves") || l.contains("shelf")) {
        let n = crate::shelves::undo(home, &crate::shelves::agents_dir(home));
        return Some(if n == 0 { "There is nothing on the shelves to put back.".into() } else { format!("I put {n} abilities back where they were.") });
    }
    if l.contains("how many") && (l.contains("offer") || l.contains("suggest")) || l.contains("what did you offer") { return Some(fates_line(home)); }
    if (l.starts_with("set ") || l.starts_with("limit ")) && l.chars().any(|c| c.is_ascii_digit()) { if let Some(s) = set_cap(home, asked) { return Some(s); } }
    if let Some((c, a, args)) = route(asked) {
        if let Some(r) = run(home, c, a, &args) {
            if c == "teach" && a == "undo" {   // an undo closes the kept offer it reverses
                let rows = std::fs::read_to_string(home.join("offers.jsonl")).unwrap_or_default();
                if let Some(k) = rows.lines().rev().filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|r| r["fate"] == json!("kept")) { fate(home, &k, "undone"); }
            }
            let mut out = words(c, a, &r);
            if let Some((c2, a2, args2)) = waits(c, a, &args, &r) { keep_pending(home, c2, a2, &args2); out = with_wait(&out); }
            return Some(out);
        }
    }
    // Things the app knows for certain answer here in every tier; a small helper made these up when it was asked instead.
    if matches!(l.trim().trim_end_matches(['?', '.', '!']), "who are you" | "what are you") {
        return Some("I'm OpenRappter, a helper that lives on your computer. The AI that eats other AIs. Specialization is for insects. I keep notes, look after this computer, and think with the AI you connect.".into());
    }
    if l.contains("how do i sign in") || l.contains("how do i log in") {
        return Some("Say sign me in. I show you a GitHub code, and you type it at github.com/login/device.".into());
    }
    // One notebook. With a cloud model in the pool, remembering, forgetting and "what's my ..." all go to the mind's
    // memory (day run 2026-12-13: "remember" went to this computer's fact book, the correction to the mind, and
    // "what's my sister's name?" read the stale fact book back). Without one, they stay in the fact book on this
    // computer (never a small helper's guess).
    let one_notebook = pool_has_cloud(home);
    if !one_notebook {
        if ["remember ", "remember:", "make a note", "note:", "forget "].iter().any(|p| l.trim_start().starts_with(p)) { return None; }
        if ["what is my ", "what's my ", "whats my ", "who is my ", "where is my "].iter().any(|p| l.trim_start().starts_with(p)) {
            let book = crate::factbook::FactBook::for_this_mind(home);
            if let Some(said) = crate::factbook::recall(&book, asked) { return Some(said); }   // kept here: no model needed
        }
    }

    if crate::settings::get(home, "relay").is_some() { return None; }
    // With accounts in the pool, every other ask goes through switch: the companion keeps each turn and who answered.
    let pool = home.join("accounts");
    if std::fs::read_dir(&pool).map(|mut d| d.next().is_some()).unwrap_or(false) {
        // Hard stop for a pool with no cloud model (only the helper on this computer): it made these up when asked.
        if !cloud_model(home) {
            if l.contains("plan my day") || l.contains("plan my week") {
                return Some("I can't see your calendar from here. Tell me your three most important tasks, and I put them in order.".into());
            }
            if ["weather", "forecast", "news", "stock price", "score of", "headlines"].iter().any(|w| l.contains(w)) {
                return Some("I can't see live information like that from here. A weather or news app has it.".into());
            }
            if let Some(v) = arithmetic(&l) { return Some(v); }
        }
        // The plain-words rule rides on every ask to a model: short sentences, active voice.
        // Facts written to this computer's fact book before there was one notebook still reach the mind.
        let notes = if one_notebook { crate::factbook::FactBook::for_this_mind(home).preamble() } else { String::new() };
        let text = format!("{notes}{asked}\n\nAnswer in short, plain sentences of under 20 words each, in active voice.");
        let r = run(home, "switch", "ask", &json!({"text": text, "companion": companion()}))?;
        // The mind's record of which agents ran rides along to the saved chat (driver::save_turn_from).
        note_switch_logs(r["agent_logs"].as_str().unwrap_or(""));
        return Some(words("switch", "ask", &r));
    }
    None
}

/// The one plain line every reply carries while no model is answering (rule 3741).
pub const NO_MODEL: &str = "I have no AI to think with right now, so I can only do a few built-in things.";

/// The marker goes before a closing question, so a question stays the last thing read; else at the end.
pub fn with_marker(out: &str) -> String {
    if out.contains(NO_MODEL) { return out.to_string(); }
    if out.ends_with('?') {
        if let Some(i) = out[..out.len() - 1].rfind(|c| c == '.' || c == '!') { return format!("{} {NO_MODEL}{}", &out[..=i], &out[i + 1..]); }
    }
    format!("{out} {NO_MODEL}")
}

/// Is any model able to answer right now? An account in the pool that can think and is not used up, or a mind that
/// answers at its address. Only looks: never starts anything.
/// A cloud model (a Copilot sign-in that is not used up) can answer.
pub fn cloud_model(home: &Path) -> bool {
    std::fs::read_dir(home.join("accounts").join("copilot")).into_iter().flatten().flatten().any(|f| {
        std::fs::read_to_string(f.path().join("account.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).map(|a| {
            let tripped = a["tripped_until"].as_str().map(|u| u > today().as_str()).unwrap_or(false) || a["used_up"].as_bool() == Some(true);
            !tripped && (a["kernel_home"].is_string() || a["token_file"].is_string() || a["mind_url"].is_string())
        }).unwrap_or(false)
    })
}

pub fn model_connected(home: &Path) -> bool {
    // A helper the person chose as the mind thinks with its own model.
    if let Some(k) = crate::helper_mind::chosen(home) { if crate::helper_mind::ready(k).is_some() { return true; } }
    for f in std::fs::read_dir(home.join("accounts")).into_iter().flatten().flatten().flat_map(|t| std::fs::read_dir(t.path()).into_iter().flatten().flatten()) {
        let Some(a) = std::fs::read_to_string(f.path().join("account.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
        let tripped = a["tripped_until"].as_str().map(|u| u > today().as_str()).unwrap_or(false) || a["used_up"].as_bool() == Some(true);
        let thinks = a["tool"] == json!("ollama") || (a["tool"] == json!("copilot") && (a["kernel_home"].is_string() || a["token_file"].is_string() || a["mind_url"].is_string()));
        if thinks && !tripped { return true; }
    }
    let mut urls = vec![crate::mind::own_mind_url()];
    // The Brainstem chosen with `--estate use` thinks for the creature as well.
    if let Some(u) = crate::estate::chosen(home) { urls.push(u); }
    if let Ok(m) = std::env::var("OPENRAPPTER_MIND") { if !m.is_empty() { urls.push(m); } }
    urls.iter().any(|u| answers_health(u))
}

/// A mind is there only if it answers /health like a mind does. An open port alone proves nothing (on one Windows PC
/// something else listens on port 1).
pub fn answers_health(url: &str) -> bool {
    use std::io::{Read, Write};
    let hp = url.trim_start_matches("http://").trim_end_matches('/');
    let Ok(addr) = hp.parse::<std::net::SocketAddr>() else { return false };
    if addr.port() == 0 || (!crate::no_ui::allowed() && crate::mind::PERSON_PORTS.contains(&addr.port())) { return false; }
    let Ok(mut s) = std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(300)) else { return false };
    let _ = s.set_read_timeout(Some(std::time::Duration::from_millis(1500)));
    if s.write_all(format!("GET /health HTTP/1.0\r\nHost: {hp}\r\n\r\n").as_bytes()).is_err() { return false; }
    let mut buf = Vec::new(); let _ = s.take(64 * 1024).read_to_end(&mut buf);
    let t = String::from_utf8_lossy(&buf);
    t.starts_with("HTTP/1.") && t.contains(" 200") && t.contains("\"status\"")
}

fn today() -> String {
    let d = (now() / 86400) as i64;   // civil date from days since 1970 (UTC is close enough for a monthly reset)
    let (z, era) = (d + 719468, (d + 719468).div_euclid(146097)); let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153; let day = doy - (153 * mp + 2) / 5 + 1; let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, day)
}

/// Simple arithmetic the app does itself (a small helper said 17 x 23 is 251): "what is 17 times 23", "12 + 30".
pub fn arithmetic(l: &str) -> Option<String> {
    let t = l.trim().trim_end_matches(['?', '.']).trim_start_matches("what is ").trim_start_matches("what's ").replace(" times ", " * ")
        .replace(" multiplied by ", " * ").replace(" plus ", " + ").replace(" minus ", " - ").replace(" divided by ", " / ").replace('x', " * ");
    let p: Vec<&str> = t.split_whitespace().collect();
    if p.len() != 3 { return None; }
    let (a, b) = (p[0].parse::<f64>().ok()?, p[2].parse::<f64>().ok()?);
    let v = match p[1] { "*" => a * b, "+" => a + b, "-" => a - b, "/" if b != 0.0 => a / b, _ => return None };
    let n = if v.fract() == 0.0 { format!("{}", v as i64) } else { format!("{:.4}", v).trim_end_matches('0').to_string() };
    Some(format!("{} {} {} is {n}.", p[0], match p[1] { "*" => "times", "+" => "plus", "-" => "minus", _ => "divided by" }, p[2]))
}

#[cfg(test)]
mod shortcut_tests {
    use super::meant_for_me;

    #[test]
    fn a_word_inside_a_longer_ask_is_not_an_order() {
        assert!(!meant_for_me("my friend told me to uninstall zoom because it's slow. anyway, what's the newest file in my downloads?"));
        assert!(!meant_for_me("i read that ai abilities are overhyped. what's my battery at?"));
    }

    #[test]
    fn compound_messages_are_not_commands_but_focused_asks_are() {
        use super::focused;
        assert!(!focused("i signed in to my bank's other account yesterday. what's my battery at?"));
        assert!(!focused("my friend asked what takes up space on his phone. anyway how many files are on my desktop?"));
        assert!(focused("switch to my other account"));
        assert!(focused("where did my space go on this mac"));
        assert!(focused("what can i clear?"));
    }

    #[test]
    fn background_senders_get_their_own_companion() {
        std::env::remove_var("OPENRAPPTER_COMPANION");
        assert_eq!(super::companion(), "default");
        std::env::set_var("OPENRAPPTER_COMPANION", "steward");
        assert_eq!(super::companion(), "steward");
        std::env::set_var("OPENRAPPTER_COMPANION", "../../etc");
        assert_eq!(super::companion(), "default", "a name that could leave the companions folder is ignored");
        std::env::remove_var("OPENRAPPTER_COMPANION");
    }

    #[test]
    fn short_commands_and_asks_about_the_app_still_work() {
        assert!(meant_for_me("uninstall"));
        assert!(meant_for_me("please uninstall yourself"));
        assert!(meant_for_me("what abilities do you have"));
        assert!(meant_for_me("i want to uninstall openrappter from this mac because i'm switching computers next week"));
    }
}

#[cfg(test)]
mod record_tests {
    use super::{note_switch_logs, ran_record, take_switch_logs};
    use serde_json::json;

    #[test]
    fn a_controller_answer_leaves_a_checkable_record() {
        // Day run 2026-12-13: "I found 1 other Brainstem" was saved with no record, so no one could check it.
        let r = ran_record("find", "brainstems", &json!({"line": "I found 1 other Brainstem."}));
        assert_eq!(r, "On this computer: find brainstems ran. I found 1 other Brainstem.");
    }

    #[test]
    fn a_record_is_taken_once() {
        note_switch_logs("On this computer: tidy space ran.");
        assert!(take_switch_logs().contains("tidy space"));
        assert_eq!(take_switch_logs(), "", "a second turn must not inherit the first turn's record");
    }
}

#[cfg(test)]
mod one_notebook_tests {
    use super::{answer, pool_has_cloud};

    fn home(with_cloud: bool) -> std::path::PathBuf {
        let h = std::env::temp_dir().join(format!("orp-notebook-{}-{}", std::process::id(), with_cloud));
        let _ = std::fs::remove_dir_all(&h);
        let a = h.join("accounts").join(if with_cloud { "copilot" } else { "ollama" }).join("one");
        std::fs::create_dir_all(&a).unwrap();
        let acct = if with_cloud { r#"{"tool":"copilot","mind_url":"http://127.0.0.1:9"}"# } else { r#"{"tool":"ollama"}"# };
        std::fs::write(a.join("account.json"), acct).unwrap();
        std::fs::create_dir_all(h.join("memory")).unwrap();
        h
    }

    #[test]
    fn with_a_cloud_model_the_fact_book_never_answers_whats_my() {
        // Day run 2026-12-13: "what's my sister's name?" read a stale fact book while the mind had the correction.
        let h = home(true);
        let book = crate::factbook::FactBook::for_this_mind(&h);
        assert!(book.add("my sister's name is Priyanka"));
        assert!(pool_has_cloud(&h));
        let said = answer(&h, "What's my sister's name?").unwrap_or_default();
        assert!(!said.contains("Priyanka"), "the fact book answered instead of the one notebook: {said}");
    }

    #[test]
    fn without_a_cloud_model_the_fact_book_still_answers() {
        let h = home(false);
        let book = crate::factbook::FactBook::for_this_mind(&h);
        assert!(book.add("my sister's name is Priya"));
        assert!(!pool_has_cloud(&h));
        assert!(answer(&h, "What's my sister's name?").unwrap_or_default().contains("Priya"));
    }
}
