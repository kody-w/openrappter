//! The one door: no page reaches the person until it passes the glance check (fits an iPhone screen, little
//! scrolling, readable text, no machine noise). The check itself is a script (`glance.py`, run as
//! `python3 glance.py <file>`; exit 0 = pass, its lines = the problems). Verdicts are kept by the page's fingerprint,
//! so each page is checked once. A page that fails never shows: a fix request is left in `<home>/fixes/` for
//! whoever made it. Without the script (another computer), every page passes, as before.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict { Pass, Fail(Vec<String>), Pending }

static RUNNING: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn script() -> Option<PathBuf> {
    if std::env::var("OPENRAPPTER_GLANCE").map(|v| v == "off").unwrap_or(false) { return None; }
    let p = std::env::var_os("OPENRAPPTER_GLANCE").map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".openrappter/glance/glance.py")))?;
    p.is_file().then_some(p)
}

fn cache(home: &Path, sha: &str) -> PathBuf { home.join("glance").join(format!("{sha}.json")) }

fn read(home: &Path, sha: &str) -> Option<Verdict> {
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(cache(home, sha)).ok()?).ok()?;
    Some(if v["ok"] == true { Verdict::Pass } else {
        Verdict::Fail(v["problems"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default())
    })
}

/// Run the check now (it takes a few seconds) and keep the verdict.
fn check(home: &Path, script: &Path, sha: &str, html: &str, from: &str) -> Verdict {
    let dir = home.join("glance");
    let _ = std::fs::create_dir_all(&dir);
    let file = dir.join(format!("{sha}.html"));
    if std::fs::write(&file, html).is_err() { return Verdict::Pass; }
    let out = std::process::Command::new("python3").arg(script).arg(&file).output();
    let _ = std::fs::remove_file(&file);
    let v = match out {
        Ok(o) if o.status.success() => Verdict::Pass,
        Ok(o) => Verdict::Fail(String::from_utf8_lossy(&o.stdout).lines().filter_map(|l| l.trim().strip_prefix("- ").map(String::from)).collect()),
        Err(_) => return Verdict::Pass,
    };
    let problems = match &v { Verdict::Fail(p) => p.clone(), _ => vec![] };
    let _ = std::fs::write(cache(home, sha), serde_json::json!({"ok": v == Verdict::Pass, "problems": problems, "from": from}).to_string());
    if !problems.is_empty() {
        let fixes = home.join("fixes");
        let _ = std::fs::create_dir_all(&fixes);
        let _ = std::fs::write(fixes.join(format!("{sha}.json")), serde_json::to_string_pretty(&serde_json::json!({
            "from": from, "problems": problems, "page_start": html.chars().take(2000).collect::<String>(),
            "rule": "Rebuild with card_style.doc() so it fits one iPhone screen; then post it again.",
        })).unwrap_or_default());
    }
    v
}

/// The verdict for a page, waiting for the check if it has not run yet (for `--show`).
pub fn now(home: &Path, html: &str, from: &str) -> Verdict {
    let Some(s) = script() else { return Verdict::Pass };
    let sha = crate::premium::sha256_hex(html.as_bytes());
    read(home, &sha).unwrap_or_else(|| check(home, &s, &sha, html, from))
}

/// The verdict for a page without waiting: the first look starts the check and says Pending (for cards).
pub fn soon(home: &Path, html: &str, from: &str) -> Verdict {
    let Some(s) = script() else { return Verdict::Pass };
    let sha = crate::premium::sha256_hex(html.as_bytes());
    if let Some(v) = read(home, &sha) { return v; }
    {
        let mut g = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        let set = g.get_or_insert_with(HashSet::new);
        if !set.insert(sha.clone()) { return Verdict::Pending; }
    }
    let (home, html, from) = (home.to_path_buf(), html.to_string(), from.to_string());
    std::thread::spawn(move || {
        check(&home, &s, &sha, &html, &from);
        if let Ok(mut g) = RUNNING.lock() { if let Some(set) = g.as_mut() { set.remove(&sha); } }
    });
    Verdict::Pending
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failing_page_is_kept_out_and_leaves_a_fix_request() {
        let home = std::env::temp_dir().join(format!("orp-glance-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        let fake = home.join("glance.py");
        std::fs::write(&fake, "import sys\nt=open(sys.argv[1]).read()\nif 'wall' in t:\n    print(sys.argv[1]); print('  - scrolls 9 screens'); sys.exit(1)\nprint('OK')\n").unwrap();
        std::env::set_var("OPENRAPPTER_GLANCE", &fake);
        assert_eq!(now(&home, "<p>short</p>", "test"), Verdict::Pass);
        assert_eq!(now(&home, "<p>a wall</p>", "test"), Verdict::Fail(vec!["scrolls 9 screens".into()]));
        assert_eq!(std::fs::read_dir(home.join("fixes")).unwrap().count(), 1);
        // Kept by fingerprint: the second look does not run the script.
        std::fs::write(&fake, "import sys; sys.exit(1)\n").unwrap();
        assert_eq!(now(&home, "<p>short</p>", "test"), Verdict::Pass);
        std::env::remove_var("OPENRAPPTER_GLANCE");
        let _ = std::fs::remove_dir_all(&home);
    }
}
