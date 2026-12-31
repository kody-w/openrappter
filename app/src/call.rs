//! `openrappter --call '<json>'` (or `-` for standard input): run one agent file's `perform()` directly, with no
//! model, in the same shape as the cloud Brainstem's direct trigger: `{"agent", "action"?, "parameters"?, "user_guid"?}`.
//! Work that needs no judgment is a static call; the model wakes only where an agent asks for it. Each call is kept
//! in today's chat with the agent's fingerprint and what it said (Working Sets: what ran, not only what was said).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Every agent file a call may name: the ones on offer to a mind, plus each controller's own agent files.
fn candidates(home: &Path) -> Vec<Value> {
    let mut defs = crate::jobs::agents_on_offer(home);
    let files: Vec<PathBuf> = std::fs::read_dir(home.join("controllers")).into_iter().flatten().flatten()
        .flat_map(|c| std::fs::read_dir(c.path()).into_iter().flatten().flatten().map(|f| f.path()))
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with("_agent.py"))).collect();
    defs.extend(crate::jobs::defs_of(&files));
    defs
}

/// Run one call. Ok(answer JSON) or Err(answer JSON); both are printed whole.
pub fn run(home: &Path, payload: &Value) -> Result<Value, Value> {
    let fail = |e: String| json!({"status": "error", "error": e});
    let agent = payload["agent"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| fail("Say which agent: {\"agent\": \"Name\"}".into()))?;
    let mut params = match &payload["parameters"] { Value::Null => json!({}), v @ Value::Object(_) => v.clone(), _ => return Err(fail("parameters must be an object".into())) };
    if let Some(a) = payload["action"].as_str() { params["action"] = json!(a); }
    if let Some(g) = payload["user_guid"].as_str() { params["user_guid"] = json!(g); }
    let all = candidates(home);
    let def = all.iter().find(|d| d["name"] == agent).ok_or_else(|| fail(format!("No agent called {agent}. Ask: openrappter --call-list")))?;
    let file = PathBuf::from(def["file"].as_str().unwrap_or(""));
    let sha = crate::premium::sha256_hex(&std::fs::read(&file).map_err(|e| fail(e.to_string()))?);
    let said = crate::jobs::run_agent_file(&file, &params);
    let (outcome, text) = match &said { Ok(Value::String(s)) => ("returned", s.clone()), Ok(v) => ("returned", v.to_string()), Err(e) => ("raised", e.clone()) };
    let asked = format!("call {agent}{}", payload["action"].as_str().map(|a| format!(".{a}")).unwrap_or_default());
    let logs = json!({"agent": agent, "file": file.file_name().map(|n| n.to_string_lossy().to_string()), "sha256": sha, "parameters": params, "outcome": outcome}).to_string();
    crate::driver::save_turn_from(&home.join("chats"), None, &asked, &text, crate::driver::sent_by_check(), &format!("[{agent}] {logs}"));
    match said {
        Ok(v) => Ok(json!({"status": "success", "agent": agent, "sha256": sha, "response": v})),
        Err(e) => Err(json!({"status": "error", "agent": agent, "sha256": sha, "error": e})),
    }
}

/// `--call <json|->` and `--call-list`. Some(exit code) when one was given.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if args.iter().any(|a| a == "--call-list") {
        for d in candidates(home) { println!("{:<28} {}", d["name"].as_str().unwrap_or(""), crate::past::one_line(d["description"].as_str().unwrap_or(""), 90)); }
        return Some(0);
    }
    let i = args.iter().position(|a| a == "--call")?;
    let raw = match args.get(i + 1).map(String::as_str) {
        Some("-") | None => { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut s); s }
        Some(s) => s.to_string(),
    };
    let out = match serde_json::from_str::<Value>(&raw) { Ok(p) => run(home, &p), Err(e) => Err(json!({"status": "error", "error": format!("not JSON: {e}")})) };
    match out { Ok(v) => { println!("{v}"); Some(0) } Err(v) => { println!("{v}"); Some(1) } }
}
