//! The single-file cartridge: rapp-html/1 (kody-w/rapp-1, protocols/rapp-html/1/SPEC.md). One `.html` page a person
//! can read, that carries the real files (an agent, a skill, a card, an egg) byte for byte with a fingerprint each.
//! The agent file inside is still what runs; the page is the cartridge it travels in.
//!
//! As a host (SPEC section 5, "Host duties"), OpenRappter:
//! - verifies the whole container with the reference reader, pinned (vendor/rapp-1, never the page's own check);
//! - lists every installable file and says plainly that it is not signed (a fingerprint shows the bytes did not
//!   change, never who made them);
//! - installs only with the person's yes, bound to the exact bytes checked: `--yes <fingerprint>`; changed bytes
//!   need a fresh yes. It installs from the same snapshot it checked;
//! - puts each part where it belongs by the one rule: an agent onto the shelf, a skill into `skills/`; an egg, a
//!   card, or a kind it does not know is kept aside and never run;
//! - keeps the cartridge itself as the receipt (`<home>/cartridges/<fingerprint>.html`).
//! `--share <ability>` goes the other way: one ability packed into one cartridge.
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const RAPP1_COMMIT: &str = "f11b56d487507cd2317ca1a1804f2d175113e4ff";
const READER: &str = include_str!("../vendor/rapp-1/rapp_html.py");
const RAPP: &str = include_str!("../vendor/rapp-1/rapp.py");
const VIEW: &str = include_str!("../vendor/rapp-1/protocols/rapp-html/1/view.html");
const ORIENTATION: &str = include_str!("../vendor/rapp-1/protocols/rapp-html/1/orientation.txt");

/// The pinned reference tool, written out beside the skills (rewritten if it was changed).
fn tool(home: &Path) -> Result<PathBuf, String> {
    let dir = crate::skills::dir(home).join(".tools").join("rapp-1");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for (name, text) in [("rapp_html.py", READER), ("rapp.py", RAPP), ("protocols/rapp-html/1/view.html", VIEW), ("protocols/rapp-html/1/orientation.txt", ORIENTATION)] {
        let p = dir.join(name);
        if let Some(up) = p.parent() { std::fs::create_dir_all(up).map_err(|e| e.to_string())?; }
        if std::fs::read_to_string(&p).ok().as_deref() != Some(text) { std::fs::write(&p, text).map_err(|e| e.to_string())?; }
    }
    Ok(dir.join("rapp_html.py"))
}

fn run(home: &Path, args: &[&str]) -> Result<String, String> {
    let py = crate::jobs::python().ok_or("Python 3 is not on this computer.")?;
    let t = tool(home)?;
    let mut c = crate::layers::py_cmd(py);
    // Isolated Python (-I) leaves the script's own folder off the path on purpose; only the pinned tool folder is added.
    let run_it = "import sys, runpy; d = sys.argv[1]; sys.path.insert(0, d); sys.argv = [d + '/rapp_html.py'] + sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')";
    c.env("PYTHONDONTWRITEBYTECODE", "1").arg("-c").arg(run_it).arg(t.parent().unwrap()).args(args).current_dir(t.parent().unwrap());
    let out = crate::procs::run_within(&mut c, std::time::Duration::from_secs(120)).ok_or("the check took too long")?;
    let said = String::from_utf8_lossy(&out.stdout).to_string();
    if !out.status.success() {
        let why = String::from_utf8_lossy(&out.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("it did not pass its check").trim().to_string();
        return Err(why.strip_prefix("refused: ").map(|w| format!("This cartridge did not pass its check: {w}.")).unwrap_or(why));
    }
    Ok(said)
}

/// The fingerprint of the exact bytes a person approves (SHA-256, hex).
pub fn fingerprint(bytes: &[u8]) -> Result<String, String> { Ok(crate::premium::sha256_hex(bytes)) }

/// A new folder only this user can open, named so no other run (or other user) can guess or share it.
fn private_dir(tag: &str) -> Result<PathBuf, String> {
    let seed = format!("{}-{}-{:?}-{:?}", std::process::id(), crate::jobs::now(), std::thread::current().id(), std::time::Instant::now());
    let d = std::env::temp_dir().join(format!("openrappter-{tag}-{}", &crate::premium::sha256_hex(seed.as_bytes())[..20]));
    #[cfg(unix)]
    let b = { use std::os::unix::fs::DirBuilderExt; let mut b = std::fs::DirBuilder::new(); b.mode(0o700); b };
    #[cfg(not(unix))]
    let b = std::fs::DirBuilder::new();
    b.create(&d).map_err(|e| format!("I couldn't make a private folder to open it in: {e}"))?;
    Ok(d)
}

/// What a checked cartridge holds: its title, fingerprint, and each part (kind, name, files, whether it installs).
#[derive(Debug, Clone)]
pub struct Look { pub title: String, pub fingerprint: String, pub parts: Vec<(String, String, Vec<String>, bool)> }

/// Check a cartridge (the bytes given) with the reference reader. Nothing it carries runs.
pub fn look(home: &Path, bytes: &[u8]) -> Result<Look, String> {
    let dir = private_dir("look")?;
    let l = look_in(home, bytes, &dir);
    let _ = std::fs::remove_dir_all(&dir);
    l
}

/// Check the bytes from a copy in a private folder only this run can touch (what is checked is what is unpacked).
fn look_in(home: &Path, bytes: &[u8], dir: &Path) -> Result<Look, String> {
    if !String::from_utf8_lossy(bytes).contains("id=\"rapp-html-manifest\"") {
        return Err("That page is not a cartridge (it has no rapp-html manifest).".into());
    }
    let fp = fingerprint(bytes)?;
    let page = dir.join("cartridge.html");
    std::fs::write(&page, bytes).map_err(|e| e.to_string())?;
    let report: Value = serde_json::from_str(&run(home, &["verify", &page.display().to_string()])?).map_err(|_| "The check gave no report.".to_string())?;
    let parts = report["parts"].as_array().cloned().unwrap_or_default().iter().map(|p| {
        let kind = p["kind"].as_str().unwrap_or("?").to_string();
        let skipped = p["skipped"].as_bool().unwrap_or(false);
        let files: Vec<String> = p["files"].as_array().into_iter().flatten().filter_map(|f| f["path"].as_str().map(String::from)).collect();
        let installs = !skipped && (kind == "agent" || kind == "skill");
        (kind, p["name"].as_str().unwrap_or("").to_string(), files, installs)
    }).collect();
    Ok(Look { title: report["title"].as_str().unwrap_or("").to_string(), fingerprint: fp, parts })
}

/// A record of the bytes that were added, named by their whole fingerprint.
fn snapshot(home: &Path, bytes: &[u8], fp: &str) -> Result<PathBuf, String> {
    let dir = home.join("cartridges"); std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let p = dir.join(format!("{fp}.html"));
    if std::fs::read(&p).ok().as_deref() != Some(bytes) { std::fs::write(&p, bytes).map_err(|e| e.to_string())?; }
    Ok(p)
}

/// The plain lines a person reads before saying yes.
pub fn approval_lines(l: &Look, shown_as: &str) -> Vec<String> {
    let mut v = vec![format!("\"{}\" passed its check. It is not signed: its fingerprint shows it did not change, not who made it.", l.title)];
    for (kind, name, files, installs) in &l.parts {
        let what = if *installs { "would be added" } else if kind == "orientation" { "notes for an AI, kept" } else { "kept aside, never run" };
        v.push(if files.is_empty() { format!("  {kind} \"{name}\" ({what})") } else { format!("  {kind} \"{name}\": {} ({what})", files.join(", ")) });
    }
    if l.parts.iter().any(|p| p.3) { v.push(format!("To add it: openrappter --add {shown_as} --yes {}", l.fingerprint)); }
    else { v.push("It carries nothing I run, so there is nothing to add.".into()); }
    v
}

/// `--add <file.html> [--yes <fingerprint>]`: look first; install only with a yes for these very bytes.
pub fn add(home: &Path, src: &Path, shown_as: &str, yes: Option<&str>) -> Result<Vec<String>, String> {
    let bytes = std::fs::read(src).map_err(|e| format!("I couldn't read {}: {e}", src.display()))?;
    let Some(yes) = yes else { return Ok(approval_lines(&look(home, &bytes)?, shown_as)) };
    let work = private_dir("add")?;
    let r = add_in(home, &bytes, yes, &work);
    let _ = std::fs::remove_dir_all(&work);
    r
}

fn add_in(home: &Path, bytes: &[u8], yes: &str, work: &Path) -> Result<Vec<String>, String> {
    let l = look_in(home, bytes, work)?;
    // The whole fingerprint, not a part of it: a shorter one could be matched by other bytes made on purpose.
    if yes.trim().to_lowercase() != l.fingerprint {
        return Err("That yes was for other bytes: the cartridge changed since it was checked, so nothing was added. Look at it again first.".into());
    }
    // Unpack the very copy that was just checked, in the private folder.
    let out = work.join("unpacked");
    run(home, &["unpack", &work.join("cartridge.html").display().to_string(), &out.display().to_string()])?;
    let snap = snapshot(home, bytes, &l.fingerprint)?;
    let mut lines = vec![];
    for (i, (kind, name, files, installs)) in l.parts.iter().enumerate() {
        let dir = out.join(format!("part-{i}"));
        if !installs { if kind != "orientation" { lines.push(format!("Kept aside {kind} \"{name}\" (never run).")); } continue; }
        let target = if kind == "agent" { dir.join(&files[0]) } else { dir.clone() };
        match crate::skills::add(home, &target.display().to_string()) {
            Ok(got) => lines.extend(got),
            Err(e) => lines.push(format!("{kind} \"{name}\": {e}")),
        }
    }
    let _ = crate::record::log_in(home, &crate::record::Event::new("you", "skills", &format!("Added the cartridge \"{}\" ({})", l.title, &l.fingerprint[..16])).refs(&[snap.display().to_string()]));
    Ok(lines)
}

/// `--share <ability>`: that ability, packed into one cartridge in `to` (a person can read it, any AI can install it).
pub fn share(home: &Path, ability: &str, to: &Path) -> Result<PathBuf, String> {
    let all = crate::skills::list(home);
    let a = all.iter().find(|a| a.name.eq_ignore_ascii_case(ability) || a.path.file_stem().map(|s| { let s = s.to_string_lossy(); s.eq_ignore_ascii_case(ability) || s.strip_suffix("_agent").map(|b| b.eq_ignore_ascii_case(ability)).unwrap_or(false) }).unwrap_or(false))
        .ok_or_else(|| format!("I have no ability called {ability}. See them with: openrappter --skills"))?;
    let file = a.agent_file.clone().filter(|_| a.kind == crate::skills::Kind::Agent);
    let (kind, src) = match (a.kind, file) {
        (crate::skills::Kind::Agent, Some(f)) => ("agent", f),
        _ => ("skill", if a.path.is_dir() { a.path.clone() } else { a.path.parent().unwrap_or(Path::new(".")).to_path_buf() }),
    };
    let stem: String = a.name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let out = to.join(format!("{}.html", stem.trim_matches('-')));
    if out.exists() { return Err(format!("{} is already there; I left it alone.", out.display())); }
    // The reference tool's own words (not OpenRappter's): built so no one mistakes them for ours.
    let (title, part) = (format!("{0}{0}title", '-'), format!("{0}{0}part", '-'));
    run(home, &["pack", &out.display().to_string(), &title, &a.name, &part, kind, &a.name, &src.display().to_string()])?;
    Ok(out)
}
