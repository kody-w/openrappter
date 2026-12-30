//! Beside any AI: OpenRappter hands work to the person's other AIs, never replacing them. Each one runs headless with
//! its own sign-in and its own permission rules, in a fresh folder of its own under `~/.openrappter/handoff/`, and its
//! answer comes back as text. OpenRappter never changes another AI's settings here (that is only `connect`).
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

/// (name, program, how it takes one task headless, what people call it).
pub const AIS: &[(&str, &str, &[&str], &str)] = &[
    ("copilot", "copilot", &["-p"], "GitHub Copilot CLI"),
    ("claude", "claude", &["-p"], "Claude Code"),
    ("codex", "codex", &["exec"], "Codex CLI"),
    ("gemini", "gemini", &["-p"], "Gemini CLI"),
];

fn dirs() -> Vec<PathBuf> {
    let mut d = vec![];
    if let Some(extra) = std::env::var_os("OPENRAPPTER_BESIDE_PATH") { d.extend(std::env::split_paths(&extra)); }
    d.extend(crate::find::search_dirs());
    d
}

/// The other AIs on this computer that can take a task: (name, label, program).
pub fn present() -> Vec<(String, String, PathBuf)> {
    let d = dirs();
    AIS.iter().filter_map(|(name, prog, _, label)| crate::find::which(prog, &d).map(|p| (name.to_string(), label.to_string(), p))).collect()
}

pub fn list_json() -> Value {
    json!(present().iter().map(|(n, l, _)| json!({"ai": n, "name": l})).collect::<Vec<_>>())
}

/// Hand one task to another AI and wait for its answer.
pub fn handoff(ai: &str, task: &str, limit: Duration) -> Result<String, String> {
    let Some((_, prog, flags, label)) = AIS.iter().find(|a| a.0 == ai) else { return Err(format!("I don't know an AI called {ai}.")) };
    let program = crate::find::which(prog, &dirs()).ok_or_else(|| format!("{label} isn't on this computer."))?;
    if task.trim().is_empty() { return Err("Say what to hand over.".into()); }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let room = crate::needs::home().join(".openrappter").join("handoff").join(format!("{ai}-{stamp}"));
    std::fs::create_dir_all(&room).map_err(|e| e.to_string())?;
    let mut c = std::process::Command::new(&program);
    c.args(*flags).arg(task).current_dir(&room).stdin(std::process::Stdio::null());
    let out = crate::procs::run_within(&mut c, limit).ok_or_else(|| format!("{label} didn't answer within {}s.", limit.as_secs()))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let _ = std::fs::write(room.join("answer.txt"), &text);
    if !out.status.success() && text.is_empty() { return Err(format!("{label} stopped: {}", String::from_utf8_lossy(&out.stderr).trim())); }
    Ok(text)
}

/// `openrappter handoff [<ai> "<task>"]`: with no task, lists the AIs here.
pub fn cli(args: &[String]) -> i32 {
    let rest: Vec<&String> = args.iter().skip_while(|a| *a != "handoff").skip(1).collect();
    if rest.len() < 2 {
        let p = present();
        if p.is_empty() { println!("No other AI is on this computer yet."); }
        for (n, l, _) in p { println!("{n}: {l}"); }
        return 0;
    }
    match handoff(rest[0], &rest[1..].iter().map(|s| s.as_str()).collect::<Vec<_>>().join(" "), Duration::from_secs(600)) {
        Ok(t) => { println!("{t}"); 0 }
        Err(e) => { eprintln!("{e}"); 1 }
    }
}
