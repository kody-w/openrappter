//! `carry`: your AI lives on. Your home RAR is your AI: its soul, agents and memory, in RAPP files you own. `carry`
//! moves the whole of it. `carry export` writes one portable bundle (open formats, no secrets) with the home RAR and
//! the Brainstem's soul, memory and agents; `carry restore <bundle|RAR>` puts it all back on any computer: it ensures
//! a Brainstem, brings back the home RAR, restores the soul, agents and memory, and checks the agents answer. The
//! rappters of OpenRappter come along too, each with its guid, which is what its memory in the Brainstem is kept under.
//!
//! The bundle is plain JSON (`rar-carry/1`): every file is kept as its text, or as hex when it isn't text, with its
//! sha256. Agents stay RAPP agent files. A RAR alone is enough too: `export` also files the agents and takes a
//! backup into your RAR (`brainstems/<computer>/<day>/`), which `restore` can read back.

use crate::util::{self, Ctx};
use crate::{brainstem, orphans, rars, Args, Out};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

pub const SCHEMA: &str = "rar-carry/1";

fn enc(data: &[u8]) -> Value {
    match std::str::from_utf8(data) {
        Ok(t) => json!({"text": t, "sha256": util::sha256(data)}),
        Err(_) => json!({"hex": data.iter().map(|b| format!("{b:02x}")).collect::<String>(), "sha256": util::sha256(data)}),
    }
}

fn dec(v: &Value) -> Option<Vec<u8>> {
    let data = if let Some(t) = v["text"].as_str() {
        t.as_bytes().to_vec()
    } else {
        let h = v["hex"].as_str()?;
        (0..h.len()).step_by(2).map(|i| u8::from_str_radix(h.get(i..i + 2)?, 16).ok()).collect::<Option<Vec<u8>>>()?
    };
    (v["sha256"].as_str().map(|s| s == util::sha256(&data)).unwrap_or(true)).then_some(data)
}

/// Is this file safe to carry? Never secrets: secret-looking names or contents are left behind and listed.
fn carryable(p: &Path, data: &[u8]) -> bool {
    !util::is_secret_path(p) && !orphans::secret_text(&String::from_utf8_lossy(data))
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = vec![];
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            let n = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if !matches!(n.as_str(), "__pycache__" | ".git" | ".rar-keeper-aside") {
                    stack.push(p);
                }
            } else {
                out.push(p);
            }
        }
    }
    out.sort();
    out
}

/// What makes up the user's AI right now: soul, memory (`.brainstem_data/`) and agents, each as (relative path, bytes).
type Files = Vec<(String, Vec<u8>)>;

fn collect(ctx: &Ctx) -> (Files, Files, Option<Vec<u8>>, Vec<String>) {
    let k = brainstem::kernel_dir(ctx);
    let mut left = vec![];
    let soul = std::fs::read(k.join("soul.md")).ok().filter(|d| {
        let ok = carryable(&k.join("soul.md"), d);
        if !ok {
            left.push("soul.md".into());
        }
        ok
    });
    let mut memory = vec![];
    for p in walk(&k.join(".brainstem_data")) {
        let rel = p.strip_prefix(&k).unwrap_or(&p).to_string_lossy().replace('\\', "/");
        // Where a rappter lives on this computer. OpenRappter writes it anew where it arrives.
        if rel.starts_with(".brainstem_data/rooms/") && rel.ends_with("/home.json") && rel.split('/').count() == 4 {
            continue;
        }
        match std::fs::read(&p) {
            Ok(d) if carryable(&p, &d) => memory.push((rel, d)),
            _ => left.push(rel),
        }
    }
    let mut agents = vec![];
    let ad = brainstem::agents_dir(ctx);
    for p in walk(&ad).into_iter().filter(|p| p.extension().map(|x| x == "py").unwrap_or(false)) {
        let rel = p.strip_prefix(&ad).unwrap_or(&p).to_string_lossy().replace('\\', "/");
        match std::fs::read(&p) {
            Ok(d) if carryable(&p, &d) => agents.push((rel, d)),
            _ => left.push(format!("agents/{rel}")),
        }
    }
    (memory, agents, soul, left)
}

/// What a rappter is and knows is for its owner alone, as OpenRappter writes it.
fn private(_file: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(_file, std::fs::Permissions::from_mode(0o600));
    }
}

/// Where OpenRappter keeps the user's rappters.
fn openrappter(ctx: &Ctx) -> PathBuf {
    std::env::var_os("OPENRAPPTER_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| ctx.home.join(".openrappter"))
}

/// Stands for OpenRappter's folder in a soul that travels: a full path names this computer and its user.
const HERE: &str = "{openrappter}/";

/// A rappter's soul with its folders written for the way (`out`), or for this computer. A folder anywhere else does not
/// travel and is not taken from a bundle either: the rappter gets the usual one, and the second answer is `true`.
fn soul_paths(home: &Path, id: &str, data: &[u8], out: bool) -> Option<(Vec<u8>, bool)> {
    let mut soul: Value = serde_json::from_slice(data).ok().filter(Value::is_object)?;
    let mut elsewhere = false;
    for (key, name) in [("agentsDir", "agents"), ("skillsDir", "skills")] {
        let Some(at) = soul[key].as_str().map(String::from) else { continue };
        let rel = if out {
            Path::new(&at).strip_prefix(home).ok().map(|r| r.to_string_lossy().replace('\\', "/"))
        } else {
            at.strip_prefix(HERE).map(String::from)
        };
        let rel = rel.filter(|r| inside(r) && r.starts_with("rappters/")).unwrap_or_else(|| {
            elsewhere = true;
            format!("rappters/{id}/{name}")
        });
        soul[key] =
            if out { json!(format!("{HERE}{rel}")) } else { json!(rel.split('/').fold(home.to_path_buf(), |p, part| p.join(part))) };
    }
    serde_json::to_vec_pretty(&soul).ok().map(|mut d| {
        d.push(b'\n');
        (d, elsewhere)
    })
}

/// A rappter's history stays: old versions are compressed, so a key that was in one cannot be seen, and a log without
/// them would lie.
fn history(rel: &str) -> bool {
    let within = rel.splitn(4, '/').nth(2).unwrap_or("");
    rel.starts_with("rappters/") && (matches!(within, "kept" | "story" | "pending" | "rappid.json"))
}

/// Packed files hide what is in them, a key too.
fn packed(rel: &str) -> bool {
    let rel = rel.to_lowercase();
    [".gz", ".tgz", ".zip", ".tar", ".7z", ".rar", ".xz", ".bz2", ".zst"].iter().any(|end| rel.ends_with(end))
}

/// A path that stays in the folder it is joined to, on every system.
fn inside(rel: &str) -> bool {
    !rel.is_empty() && !rel.contains(['\\', ':']) && rel.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

/// Which rappter a file belongs to: `rappters/<id>/...` or `souls/<id>.json`. A rappter in a room is `<room>.<id>`.
fn rappter_of(rel: &str) -> Option<&str> {
    match rel.strip_prefix("rappters/") {
        Some(r) => r.split_once('/').map(|(id, _)| id),
        None => rel.strip_prefix("souls/")?.strip_suffix(".json").filter(|id| !id.contains('/')),
    }
}

/// The user's rappters: soul, agents, skills and the guid that their memory in the Brainstem is kept under.
fn rappters(ctx: &Ctx, left: &mut Vec<String>) -> Files {
    let home = openrappter(ctx);
    let mut out = vec![];
    for p in ["rappters", "souls"].iter().flat_map(|d| walk(&home.join(d))) {
        let rel = p.strip_prefix(&home).unwrap_or(&p).to_string_lossy().replace('\\', "/");
        let Some(id) = rappter_of(&rel).filter(|_| !history(&rel)) else { continue };
        let data = std::fs::read(&p).ok().filter(|d| carryable(&p, d) && !packed(&rel));
        match if rel.starts_with("souls/") { data.and_then(|d| soul_paths(&home, id, &d, true)) } else { data.map(|d| (d, false)) } {
            Some((d, elsewhere)) => {
                if elsewhere {
                    left.push(format!("agents or skills of {id} that are kept in another folder"));
                }
                out.push((rel, d))
            }
            None => left.push(rel),
        }
    }
    out
}

pub fn cmd(ctx: &Ctx, args: &Args) -> Out {
    match args.cmd.get(1).map(String::as_str) {
        Some("export") => export(ctx, args),
        Some("restore") => match args.cmd.get(2).cloned().or_else(|| args.opt("from").map(String::from)) {
            Some(from) => restore(ctx, &from, args),
            None => Out::err(2, "Say where to restore from: rar-keeper carry restore <bundle file | RAR folder | owner/repo>."),
        },
        _ => Out::err(2, "carry takes export or restore: rar-keeper carry export [--to file] | rar-keeper carry restore <bundle|RAR>."),
    }
}

/// The RAR cards kept in this computer's Brainstem homes, as the last full sweep (`orphans`) found them: each as
/// (path from the home folder, bytes). Cards outside the home folder, or that can't be carried, are left behind.
fn rar_cards(ctx: &Ctx, left: &mut Vec<String>) -> Files {
    let rep = util::read_json(&ctx.p("orphans.json")).unwrap_or(Value::Null);
    let mut out = vec![];
    for p in rep["rar_cards"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(PathBuf::from) {
        let Ok(rel) = p.strip_prefix(&ctx.home) else { continue };
        let rel = rel.to_string_lossy().replace('\\', "/");
        match std::fs::read(&p) {
            Ok(d) if carryable(&p, &d) => out.push((rel, d)),
            Ok(_) => left.push(rel),
            Err(_) => {}
        }
    }
    out
}

fn export(ctx: &Ctx, args: &Args) -> Out {
    if !brainstem::kernel_dir(ctx).is_dir() {
        return Out::err(1, "There's no Brainstem here to carry.");
    }
    let (memory, agents, soul, mut left) = collect(ctx);
    let cards = rar_cards(ctx, &mut left);
    let mut left_own = vec![];
    let own = rappters(ctx, &mut left_own);
    left.extend(left_own.iter().cloned());
    let n_own = ids(own.iter().map(|(rel, _)| rel.as_str())).len();
    let mut left_rar: Vec<String> = vec![];
    let machine = util::host_name();
    let day = util::iso(util::now_secs())[..10].to_string();
    let to = args
        .opt("to")
        .map(|t| util::untilde(&ctx.home, t))
        .unwrap_or_else(|| ctx.p("carry").join(format!("my-ai-{machine}-{day}.rar-carry.json")));
    let agent_list: Vec<Value> = agents
        .iter()
        .map(|(rel, d)| {
            let stem = Path::new(rel).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let mut v = enc(d);
            v["path"] = json!(rel);
            v["rapp"] = crate::rapp::verdict(d, &stem)["rapp"].clone();
            v
        })
        .collect();
    let bundle = json!({"schema": SCHEMA, "made": util::iso(util::now_secs()), "machine": machine, "by": format!("rar-keeper {}", crate::VERSION),
        "home_rar": rars::home(ctx).map(|(id, _, _)| id), "soul": soul.as_deref().map(enc),
        "memory": memory.iter().map(|(rel, d)| { let mut v = enc(d); v["path"] = json!(rel); v }).collect::<Vec<_>>(),
        "agents": agent_list, "rar": home_rar_files(ctx, &mut left_rar),
        "rar_cards": cards.iter().map(|(rel, d)| { let mut v = enc(d); v["path"] = json!(rel); v }).collect::<Vec<_>>(),
        "rappters": own.iter().map(|(rel, d)| { let mut v = enc(d); v["path"] = json!(rel); v }).collect::<Vec<_>>(), "left_behind": left});
    if ctx.dry_run {
        let n_rar = bundle["rar"]["files"].as_array().map(|a| a.len()).unwrap_or(0);
        return Out::ok(
            format!(
                "Would carry your AI (your RAR's {n_rar} files, your soul, {} memory files, {} agents and {n_own} rappters) into {} (no secrets).",
                memory.len(),
                agents.len(),
                ctx.show(&to)
            ),
            json!({"to": ctx.show(&to), "agents": agents.len(), "memory": memory.len(), "rar_cards": cards.len(), "soul": soul.is_some(), "rappters": n_own, "left_behind": bundle["left_behind"], "dry_run": true}),
        );
    }
    if let Err(e) = util::write_atomic(&to, (serde_json::to_string_pretty(&bundle).unwrap_or_default() + "\n").as_bytes()) {
        return Out::err(1, e);
    }
    // The same AI, kept in the user's own RAR too, so the RAR alone can bring it back.
    let mut in_rar = false;
    if rars::home(ctx).is_some() {
        let ad = brainstem::agents_dir(ctx);
        let _ = orphans::cmd_adopt(ctx, &Args::parse(&["adopt".into(), "--roots".into(), ad.to_string_lossy().to_string()]));
        let b = brainstem::backup(ctx);
        in_rar = b.data["in_rar"] == true;
        if in_rar {
            carry_agents_into_rar(ctx, &agents);
        }
    }
    orphans::record(ctx, "carry-export", &format!("Carried your AI into {}.", ctx.show(&to)), json!({"to": to, "agents": agents.len()}));
    let tail = match (in_rar, n_own) {
        (true, 0) => " It's in your RAR too.",
        (true, _) => " It's in your RAR too, but your rappters are only in this file.",
        _ => "",
    };
    let n_rar = bundle["rar"]["files"].as_array().map(|a| a.len()).unwrap_or(0);
    Out::ok(
        format!(
            "Carried your AI: your RAR ({n_rar} files), your soul, {} memory files, {} agents, {n_own} rappters and {} cards, into {} (no secrets).{tail}{}",
            memory.len(),
            agents.len(),
            cards.len(),
            ctx.show(&to),
            stayed(&left_own)
        ),
        json!({"to": ctx.show(&to), "schema": SCHEMA, "rar_files": n_rar, "agents": agents.len(), "memory": memory.len(), "rar_cards": cards.len(), "soul": soul.is_some(), "rappters": n_own, "in_rar": in_rar, "left_behind": bundle["left_behind"], "rar_left_behind": left_rar}),
    )
}

/// Says what of the rappters did not come along, so nobody finds out on the new computer.
fn stayed(left: &[String]) -> String {
    match left.len() {
        0 => String::new(),
        n => format!(
            " These stayed behind, because they may hold a key, can't be checked or are not kept with the rappter: {}{}.",
            left.iter().take(5).cloned().collect::<Vec<_>>().join(", "),
            if n > 5 { format!(" and {} more", n - 5) } else { String::new() }
        ),
    }
}

/// The rappters that these files belong to.
fn ids<'a>(files: impl Iterator<Item = &'a str>) -> BTreeSet<String> {
    files.filter(|rel| inside(rel)).filter_map(rappter_of).map(String::from).collect()
}

/// Every file of the home RAR (its git history stays with git), so the bundle is the whole AI.
fn home_rar_files(ctx: &Ctx, left: &mut Vec<String>) -> Value {
    let Some((id, _, Some(dir))) = rars::home(ctx) else { return Value::Null };
    let files: Vec<Value> = walk(&dir)
        .into_iter()
        .filter_map(|p| {
            let rel = p.strip_prefix(&dir).ok()?.to_string_lossy().replace('\\', "/");
            let d = std::fs::read(&p).ok()?;
            if !carryable(&p, &d) {
                left.push(rel);
                return None;
            }
            let mut v = enc(&d);
            v["path"] = json!(rel);
            Some(v)
        })
        .collect();
    json!({"id": id, "files": files})
}

/// Agents in the Brainstem that the home RAR already has (registry or filed) are referenced by sha in agents.json;
/// any the RAR doesn't have yet are kept beside the backup so the RAR alone is enough.
fn carry_agents_into_rar(ctx: &Ctx, agents: &[(String, Vec<u8>)]) {
    let Some((_, _, Some(f))) = rars::home(ctx) else { return };
    let have = shas_in(&f);
    let machine = util::host_name();
    let mut wrote = false;
    for (rel, d) in agents {
        if have.contains_key(&util::sha256(d)) {
            continue;
        }
        if util::write_atomic(&f.join("brainstems").join(&machine).join("agents").join(rel), d).is_ok() {
            wrote = true;
        }
    }
    if wrote && f.join(".git").exists() && ctx.config()["file_by"] != "pr" {
        util::git(&f, &["add", "brainstems"]);
        util::git(&f, &["commit", "-q", "-m", &format!("Keep the Brainstem's own agents from {machine}")]);
    }
}

fn shas_in(dir: &Path) -> BTreeMap<String, PathBuf> {
    walk(dir)
        .into_iter()
        .filter(|p| p.extension().map(|x| x == "py").unwrap_or(false))
        .filter_map(|p| util::sha256_file(&p).map(|s| (s, p)))
        .collect()
}

/// Turn a RAR folder into the same shape as a bundle: the newest backup's soul and memory, and every agent listed in
/// its agents.json, found by sha256 anywhere in the RAR.
fn bundle_from_rar(dir: &Path) -> Result<Value, String> {
    let snaps: Vec<PathBuf> = std::fs::read_dir(dir.join("brainstems"))
        .map_err(|_| "that RAR has no Brainstem backups yet".to_string())?
        .flatten()
        .map(|m| m.path())
        .filter(|m| m.is_dir())
        .flat_map(|m| {
            std::fs::read_dir(&m)
                .into_iter()
                .flatten()
                .flatten()
                .map(|d| d.path())
                .filter(|d| d.join("agents.json").is_file())
                .collect::<Vec<_>>()
        })
        .collect();
    let snap = snaps
        .into_iter()
        .max_by_key(|p| p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())
        .ok_or("that RAR has no Brainstem backups yet")?;
    let by_sha = shas_in(dir);
    let list = util::read_json(&snap.join("agents.json")).unwrap_or_default();
    let mut agents = vec![];
    let mut missing = vec![];
    for a in list["agents"].as_array().into_iter().flatten() {
        let (Some(name), Some(sha)) = (a["name"].as_str(), a["sha256"].as_str()) else { continue };
        match by_sha.get(sha).and_then(|p| std::fs::read(p).ok()) {
            Some(d) => {
                let mut v = enc(&d);
                v["path"] = json!(name);
                agents.push(v);
            }
            None => missing.push(name.to_string()),
        }
    }
    let memory: Vec<Value> = walk(&snap.join(".brainstem_data"))
        .into_iter()
        .filter_map(|p| {
            let d = std::fs::read(&p).ok()?;
            let mut v = enc(&d);
            v["path"] = json!(p.strip_prefix(&snap).ok()?.to_string_lossy().replace('\\', "/"));
            Some(v)
        })
        .collect();
    let rar_files: Vec<Value> = walk(dir)
        .into_iter()
        .filter_map(|p| {
            let d = std::fs::read(&p).ok()?;
            let mut v = enc(&d);
            v["path"] = json!(p.strip_prefix(dir).ok()?.to_string_lossy().replace('\\', "/"));
            Some(v)
        })
        .collect();
    Ok(
        json!({"schema": SCHEMA, "from_rar": dir, "snapshot": snap, "rar": {"id": Value::Null, "files": rar_files}, "soul": std::fs::read(snap.join("soul.md")).ok().as_deref().map(enc),
        "memory": memory, "agents": agents, "missing": missing}),
    )
}

fn load(ctx: &Ctx, from: &str) -> Result<Value, String> {
    let p = util::untilde(&ctx.home, from);
    if p.is_file() {
        let v = util::read_json(&p).ok_or("that file isn't a carry bundle")?;
        if v["schema"] != SCHEMA {
            return Err(format!("that file isn't a {SCHEMA} bundle"));
        }
        return Ok(v);
    }
    if p.is_dir() {
        return bundle_from_rar(&p);
    }
    if from.split('/').count() == 2 && !from.starts_with('.') {
        let dest = ctx.p("cache").join("carry").join(from.replace('/', "__"));
        if !dest.join(".git").exists() {
            util::gh(ctx, &["repo", "clone", from, &dest.to_string_lossy(), "--", "-q"], 300)
                .ok_or(format!("couldn't get {from} from GitHub"))?;
        } else {
            util::git(&dest, &["pull", "-q"]);
        }
        return bundle_from_rar(&dest);
    }
    Err(format!("{from} isn't a bundle file, a RAR folder or owner/repo"))
}

fn restore(ctx: &Ctx, from: &str, _args: &Args) -> Out {
    let b = match load(ctx, from) {
        Ok(b) => b,
        Err(e) => return Out::err(1, format!("I couldn't read that: {e}.")),
    };
    let agents = b["agents"].as_array().cloned().unwrap_or_default();
    let memory = b["memory"].as_array().cloned().unwrap_or_default();
    let own = b["rappters"].as_array().cloned().unwrap_or_default();
    if ctx.dry_run {
        let n_own = ids(own.iter().filter_map(|f| f["path"].as_str())).len();
        return Out::ok(
            format!(
                "Would make sure you have a Brainstem, then bring back your soul, {} memory files, {} agents and {n_own} rappters.",
                memory.len(),
                agents.len()
            ),
            json!({"dry_run": true, "agents": agents.len(), "memory": memory.len(), "rappters": n_own, "soul": !b["soul"].is_null(), "missing": b["missing"]}),
        );
    }
    // 1. Ensure the Brainstem (L1) first.
    if !brainstem::present(ctx) {
        let e = brainstem::ensure(ctx);
        if e.code == 1 {
            return Out {
                text: format!("I need a Brainstem to bring your AI back, and couldn't set one up: {}", e.text),
                data: json!({"step": "brainstem", "said": e.text}),
                code: 1,
            };
        }
    }
    let k = brainstem::kernel_dir(ctx);
    let ad = brainstem::agents_dir(ctx);
    // Anything already there that would change is kept first, so this can be undone.
    let keep = util::free_path(ctx.p("carry").join(format!("before-restore-{}", util::now_secs())));
    let mut written: Vec<Value> = vec![];
    let mut put = |dest: PathBuf, data: Vec<u8>, kept: &mut Vec<Value>| -> bool {
        let Ok(old) = util::read_if_there(&dest) else { return false }; // there, but unreadable: leave it
        if old.as_deref() == Some(&data[..]) {
            return true;
        }
        // Only what was there before this restore is kept, also when a bundle names a file twice.
        if let Some(old) = old.filter(|_| !written.iter().any(|w| w["path"] == json!(dest))) {
            let copy = keep.join(crate::cards::under(&ctx.home, &dest));
            if util::write_atomic(&copy, &old).is_err() {
                return false; // no old copy, no change
            }
            kept.push(json!({"path": dest, "kept": copy}));
        }
        let ok = util::write_atomic(&dest, &data).is_ok();
        if ok {
            written.push(json!({"path": dest, "sha256": util::sha256(&data)}));
        }
        ok
    };
    let mut kept = vec![];
    let mut bad = vec![];
    let soul = b["soul"].as_object().is_some()
        && match dec(&b["soul"]) {
            Some(d) => {
                let ok = put(k.join("soul.md"), d, &mut kept);
                if !ok {
                    bad.push("soul.md".to_string());
                }
                ok
            }
            None => {
                bad.push("soul.md".to_string());
                false
            }
        };
    let mut n_mem = 0;
    let mut yours: Vec<String> = vec![];
    for m in &memory {
        let rel = m["path"].as_str().unwrap_or("");
        if rel.contains("..") || !rel.starts_with(".brainstem_data/") {
            bad.push(rel.into());
            continue;
        }
        // What a rappter remembers lives on in its room: an older copy never replaces it.
        if let (true, Some(d), Ok(here)) = (rel.starts_with(".brainstem_data/rooms/"), dec(m), std::fs::read(k.join(rel))) {
            if here != d {
                yours.push(rel.to_string());
            }
            continue;
        }
        if dec(m).map(|d| put(k.join(rel), d, &mut kept)).unwrap_or(false) {
            n_mem += 1
        } else {
            bad.push(rel.into())
        }
    }
    let mut names = vec![];
    for a in &agents {
        let rel = a["path"].as_str().unwrap_or("");
        if rel.contains("..") || !rel.ends_with(".py") {
            bad.push(rel.into());
            continue;
        }
        if dec(a).map(|d| put(ad.join(rel), d, &mut kept)).unwrap_or(false) {
            names.push(rel.to_string())
        } else {
            bad.push(rel.into())
        }
    }
    // Rappters go back to OpenRappter. Another one that lives here under the same name (its guid differs) stays as it
    // is, and one room's rappters stay together. The same one takes in what it lacks and keeps what it has.
    let or = openrappter(ctx);
    let guid = |f: &Value| dec(f).and_then(|d| String::from_utf8(d).ok()).map(|g| g.trim().to_string());
    let room = |id: &str| id.split('.').next().unwrap_or(id).to_lowercase();
    let mut others = BTreeSet::new();
    let mut names_seen = BTreeSet::new();
    for id in ids(own.iter().filter_map(|f| f["path"].as_str())) {
        let at = format!("rappters/{id}/guid");
        let theirs = own.iter().find(|f| f["path"] == json!(at)).and_then(guid);
        let here = std::fs::read_to_string(or.join("rappters").join(&id).join("guid")).ok().map(|g| g.trim().to_string());
        // An undone restore leaves empty folders: nobody lives there.
        let lives = !walk(&or.join("rappters").join(&id)).is_empty() || or.join("souls").join(format!("{id}.json")).exists();
        // Two names that differ only in case are one folder on many computers.
        if lives && (here.is_none() || here != theirs) || !names_seen.insert(id.to_lowercase()) {
            others.insert(room(&id));
        }
    }
    // A room with somebody in it who is another one here would take that one's settings for its own.
    for f in own.iter().filter(|f| f["path"].as_str().unwrap_or("").starts_with("souls/")) {
        let of = dec(f).and_then(|d| serde_json::from_slice::<Value>(&d).ok()).and_then(|s| s["of"].as_str().map(room));
        if let (Some(id), Some(of)) = (rappter_of(f["path"].as_str().unwrap_or("")), of) {
            if others.contains(&of) {
                others.insert(room(id));
            }
        }
    }
    let mut back = BTreeSet::new();
    for f in &own {
        let rel = f["path"].as_str().unwrap_or("");
        let Some(id) = rappter_of(rel).filter(|_| inside(rel) && !history(rel) && !packed(rel)) else {
            bad.push(rel.into());
            continue;
        };
        if others.contains(&room(id)) {
            continue;
        }
        let soul = rel.starts_with("souls/");
        let data = if soul { dec(f).and_then(|d| soul_paths(&or, id, &d, false)).map(|(d, _)| d) } else { dec(f) };
        let to = or.join(rel);
        if let (Some(d), Ok(here)) = (&data, std::fs::read(&to)) {
            let same = here == *d || soul && serde_json::from_slice::<Value>(&here).ok() == serde_json::from_slice::<Value>(d).ok();
            if !same {
                yours.push(rel.to_string());
            }
            back.insert(id.to_string());
            continue;
        }
        if data.map(|d| put(to.clone(), d, &mut kept)).unwrap_or(false) {
            private(&to);
            back.insert(id.to_string());
        } else {
            bad.push(rel.into())
        }
    }
    // RAR cards go back to the Brainstem homes they were kept in (under the home folder only).
    let mut n_cards = 0;
    for c in b["rar_cards"].as_array().into_iter().flatten() {
        let rel = c["path"].as_str().unwrap_or("");
        if rel.is_empty() || rel.contains("..") || rel.starts_with('/') || !rel.ends_with(".card.html") {
            bad.push(rel.into());
            continue;
        }
        if dec(c).map(|d| put(ctx.home.join(rel), d, &mut kept)).unwrap_or(false) {
            n_cards += 1
        } else {
            bad.push(rel.into())
        }
    }
    // The home RAR itself: if this computer has none yet, the carried one becomes it.
    let mut rar_back = 0usize;
    let mut rar_set = Value::Null;
    if rars::home(ctx).is_none() {
        if let Some(files) = b["rar"]["files"].as_array().filter(|f| !f.is_empty()) {
            // A folder that is there already is somebody's, even when nothing points to it.
            let dir = util::free_path(ctx.p("home-rar"));
            rar_set = json!({"home_rar": ctx.show(&dir), "made": dir});
            for f in files {
                let rel = f["path"].as_str().unwrap_or("");
                if rel.is_empty() || rel.contains("..") {
                    continue;
                }
                if dec(f).map(|d| util::write_atomic(&dir.join(rel), &d).is_ok()).unwrap_or(false) {
                    rar_back += 1;
                }
            }
            if !dir.join(".git").exists() {
                util::git(&dir, &["init", "-q", "-b", "main"]);
                util::git(&dir, &["add", "-A"]);
                util::git(&dir, &["commit", "-q", "-m", "Your RAR, carried here"]);
            }
            let mut cfg = ctx.config();
            cfg["home_rar"] = json!(ctx.show(&dir));
            if let Some(id) = b["rar"]["id"].as_str() {
                cfg["carried_from"] = json!(id);
            }
            let _ = ctx.save_config(&cfg);
        }
    }
    // RarKeeper's own agent goes in like the rest, so undo takes it out again if it wasn't there.
    let wrapper = ad.join("rar_keeper_agent.py");
    if put(wrapper.clone(), brainstem::WRAPPER.as_bytes().to_vec(), &mut kept) {
        ctx.note_written(&wrapper);
    }
    let id = orphans::record(
        ctx,
        "carry-restore",
        &format!("Brought back your soul, {n_mem} memory files, {} agents, {} rappters and {n_cards} cards.", names.len(), back.len()),
        json!({"from": from, "written": written, "kept": kept, "rar_set": rar_set, "agents": names}),
    );
    // 2. Check it answers (healing it if it isn't).
    let _ = brainstem::heal(ctx);
    let h = brainstem::health(ctx);
    let loaded = h.as_ref().and_then(|h| h["agents"].as_array().cloned()).unwrap_or_default();
    let answer = brainstem::chat(ctx, "Reply with the single word: ready");
    let ok = h.is_some() && answer.is_ok();
    let mut skipped =
        if bad.is_empty() { String::new() } else { format!(" Left alone, because I couldn't read or replace them: {}.", bad.join(", ")) };
    if !others.is_empty() {
        let names = others.iter().cloned().collect::<Vec<_>>().join(", ");
        skipped += &format!(" Another rappter already has this name here, or the name of one in this room, so I didn't bring it: {names}.");
    }
    if !yours.is_empty() {
        skipped += &format!(" {} files of your rappters are different here, and I kept the ones that were here.", yours.len());
    }
    let left: Vec<String> = b["left_behind"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(String::from).collect();
    let left: Vec<String> = left.into_iter().filter(|l| rappter_of(l).is_some() || l.starts_with("agents or skills of ")).collect();
    skipped += &stayed(&left);
    let text = if ok {
        format!(
            "Your AI is back: {}soul{}, {n_mem} memory files, {} agents and {} rappters, and it answers. (undo: rar-keeper undo {id}){skipped}",
            if rar_back > 0 { "your RAR, " } else { "" },
            if soul {
                ""
            } else if b["soul"].is_null() {
                " (none saved)"
            } else {
                " (left as it was)"
            },
            names.len(),
            back.len()
        )
    } else {
        format!(
            "I brought back {} agents, {} rappters and {n_mem} memory files, but your Brainstem isn't answering yet.{skipped}",
            names.len(),
            back.len()
        )
    };
    Out {
        text,
        data: json!({"id": id, "rar_files": rar_back, "soul": soul, "memory": n_mem, "agents": names, "rappters": back, "other_rappters": others, "kept_yours": yours, "rar_cards": n_cards, "missing": b["missing"], "unreadable": bad, "kept": kept,
        "brainstem_agents": loaded, "answers": ok, "answer": answer.ok()}),
        code: if ok { 0 } else { 3 },
    }
}

/// Undo a `carry-restore`: the soul, memory, agents and cards go back to what they were, and a RAR that came with them
/// is no longer this computer's own. Its folder is moved aside, never deleted.
pub fn undo(ctx: &Ctx, e: &Value) -> Result<crate::cards::Undone, String> {
    let mut done = crate::cards::undo(ctx, e)?;
    let mut cfg = ctx.config();
    let set = &e["rar_set"];
    if !set["home_rar"].is_string() || cfg["home_rar"] != set["home_rar"] {
        return Ok(done);
    }
    if let Some(dir) = set["made"].as_str().map(PathBuf::from).filter(|d| d.exists()) {
        let to = util::free_path(ctx.p("undone").join(format!("{}-rar", e["id"].as_str().unwrap_or("undo"))));
        std::fs::create_dir_all(to.parent().unwrap_or(&to)).map_err(|err| err.to_string())?;
        std::fs::rename(&dir, &to).map_err(|err| format!("{}: {err}", ctx.show(&dir)))?;
        done.rar = Some(to);
    }
    if let Some(o) = cfg.as_object_mut() {
        o.remove("home_rar");
        o.remove("carried_from");
    }
    ctx.save_config(&cfg)?;
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn files_round_trip_as_text_or_hex() {
        for data in [b"hello\n".to_vec(), vec![0u8, 255, 10, 128]] {
            assert_eq!(dec(&enc(&data)).unwrap(), data);
        }
        let mut v = enc(b"x");
        v["sha256"] = json!("0");
        assert!(dec(&v).is_none(), "a damaged file is refused");
    }
}
