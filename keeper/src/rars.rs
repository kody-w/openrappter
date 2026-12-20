//! The RARs RarKeeper keeps track of: reading each registry (GitHub first, then any local copy, sha256-checked),
//! finding more (this computer, GitHub code search, federation upstreams), and what is in them.

use crate::util::{self, Ctx};
use crate::{Args, Out};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

pub const PUBLIC_RAR: &str = "kody-w/RAR";

/// Each RAR in scope with its registry, or why it couldn't be read.
pub type Each = Vec<(String, Value, Result<Value, String>)>;
/// Tracked RARs, the ones that are new, and notes on how they were found.
pub type Discovered = (BTreeMap<String, Value>, Vec<String>, Vec<String>);
/// Groups of (RAR id, agent entry).
pub type Groups = Vec<Vec<(String, Value)>>;

/// The tracked RARs, keyed by id ("owner/repo" or "local:<folder>"), with the home RAR and its watch defaults added.
pub fn load(ctx: &Ctx) -> BTreeMap<String, Value> {
    let mut rars: BTreeMap<String, Value> =
        util::read_json(&ctx.rars_path()).and_then(|v| v.as_object().cloned()).map(|m| m.into_iter().collect()).unwrap_or_default();
    if let Some((id, entry)) = home_entry(ctx) {
        let e = rars.entry(id).or_insert(entry.clone());
        if let (Some(o), Some(n)) = (e.as_object_mut(), entry.as_object()) {
            for (k, v) in n {
                if !o.contains_key(k) {
                    o.insert(k.clone(), v.clone());
                }
            }
            o.insert("trusted".into(), json!(true));
            o.entry("watch").or_insert(json!("follow"));
        }
    }
    if let Some(e) = rars.get_mut(PUBLIC_RAR).and_then(|e| e.as_object_mut()) {
        e.entry("watch").or_insert(json!("follow"));
    }
    rars
}

pub fn save(ctx: &Ctx, rars: &BTreeMap<String, Value>) -> Result<(), String> {
    ctx.write_json(&ctx.rars_path(), &Value::Object(rars.iter().map(|(k, v)| (k.clone(), v.clone())).collect()))
}

/// The user's own RAR, from config: `home_rar` is "owner/repo" (with a local clone) or a folder path.
pub fn home_entry(ctx: &Ctx) -> Option<(String, Value)> {
    let cfg = ctx.config();
    let home = cfg["home_rar"].as_str()?.to_string();
    let clone = cfg["home_rar_path"].as_str().map(|s| util::untilde(&ctx.home, s));
    if home.contains('/') && !home.starts_with('/') && !home.starts_with('~') && home.matches('/').count() == 1 {
        let clones: Vec<String> = clone.iter().map(|c| c.to_string_lossy().to_string()).collect();
        return Some((
            home.clone(),
            json!({"kind": "github", "repo": home, "registry": "registry.json", "clones": clones, "trusted": true, "home": true}),
        ));
    }
    let path = util::untilde(&ctx.home, &home);
    Some((
        format!("local:{}", path.display()),
        json!({"kind": "local", "path": path, "registry": "registry.json", "trusted": true, "home": true}),
    ))
}

/// The id and local folder of the user's own RAR (where filing happens).
pub fn home(ctx: &Ctx) -> Option<(String, Value, Option<PathBuf>)> {
    let (id, entry) = home_entry(ctx)?;
    let rars = load(ctx);
    let e = rars.get(&id).cloned().unwrap_or(entry);
    let folder = checkout(&e);
    Some((id, e, folder))
}

pub fn checkout(rar: &Value) -> Option<PathBuf> {
    if rar["kind"] == "local" {
        return rar["path"].as_str().map(PathBuf::from);
    }
    rar["clones"].as_array()?.iter().filter_map(|c| c.as_str()).map(PathBuf::from).find(|p| p.join(".git").exists())
}

pub fn label(rar: &Value) -> String {
    if rar["kind"] == "github" {
        let vis = rar["visibility"].as_str().unwrap_or("?").to_lowercase();
        let vis = if vis.starts_with("unknown") { "?".to_string() } else { vis };
        format!("{} ({vis})", rar["repo"].as_str().unwrap_or("?"))
    } else {
        format!("{} (on this computer)", rar["path"].as_str().unwrap_or("?"))
    }
}

pub fn watch(rar: &Value) -> &str {
    rar["watch"].as_str().unwrap_or("undecided")
}

fn base(rar: &Value) -> String {
    let reg = rar["registry"].as_str().unwrap_or("registry.json");
    match Path::new(reg).parent().map(|p| p.to_string_lossy().to_string()) {
        Some(b) if !b.is_empty() && b != "." => format!("{b}/"),
        _ => String::new(),
    }
}

/// The bytes of a file in a RAR: GitHub first for a repo, then any local copy. Returns (bytes, where).
pub fn read(ctx: &Ctx, rar: &Value, path: &str) -> Result<(Vec<u8>, String), String> {
    if rar["kind"] == "github" {
        if let Some(repo) = rar["repo"].as_str() {
            if let Some(out) =
                util::gh(ctx, &["api", &format!("repos/{repo}/contents/{path}"), "-H", "Accept: application/vnd.github.raw"], 60)
            {
                return Ok((out.into_bytes(), "github".into()));
            }
        }
    }
    let folders: Vec<String> = if rar["kind"] == "local" {
        rar["path"].as_str().map(|s| vec![s.to_string()]).unwrap_or_default()
    } else {
        rar["clones"].as_array().map(|a| a.iter().filter_map(|c| c.as_str().map(String::from)).collect()).unwrap_or_default()
    };
    for f in folders {
        let p = Path::new(&f).join(path);
        if let Ok(b) = std::fs::read(&p) {
            return Ok((b, format!("local copy {f}")));
        }
    }
    Err(format!("can't read {path} from {}: GitHub doesn't show it to this account and there's no copy here", label(rar)))
}

pub fn is_registry(data: &[u8]) -> Option<Value> {
    let v: Value = serde_json::from_slice(data).ok()?;
    (v["schema"].as_str().unwrap_or("").starts_with("rapp-registry") && v["agents"].is_array()).then_some(v)
}

pub fn registry(ctx: &Ctx, rar: &Value) -> Result<Value, String> {
    let (data, _) = read(ctx, rar, rar["registry"].as_str().unwrap_or("registry.json"))?;
    is_registry(&data).ok_or_else(|| format!("{}: its registry.json isn't a RAR registry", label(rar)))
}

pub fn config_of(ctx: &Ctx, rar: &Value) -> Option<Value> {
    let (data, _) = read(ctx, rar, &format!("{}rar.config.json", base(rar))).ok()?;
    serde_json::from_slice::<Value>(&data).ok().filter(|v| v.is_object())
}

pub fn upstream(cfg: &Value) -> Option<String> {
    let up = &cfg["upstream"];
    let s =
        if let (Some(o), Some(r)) = (up["owner"].as_str(), up["repo"].as_str()) { format!("{o}/{r}") } else { up.as_str()?.to_string() };
    (s.matches('/').count() == 1).then_some(s)
}

/// An agent's file, only if it matches its registry's sha256 (cached once checked).
pub fn agent_file(ctx: &Ctx, rid: &str, rar: &Value, entry: &Value) -> Result<PathBuf, String> {
    let file = entry["_file"].as_str().ok_or("no _file in the registry entry")?;
    let want = entry["_sha256"].as_str().unwrap_or("");
    let dir = ctx.cache().join(rid.replace('/', "__").replace(':', "_"));
    let cached = dir.join(Path::new(file).file_name().unwrap_or_default());
    if util::sha256_file(&cached).as_deref() == Some(want) {
        return Ok(cached);
    }
    let (data, _) = read(ctx, rar, &format!("{}{file}", base(rar)))?;
    if util::sha256(&data) != want {
        return Err(format!("{file} doesn't match its registry sha256; not using it"));
    }
    ctx.write_bytes(&cached, &data)?;
    Ok(cached)
}

/// (id, rar, registry or the problem) for each RAR in scope: all, "visible" (not muted) or "followed".
pub fn each(ctx: &Ctx, which: Option<&str>, scope: &str) -> Result<Each, String> {
    let rars = selected(ctx, which, scope)?;
    Ok(rars
        .into_iter()
        .map(|(id, r)| {
            let reg = registry(ctx, &r);
            (id, r, reg)
        })
        .collect())
}

pub fn selected(ctx: &Ctx, which: Option<&str>, scope: &str) -> Result<BTreeMap<String, Value>, String> {
    let rars = load(ctx);
    let Some(w) = which.filter(|w| !w.is_empty()) else {
        return Ok(rars
            .into_iter()
            .filter(|(_, r)| match scope {
                "followed" => watch(r) == "follow",
                "visible" => watch(r) != "mute",
                _ => true,
            })
            .collect());
    };
    let wl = w.to_lowercase();
    let exact: BTreeMap<_, _> = rars.iter().filter(|(k, _)| k.to_lowercase() == wl).map(|(k, v)| (k.clone(), v.clone())).collect();
    let picked = if exact.is_empty() {
        rars.iter().filter(|(k, _)| k.to_lowercase().contains(&wl)).map(|(k, v)| (k.clone(), v.clone())).collect()
    } else {
        exact
    };
    if picked.is_empty() {
        return Err(format!("No RAR matches \"{w}\". RarKeeper knows: {}", rars.keys().cloned().collect::<Vec<_>>().join(", ")));
    }
    Ok(picked)
}

fn muted_note(ctx: &Ctx, which: Option<&str>) -> (String, Vec<String>) {
    if which.is_some() {
        return (String::new(), vec![]);
    }
    let muted: Vec<String> = load(ctx).into_iter().filter(|(_, r)| watch(r) == "mute").map(|(k, _)| k).collect();
    (if muted.is_empty() { String::new() } else { format!("\n({} muted, not shown.)", muted.len()) }, muted)
}

/// Words that find an agent: name, display name, description, tags; CamelCase is split so "zero hand" finds ZeroHandSteps.
pub fn find<'a>(agents: &'a [Value], query: &str) -> Vec<&'a Value> {
    let words: Vec<String> = query.to_lowercase().replace('_', " ").split_whitespace().map(String::from).collect();
    agents
        .iter()
        .filter(|a| {
            let raw = format!(
                "{} {} {} {}",
                a["name"].as_str().unwrap_or(""),
                a["display_name"].as_str().unwrap_or(""),
                a["description"].as_str().unwrap_or(""),
                a["tags"].as_array().map(|t| t.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(" ")).unwrap_or_default()
            );
            let spaced: String = raw.chars().flat_map(|c| if c.is_uppercase() { vec![' ', c] } else { vec![c] }).collect();
            let text = format!("{raw} {spaced}").to_lowercase().replace('_', " ");
            words.iter().all(|w| text.contains(w.as_str()))
        })
        .collect()
}

fn vkey(v: &Value) -> Vec<i64> {
    let s = v.as_str().map(String::from).unwrap_or_else(|| v.to_string());
    let head = s.split('-').next().unwrap_or("");
    let parts: Result<Vec<i64>, _> = head.split('.').map(|p| p.parse::<i64>()).collect();
    parts.unwrap_or_default()
}

fn agents(reg: &Value) -> Vec<Value> {
    reg["agents"].as_array().cloned().unwrap_or_default()
}

/// Which copy of a duplicate to keep: the home RAR, then followed, then the public main, then the rest; muted last.
pub fn rank(rid: &str, rar: &Value) -> (u8, String) {
    let w = watch(rar);
    let r = if rar["home"] == true {
        0
    } else if w == "follow" {
        1
    } else if rar["federation"]["role"] == "main" {
        2
    } else if w == "mute" {
        4
    } else {
        3
    };
    (r, rid.to_string())
}

// ---- commands ----

pub fn cmd_rars(ctx: &Ctx, args: &Args) -> Out {
    let which = args.opt("rar");
    let list = match each(ctx, which, "visible") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let mut lines = vec![];
    let mut data = vec![];
    for (id, r, reg) in &list {
        let n = reg.as_ref().map(|g| agents(g).len()).ok();
        let fed = &r["federation"];
        let copies = r["clones"].as_array().map(|a| a.len()).unwrap_or(0);
        lines.push(format!(
            "- {}: {}{}{}{}",
            label(r),
            if r["home"] == true {
                "your RAR, "
            } else if watch(r) == "follow" {
                "followed, "
            } else {
                ""
            },
            n.map(|n| format!("{n} agents"))
                .unwrap_or_else(|| format!("can't read it ({})", reg.as_ref().err().cloned().unwrap_or_default())),
            if copies > 0 { format!(", {copies} {} here", if copies == 1 { "copy" } else { "copies" }) } else { String::new() },
            fed["role"]
                .as_str()
                .map(|role| format!(", {role}{}", fed["upstream"].as_str().map(|u| format!(" of {u}")).unwrap_or_default()))
                .unwrap_or_default()
        ));
        data.push(json!({"id": id, "kind": r["kind"], "label": label(r), "watch": watch(r), "home": r["home"] == true, "trusted": r["trusted"] == true,
            "agents": n, "problem": reg.as_ref().err(), "copies": copies, "role": fed["role"], "upstream": fed["upstream"], "visibility": r["visibility"]}));
    }
    let (note, muted) = muted_note(ctx, which);
    Out::ok(format!("RarKeeper keeps track of {} RARs:\n{}{note}", lines.len(), lines.join("\n")), json!({"rars": data, "muted": muted}))
}

pub fn cmd_discover(ctx: &Ctx, _args: &Args) -> Out {
    match discover(ctx) {
        Ok((rars, new, notes)) => Out::ok(
            if new.is_empty() {
                format!("Looked everywhere ({}). No new RARs; keeping track of {}.", notes.join("; "), rars.len())
            } else {
                format!("Found {} new RARs: {}. Keeping track of {} in all.", new.len(), new.join(", "), rars.len())
            },
            json!({"tracking": rars.len(), "new": new, "notes": notes}),
        ),
        Err(e) => Out::err(1, e),
    }
}

const SCAN_DIRS: &[&str] = &["src", "", ".brainstem", "Documents", "Projects", ".rar-keeper"];
const SKIP: &[&str] = &["node_modules", ".git", "Library", ".Trash", "venv", ".venv", "__pycache__", "cache", "Applications"];

fn scan_local(ctx: &Ctx) -> Vec<PathBuf> {
    let mut found = BTreeSet::new();
    let extra: Vec<String> = ctx.config()["discover_dirs"]
        .as_array()
        .map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect())
        .unwrap_or_default();
    for d in SCAN_DIRS.iter().map(|s| s.to_string()).chain(extra) {
        let root = if d.is_empty() { ctx.home.clone() } else { util::untilde(&ctx.home, &d) };
        walk_registries(&root, &root, 0, &ctx.home, &mut found);
    }
    found.into_iter().collect()
}

fn walk_registries(dir: &Path, root: &Path, depth: usize, home: &Path, found: &mut BTreeSet<PathBuf>) {
    let reg = dir.join("registry.json");
    if let Ok(m) = std::fs::metadata(&reg) {
        if m.len() < 50_000_000 && std::fs::read(&reg).ok().and_then(|b| is_registry(&b)).is_some() {
            found.insert(dir.to_path_buf());
        }
    }
    if depth >= 3 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut subs: Vec<PathBuf> = rd.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.path()).collect();
    subs.sort();
    for s in subs {
        let n = s.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if SKIP.contains(&n.as_str()) || n.starts_with('.') {
            continue;
        }
        if root == home && dir == home && ["src", "Documents", "Projects"].contains(&n.as_str()) {
            continue;
        }
        walk_registries(&s, root, depth + 1, home, found);
    }
}

fn remote_of(folder: &Path) -> Option<String> {
    let r = util::git(folder, &["remote", "get-url", "origin"]);
    let url = r.out.trim().to_string();
    for p in ["https://github.com/", "git@github.com:", "ssh://git@github.com/"] {
        if let Some(rest) = url.strip_prefix(p) {
            return Some(rest.trim_end_matches('/').trim_end_matches(".git").to_string());
        }
    }
    None
}

pub fn discover(ctx: &Ctx) -> Result<Discovered, String> {
    let mut rars = load(ctx);
    let before: BTreeSet<String> = rars.keys().cloned().collect();
    let mut notes = vec![];
    let local = scan_local(ctx);
    for folder in &local {
        if let Some(repo) = remote_of(folder) {
            let e = rars
                .entry(repo.clone())
                .or_insert_with(|| json!({"kind": "github", "repo": repo, "registry": "registry.json", "clones": []}));
            let f = folder.to_string_lossy().to_string();
            if let Some(c) = e["clones"].as_array_mut() {
                if !c.iter().any(|x| x.as_str() == Some(&f)) {
                    c.push(json!(f));
                }
            } else {
                e["clones"] = json!([f]);
            }
        } else {
            rars.entry(format!("local:{}", folder.display()))
                .or_insert_with(|| json!({"kind": "local", "path": folder, "registry": "registry.json"}));
        }
    }
    notes.push(format!("{} folders on this computer", local.len()));
    match util::gh(ctx, &["api", "user", "-q", ".login"], 30) {
        None => notes.push("GitHub not reachable or gh not signed in".into()),
        Some(me) => {
            let mut owners = vec![me.trim().to_string()];
            owners.extend(
                util::gh(ctx, &["api", "user/orgs", "-q", ".[].login"], 30).unwrap_or_default().split_whitespace().map(String::from),
            );
            for owner in &owners {
                let out = util::gh(
                    ctx,
                    &[
                        "search",
                        "code",
                        "rapp-registry",
                        "--filename",
                        "registry.json",
                        "--owner",
                        owner,
                        "--json",
                        "repository,path",
                        "--limit",
                        "100",
                    ],
                    120,
                )
                .unwrap_or_else(|| "[]".into());
                let hits: Vec<Value> = serde_json::from_str(&out).unwrap_or_default();
                let mut by_repo: BTreeMap<String, Vec<String>> = BTreeMap::new();
                for h in hits {
                    if let (Some(r), Some(p)) = (h["repository"]["nameWithOwner"].as_str(), h["path"].as_str()) {
                        by_repo.entry(r.into()).or_default().push(p.into());
                    }
                }
                for (repo, mut paths) in by_repo {
                    if rars.contains_key(&repo) {
                        continue;
                    }
                    paths.sort_by_key(|p| (p.matches('/').count(), p.clone()));
                    for p in paths {
                        if let Some(d) =
                            util::gh(ctx, &["api", &format!("repos/{repo}/contents/{p}"), "-H", "Accept: application/vnd.github.raw"], 60)
                        {
                            if is_registry(d.as_bytes()).is_some() {
                                rars.insert(repo.clone(), json!({"kind": "github", "repo": repo, "registry": p, "clones": []}));
                                break;
                            }
                        }
                    }
                }
            }
            notes.push(format!("code search over {}", owners.join(", ")));
        }
    }
    let mut queue: Vec<String> = rars.keys().cloned().collect();
    let mut followed = BTreeSet::new();
    while let Some(id) = queue.pop() {
        if !followed.insert(id.clone()) {
            continue;
        }
        let Some(rar) = rars.get(&id).cloned() else { continue };
        let Some(cfg) = config_of(ctx, &rar) else { continue };
        let up = upstream(&cfg);
        rars.get_mut(&id).unwrap()["federation"] = json!({"role": cfg["role"], "upstream": up, "federation": cfg["federation"]});
        if let Some(u) = up {
            if !rars.contains_key(&u) {
                rars.insert(u.clone(), json!({"kind": "github", "repo": u, "registry": "registry.json", "clones": []}));
                notes.push(format!("followed {id} upstream to {u}"));
                queue.push(u);
            }
        }
    }
    let ids: Vec<String> = rars.keys().cloned().collect();
    for id in ids {
        let r = rars.get_mut(&id).unwrap();
        if r["kind"] == "github" && r["visibility"].is_null() {
            let v = util::gh(ctx, &["repo", "view", r["repo"].as_str().unwrap_or(""), "--json", "visibility", "-q", ".visibility"], 30);
            r["visibility"] =
                json!(v.map(|s| s.trim().to_string()).unwrap_or_else(|| "unknown: GitHub doesn't show it to this account".into()));
        }
    }
    save(ctx, &rars)?;
    let new: Vec<String> = rars.keys().filter(|k| !before.contains(*k)).cloned().collect();
    Ok((rars, new, notes))
}

fn seen(ctx: &Ctx) -> Map<String, Value> {
    let v = util::read_json(&ctx.seen_path()).unwrap_or_else(|| json!({}));
    if v["agents"].is_object() {
        return [(home_id(ctx), json!({"at": v["at"], "agents": v["agents"]}))].into_iter().collect();
    }
    v.as_object().cloned().unwrap_or_default()
}

fn home_id(ctx: &Ctx) -> String {
    home_entry(ctx).map(|(id, _)| id).unwrap_or_default()
}

type Diff = (Vec<Value>, Vec<Value>, Vec<String>);

fn diff(seen: Option<&Value>, list: &[Value]) -> Diff {
    let Some(s) = seen else { return (vec![], vec![], vec![]) };
    let old = s["agents"].as_object().cloned().unwrap_or_default();
    let now: BTreeMap<String, &Value> = list.iter().filter_map(|a| a["name"].as_str().map(|n| (n.to_string(), a))).collect();
    (
        now.iter().filter(|(n, _)| !old.contains_key(*n)).map(|(_, a)| (*a).clone()).collect(),
        now.iter().filter(|(n, a)| old.get(*n).map(|o| o != &a["_sha256"]).unwrap_or(false)).map(|(_, a)| (*a).clone()).collect(),
        old.keys().filter(|n| !now.contains_key(*n)).cloned().collect(),
    )
}

pub fn cmd_summary(ctx: &Ctx, args: &Args) -> Out {
    let which = args.opt("rar");
    let list = match each(ctx, which, "visible") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let s = seen(ctx);
    let mut lines = vec![];
    let mut data = vec![];
    for (id, r, reg) in &list {
        let Ok(reg) = reg else {
            lines.push(format!("- {}: can't read it right now", label(r)));
            data.push(json!({"id": id, "problem": reg.as_ref().err()}));
            continue;
        };
        let a = agents(reg);
        let (new, changed, removed) = diff(s.get(id), &a);
        let followed = watch(r) == "follow";
        let since = if followed && s.contains_key(id) {
            format!("; since you last looked: {} new, {} changed, {} removed", new.len(), changed.len(), removed.len())
        } else {
            String::new()
        };
        let who = if r["home"] == true { " (your RAR)" } else { "" };
        lines.push(format!("- {}{who}: {} agents{since}", label(r), a.len()));
        data.push(json!({"id": id, "agents": a.len(), "watch": watch(r), "home": r["home"] == true, "role": r["federation"]["role"], "upstream": r["federation"]["upstream"],
            "looked": s.contains_key(id), "since": if followed && s.contains_key(id) { json!({"new": new.len(), "changed": changed.len(), "removed": removed.len()}) } else { Value::Null },
            "orphans": reg["orphans"].as_array().map(|o| o.len()).unwrap_or(0)}));
    }
    let (note, muted) = muted_note(ctx, which);
    Out::ok(format!("{} RARs:\n{}{note}", lines.len(), lines.join("\n")), json!({"rars": data, "muted": muted}))
}

pub fn cmd_list(ctx: &Ctx, args: &Args) -> Out {
    let q = args.rest(1);
    let q = args.opt("query").map(String::from).unwrap_or(q);
    let which = args.opt("rar");
    let mut list = match each(ctx, which, "visible") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    list.sort_by_key(|(id, r, _)| rank(id, r));
    let mut shown: BTreeMap<String, String> = BTreeMap::new();
    let mut extra: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (id, _, reg) in &list {
        let Ok(reg) = reg else { continue };
        let a = agents(reg);
        for x in find(&a, &q) {
            let s = x["_sha256"].as_str().unwrap_or("").to_string();
            match shown.get(&s) {
                Some(owner) if owner != id => {
                    extra.entry(s).or_default().insert(id.clone());
                }
                _ => {
                    shown.entry(s).or_insert(id.clone());
                }
            }
        }
    }
    let mut lines = vec![];
    let mut groups = vec![];
    for (id, r, reg) in &list {
        let Ok(reg) = reg else { continue };
        let a = agents(reg);
        let found: Vec<&Value> = find(&a, &q).into_iter().filter(|x| shown.get(x["_sha256"].as_str().unwrap_or("")) == Some(id)).collect();
        if found.is_empty() {
            continue;
        }
        lines.push(format!("{}: {}", label(r), found.len()));
        for x in found.iter().take(25) {
            let also = extra
                .get(x["_sha256"].as_str().unwrap_or(""))
                .map(|s| format!(" [also in {}]", s.iter().cloned().collect::<Vec<_>>().join(", ")))
                .unwrap_or_default();
            let desc: String = x["description"].as_str().unwrap_or("").chars().take(140).collect();
            lines.push(format!(
                "  - {} ({} {}): {desc}{also}",
                x["display_name"].as_str().or(x["name"].as_str()).unwrap_or("?"),
                x["name"].as_str().unwrap_or("?"),
                x["version"].as_str().unwrap_or("?")
            ));
        }
        if found.len() > 25 {
            lines.push(format!("  (first 25 of {}; add words or name the RAR)", found.len()));
        }
        groups.push(json!({"rar": id, "total": found.len(), "agents": found.iter().map(|x| json!({"name": x["name"], "display_name": x["display_name"], "version": x["version"], "description": x["description"],
            "also_in": extra.get(x["_sha256"].as_str().unwrap_or("")).map(|s| s.iter().cloned().collect::<Vec<_>>()).unwrap_or_default()})).collect::<Vec<_>>()}));
    }
    let (note, muted) = muted_note(ctx, which);
    let text = if lines.is_empty() { format!("No agent matches \"{q}\" in your RARs.") } else { lines.join("\n") };
    Out::ok(text + &note, json!({"query": q, "groups": groups, "muted": muted}))
}

pub fn installed_copies(ctx: &Ctx, a: &Value) -> Vec<Value> {
    let name = a["_install_filename"]
        .as_str()
        .map(String::from)
        .or_else(|| a["_file"].as_str().and_then(|f| Path::new(f).file_name()).map(|n| n.to_string_lossy().to_string()))
        .unwrap_or_default();
    let mut out = vec![];
    for (where_, dir) in install_dirs(ctx) {
        let p = dir.join(&name);
        if p.is_file() {
            out.push(json!({"where": where_, "current": util::sha256_file(&p).as_deref() == a["_sha256"].as_str()}));
        }
    }
    out
}

pub fn install_dirs(ctx: &Ctx) -> Vec<(String, PathBuf)> {
    let mut v = vec![("your Brainstem".to_string(), crate::brainstem::agents_dir(ctx))];
    for d in ctx.config()["install_dirs"].as_array().into_iter().flatten() {
        if let (Some(n), Some(p)) = (d["name"].as_str(), d["path"].as_str()) {
            v.push((n.to_string(), util::untilde(&ctx.home, p)));
        }
    }
    v
}

pub fn cmd_show(ctx: &Ctx, args: &Args) -> Out {
    let q = args.opt("query").map(String::from).unwrap_or_else(|| args.rest(1));
    if q.trim().is_empty() {
        return Out::err(2, "Say which agent, e.g. rar-keeper show weather.");
    }
    let list = match each(ctx, args.opt("rar"), "all") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let mut hits = vec![];
    for (id, r, reg) in &list {
        if let Ok(reg) = reg {
            for x in find(&agents(reg), &q) {
                hits.push((id.clone(), r.clone(), x.clone()));
            }
        }
    }
    if hits.len() != 1 {
        let names: Vec<String> = hits.iter().take(8).map(|(id, _, a)| format!("{} in {id}", a["name"].as_str().unwrap_or("?"))).collect();
        return Out {
            text: format!(
                "{} agents match \"{q}\"{}. Say which one, or name the RAR.",
                hits.len(),
                if names.is_empty() { String::new() } else { format!(" ({})", names.join(", ")) }
            ),
            data: json!({"matches": hits.iter().map(|(id, _, a)| json!({"rar": id, "name": a["name"]})).collect::<Vec<_>>()}),
            code: 2,
        };
    }
    let (id, r, a) = &hits[0];
    let copies = installed_copies(ctx, a);
    let inst = if copies.is_empty() {
        "no".to_string()
    } else {
        copies
            .iter()
            .map(|c| {
                format!(
                    "{} ({})",
                    c["where"].as_str().unwrap_or(""),
                    if c["current"] == true { "current" } else { "different from the RAR" }
                )
            })
            .collect::<Vec<_>>()
            .join(", ")
    };
    let text = format!(
        "{} ({} {}) in {}\n{}\nfile {}, sha256 {}\ntags: {}\ninstalled here: {inst}",
        a["display_name"].as_str().or(a["name"].as_str()).unwrap_or("?"),
        a["name"].as_str().unwrap_or("?"),
        a["version"].as_str().unwrap_or("?"),
        label(r),
        a["description"].as_str().unwrap_or(""),
        a["_file"].as_str().unwrap_or("?"),
        a["_sha256"].as_str().unwrap_or("?").chars().take(12).collect::<String>(),
        a["tags"].as_array().map(|t| t.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")).unwrap_or_default()
    );
    Out::ok(text, json!({"rar": id, "agent": a, "installed": copies}))
}

pub fn cmd_changes(ctx: &Ctx, args: &Args) -> Out {
    let which = args.opt("rar");
    let list = match each(ctx, which, "followed") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let mut s = seen(ctx);
    let mut lines = vec![];
    let mut data = vec![];
    for (id, r, reg) in &list {
        let Ok(reg) = reg else {
            lines.push(format!("{}: can't read it right now", label(r)));
            data.push(json!({"id": id, "problem": reg.as_ref().err()}));
            continue;
        };
        let a = agents(reg);
        if !s.contains_key(id) {
            lines.push(format!("{}: first look, {} agents (all marked seen)", label(r), a.len()));
            data.push(json!({"id": id, "first_look": true, "agents": a.len(), "new": [], "changed": [], "removed": []}));
        } else {
            let (new, changed, removed) = diff(s.get(id), &a);
            if !(new.is_empty() && changed.is_empty() && removed.is_empty()) {
                lines.push(format!("{}:", label(r)));
                for x in &new {
                    lines.push(format!("  new: {} {}", x["name"].as_str().unwrap_or("?"), x["version"].as_str().unwrap_or("")));
                }
                for x in &changed {
                    lines.push(format!("  changed: {} (now {})", x["name"].as_str().unwrap_or("?"), x["version"].as_str().unwrap_or("?")));
                }
                for n in &removed {
                    lines.push(format!("  removed: {n}"));
                }
            }
            data.push(json!({"id": id, "first_look": false, "new": new.iter().map(|x| json!({"name": x["name"], "version": x["version"], "description": x["description"]})).collect::<Vec<_>>(),
                "changed": changed.iter().map(|x| json!({"name": x["name"], "version": x["version"]})).collect::<Vec<_>>(), "removed": removed}));
        }
        let names: Map<String, Value> =
            a.iter().filter_map(|x| x["name"].as_str().map(|n| (n.to_string(), x["_sha256"].clone()))).collect();
        s.insert(id.clone(), json!({"at": util::iso(util::now_secs()), "agents": names}));
    }
    if !ctx.dry_run {
        if let Err(e) = ctx.write_json(&ctx.seen_path(), &Value::Object(s)) {
            return Out::err(1, e);
        }
    }
    let text = if lines.is_empty() { "Nothing new in the RARs you follow since you last looked.".to_string() } else { lines.join("\n") };
    Out::ok(text, json!({"rars": data}))
}

pub fn cmd_installed(ctx: &Ctx, args: &Args) -> Out {
    let list = match each(ctx, args.opt("rar"), "all") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let mut lines = vec![];
    let mut data = vec![];
    for (id, _, reg) in &list {
        let Ok(reg) = reg else { continue };
        for a in agents(reg) {
            let c = installed_copies(ctx, &a);
            if c.is_empty() {
                continue;
            }
            lines.push(format!(
                "- {} from {id}: {}",
                a["name"].as_str().unwrap_or("?"),
                c.iter()
                    .map(|x| format!(
                        "{} ({})",
                        x["where"].as_str().unwrap_or(""),
                        if x["current"] == true { "current" } else { "different" }
                    ))
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
            data.push(json!({"name": a["name"], "rar": id, "copies": c}));
        }
    }
    let text = if lines.is_empty() {
        "None of your Brainstems has an agent from a tracked RAR.".into()
    } else {
        format!("{} RAR agents are in your Brainstems:\n{}", lines.len(), lines.join("\n"))
    };
    Out::ok(text, json!({"installed": data}))
}

pub fn cmd_federation(ctx: &Ctx, args: &Args) -> Out {
    let rars = load(ctx);
    let list = match each(ctx, args.opt("rar"), "all") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let mut lines = vec![];
    let mut data = vec![];
    for (id, r, reg) in &list {
        let Some(cfg) = config_of(ctx, r) else {
            lines.push(format!("- {}: stands alone (no rar.config.json)", label(r)));
            data.push(json!({"id": id, "config": false}));
            continue;
        };
        let up = upstream(&cfg);
        let fed = &cfg["federation"];
        let mut row = json!({"id": id, "config": true, "role": cfg["role"], "upstream": up, "accept_submissions": fed["accept_submissions"].as_bool().unwrap_or(false), "allow_upstream_sync": fed["allow_upstream_sync"].as_bool().unwrap_or(false)});
        lines.push(format!(
            "- {}: {}{}",
            label(r),
            cfg["role"].as_str().unwrap_or("?"),
            up.as_ref().map(|u| format!(" of {u}")).unwrap_or_default()
        ));
        if let (Some(u), Ok(reg)) = (&up, reg) {
            let ur = rars.get(u).cloned().unwrap_or_else(|| json!({"kind": "github", "repo": u, "registry": "registry.json"}));
            match registry(ctx, &ur) {
                Err(e) => {
                    row["upstream_problem"] = json!(e);
                }
                Ok(ureg) => {
                    let theirs: BTreeMap<String, Value> =
                        agents(&ureg).into_iter().filter_map(|a| a["name"].as_str().map(|n| (n.to_string(), a.clone()))).collect();
                    let ours: BTreeMap<String, Value> =
                        agents(reg).into_iter().filter_map(|a| a["name"].as_str().map(|n| (n.to_string(), a.clone()))).collect();
                    let only: Vec<&String> = ours.keys().filter(|n| !theirs.contains_key(*n)).collect();
                    let here: Vec<&String> = ours
                        .keys()
                        .filter(|n| theirs.get(*n).map(|t| vkey(&ours[*n]["version"]) > vkey(&t["version"])).unwrap_or(false))
                        .collect();
                    let upn: Vec<&String> = ours
                        .keys()
                        .filter(|n| theirs.get(*n).map(|t| vkey(&t["version"]) > vkey(&ours[*n]["version"])).unwrap_or(false))
                        .collect();
                    lines.push(format!(
                        "    {} only here, {} newer here, {} newer upstream, {} upstream in all",
                        only.len(),
                        here.len(),
                        upn.len(),
                        theirs.len()
                    ));
                    row["only_here"] = json!(only.len());
                    row["newer_here"] = json!(here.len());
                    row["newer_upstream"] = json!(upn);
                    row["upstream_total"] = json!(theirs.len());
                }
            }
        }
        data.push(row);
    }
    Out::ok(lines.join("\n"), json!({"rars": data}))
}

/// identical (same sha in several RARs), diverged (same name, different files), lookalike (same long description).
pub fn duplicates(regs: &BTreeMap<String, (Value, Value)>) -> (Groups, Groups, Groups) {
    let mut by_sha: BTreeMap<String, Vec<(String, Value)>> = BTreeMap::new();
    let mut by_name: BTreeMap<String, Vec<(String, Value)>> = BTreeMap::new();
    let mut by_desc: BTreeMap<String, Vec<(String, Value)>> = BTreeMap::new();
    for (rid, (_, reg)) in regs {
        for a in agents(reg) {
            if let Some(s) = a["_sha256"].as_str().filter(|s| !s.is_empty()) {
                by_sha.entry(s.into()).or_default().push((rid.clone(), a.clone()));
            }
            by_name.entry(a["name"].as_str().unwrap_or("").into()).or_default().push((rid.clone(), a.clone()));
            let d = a["description"].as_str().unwrap_or("").to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
            if d.chars().count() > 40 {
                by_desc.entry(d).or_default().push((rid.clone(), a.clone()));
            }
        }
    }
    let order = |mut v: Vec<(String, Value)>| {
        v.sort_by_key(|(rid, _)| rank(rid, &regs[rid].0));
        v
    };
    let rids = |v: &[(String, Value)]| v.iter().map(|(r, _)| r.clone()).collect::<BTreeSet<_>>();
    let identical = by_sha.into_values().filter(|v| rids(v).len() > 1).map(order).collect();
    let diverged = by_name
        .into_values()
        .filter(|v| rids(v).len() > 1 && v.iter().map(|(_, a)| a["_sha256"].to_string()).collect::<BTreeSet<_>>().len() > 1)
        .map(order)
        .collect();
    let lookalike = by_desc
        .into_values()
        .filter(|v| v.iter().map(|(_, a)| a["name"].to_string()).collect::<BTreeSet<_>>().len() > 1)
        .map(order)
        .collect();
    (identical, diverged, lookalike)
}

pub fn cmd_dedupe(ctx: &Ctx, args: &Args) -> Out {
    let q = args.opt("query").map(String::from).unwrap_or_else(|| args.rest(1));
    let list = match each(ctx, args.opt("rar"), "all") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let mut regs: BTreeMap<String, (Value, Value)> = BTreeMap::new();
    for (id, r, reg) in list {
        if let Ok(reg) = reg {
            let reg = if q.is_empty() { reg } else { json!({"agents": find(&agents(&reg), &q).into_iter().cloned().collect::<Vec<_>>()}) };
            regs.insert(id, (r, reg));
        }
    }
    let (identical, diverged, lookalike) = duplicates(&regs);
    let total: usize = regs.values().map(|(_, g)| agents(g).len()).sum();
    let distinct: BTreeSet<String> = regs
        .iter()
        .flat_map(|(rid, (_, g))| {
            agents(g).into_iter().map(move |a| a["_sha256"].as_str().map(String::from).unwrap_or_else(|| format!("{rid}:{}", a["name"])))
        })
        .collect();
    let group = |g: &Vec<(String, Value)>| {
        json!(g
            .iter()
            .map(|(r, a)| json!({"rar": r, "name": a["name"], "version": a["version"], "sha256": a["_sha256"]}))
            .collect::<Vec<_>>())
    };
    let text = format!("Across {} RARs: {total} listings, {} distinct files. {} files are kept in more than one RAR (keep the first RAR's copy); {} names have different files in different RARs; {} descriptions appear under more than one name. RarKeeper only reports this; it never deletes.",
        regs.len(), distinct.len(), identical.len(), diverged.len(), lookalike.len());
    Out::ok(
        text,
        json!({"rars": regs.len(), "listings": total, "distinct": distinct.len(), "identical": identical.iter().map(group).collect::<Vec<_>>(),
        "diverged": diverged.iter().map(group).collect::<Vec<_>>(), "lookalike": lookalike.iter().map(group).collect::<Vec<_>>()}),
    )
}

pub fn cmd_watch(ctx: &Ctx, args: &Args, w: &str) -> Out {
    let Some(which) = args.opt("rar").map(String::from).or_else(|| args.cmd.get(1).cloned()) else {
        return Out::err(2, "Say which RAR, e.g. --rar owner/repo.");
    };
    let picked = match selected(ctx, Some(&which), "all") {
        Ok(p) => p,
        Err(e) => return Out::err(2, e),
    };
    if picked.len() != 1 {
        return Out::err(
            2,
            format!("{} RARs match \"{which}\" ({}); say which one.", picked.len(), picked.keys().cloned().collect::<Vec<_>>().join(", ")),
        );
    }
    let id = picked.keys().next().unwrap().clone();
    let mut rars = load(ctx);
    if let Some(r) = rars.get_mut(&id) {
        r["watch"] = json!(w);
    }
    if !ctx.dry_run {
        if let Err(e) = save(ctx, &rars) {
            return Out::err(1, e);
        }
    }
    let text = match w {
        "follow" => format!("Following {id}: its changes show up in your daily note."),
        "mute" => format!("Muted {id}. Still kept track of; unmute any time."),
        _ => format!("{id} is shown again."),
    };
    Out::ok(text, json!({"rar": id, "watch": w}))
}

pub fn cmd_progress(ctx: &Ctx, args: &Args) -> Out {
    let q = args.opt("query").map(String::from).unwrap_or_else(|| args.rest(1));
    let list = match each(ctx, args.opt("rar"), "all") {
        Ok(l) => l,
        Err(e) => return Out::err(2, e),
    };
    let py = util::which("python3").unwrap_or_else(|| PathBuf::from("python3"));
    let mut lines = vec![];
    let mut data = vec![];
    let mut skipped = vec![];
    for (id, r, reg) in &list {
        let Ok(reg) = reg else { continue };
        if r["trusted"] != true {
            skipped.push(id.clone());
            continue;
        }
        for a in find(&agents(reg), &q) {
            let Ok(f) = agent_file(ctx, id, r, a) else { continue };
            if !std::fs::read_to_string(&f).unwrap_or_default().contains("\"status\"") {
                continue;
            }
            let o = util::run(std::process::Command::new(&py).arg("-I").arg(&f).arg("status"), std::time::Duration::from_secs(60));
            let out = o.out.trim().to_string();
            if !o.ok || !out.contains(": ") {
                continue;
            }
            let done = out.lines().filter(|l| l.contains(": done")).count();
            lines.push(format!(
                "{} ({id}): {done} of {} stages done",
                a["display_name"].as_str().or(a["name"].as_str()).unwrap_or("?"),
                out.lines().count()
            ));
            data.push(json!({"rar": id, "name": a["name"], "done": done, "stages": out.lines().collect::<Vec<_>>()}));
        }
    }
    let text = if lines.is_empty() { "No agent in a trusted RAR tracks its own progress yet.".into() } else { lines.join("\n") };
    Out::ok(text, json!({"progress": data, "not_run_untrusted": skipped}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upstream_forms() {
        assert_eq!(upstream(&json!({"upstream": "kody-w/RAR"})).as_deref(), Some("kody-w/RAR"));
        assert_eq!(upstream(&json!({"upstream": {"owner": "kody-w", "repo": "RAR"}})).as_deref(), Some("kody-w/RAR"));
        assert_eq!(upstream(&json!({})), None);
    }
    #[test]
    fn words_and_camel_case_find_agents() {
        let a = vec![json!({"name": "@x/thing_agent", "display_name": "ThingKeeper", "description": "keeps things", "tags": ["t"]})];
        assert_eq!(find(&a, "thing keeper").len(), 1);
        assert_eq!(find(&a, "nothing here").len(), 0);
    }
    #[test]
    fn registries_are_recognised() {
        assert!(is_registry(br#"{"schema":"rapp-registry/1.1","agents":[]}"#).is_some());
        assert!(is_registry(br#"{"schema":"rapp-god-registry/1.0","agents":[]}"#).is_none());
        assert!(is_registry(b"nope").is_none());
    }
    #[test]
    fn versions_compare_like_python() {
        assert!(vkey(&json!("1.10.0")) > vkey(&json!("1.9.9")));
        assert_eq!(vkey(&json!("x.1")), Vec::<i64>::new());
    }
}
