//! Repo-pointer homes: a card.json may name `{"repo": "owner/name", "sha": "<40 hex>"}` instead of holding the
//! home's agents/ and soul.md. On the first chat Synapse fetches exactly that commit (depth 1, through the `gh`
//! sign-in, never from a browser) into `synapse/repos/<owner>__<name>/<sha>/`, and reuses it after. The home
//! folder keeps only card.json and memory/. `synapse evict` empties the cache; the next chat fetches again.
//! Personal owners only.
use std::path::{Path, PathBuf};
use std::process::Command;

/// The owners whose repos a home may point at: `SYNAPSE_OWNERS` (comma separated). None until the person names them.
pub fn owners() -> Vec<String> {
    std::env::var("SYNAPSE_OWNERS").unwrap_or_default().split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
}

/// The repo must belong to a personal owner and the sha must be a full commit id.
pub fn check_pointer(repo: &str, sha: &str) -> Result<(), String> {
    let (owner, name) = repo.split_once('/').ok_or(format!("repo {repo:?} must be owner/name"))?;
    let owners = owners();
    if !owners.iter().any(|o| o == owner) {
        return Err(if owners.is_empty() { format!("repo {repo:?}: name the owners you trust first, e.g. SYNAPSE_OWNERS=you") } else { format!("repo {repo:?}: only {} are allowed", owners.join(", ")) });
    }
    let ok = |s: &str| !s.is_empty() && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    if !ok(name) { return Err(format!("repo {repo:?}: bad name")); }
    if sha.len() != 40 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!("sha {sha:?} must be a full 40-character commit id"));
    }
    Ok(())
}

pub fn cache_dir(state: &Path, repo: &str, sha: &str) -> PathBuf {
    state.join("repos").join(repo.replace('/', "__")).join(sha.to_lowercase())
}

/// The cached copy of repo@sha, fetched now if missing. Returns (folder, fetched_now).
pub fn ensure(state: &Path, repo: &str, sha: &str) -> Result<(PathBuf, bool), String> {
    check_pointer(repo, sha)?;
    let dir = cache_dir(state, repo, sha);
    if dir.join(".synapse-ok").exists() { return Ok((dir, false)); }
    let tmp = dir.with_extension(format!("tmp{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let git = |args: &[&str]| -> Result<(), String> {
        let o = Command::new("git").arg("-C").arg(&tmp)
            .args(["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"]).args(args)
            .env("GIT_TERMINAL_PROMPT", "0").output().map_err(|e| format!("git: {e}"))?;
        if o.status.success() { Ok(()) } else { Err(format!("git {}: {}", args[0], String::from_utf8_lossy(&o.stderr).trim())) }
    };
    let url = format!("https://github.com/{repo}.git");
    let r = git(&["init", "-q"]).and_then(|_| git(&["fetch", "-q", "--depth", "1", &url, sha]))
        .and_then(|_| git(&["checkout", "-q", "FETCH_HEAD"]));
    if let Err(e) = r { let _ = std::fs::remove_dir_all(&tmp); return Err(format!("{repo}@{}: {e}", &sha[..7])); }
    let _ = std::fs::remove_dir_all(tmp.join(".git"));
    std::fs::write(tmp.join(".synapse-ok"), sha).map_err(|e| e.to_string())?;
    if std::fs::rename(&tmp, &dir).is_err() {
        let _ = std::fs::remove_dir_all(&tmp); // another call fetched it first
        if !dir.join(".synapse-ok").exists() { return Err(format!("could not place {}", dir.display())); }
    }
    Ok((dir, true))
}

/// Empty the cache. Returns how many cached commits were removed.
pub fn evict(state: &Path) -> usize {
    let root = state.join("repos");
    let n = std::fs::read_dir(&root).map(|r| r.flatten().map(|o| std::fs::read_dir(o.path()).map(|x| x.count()).unwrap_or(0)).sum()).unwrap_or(0);
    let _ = std::fs::remove_dir_all(&root);
    n
}
