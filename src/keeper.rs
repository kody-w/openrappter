//! L2, the keeper: OpenRappter's one client for RarKeeper, through its published interface only: the `rar-keeper`
//! program with `--json` (contract `rar-keeper.v1`, envelope schema `rar-keeper/1`). OpenRappter requires the keeper
//! (LAYERS.md): it ensures it before starting, and when it or the Brainstem goes down it shows one plain line and asks
//! the keeper's own `ensure` to heal, never doing the keeper's job itself.
//!
//! The Keep panel (agents filed, loose agents, undo) and the keeper's `needs` queue (shown as Decide cards) both come
//! from here. Tests run against `fakes/fake_rar_keeper.py`, a recorded fake of the real program's output.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const CONTRACT: &str = "rar-keeper.v1";
pub const REQUIRES: &str = ">=1 <2";
pub const SCHEMA: &str = "rar-keeper/1";
pub const PROGRAM: &str = "rar-keeper";

/// The one plain line shown while the keeper isn't answering.
pub const DOWN_LINE: &str = "Your keeper isn't running";
/// Decision-card source for the keeper's questions: they wait for the person's click, like every decision.
pub const CARD_SOURCE: &str = "keeper";

#[derive(Clone, Debug, PartialEq)]
pub enum KeeperError {
    /// No keeper program on this computer.
    Missing,
    /// It ran but said no (its exit number and words).
    Said(i32, String),
    /// It didn't run, didn't finish in time, or its output wasn't the envelope.
    Broken(String),
}

/// One answer from the keeper: the `rar-keeper/1` envelope.
#[derive(Clone, Debug, PartialEq)]
pub struct Envelope { pub command: String, pub ok: bool, pub exit: i32, pub data: Value }

/// Read one envelope, checking it against the contract's required keys and schema name.
pub fn parse(out: &str) -> Result<Envelope, KeeperError> {
    let v: Value = serde_json::from_str(out.trim()).map_err(|e| KeeperError::Broken(format!("not JSON: {e}")))?;
    if v["schema"] != json!(SCHEMA) { return Err(KeeperError::Broken(format!("schema is {}, want {SCHEMA}", v["schema"]))); }
    let (Some(command), Some(ok), Some(exit)) = (v["command"].as_str(), v["ok"].as_bool(), v["exit"].as_i64()) else {
        return Err(KeeperError::Broken("the envelope is missing command, ok or exit".into()));
    };
    if !v["data"].is_object() { return Err(KeeperError::Broken("the envelope has no data object".into())); }
    Ok(Envelope { command: command.into(), ok, exit: exit as i32, data: v["data"].clone() })
}

/// Where the keeper program is: `OPENRAPPTER_KEEPER_BIN`, then the copy inside this app, then the usual places.
pub fn program() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("OPENRAPPTER_KEEPER_BIN").map(PathBuf::from).filter(|p| !p.as_os_str().is_empty()) {
        return p.is_file().then_some(p);
    }
    // Tests, proofs and redirected homes only ever use a keeper they name.
    if !crate::no_ui::allowed() { return None; }
    let name = if cfg!(windows) { "rar-keeper.exe" } else { PROGRAM };
    let mut dirs = vec![];
    if let Ok(me) = std::env::current_exe() {
        if let Some(d) = me.parent() { dirs.push(d.to_path_buf()); if let Some(c) = d.parent() { dirs.push(c.join("Resources")); } }
    }
    let home = crate::needs::home();
    dirs.extend([home.join(".rar-keeper").join("bin"), home.join(".local").join("bin"), home.join(".cargo").join("bin")]);
    dirs.extend(crate::find::search_dirs());
    dirs.into_iter().map(|d| d.join(name)).find(|p| p.is_file())
}

/// Run one keeper command with `--json` and read its envelope. Exit 3 ("needs a person") and 4 are answers, not errors.
pub fn run(args: &[&str], limit: Duration) -> Result<Envelope, KeeperError> {
    let bin = program().ok_or(KeeperError::Missing)?;
    let mut c = std::process::Command::new(&bin);
    c.args(args).arg("--json").stdin(std::process::Stdio::null());
    let out = crate::procs::run_within(&mut c, limit).ok_or_else(|| KeeperError::Broken(format!("{PROGRAM} didn't finish within {}s", limit.as_secs())))?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let env = parse(&text).map_err(|e| match e {
        KeeperError::Broken(why) if text.trim().is_empty() => KeeperError::Broken(format!("no answer ({why}); {}", String::from_utf8_lossy(&out.stderr).trim())),
        other => other,
    })?;
    if env.exit == 1 || env.exit == 2 { return Err(KeeperError::Said(env.exit, env.data.to_string())); }
    Ok(env)
}

fn quick(args: &[&str]) -> Result<Envelope, KeeperError> { run(args, Duration::from_secs(60)) }

// ---- Ensure, then heal ----

/// Ask the keeper to make sure the Brainstem is installed and answering (its `brainstem ensure`).
pub fn ensure_brainstem() -> Result<Envelope, KeeperError> { run(&["brainstem", "ensure"], Duration::from_secs(300)) }

/// Ask the keeper to make sure it is set up and running (its idempotent `init`, which also ensures the Brainstem).
pub fn ensure() -> Result<Envelope, KeeperError> { run(&["init"], Duration::from_secs(600)) }

/// Heal a keeper that is installed but not answering: start its own service again.
pub fn heal() -> Result<Envelope, KeeperError> { run(&["service", "start"], Duration::from_secs(60)) }

#[derive(Clone, Debug, PartialEq)]
pub enum State { Up(Value), Down(String) }

impl State {
    pub fn up(&self) -> bool { matches!(self, State::Up(_)) }
    pub fn line(&self) -> Option<&'static str> { if self.up() { None } else { Some(DOWN_LINE) } }
}

/// Whether the keeper answers (its `doctor`, read only).
pub fn state() -> State {
    match quick(&["doctor"]) { Ok(e) => State::Up(e.data), Err(e) => State::Down(format!("{e:?}")) }
}

// ---- The Keep panel ----

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Keep {
    /// Recent changes the keeper made, newest first: (id, plain line, undone).
    pub filed: Vec<(String, String, bool)>,
    /// Agents on this computer that aren't filed yet.
    pub loose: Vec<String>,
    pub loose_count: usize,
    /// The id `undo` would take back (the newest change not yet undone).
    pub undo: Option<String>,
}

pub fn keep_from(log: &Value, orphans: Option<&Value>) -> Keep {
    let filed: Vec<(String, String, bool)> = log["entries"].as_array().into_iter().flatten().map(|e| {
        let n = e["files"].as_array().map(|f| f.len()).unwrap_or(0);
        let line = match e["action"].as_str().unwrap_or("") {
            "file" => format!("Filed {n} agent{} in {}", if n == 1 { "" } else { "s" }, e["rar"].as_str().unwrap_or("your RAR")),
            other => e["said"].as_str().map(|t| t.split(" (undo:").next().unwrap_or(t).to_string()).unwrap_or_else(|| other.to_string()),
        };
        (e["id"].as_str().unwrap_or_default().to_string(), line, e["undone"] == json!(true))
    }).collect();
    let undo = filed.iter().find(|f| !f.2).map(|f| f.0.clone());
    let loose: Vec<String> = orphans.and_then(|o| o["orphans"].as_array()).into_iter().flatten()
        .filter_map(|o| o["origin"].as_str().or(o["path"].as_str()).or(o.as_str()).map(String::from)).collect();
    let loose_count = orphans.and_then(|o| o["orphan_count"].as_u64()).map(|n| n as usize).unwrap_or(loose.len());
    Keep { filed, loose, loose_count, undo }
}

/// Everything the Keep panel shows, from the keeper's own `log` and `orphans`.
pub fn keep() -> Result<Keep, KeeperError> {
    // Words for rar-keeper, not for openrappter (unknown.rs lists only the words openrappter reads).
    let log = quick(&["log", concat!("--", "limit"), "10"])?;
    let orphans = run(&["orphans"], Duration::from_secs(120)).ok();
    Ok(keep_from(&log.data, orphans.as_ref().map(|e| &e.data)))
}

/// Take back one change (or the newest), through the keeper's own undo.
pub fn undo(id: Option<&str>) -> Result<Envelope, KeeperError> {
    match id { Some(i) => quick(&["undo", i]), None => quick(&["undo", concat!("--", "last")]) }
}

/// The Keep panel as one page of plain lines for the card (one place, buttons that do the thing).
pub fn keep_lines(k: &Keep) -> Vec<String> {
    let mut out = vec![];
    out.push(match k.loose_count { 0 => "All your agents are filed.".to_string(), 1 => "1 agent isn't filed yet.".into(), n => format!("{n} agents aren't filed yet.") });
    for (_, line, undone) in k.filed.iter().take(5) { out.push(format!("{line}{}", if *undone { " (undone)" } else { "" })); }
    out
}

// ---- The keeper's questions, shown as decision cards (not RAR cards) ----

#[derive(Clone, Debug, PartialEq)]
pub struct Question { pub id: String, pub sentence: String, pub buttons: Vec<String>, pub asked: String }

pub fn questions_from(needs: &Value) -> Vec<Question> {
    needs["open"].as_array().into_iter().flatten().filter_map(|n| Some(Question {
        id: n["id"].as_str()?.to_string(),
        sentence: n["sentence"].as_str()?.to_string(),
        buttons: n["buttons"].as_array()?.iter().filter_map(|b| b["label"].as_str().map(String::from)).collect(),
        asked: n["asked"].as_str().unwrap_or_default().to_string(),
    })).filter(|q| !q.buttons.is_empty()).collect()
}

pub fn questions() -> Result<Vec<Question>, KeeperError> { quick(&["needs"]).map(|e| questions_from(&e.data)) }

/// Pass the person's press back to the keeper.
pub fn decide(id: &str, label: &str) -> Result<Envelope, KeeperError> { quick(&["decide", id, label]) }

fn card_id(q: &str) -> String { format!("keeper-{}", q.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect::<String>()) }

/// Bring the needs box in step with the keeper's queue: each open question becomes one Decide card (recommended answer
/// first), each press on one is passed back with `decide`, and a card whose question is settled disappears (U7).
/// Returns (cards added, answers passed back, cards removed).
pub fn sync_cards(needs_dir: &Path, open: &[Question], pass: &dyn Fn(&str, &str) -> bool) -> (usize, usize, usize) {
    let _ = std::fs::create_dir_all(needs_dir);
    let (mut added, mut passed, mut removed) = (0, 0, 0);
    let ids: Vec<String> = open.iter().map(|q| card_id(&q.id)).collect();
    // Presses first: a card the person answered goes back to the keeper.
    for entry in std::fs::read_dir(needs_dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(stem) = name.strip_suffix(".answer.json").filter(|s| s.starts_with("keeper-")) else { continue };
        let card = needs_dir.join(format!("{stem}.json"));
        let Some(q) = std::fs::read_to_string(&card).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
        let Some(qid) = q["keeper_id"].as_str() else { continue };
        let label = std::fs::read_to_string(entry.path()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|a| a["label"].as_str().map(String::from));
        if let Some(l) = label { if pass(qid, &l) { passed += 1; } }
        let _ = std::fs::remove_file(entry.path());
        if std::fs::remove_file(&card).is_ok() { removed += 1; }
    }
    // Settled questions disappear.
    for entry in std::fs::read_dir(needs_dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some(stem) = name.strip_suffix(".json").filter(|s| s.starts_with("keeper-") && !s.ends_with(".answer")) {
            if !ids.iter().any(|i| i == stem) && std::fs::remove_file(entry.path()).is_ok() { removed += 1; }
        }
    }
    for q in open {
        let id = card_id(&q.id);
        let path = needs_dir.join(format!("{id}.json"));
        if path.exists() { continue; }
        let opts: Vec<Value> = q.buttons.iter().enumerate().map(|(i, b)| if i == 0 { json!({"label": b, "rec": true}) } else { json!({"label": b}) }).collect();
        let card = json!({"id": id, "title": q.sentence, "opts": opts, "source": CARD_SOURCE, "keeper_id": q.id,
            "ctx": format!("Asked by RarKeeper{}. Your answer goes straight back to it.", if q.asked.is_empty() { String::new() } else { format!(" at {}", q.asked) }),
            "created": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)});
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(&card).unwrap_or_default()).is_ok() && std::fs::rename(&tmp, &path).is_ok() { added += 1; }
    }
    (added, passed, removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_envelope_is_checked_against_the_contract() {
        assert!(parse(r#"{"schema":"rar-keeper/1","command":"needs","ok":true,"exit":0,"data":{"open":[]}}"#).is_ok());
        assert!(matches!(parse(r#"{"schema":"rar-keeper/2","command":"x","ok":true,"exit":0,"data":{}}"#), Err(KeeperError::Broken(_))));
        assert!(matches!(parse(r#"{"schema":"rar-keeper/1","command":"x","ok":true,"exit":0}"#), Err(KeeperError::Broken(_))));
        assert!(matches!(parse("not json"), Err(KeeperError::Broken(_))));
    }
}
