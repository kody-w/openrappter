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
c, action, args, home = sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), sys.argv[4]
root = os.path.join(home, "controllers", c); sys.path.insert(0, root)
f = os.path.join(root, c.replace("-", "_") + "_agent.py")
s = importlib.util.spec_from_file_location("builtin_" + c.replace("-", "_"), f); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
cls = [v for k, v in vars(m).items() if k.endswith("Agent") and k != "BasicAgent" and isinstance(v, type) and v.__module__ == m.__name__][0]
r = cls().perform(action=action, **args)
print(json.dumps(json.loads(r) if isinstance(r, str) else r))
"#;

/// Run one controller action. None when the controller is not here or did not answer.
pub fn run(home: &Path, controller: &str, action: &str, args: &Value) -> Option<Value> {
    if !home.join("controllers").join(controller).is_dir() { return None; }
    let mut c = crate::layers::py_cmd(crate::layers::python());
    c.env("PYTHONDONTWRITEBYTECODE", "1").arg("-B").arg("-c").arg(RUN).arg(controller).arg(action).arg(args.to_string()).arg(home);
    let out = crate::procs::run_within(&mut c, Duration::from_secs(900))?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    text.lines().rev().find_map(|l| serde_json::from_str::<Value>(l).ok())
}

fn pending_path(home: &Path) -> std::path::PathBuf { home.join("pending-offer.json") }

fn keep_pending(home: &Path, controller: &str, action: &str, args: &Value) {
    let _ = std::fs::write(pending_path(home), json!({"controller": controller, "action": action, "args": args, "at": now()}).to_string());
}

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

fn take_pending(home: &Path) -> Option<Value> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(pending_path(home)).ok()?).ok()?;
    let _ = std::fs::remove_file(pending_path(home));
    (now().saturating_sub(v["at"].as_u64().unwrap_or(0)) <= 600).then_some(v)
}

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
    let after = |key: &str| -> String { l.find(key).map(|i| t[i + key.len()..].trim().trim_start_matches(':').trim().to_string()).unwrap_or_default() };
    if l.starts_with("is this plain") || l.starts_with("check plain words") || l.starts_with("check this line") {
        let text = t.splitn(2, ':').nth(1).unwrap_or("").trim().to_string();
        return Some(("teach", "check", json!({"text": text})));
    }
    if has(&["sign me in", "sign in to copilot", "sign in with github", "log me in"]) { return Some(("switch", "sign_in", json!({}))); }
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
    if has(&["what did you learn", "what have you learned"]) { return Some(("record", "today", json!({}))); }
    if l.starts_with("replay ") { return Some(("record", "replay", json!({"text": after("replay")}))); }
    if has(&["what ais", "which ais", "what assistants", "which assistants"]) { return Some(("find", "scan", json!({}))); }
    if has(&["sign-ins", "signed in", "my accounts", "what accounts", "which accounts"]) { return Some(("find", "accounts", json!({}))); }
    if has(&["other account", "switch account", "next account"]) { return Some(("switch", "swap", json!({}))); }
    if has(&["who answers", "who is answering"]) { return Some(("switch", "which", json!({}))); }
    if has(&["set up a helper", "set up the helper", "helper on this computer", "on-device helper", "on device helper"]) && !has(&["ask the helper"]) {
        return Some(("switch", "check", json!({})));
    }
    if has(&["what fills", "what is filling", "what takes up"]) { return Some(("tidy", "what_fills", json!({}))); }
    if has(&["tidy up", "clean up", "free up"]) { return Some(("tidy", "tidy", json!({}))); }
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
        ("tidy", "tidy", _) => r["offers"].as_array().and_then(|o| o.first()).map(|o| ("tidy", "clear", json!({"what": o["what"], "yes": "yes"}))),
        _ => None,
    }
}

/// Once, on the first answer of a new install with no Copilot sign-in: offer it, the regular Brainstem's first step.
pub fn first_offer(home: &Path, reply: &str) -> Option<String> {
    let mark = home.join("offered-sign-in");
    if mark.exists() { return None; }
    if reply.contains("github.com/login/device") || reply.to_lowercase().contains("copilot sign-in") { let _ = std::fs::write(&mark, "1"); return None; }
    let _ = std::fs::create_dir_all(home); let _ = std::fs::write(&mark, "1");
    let signed = [home.join("kernel/src/rapp_brainstem/.copilot_token"), crate::needs::home().join(".brainstem/src/rapp_brainstem/.copilot_token")].iter().any(|p| p.is_file());
    (!signed).then(|| "For full help, sign in with your GitHub Copilot: say sign me in. Until then I still tell the time, keep notes and look after this computer.".into())
}

/// The app's own answer for a built-in ask, or for any ask when the device has an account pool. None: not ours.
pub fn answer(home: &Path, asked: &str) -> Option<String> {
    if says_no(asked) && pending_path(home).exists() { let _ = std::fs::remove_file(pending_path(home)); return Some("OK, I left it as it is.".into()); }
    if says_yes(asked) {
        if let Some(p) = take_pending(home) {
            let (c, a, args) = (p["controller"].as_str()?.to_string(), p["action"].as_str()?.to_string(), p["args"].clone());
            let r = run(home, &c, &a, &args)?;
            if let Some((c2, a2, args2)) = waits(&c, &a, &args, &r) { if !(c2 == c && a2 == a) { keep_pending(home, c2, a2, &args2); } }
            return Some(words(&c, &a, &r));
        }
    }
    if let Some((c, a, args)) = route(asked) {
        if let Some(r) = run(home, c, a, &args) {
            if let Some((c2, a2, args2)) = waits(c, a, &args, &r) { keep_pending(home, c2, a2, &args2); }
            return Some(words(c, a, &r));
        }
    }
    // With accounts in the pool, every other ask goes through switch: the companion keeps each turn and who answered.
    let pool = home.join("accounts");
    if std::fs::read_dir(&pool).map(|mut d| d.next().is_some()).unwrap_or(false) {
        let r = run(home, "switch", "ask", &json!({"text": asked, "companion": "default"}))?;
        return Some(words("switch", "ask", &r));
    }
    None
}
