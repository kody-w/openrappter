//! The pack engine plug point (docs/PACK-ENGINE.md).
//!
//! OpenRappter Pack shows several Brainstems working together. What decides whether a Brainstem's claim holds, what
//! the pack does next, and how it gets better over time is a *pack engine*. The app ships a small open engine that
//! works on its own; a different engine can be plugged in locally as a separate process that speaks one JSON object
//! per line on stdin/stdout. The app never imports engine code: it starts a command and reads its answers, the same
//! way `premium.rs` starts a verified pack.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

pub const PROTOCOL: &str = "pack-engine/1";
/// Where a local engine is declared: `~/.openrappter/pack-engine/engine.json`.
pub const ENGINE_DIR: &str = "pack-engine";
pub const ENGINE_FILE: &str = "engine.json";
/// The programs an engine's command may start. Anything else is refused.
pub const ENGINE_PROGRAMS: &[&str] = &["python3", "python"];

/// Something one Brainstem says it did, offered to the pack for a verdict.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Claim {
    pub brainstem: String,
    pub text: String,
    #[serde(default)]
    pub evidence: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome { Verified, Unverified, Refuted }

/// The engine's answer. `Verified` is what the app shows as the "verified" badge.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Verdict {
    pub outcome: Outcome,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub by: String,
}

/// Something that happened in the pack, for the live activity view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PackEvent {
    pub brainstem: String,
    pub kind: String,
    #[serde(default)]
    pub text: String,
}

/// A finished piece of work handed back to the engine; what it learns from it is the engine's business.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Outcomes {
    pub brainstem: String,
    pub task: String,
    pub ok: bool,
}

pub trait PackEngine {
    fn name(&self) -> String;
    fn verify(&mut self, claim: &Claim) -> Verdict;
    /// Events the engine has for the activity view since the last call.
    fn events(&mut self) -> Vec<PackEvent>;
    /// Tell the engine how work went. Returns whether it took the note.
    fn tune(&mut self, outcome: &Outcomes) -> bool;
}

/// The open default: a claim is verified only when it names evidence that exists on this machine.
#[derive(Default)]
pub struct OpenEngine { pending: Vec<PackEvent> }

impl PackEngine for OpenEngine {
    fn name(&self) -> String { "open".into() }
    fn verify(&mut self, claim: &Claim) -> Verdict {
        let (outcome, reason) = if claim.evidence.is_empty() {
            (Outcome::Unverified, "no evidence named".to_string())
        } else if let Some(missing) = claim.evidence.iter().find(|e| !Path::new(e).exists()) {
            (Outcome::Refuted, format!("evidence not found: {missing}"))
        } else {
            (Outcome::Verified, "every named evidence file exists".to_string())
        };
        self.pending.push(PackEvent { brainstem: claim.brainstem.clone(), kind: "verdict".into(), text: reason.clone() });
        Verdict { outcome, reason, by: self.name() }
    }
    fn events(&mut self) -> Vec<PackEvent> { std::mem::take(&mut self.pending) }
    fn tune(&mut self, _outcome: &Outcomes) -> bool { false }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct EngineSpec {
    pub protocol: String,
    pub name: String,
    pub command: Vec<String>,
}

pub fn engine_file(home: &Path) -> PathBuf { home.join(".openrappter").join(ENGINE_DIR).join(ENGINE_FILE) }

/// Read and check a declared engine. `None` means use the open engine.
pub fn read_spec(home: &Path) -> Option<EngineSpec> {
    let spec: EngineSpec = serde_json::from_str(&std::fs::read_to_string(engine_file(home)).ok()?).ok()?;
    let prog = spec.command.first()?;
    (spec.protocol == PROTOCOL && ENGINE_PROGRAMS.contains(&prog.as_str())).then_some(spec)
}

/// A local engine process: one request line in, one answer line out.
pub struct ProcessEngine { name: String, child: Child, input: ChildStdin, output: BufReader<ChildStdout> }

impl ProcessEngine {
    pub fn start(spec: &EngineSpec, cwd: &Path) -> Option<Self> {
        let mut child = Command::new(&spec.command[0]).args(&spec.command[1..]).current_dir(cwd)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
        let input = child.stdin.take()?;
        let output = BufReader::new(child.stdout.take()?);
        let mut e = ProcessEngine { name: spec.name.clone(), child, input, output };
        let hello = e.call(serde_json::json!({"op": "hello", "protocol": PROTOCOL}))?;
        (hello.get("protocol").and_then(Value::as_str) == Some(PROTOCOL)).then_some(e)
    }
    fn call(&mut self, req: Value) -> Option<Value> {
        writeln!(self.input, "{req}").ok()?;
        self.input.flush().ok()?;
        let mut line = String::new();
        self.output.read_line(&mut line).ok()?;
        serde_json::from_str(&line).ok()
    }
}

impl Drop for ProcessEngine {
    fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); }
}

impl PackEngine for ProcessEngine {
    fn name(&self) -> String { self.name.clone() }
    fn verify(&mut self, claim: &Claim) -> Verdict {
        self.call(serde_json::json!({"op": "verify", "claim": claim}))
            .and_then(|v| serde_json::from_value(v.get("verdict")?.clone()).ok())
            .unwrap_or(Verdict { outcome: Outcome::Unverified, reason: "engine gave no answer".into(), by: self.name.clone() })
    }
    fn events(&mut self) -> Vec<PackEvent> {
        self.call(serde_json::json!({"op": "events"}))
            .and_then(|v| serde_json::from_value(v.get("events")?.clone()).ok()).unwrap_or_default()
    }
    fn tune(&mut self, outcome: &Outcomes) -> bool {
        self.call(serde_json::json!({"op": "tune", "outcome": outcome}))
            .and_then(|v| v.get("ok")?.as_bool()).unwrap_or(false)
    }
}

/// The engine to use: a declared local engine if it starts and answers, else the open one.
pub fn load(home: &Path) -> Box<dyn PackEngine> {
    if let Some(spec) = read_spec(home) {
        if let Some(e) = ProcessEngine::start(&spec, &engine_file(home).parent().unwrap_or(home).to_path_buf()) {
            return Box::new(e);
        }
    }
    Box::new(OpenEngine::default())
}
