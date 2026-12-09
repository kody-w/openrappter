//! Crash-safe app swap. The old app is set aside as `<name>.before-update.app` while the new one moves in;
//! `recover` puts it back if a crash left no app, and clears a leftover copy beside a good one.
use std::path::{Path, PathBuf};

pub fn before_update(app: &Path) -> PathBuf { app.with_extension("before-update.app") }

/// True when it put the set-aside app back.
pub fn recover(app: &Path) -> bool {
    let old = before_update(app);
    if !old.exists() { return false; }
    if app.exists() { let _ = std::fs::remove_dir_all(&old); return false; }
    std::fs::rename(&old, app).is_ok()
}

/// Move `staged` into `app`'s place; on any failure the old app is back where it was.
pub fn swap_in(staged: &Path, app: &Path) -> Result<(), String> {
    recover(app);
    if !staged.exists() { return Err("the new app is missing".into()); }
    let old = before_update(app);
    std::fs::rename(app, &old).map_err(|e| e.to_string())?;
    if let Err(e) = std::fs::rename(staged, app) { let _ = std::fs::rename(&old, app); return Err(e.to_string()); }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

/// The app a program at `exe` belongs to, seen through a set-aside copy: a program running from
/// `X.before-update.app` belongs to `X.app`.
pub fn app_of(exe: &Path) -> Option<PathBuf> {
    let app = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false))?;
    let name = app.file_name()?.to_string_lossy().to_string();
    Some(match name.strip_suffix(".before-update.app") { Some(base) => app.with_file_name(format!("{base}.app")), None => app.to_path_buf() })
}
