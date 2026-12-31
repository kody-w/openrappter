//! Retire OpenRappter's own kernel copy: move the agents it had into the global Brainstem's agents folder (its
//! documented extension point), with a backup and an exact undo. Nothing is ever replaced: an agent the Brainstem
//! already has, with the same or other contents, is left where it is and reported.
//!
//! `openrappter migrate` shows the plan; `--apply` does it; `--undo <id>` puts everything back as it was.
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

/// Agent files the keeper installs itself (layer below's own job, LAYERS.md rule 6): never moved by OpenRappter.
const KEEPERS_OWN: [&str; 1] = ["rar_keeper_agent.py"];

#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    /// Copy into the Brainstem, then move the original into the backup.
    Move { name: String },
    /// The Brainstem already has this exact file: only the original moves into the backup.
    Same { name: String },
    /// The Brainstem has a different file by this name: left alone, original kept where it was.
    Clash { name: String },
    /// The keeper's own file: left for the keeper.
    Keeper { name: String },
    /// One of OpenRappter's own hands (the Shelf, the controller shelf, ShowPage): given to the Brainstem.
    Hand { name: String },
}

pub struct Paths { pub retired_agents: PathBuf, pub brainstem_agents: PathBuf, pub backups: PathBuf }

impl Paths {
    pub fn for_home(openrappter_home: &Path) -> Self {
        Self { retired_agents: crate::brainstem::retired_agents(openrappter_home), brainstem_agents: crate::brainstem::agents_dir(), backups: openrappter_home.join("migrations") }
    }
}

pub fn plan(p: &Paths) -> Vec<Step> {
    let mut names: Vec<String> = fs::read_dir(&p.retired_agents).into_iter().flatten().flatten()
        .filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.ends_with("_agent.py") && !n.starts_with('.')).collect();
    names.sort();
    let mut steps: Vec<Step> = names.into_iter().map(|name| {
        if KEEPERS_OWN.contains(&name.as_str()) { return Step::Keeper { name }; }
        let mine = fs::read(p.retired_agents.join(&name)).ok();
        match fs::read(p.brainstem_agents.join(&name)).ok() {
            None => Step::Move { name },
            Some(b) if Some(&b) == mine.as_ref() => Step::Same { name },
            Some(_) => Step::Clash { name },
        }
    }).collect();
    for (name, src) in crate::mind::hands() {
        if steps.iter().any(|s| matches!(s, Step::Move { name: n } | Step::Same { name: n } if n == name)) { continue; }
        match fs::read(p.brainstem_agents.join(name)).ok() {
            None => steps.push(Step::Hand { name: name.into() }),
            Some(b) if b == src.as_bytes() => {}
            Some(_) => steps.push(Step::Clash { name: name.into() }),
        }
    }
    steps
}

pub fn plain(steps: &[Step]) -> Vec<String> {
    steps.iter().map(|s| match s {
        Step::Move { name } => format!("move {name} into your Brainstem"),
        Step::Same { name } => format!("{name}: your Brainstem already has it"),
        Step::Clash { name } => format!("{name}: your Brainstem has a different one, so I'll leave both as they are"),
        Step::Keeper { name } => format!("{name}: RarKeeper looks after this one"),
        Step::Hand { name } => format!("give your Brainstem {name}"),
    }).collect()
}

fn stamp() -> String { format!("{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)) }

/// Do the plan. Returns the migration id (its backup folder name) and how many agents moved.
pub fn apply(p: &Paths) -> Result<(String, usize), String> {
    if !p.brainstem_agents.is_dir() { return Err(format!("{}: its agents folder isn't there yet.", crate::brainstem::DOWN_LINE)); }
    let steps = plan(p);
    let id = format!("kernel-{}", stamp());
    let dir = p.backups.join(&id);
    fs::create_dir_all(dir.join("agents")).map_err(|e| e.to_string())?;
    let mut done = vec![];
    for s in &steps {
        if let Step::Hand { name } = s {
            let src = crate::mind::hands().into_iter().find(|h| h.0 == name).map(|h| h.1).unwrap_or_default();
            fs::write(dir.join("agents").join(name), src).map_err(|e| e.to_string())?;
            crate::brainstem::install_agent_in(&p.brainstem_agents, name, src.as_bytes())?;
            done.push(json!({"name": name, "copied": true, "hand": true}));
            continue;
        }
        let (name, copy) = match s { Step::Move { name } => (name, true), Step::Same { name } => (name, false), _ => continue };
        let from = p.retired_agents.join(name);
        let bytes = fs::read(&from).map_err(|e| e.to_string())?;
        fs::write(dir.join("agents").join(name), &bytes).map_err(|e| e.to_string())?;
        if copy { crate::brainstem::install_agent_in(&p.brainstem_agents, name, &bytes)?; }
        fs::remove_file(&from).map_err(|e| e.to_string())?;
        done.push(json!({"name": name, "copied": copy}));
    }
    let manifest = json!({"schema": "openrappter-migration/1", "id": id, "from": p.retired_agents, "to": p.brainstem_agents, "files": done});
    fs::write(dir.join("manifest.json"), serde_json::to_vec_pretty(&manifest).unwrap_or_default()).map_err(|e| e.to_string())?;
    fs::write(p.backups.parent().unwrap_or(&p.backups).join("kernel-retired"), &id).ok();
    Ok((id, done.iter().filter(|d| d["copied"] == json!(true) && d["hand"] != json!(true)).count()))
}

/// Put a migration back exactly: each copied agent leaves the Brainstem (only while unchanged) and every original
/// returns to the kernel copy.
pub fn undo(p: &Paths, id: &str) -> Result<usize, String> {
    let dir = p.backups.join(id);
    let manifest: Value = fs::read_to_string(dir.join("manifest.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).ok_or("No migration with that id.")?;
    let to = PathBuf::from(manifest["to"].as_str().unwrap_or_default());
    let from = PathBuf::from(manifest["from"].as_str().unwrap_or_default());
    fs::create_dir_all(&from).map_err(|e| e.to_string())?;
    let mut n = 0;
    for f in manifest["files"].as_array().into_iter().flatten() {
        let Some(name) = f["name"].as_str() else { continue };
        let bytes = fs::read(dir.join("agents").join(name)).map_err(|e| e.to_string())?;
        if f["copied"] == json!(true) && !crate::brainstem::remove_agent_in(&to, name, Some(&bytes)) {
            return Err(format!("{name} changed in your Brainstem since; I left it there."));
        }
        if f["hand"] != json!(true) { fs::write(from.join(name), &bytes).map_err(|e| e.to_string())?; }
        n += 1;
    }
    let _ = fs::remove_file(p.backups.parent().unwrap_or(&p.backups).join("kernel-retired"));
    let _ = fs::rename(&dir, p.backups.join(format!("{id}.undone")));
    Ok(n)
}

/// `openrappter migrate [--apply | --undo <id>]`.
pub fn cli(home: &Path, args: &[String]) -> i32 {
    let p = Paths::for_home(home);
    if let Some(i) = args.iter().position(|a| a == "--undo") {
        let Some(id) = args.get(i + 1) else { eprintln!("Say which one: openrappter migrate --undo <id>"); return 2 };
        return match undo(&p, id) { Ok(n) => { println!("Put back {n} agents the way they were."); 0 } Err(e) => { eprintln!("{e}"); 1 } };
    }
    let steps = plan(&p);
    if !args.iter().any(|a| a == "--apply") {
        if steps.is_empty() { println!("Nothing to move: your agents already live in your Brainstem."); }
        for l in plain(&steps) { println!("{l}"); }
        if !steps.is_empty() { println!("Run openrappter migrate --apply to do it (undo any time)."); }
        return 0;
    }
    match apply(&p) {
        Ok((id, n)) => { println!("Moved {n} agents into your Brainstem. Undo: openrappter migrate --undo {id}"); 0 }
        Err(e) => { eprintln!("{e}"); 1 }
    }
}
