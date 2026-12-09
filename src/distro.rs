//! A key as a RAR distro: its saved chats (brainstem.json transcripts) and the agents they name, by fingerprint.
//! The process travels, never the person's data: memory is never included, personal details in the examples are
//! replaced or the export is refused, and only free agents (shipped in the open app) may be shared.
//! Summoning fetches the files, checks every fingerprint, gives this device its own child rappid, and keeps a saved
//! chat only if replaying it here runs every step it names.
use std::path::{Path, PathBuf};

/// Replace this person's details in a saved chat; None if something personal is left that can't be made generic.
pub fn strip(text: &str, home_dir: &str, user: &str) -> Option<String> {
    let mut t = text.to_string();
    if !home_dir.is_empty() { t = t.replace(home_dir, "~"); }
    let lower = t.to_lowercase();
    let email = lower.split(|c: char| c.is_whitespace() || c == '"').any(|w| w.contains('@') && w.contains('.') && !w.starts_with("rappid"));
    if email || (user.len() > 2 && lower.contains(&user.to_lowercase())) { return None; }
    Some(t)
}

fn free_fingerprints() -> Vec<String> {
    crate::still::shipped().iter().filter(|(f, _)| f.starts_with("agents/")).map(|(_, b)| crate::premium::sha256_hex(b.as_bytes())).collect()
}

/// Write a RAR stack folder for one key. Returns the folder, or the plain reason it was refused.
pub fn export(home: &Path, rappid: &str, name: &str, display: &str, purpose: &str, out: &Path) -> Result<PathBuf, String> {
    let keyed = crate::rappid::folder(home, rappid).ok_or("that isn't a rappid")?;
    let dir = out.join(name);
    std::fs::create_dir_all(dir.join("saved")).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dir.join("agents")).map_err(|e| e.to_string())?;
    let free = free_fingerprints();
    let home_dir = std::env::var("HOME").unwrap_or_default();
    let user = std::env::var("USER").unwrap_or_default();
    let mut files = serde_json::Map::new();
    let mut put = |rel: String, body: &[u8]| { std::fs::write(dir.join(&rel), body).ok(); files.insert(rel, serde_json::json!({"size": body.len(), "sha256": crate::premium::sha256_hex(body)})); };
    let mut chats = 0;
    for f in std::fs::read_dir(&keyed).map_err(|_| "this key has no saved chats")?.flatten() {
        let n = f.file_name().to_string_lossy().to_string();
        if !n.ends_with(".brainstem.json") { continue; }
        let raw = std::fs::read_to_string(f.path()).map_err(|e| e.to_string())?;
        let clean = strip(&raw, &home_dir, &user).ok_or(format!("{n} still has personal details in it, so it isn't shared"))?;
        let mut v: serde_json::Value = serde_json::from_str(&clean).map_err(|e| e.to_string())?;
        if let Some(m) = v.get_mut("manifest").and_then(|m| m.as_object_mut()) { m.remove("description"); }   // the asks people typed
        put(format!("saved/{n}"), serde_json::to_string_pretty(&v).unwrap().as_bytes());
        chats += 1;
    }
    if chats == 0 { return Err("this key has no saved chats".into()); }
    for h in crate::rappid::named_agents(&keyed) {
        if !free.contains(&h) { return Err("one of its helpers is not free to share, so it stays on this Mac".into()); }
        let body = std::fs::read(home.join("still").join("agents").join(format!("{}.py", &h[..16]))).map_err(|_| "a helper it names is missing")?;
        put(format!("agents/{}.py", &h[..16]), &body);
    }
    let readme = format!("# {display}\n\n{purpose}\n\nSaved chats for OpenRappter that work with no model: each one names exactly which helper runs at each step, and asks you only for the details. Summon it and OpenRappter checks every file and replays each chat before keeping it.\n");
    put("README.md".into(), readme.as_bytes());
    let pack = serde_json::json!({"schema": "rapp-rar-stack/1.2", "name": name, "display_name": display, "version": "0.1.0", "maturity": "staging",
        "purpose": purpose, "install": {"type": "openrappter_saved_chats", "rappid": rappid, "choose": format!("openrappter --summon-distro {name}")}, "files": files});
    std::fs::write(dir.join("pack.json"), serde_json::to_string_pretty(&pack).unwrap() + "\n").map_err(|e| e.to_string())?;
    Ok(dir)
}

fn fetch(base: &str, rel: &str) -> Option<Vec<u8>> {
    if let Some(local) = base.strip_prefix("file://") { return std::fs::read(Path::new(local).join(rel)).ok(); }
    let o = std::process::Command::new("curl").args(["-sfL", "--max-time", "30"]).arg(format!("{}/{}", base.trim_end_matches('/'), rel)).output().ok()?;
    o.status.success().then_some(o.stdout)
}

#[derive(Debug)]
pub struct Summoned { pub rappid: String, pub kept: usize, pub refused: Vec<String> }

/// Summon a distro from `base` (the stack folder's raw web address, or file:// for a proof). Every file must match
/// its fingerprint; each saved chat is kept only if replaying it here runs every step.
pub fn summon(home: &Path, base: &str) -> Result<Summoned, String> {
    let pack: serde_json::Value = serde_json::from_slice(&fetch(base, "pack.json").ok_or("couldn't reach it")?).map_err(|_| "that isn't a distro")?;
    if pack["install"]["type"] != "openrappter_saved_chats" { return Err("that distro isn't saved chats for OpenRappter".into()); }
    let parent = pack["install"]["rappid"].as_str().ok_or("the distro has no rappid")?.to_string();
    crate::rappid::hash_of(&parent).ok_or("the distro's rappid isn't valid")?;
    let name = pack["name"].as_str().unwrap_or("distro");
    let mine = crate::rappid::child(&parent, &crate::rappid::device_key(home), name);
    let _ = crate::still::engine(home, "");
    let agents = home.join("still").join("agents");
    let keyed = crate::rappid::folder(home, &mine).ok_or("bad rappid")?;
    std::fs::create_dir_all(&keyed).map_err(|e| e.to_string())?;
    let mut got = vec![];
    for (rel, meta) in pack["files"].as_object().ok_or("the distro lists no files")? {
        let body = fetch(base, rel).ok_or(format!("couldn't fetch {rel}"))?;
        if Some(crate::premium::sha256_hex(&body).as_str()) != meta["sha256"].as_str() { return Err(format!("{rel} doesn't match its fingerprint, so nothing was kept")); }
        got.push((rel.clone(), body));
    }
    for (rel, body) in &got { if let Some(f) = rel.strip_prefix("agents/") { std::fs::write(agents.join(f), body).map_err(|e| e.to_string())?; } }
    let mut s = Summoned { rappid: mine, kept: 0, refused: vec![] };
    let engine = home.join("still").join("engine.py");
    for (rel, body) in &got {
        let Some(f) = rel.strip_prefix("saved/") else { continue };
        let p = keyed.join(f);
        std::fs::write(&p, body).map_err(|e| e.to_string())?;
        let o = std::process::Command::new(crate::layers::python()).arg("-I").arg(&engine).arg("--check").arg(&p).current_dir(home.join("still")).output();
        let v: serde_json::Value = o.ok().and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or_default();
        if v["ran"].as_i64().unwrap_or(-1) == v["of"].as_i64().unwrap_or(0) && v["of"].as_i64().unwrap_or(0) > 0 { s.kept += 1; }
        else { let _ = std::fs::remove_file(&p); s.refused.push(f.to_string()); }
    }
    let what = format!("summoned {name}: kept {} of {} saved chats as {}", s.kept, s.kept + s.refused.len(), s.rappid);
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "summon", &what));
    Ok(s)
}
