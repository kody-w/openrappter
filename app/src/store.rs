//! Store apps, played by the creature. A store app is one agent file; playing it means carrying that file into the
//! person's Brainstem's agents folder (`brainstem::agents_dir()`), where the mind finds it like any other hand. Nothing else changes:
//! no window, no second program. Stopping means taking the file back out.

use std::fs;
use std::path::{Path, PathBuf};

/// The file name a store app gets in the mind's agents folder: its folder name, made safe, plus `_agent.py`.
pub fn file_name(app_dir: &Path) -> Option<String> {
    let id: String = app_dir.file_name()?.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' }).collect();
    if id.is_empty() { None } else { Some(format!("{}_agent.py", id.trim_end_matches("_agent"))) }
}

/// Carry the app's `agent.py` into the Brainstem's agents folder (`agents`). Returns where it now lives.
pub fn play(agents: &Path, app_dir: &Path) -> Result<PathBuf, String> {
    let src = fs::read_to_string(app_dir.join("agent.py")).map_err(|_| "That app has no agent file.".to_string())?;
    if !agents.is_dir() { return Err(format!("{}.", crate::brainstem::DOWN_LINE)); }
    let to = agents.join(file_name(app_dir).ok_or("That app has no name.")?);
    fs::write(&to, src).map_err(|e| e.to_string())?;
    Ok(to)
}

/// Take a played app back out. True when it is gone.
pub fn stop(agents: &Path, app_dir: &Path) -> bool {
    let Some(name) = file_name(app_dir) else { return false };
    let to = agents.join(name);
    !to.exists() || fs::remove_file(&to).is_ok()
}
