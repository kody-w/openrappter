//! `openrappter --cli`: use it from a terminal by name. The Mac app keeps the program inside
//! OpenRappter.app, which is on no PATH. This links it as `~/.local/bin/openrappter` (the folder the Brainstem
//! installer uses for its own `brainstem` command) and, only if that folder is not already named in the shell's
//! start files, adds the same one line the Brainstem installer adds. A file there that is not its own link is
//! never replaced. `--uninstall` takes the link away again.
use std::path::{Path, PathBuf};

pub const PATH_LINE: &str = "export PATH=\"$HOME/.local/bin:$PATH\"";

pub fn link_path(user_home: &Path) -> PathBuf { user_home.join(".local").join("bin").join("openrappter") }

/// Make the link and, if needed, the PATH line. Returns the plain lines to show.
#[cfg(unix)]
pub fn install(user_home: &Path, program: &Path) -> Result<Vec<String>, String> {
    let link = link_path(user_home);
    std::fs::create_dir_all(link.parent().unwrap()).map_err(|e| e.to_string())?;
    match std::fs::symlink_metadata(&link) {
        Ok(m) if m.file_type().is_symlink() => { std::fs::remove_file(&link).map_err(|e| e.to_string())?; }
        Ok(_) => return Err(format!("{} is already there and is not mine, so I left it alone.", link.display())),
        Err(_) => {}
    }
    std::os::unix::fs::symlink(program, &link).map_err(|e| e.to_string())?;
    let mut lines = vec![format!("Linked: {} -> {}", link.display(), program.display())];
    let starts = [".zshrc", ".bash_profile"].map(|f| user_home.join(f));
    let named = starts.iter().any(|f| std::fs::read_to_string(f).map(|t| t.contains(".local/bin")).unwrap_or(false));
    if named {
        lines.push("Open a new terminal window and type: openrappter --help".into());
    } else {
        for f in starts.iter().filter(|f| f.ends_with(".zshrc") || f.exists()) {
            let mut text = std::fs::read_to_string(f).unwrap_or_default();
            if !text.is_empty() && !text.ends_with('\n') { text.push('\n'); }
            text.push_str(&format!("{PATH_LINE}\n"));
            std::fs::write(f, text).map_err(|e| e.to_string())?;
            lines.push(format!("Added one line to {}: {PATH_LINE}", f.display()));
        }
        lines.push("Open a new terminal window and type: openrappter --help".into());
    }
    Ok(lines)
}

#[cfg(not(unix))]
pub fn install(_: &Path, program: &Path) -> Result<Vec<String>, String> {
    Ok(vec![format!("On Windows, run it by its full name: {}", program.display())])
}

/// Take the link away, only if it is this program's own link.
pub fn remove(user_home: &Path) -> bool {
    let link = link_path(user_home);
    let mine = std::fs::read_link(&link).map(|t| t.file_name().map(|n| n.to_string_lossy().starts_with("openrappter")).unwrap_or(false)).unwrap_or(false);
    mine && std::fs::remove_file(&link).is_ok()
}

/// `--cli`.
pub fn cli(args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--cli") { return None; }
    let me = std::env::current_exe().map_err(|e| e.to_string());
    match me.and_then(|p| install(&crate::needs::home(), &p)) {
        Ok(lines) => { for l in lines { println!("{l}"); } Some(0) }
        Err(e) => { eprintln!("{e}"); Some(1) }
    }
}
