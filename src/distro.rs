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

/// The privacy rules: the one thing the privacy lab may change (still/labs/privacy/rules.json).
pub const PRIVACY_RULES: &str = include_str!("../still/labs/privacy/rules.json");

fn rules_list(r: &serde_json::Value, k: &str) -> Vec<String> {
    r[k].as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(str::to_lowercase).collect()
}

/// An ask with the person taken out: paths, emails, long numbers, street addresses and names (a capitalised word that
/// does not start the sentence and is not an everyday word) become "someone" or go; the job words stay.
pub fn plain_ask(text: &str) -> String {
    plain_ask_with(text, &serde_json::from_str(PRIVACY_RULES).unwrap_or_default())
}

/// The same, with a given set of rules (how the lab tries a changed rules file).
pub fn plain_ask_with(text: &str, rules: &serde_json::Value) -> String {
    let (everyday, street, names) = (rules_list(rules, "everyday"), rules_list(rules, "street"), rules_list(rules, "names"));
    let max_digits = rules["max_digits"].as_u64().unwrap_or(4) as usize;
    let words: Vec<&str> = text.split_whitespace().collect();
    let bare = |w: &str| w.trim_matches(|c: char| !c.is_alphanumeric()).to_string();
    let mut out: Vec<String> = vec![];
    let mut i = 0;
    while i < words.len() {
        let w = words[i];
        let b = bare(w);
        // A street address: a number, then capitalised words, ending in a street word.
        if b.chars().all(|c| c.is_ascii_digit()) && !b.is_empty() {
            if let Some(end) = (i + 1..words.len().min(i + 5)).find(|&j| street.contains(&bare(words[j]).to_lowercase())) {
                if (i + 1..end).all(|j| bare(words[j]).chars().next().map_or(false, char::is_uppercase)) { i = end + 1; continue; }
            }
        }
        let digits = w.chars().filter(|c| c.is_ascii_digit()).count();
        if w.contains('/') || w.contains('~') || w.contains('@') || digits > max_digits { i += 1; continue; }
        let starts_sentence = i == 0 || words[i - 1].ends_with(['.', '?', '!']);
        let lower = b.to_lowercase();
        let known_name = names.iter().any(|n| *n == lower || lower.strip_suffix("s").map_or(false, |x| x == n));
        let name = known_name || (b.chars().next().map_or(false, char::is_uppercase) && !starts_sentence
            && !everyday.contains(&lower) && !b.chars().all(|c| c.is_uppercase()));
        if name {
            if out.last().map(String::as_str) != Some("someone") { out.push("someone".into()); }
        } else { out.push(w.to_string()); }
        i += 1;
    }
    out.join(" ")
}

/// Machine fields that are never personal and must travel exactly (fingerprints, roles, helper names, examples
/// already reduced to a stand-in by `generic`).
const MACHINE: &[&str] = &["agent_sha256", "role", "name", "example", "arg", "action", "session_id", "brainstem_version", "schema"];

/// Every piece of text in a saved chat, whatever field it sits in, goes through the same rules as an ask; only
/// machine fields keep their exact value. Nothing new a chat carries can slip past a field-by-field list.
pub fn plain_all(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::String(s) => *s = plain_ask(s),
        serde_json::Value::Array(a) => a.iter_mut().for_each(plain_all),
        serde_json::Value::Object(o) => {
            // A helper's name stays; a chat's own name (in its manifest) is text like any other.
            let helper = o.contains_key("agent_sha256");
            for (k, x) in o.iter_mut() {
                if MACHINE.contains(&k.as_str()) && (k != "name" || helper) { continue; }
                plain_all(x);
            }
        }
        _ => {}
    }
}

const NEUTRAL: &[&str] = &["home", "downloads", "desktop", "documents", "pictures", "music", "movies", "all", "yes", "no"];

/// Turn a saved chat into the process alone: every example becomes a neutral stand-in (an everyday word, a small
/// number, the shipped sample file, or nothing), and paths are taken out of the asks. Nothing the person typed
/// crosses unless it is one of those everyday words.
pub fn generic(v: &mut serde_json::Value) {
    if let Some(m) = v.get_mut("manifest").and_then(|m| m.as_object_mut()) { m.remove("description"); }
    for t in v["turns"].as_array_mut().into_iter().flatten() {
        if t["role"] == "user" {
            if let Some(c) = t["content"].as_str() {
                t["content"] = serde_json::json!(plain_ask(c));
            }
        }
        for c in t["agent_calls"].as_array_mut().into_iter().flatten() {
            for (_, a) in c["args"].as_object_mut().into_iter().flatten() {
                // A fixed value travels as is only when it is plain: paths, emails, long numbers and names go.
                if let Some(fixed) = a.as_str() { *a = serde_json::json!(plain_ask(fixed)); continue; }
                let Some(ex) = a.get("example").and_then(|e| e.as_str()).map(str::to_string) else { continue };
                let small_number = !ex.is_empty() && ex.len() <= 4 && ex.chars().all(|c| c.is_ascii_digit());
                let keep = small_number || NEUTRAL.contains(&ex.to_lowercase().as_str()) || ex.starts_with("samples/");
                a["example"] = serde_json::json!(if keep { ex } else { String::new() });
            }
        }
    }
}

fn class_in(body: &[u8]) -> Option<String> {
    String::from_utf8_lossy(body).lines().find_map(|l| l.strip_prefix("class ").and_then(|r| r.split(|c| c == '(' || c == ':').next())
        .filter(|n| n.ends_with("Agent") && *n != "BasicAgent").map(|n| n.trim_end_matches("Agent").to_string()))
}

fn snake(s: &str) -> String {
    let mut o = String::new();
    for (i, c) in s.chars().enumerate() { if c.is_uppercase() && i > 0 { o.push('_'); } o.extend(c.to_lowercase()); }
    o
}

fn free_fingerprints() -> Vec<String> {
    crate::still::shipped().iter().filter(|(f, _)| f.starts_with("agents/")).map(|(_, b)| crate::premium::sha256_hex(b.as_bytes())).collect()
}

/// Write a RAR stack folder for one key. Returns the folder, or the plain reason it was refused.
pub fn export(home: &Path, rappid: &str, name: &str, display: &str, purpose: &str, out: &Path) -> Result<PathBuf, String> {
    let keyed = crate::rappid::folder(home, rappid).ok_or("that isn't a rappid")?;
    let dir = out.join(name);
    std::fs::create_dir_all(dir.join("saved")).map_err(|e| e.to_string())?;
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
        let mut v: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        generic(&mut v);
        plain_all(&mut v);
        let clean = strip(&v.to_string(), &home_dir, &user).ok_or(format!("{n} still has personal details in it, so it isn't shared"))?;
        let v: serde_json::Value = serde_json::from_str(&clean).map_err(|e| e.to_string())?;
        put(format!("saved/{n}"), serde_json::to_string_pretty(&v).unwrap().as_bytes());
        chats += 1;
    }
    if chats == 0 { return Err("this key has no saved chats".into()); }
    let mut agent_names = vec![];
    for h in crate::rappid::named_agents(&keyed) {
        if !free.contains(&h) { return Err("one of its helpers is not free to share, so it stays on this Mac".into()); }
        let body = std::fs::read(home.join("still").join("agents").join(format!("{}.py", &h[..16]))).map_err(|_| "a helper it names is missing")?;
        let file = format!("{}_agent.py", snake(&class_in(&body).unwrap_or_else(|| h[..16].to_string())));
        put(file.clone(), &body);
        agent_names.push(file);
    }
    let (display, purpose) = (&plain_ask(display), &plain_ask(purpose));
    let readme = format!("# {display}\n\n{purpose}\n\nThe helpers here are ordinary agent files: any Brainstem can drop them into agents/. The saved chats in saved/ name exactly which helper runs at each step (by fingerprint) and ask you only for the details, so OpenRappter can run them with no model. Summon it and OpenRappter checks every file and replays each chat before keeping it.\n");
    put("README.md".into(), readme.as_bytes());
    let chats: Vec<String> = files.keys().filter(|k| k.starts_with("saved/")).cloned().collect();
    let pack = serde_json::json!({"schema": "rapp-rar-stack/1.2", "name": name, "display_name": display, "version": "0.1.0", "maturity": "staging",
        "purpose": purpose, "install": {"type": "agent_pack", "agents": agent_names, "destination": "agents/", "saved_chats": chats, "rappid": rappid,
        "one_liner": format!("openrappter --summon-distro {name}")}, "files": files});
    std::fs::write(dir.join("pack.json"), serde_json::to_string_pretty(&pack).unwrap() + "\n").map_err(|e| e.to_string())?;
    Ok(dir)
}

fn fetch(base: &str, rel: &str) -> Option<Vec<u8>> {
    if let Some(local) = base.strip_prefix("file://") { return std::fs::read(Path::new(local).join(rel)).ok(); }
    let o = std::process::Command::new("curl").args(["-sfL", "--max-time", "30"]).arg(format!("{}/{}", base.trim_end_matches('/'), rel)).output().ok()?;
    o.status.success().then_some(o.stdout)
}

/// Make (once) a lasting key for a distro: a child of this Mac's genesis rappid, holding copies of the named saved
/// chats, with its identity recorded in rappid.json beside them. Asking again returns the same key.
pub fn new_key(home: &Path, owner: &str, name: &str, chats: &[&str]) -> Result<String, String> {
    let key = crate::rappid::device_key(home);
    let genesis = crate::rappid::compose(owner, "openrappter", &crate::premium::sha256_hex(&[b"rapp-genesis\0".as_slice(), &key].concat()));
    let r = crate::rappid::child(&genesis, &key, name);
    let dir = crate::rappid::folder(home, &r).ok_or("bad name")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = crate::still::engine(home, "");
    for c in chats {
        let from = home.join("still").join("saved").join(format!("{c}.brainstem.json"));
        std::fs::copy(&from, dir.join(format!("{c}.brainstem.json"))).map_err(|_| format!("there is no saved chat called {c}"))?;
    }
    let rec = serde_json::json!({"schema": "rapp-rappid/3.0", "rappid": r, "parent_rappid": genesis, "name": name});
    if !dir.join("rappid.json").exists() { std::fs::write(dir.join("rappid.json"), serde_json::to_string_pretty(&rec).unwrap()).map_err(|e| e.to_string())?; }
    Ok(r)
}

/// A file name from a distro may only be a plain relative name that stays in its own folder: no leading slash,
/// no "..", no backslash or NUL, no empty or "." parts.
pub fn safe_name(rel: &str) -> bool {
    !rel.is_empty() && !rel.starts_with('/') && !rel.contains('\\') && !rel.contains('\0')
        && rel.split('/').all(|p| !p.is_empty() && p != "." && p != "..")
        && Path::new(rel).components().all(|c| matches!(c, std::path::Component::Normal(_)))
}

#[derive(Debug)]
pub struct Summoned { pub rappid: String, pub kept: usize, pub refused: Vec<String> }

/// Summon a distro from `base` (the stack folder's raw web address, or file:// for a proof). Every file must match
/// its fingerprint; each saved chat is kept only if replaying it here runs every step.
pub fn summon(home: &Path, base: &str) -> Result<Summoned, String> {
    let pack: serde_json::Value = serde_json::from_slice(&fetch(base, "pack.json").ok_or("couldn't reach it")?).map_err(|_| "that isn't a distro")?;
    if pack["install"]["type"] != "agent_pack" || !pack["install"]["saved_chats"].is_array() { return Err("that distro has no saved chats for OpenRappter".into()); }
    let files = pack["files"].as_object().ok_or("the distro lists no files")?;
    if let Some(bad) = files.keys().find(|k| !safe_name(k)) { return Err(format!("the distro names a file in a place it can't go ({bad:?}), so nothing was kept")); }
    let parent = pack["install"]["rappid"].as_str().ok_or("the distro has no rappid")?.to_string();
    crate::rappid::hash_of(&parent).ok_or("the distro's rappid isn't valid")?;
    let name = pack["name"].as_str().unwrap_or("distro");
    let mine = crate::rappid::child(&parent, &crate::rappid::device_key(home), name);
    let _ = crate::still::engine(home, "");
    let agents = home.join("still").join("agents");
    let keyed = crate::rappid::folder(home, &mine).ok_or("bad rappid")?;
    std::fs::create_dir_all(&keyed).map_err(|e| e.to_string())?;
    // A fresh summon starts the key's chat over, so summoning twice gives the same first answer.
    if let Some(h) = crate::rappid::hash_of(&mine) { let _ = std::fs::remove_file(home.join(format!("still-chat-{h}.json"))); }
    let mut got = vec![];
    for (rel, meta) in files {
        let body = fetch(base, rel).ok_or(format!("couldn't fetch {rel}"))?;
        if Some(crate::premium::sha256_hex(&body).as_str()) != meta["sha256"].as_str() { return Err(format!("{rel} doesn't match its fingerprint, so nothing was kept")); }
        got.push((rel.clone(), body));
    }
    // Agent files are kept once, by fingerprint, whatever they are called on the shelf.
    // Only helpers this app ships, or ones already in this home, are accepted; anything else is never written or run.
    let free = free_fingerprints();
    let known = |h: &str| free.iter().any(|f| f == h) || std::fs::read(agents.join(format!("{}.py", &h[..16.min(h.len())]))).map(|b| crate::premium::sha256_hex(&b) == h).unwrap_or(false);
    let mut unknown: Vec<String> = vec![];
    for (rel, body) in &got {
        if !rel.ends_with(".py") { continue; }
        let h = crate::premium::sha256_hex(body);
        if known(&h) { std::fs::write(agents.join(format!("{}.py", &h[..16])), body).map_err(|e| e.to_string())?; } else { unknown.push(h); }
    }
    let mut s = Summoned { rappid: mine, kept: 0, refused: vec![] };
    const LEFT_OUT: &str = "this distro brings a helper this OpenRappter doesn't know, so I left it out";
    if !unknown.is_empty() { s.refused.push(LEFT_OUT.to_string()); }
    let engine = home.join("still").join("engine.py");
    for (rel, body) in &got {
        let Some(f) = rel.strip_prefix("saved/") else { continue };
        let needs: Vec<String> = serde_json::from_slice::<serde_json::Value>(body).ok().map(|v| v["turns"].as_array().into_iter().flatten()
            .flat_map(|t| t["agent_calls"].as_array().into_iter().flatten().filter_map(|c| c["agent_sha256"].as_str().map(str::to_string)).collect::<Vec<_>>()).collect()).unwrap_or_default();
        if needs.iter().any(|h| !known(h)) { s.refused.push(format!("{f}: {LEFT_OUT}")); continue; }
        let p = keyed.join(f);
        std::fs::write(&p, body).map_err(|e| e.to_string())?;
        let o = crate::procs::output_again(crate::layers::py_cmd(crate::layers::python()).arg(&engine).arg("--check").arg(&p).current_dir(home.join("still")));
        let v: serde_json::Value = o.ok().and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or_default();
        if v["ran"].as_i64().unwrap_or(-1) == v["of"].as_i64().unwrap_or(0) && v["of"].as_i64().unwrap_or(0) > 0 { s.kept += 1; }
        else { let _ = std::fs::remove_file(&p); s.refused.push(f.to_string()); }
    }
    let what = format!("summoned {name}: kept {} of {} saved chats as {}", s.kept, s.kept + s.refused.len(), s.rappid);
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "summon", &what));
    Ok(s)
}

/// The stack a spoken chant names, from RAR's registry (its `stack_packs`, each with a 7-word `_incantation`).
/// Spelling, case and commas don't matter; a leading "summon", a trailing "please" and one word off by one letter
/// are forgiven. If a slip could mean two stacks, it means none.
pub fn chant_to_stack(registry: &serde_json::Value, said: &str) -> Option<String> {
    let norm = |s: &str| s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect::<Vec<_>>();
    let mut want = norm(said);
    if want.first().map(String::as_str) == Some("summon") { want.remove(0); }
    if want.last().map(String::as_str) == Some("please") { want.pop(); }
    if want.len() != 7 { return None; }
    // At most one letter changed, added or dropped.
    let near = |a: &str, b: &str| {
        let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
        let (s, l) = if a.len() <= b.len() { (a, b) } else { (b, a) };
        if l.len() - s.len() > 1 { return false; }
        let i = s.iter().zip(&l).take_while(|(x, y)| x == y).count();
        if s.len() == l.len() { s[i..].len() <= 1 || s[i + 1..] == l[i + 1..] } else { s[i..] == l[i + 1..] }
    };
    let stacks = registry["stack_packs"].as_array()?;
    let words = |e: &serde_json::Value| e["_incantation"].as_str().map(norm).unwrap_or_default();
    let name = |e: &serde_json::Value| e["name"].as_str().map(str::to_string);
    if let Some(e) = stacks.iter().find(|e| words(e) == want) { return name(e); }
    let close: Vec<_> = stacks.iter().filter(|e| {
        let w = words(e);
        w.len() == 7 && w.iter().zip(&want).filter(|(x, y)| x != y).count() == 1 && w.iter().zip(&want).all(|(x, y)| near(x, y))
    }).collect();
    if close.len() == 1 { name(close[0]) } else { None }
}

/// Where to summon from: an address as given, a stack name, or a 7-word chant looked up in RAR's registry.
pub fn resolve(what: &str, registry_base: &str) -> Option<String> {
    if what.contains("://") { return Some(what.to_string()); }
    let raw = "https://raw.githubusercontent.com/kody-w/RAR/main";
    if what.split_whitespace().count() > 1 || what.contains(',') {
        let reg: serde_json::Value = serde_json::from_slice(&fetch(registry_base, "registry.json")?).ok()?;
        let base = reg["raw_base"].as_str().unwrap_or(raw).to_string();
        return chant_to_stack(&reg, what).map(|n| format!("{base}/stacks/{n}"));
    }
    Some(format!("{raw}/stacks/{what}"))
}

/// The privacy judge's cases (shown and sealed), shipped in the app so it can score itself anywhere.
pub const PRIVACY_CASES: &str = include_str!("../tests/privacy/cases.json");

/// Score the stripper: ((shown passed, shown), (sealed passed, sealed)). A case passes only if every must_remove is
/// gone AND every must_keep stays, so wiping everything scores nothing.
pub fn privacy_score() -> ((usize, usize), (usize, usize)) { privacy_score_with(&serde_json::from_str(PRIVACY_RULES).unwrap_or_default()) }

pub fn privacy_score_with(rules: &serde_json::Value) -> ((usize, usize), (usize, usize)) {
    let cases: serde_json::Value = serde_json::from_str(PRIVACY_CASES).unwrap_or_default();
    let score = |set: &serde_json::Value| {
        let all = set.as_array().cloned().unwrap_or_default();
        let ok = all.iter().filter(|c| {
            let out = plain_ask_with(c["text"].as_str().unwrap_or(""), rules);
            c["must_remove"].as_array().into_iter().flatten().all(|r| !out.contains(r.as_str().unwrap_or("\u{0}")))
                && c["must_keep"].as_array().into_iter().flatten().all(|k| out.contains(k.as_str().unwrap_or("")))
        }).count();
        (ok, all.len())
    };
    (score(&cases["shown"]), score(&cases["sealed"]))
}
