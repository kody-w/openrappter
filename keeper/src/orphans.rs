//! Every agent and Brainstem on this computer, and whether some RAR accounts for it; filing the ones that aren't
//! (adopt) into the user's own RAR, with a log line and an undo for each.
//!
//! The scan is a faithful port of RarKeeper's Python `orphans` (same noise rules, same order, same grouping), and a
//! parity test runs both on the same fixtures.

use crate::rars;
use crate::util::{self, Ctx};
use crate::{Args, Out};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

const NEVER_WALK: &[&str] = &[
    ".git",
    "node_modules",
    "__pycache__",
    "Library",
    ".Trash",
    "site-packages",
    "venv",
    ".venv",
    ".cache",
    "Applications",
    ".cargo",
    ".rustup",
    ".npm",
    ".pnpm-store",
    ".gradle",
    ".m2",
    ".docker",
    ".tox",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
];

/// Every rule that makes a file "noise" instead of unfiled, in one place; first match wins.
pub const NOISE_RULES: &[(&str, &str)] = &[
    ("generated", "made by a generator or a climb run (synth, gens, run1, round-2, worktrees, judged copies)"),
    ("build-output", "build output or a packaged app (target, build, dist, *.app, DerivedData, per-commit builds)"),
    ("climb-copy", "a working copy inside a climb or bench repo (the product it climbs keeps the real one)"),
    ("tests", "a test, fixture or judge copy"),
    ("ai-scratch", "an AI session's scratch space or sandbox"),
    ("snapshot", "a snapshot, bundle, backup or experiment copy"),
];
pub const STRUCTURAL_RULES: &[(&str, &str)] = &[
    ("git-worktree", "inside a linked git worktree: the main checkout holds the real copy"),
    ("inside-rar-checkout", "inside a RAR checkout: the RAR itself accounts for its folder (see rar_unregistered)"),
];

fn run_dir(p: &str) -> bool {
    for pre in ["run", "round", "gen", "trial", "attempt", "iter"] {
        if let Some(rest) = p.strip_prefix(pre) {
            let rest = rest.strip_prefix(['-', '_']).unwrap_or(rest);
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}
fn hex_dir(p: &str) -> bool {
    (7..=40).contains(&p.len()) && p.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}
fn climb(p: &str) -> bool {
    for w in ["climb", "bench"] {
        for (i, _) in p.match_indices(w) {
            let before = if i == 0 { true } else { matches!(p.as_bytes()[i - 1], b'-' | b'_' | b'.') };
            let j = i + w.len();
            let after = j == p.len() || matches!(p.as_bytes()[j], b'-' | b'_' | b'.');
            if before && after {
                return true;
            }
        }
    }
    false
}

#[cfg(test)]
pub fn noise_rule(parts: &[String]) -> Option<&'static str> {
    noise_rule_with(parts, &[])
}

/// The same, with extra folder names (config `noise_dirs`) counted as snapshots.
pub fn noise_rule_with(parts: &[String], extra: &[String]) -> Option<&'static str> {
    let any = |set: &[&str]| parts.iter().any(|p| set.contains(&p.as_str()));
    if parts.iter().any(|p| run_dir(p))
        || any(&["synth", "gens", "generations", "variants", "mutants", "candidates", "worktrees", "judged-worktrees", "runs", "rounds"])
    {
        return Some("generated");
    }
    if any(&["target", "build", "dist", "DerivedData", "Build", "Products", ".build"])
        || parts.iter().any(|p| p.ends_with(".app") || hex_dir(p))
    {
        return Some("build-output");
    }
    if parts.iter().take(2).any(|p| climb(p)) {
        return Some("climb-copy");
    }
    if any(&["tests", "test", "fixtures", "e2e", "testdata", "__tests__", "judge", "judges"]) {
        return Some("tests");
    }
    if any(&[
        "session-state",
        ".copilot",
        ".claude",
        ".codex",
        ".cursor",
        ".sbx",
        ".snap",
        ".ref",
        ".work",
        ".scratch",
        "scratch",
        "tmp",
        "temp",
    ]) {
        return Some("ai-scratch");
    }
    if parts.iter().any(|p| extra.contains(p)) {
        return Some("snapshot");
    }
    if any(&[
        "scout",
        "bundles",
        "snapshots",
        "backups",
        "Backups",
        "archive",
        "checkpoints",
        "experiments",
        "vendor",
        "third_party",
        ".ui-home",
    ]) {
        return Some("snapshot");
    }
    None
}

fn is_guid(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    parts.len() == 5
        && parts
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(p, n)| p.len() == n && p.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)))
}

/// Text that holds a credential (same patterns as the Python version's SECRET_TEXT).
pub fn secret_text(t: &str) -> bool {
    let tail = |i: usize, n: usize, ok: &dyn Fn(char) -> bool| t[i..].chars().take_while(|c| ok(*c)).count() >= n;
    let alnum = |c: char| c.is_ascii_alphanumeric();
    let alnum_us = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let alnum_us_dash = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    for p in ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"] {
        if t.match_indices(p).any(|(i, _)| tail(i + 4, 20, &alnum)) {
            return true;
        }
    }
    if t.match_indices("github_pat_").any(|(i, _)| tail(i + 11, 20, &alnum_us)) {
        return true;
    }
    if t.match_indices("sk-").any(|(i, _)| tail(i + 3, 24, &alnum_us_dash)) {
        return true;
    }
    if t.match_indices("AKIA")
        .any(|(i, _)| t[i + 4..].chars().take(16).filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).count() == 16)
    {
        return true;
    }
    for p in ["xoxa-", "xoxb-", "xoxp-", "xoxs-"] {
        if t.match_indices(p).any(|(i, _)| tail(i + 5, 10, &|c: char| c.is_ascii_alphanumeric() || c == '-')) {
            return true;
        }
    }
    t.contains("-----BEGIN ") && t.contains("PRIVATE KEY-----")
}

pub fn slug(s: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in s.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
            dash = false;
        } else if !dash {
            out.push('-');
            dash = true;
        }
    }
    let t = out.trim_matches('-').to_string();
    if t.is_empty() {
        "misc".into()
    } else {
        t
    }
}

pub struct Found {
    pub brainstems: Vec<(PathBuf, &'static str, Vec<String>)>,
    pub files: Vec<(PathBuf, Vec<String>, PathBuf)>,
    pub rar_roots: Vec<String>,
    pub worktrees: Vec<String>,
    /// RAR card files (`*.card.html`, RAR's own card format) kept inside a Brainstem's home: a card of something that
    /// lives there. RarKeeper keeps them as it keeps agents: listed, carried and brought back.
    pub rar_cards: Vec<PathBuf>,
}

/// Walk the roots like Python's os.walk (sorted, top-down, no symlinks followed).
pub fn scan(roots: &[PathBuf]) -> Found {
    let mut f = Found { brainstems: vec![], files: vec![], rar_roots: vec![], worktrees: vec![], rar_cards: vec![] };
    for root in roots {
        walk(root, root, &mut f);
    }
    f.rar_roots.sort();
    f.worktrees.sort();
    f
}

fn walk(dir: &Path, root: &Path, f: &mut Found) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut files = vec![];
    let mut dirs = vec![];
    let mut dir_names = BTreeSet::new();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let Ok(ft) = e.file_type() else { continue };
        let is_dir = ft.is_dir() || (ft.is_symlink() && e.path().is_dir());
        if is_dir {
            if NEVER_WALK.contains(&name.as_str()) || name.starts_with(".Trash") {
                continue;
            }
            dir_names.insert(name.clone());
            if ft.is_dir() {
                dirs.push(name);
            }
        } else {
            files.push((name, ft.is_symlink()));
        }
    }
    files.sort();
    dirs.sort();
    let rel: Vec<String> =
        dir.strip_prefix(root).map(|r| r.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect()).unwrap_or_default();
    let names: BTreeSet<&str> = files.iter().map(|(n, _)| n.as_str()).collect();
    if names.contains("registry.json") {
        let p = dir.join("registry.json");
        if std::fs::metadata(&p).map(|m| m.len() < 50_000_000).unwrap_or(false)
            && std::fs::read(&p).ok().and_then(|b| rars::is_registry(&b)).is_some()
        {
            f.rar_roots.push(dir.to_string_lossy().to_string());
        }
    }
    if names.contains("brainstem.py") {
        f.brainstems.push((dir.to_path_buf(), "kernel", rel.clone()));
    } else if dir.parent().and_then(|p| p.file_name()).map(|n| n == "homes").unwrap_or(false)
        && is_guid(&dir.file_name().unwrap_or_default().to_string_lossy())
        && (dir_names.contains("agents") || dir_names.contains("memory") || names.contains("soul.md"))
    {
        f.brainstems.push((dir.to_path_buf(), "synapse-home", rel.clone()));
    }
    if dir.join(".git").is_file() {
        f.worktrees.push(dir.to_string_lossy().to_string());
    }
    for (n, link) in &files {
        if n.ends_with(".card.html") && !*link && in_home(dir, &f.brainstems) {
            f.rar_cards.push(dir.join(n));
            continue;
        }
        let is_card = crate::cards::card_name(n).map(|(stem, _)| stem.ends_with("_agent")).unwrap_or(false);
        // `zz_rappter_`: a copy that `raptr load` put over the Brainstem for a while. The agent itself is filed from its own place.
        if (!n.ends_with("_agent.py") && !is_card) || n == "basic_agent.py" || n.starts_with("zz_rappter_") || *link {
            continue;
        }
        let mut r = rel.clone();
        r.push(n.clone());
        f.files.push((dir.join(n), r, root.to_path_buf()));
    }
    for d in dirs {
        walk(&dir.join(d), root, f);
    }
}

/// Is `dir` a Brainstem's home, or inside one (its data folder, say)?
fn in_home(dir: &Path, brainstems: &[(PathBuf, &'static str, Vec<String>)]) -> bool {
    brainstems.iter().any(|(b, _, _)| dir.starts_with(b))
}

fn under<'a>(p: &Path, roots: &'a [String]) -> Option<&'a String> {
    let s = p.to_string_lossy();
    let sep = std::path::MAIN_SEPARATOR;
    roots.iter().find(|r| s == r.as_str() || s.starts_with(&format!("{r}{sep}")))
}

fn repo_of(path: &Path, root: &Path) -> String {
    for parent in path.ancestors().skip(1) {
        if parent.join(".git").exists() {
            return parent.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        }
        if parent == root {
            break;
        }
    }
    let rel: Vec<String> =
        path.strip_prefix(root).map(|r| r.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect()).unwrap_or_default();
    let dirs = &rel[..rel.len().saturating_sub(1)];
    let s = dirs.iter().take(2).map(|p| p.trim_start_matches('.').to_string()).collect::<Vec<_>>().join("-");
    if s.is_empty() {
        "home".into()
    } else {
        s
    }
}

/// What accounts for an agent: sha256 -> where (RAR ids, an orphans index, an earlier filing); plus RAR agent file names.
pub struct Accounted {
    pub by_sha: BTreeMap<String, BTreeSet<String>>,
    pub names: BTreeSet<String>,
    pub problems: Vec<String>,
}

pub fn accounted(ctx: &Ctx) -> Accounted {
    let mut a = Accounted { by_sha: BTreeMap::new(), names: BTreeSet::new(), problems: vec![] };
    for (rid, rar) in rars::load(ctx) {
        match rars::registry(ctx, &rar) {
            Err(e) => a.problems.push(format!("{rid}: {}", e.chars().take(100).collect::<String>())),
            Ok(reg) => {
                for x in reg["agents"].as_array().into_iter().flatten() {
                    if let Some(s) = x["_sha256"].as_str().filter(|s| !s.is_empty()) {
                        a.by_sha.entry(s.into()).or_default().insert(rid.clone());
                    }
                    let n = x["_file"]
                        .as_str()
                        .and_then(|f| Path::new(f).file_name())
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| format!("{}.py", x["name"].as_str().unwrap_or("").rsplit('/').next().unwrap_or("")));
                    a.names.insert(n);
                }
                for o in reg["orphans"].as_array().into_iter().flatten() {
                    for s in shas_of(o) {
                        a.by_sha.entry(s).or_default().insert(format!("{rid} orphans"));
                    }
                }
            }
        }
        let folders: Vec<String> = if rar["kind"] == "local" {
            rar["path"].as_str().map(|s| vec![s.to_string()]).unwrap_or_default()
        } else {
            rar["clones"].as_array().map(|c| c.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
        };
        for f in folders {
            if let Some(idx) = util::read_json(&Path::new(&f).join("orphans/index.json")) {
                for o in idx["orphans"].as_array().into_iter().flatten() {
                    for s in shas_of(o) {
                        a.by_sha.entry(s).or_default().insert(format!("{rid} orphans index"));
                    }
                }
            }
        }
    }
    let legacy = ctx.config()["legacy_state"].as_str().map(|s| util::untilde(&ctx.home, s).join("adopted.json"));
    for path in std::iter::once(ctx.p("adopted.json")).chain(legacy) {
        if let Some(v) = util::read_json(&path) {
            for (s, w) in v["shas"].as_object().into_iter().flatten() {
                a.by_sha.entry(s.clone()).or_default().insert(format!("adopted, {}", w.as_str().unwrap_or("")));
            }
        }
    }
    a
}

fn shas_of(o: &Value) -> Vec<String> {
    let list: Vec<String> =
        o["shas"].as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    if !list.is_empty() {
        return list;
    }
    o["sha256"].as_str().or(o["_sha256"].as_str()).map(|s| vec![s.to_string()]).unwrap_or_default()
}

/// The full report: the same fields, in the same meaning, as the Python version's orphans.json.
pub fn report(ctx: &Ctx, roots: &[PathBuf], acc: &Accounted) -> Value {
    let found = scan(roots);
    let extra: Vec<String> =
        ctx.config()["noise_dirs"].as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    let noise_rule = |p: &[String]| noise_rule_with(p, &extra);
    let mut bs: Vec<(PathBuf, &str, Option<&str>)> = vec![];
    for (p, kind, rel) in &found.brainstems {
        let rule = noise_rule(rel).or_else(|| under(p, &found.worktrees).map(|_| "git-worktree"));
        bs.push((p.clone(), kind, rule));
    }
    let mut bs_roots: Vec<String> = bs.iter().filter(|b| b.2.is_none()).map(|b| b.0.to_string_lossy().to_string()).collect();
    bs_roots.sort_by_key(|b| std::cmp::Reverse(b.len()));
    let mut rows: Vec<Value> = vec![];
    for (p, rel, root) in &found.files {
        let mut row = json!({"path": ctx.show(p), "name": p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()});
        let dirs = &rel[..rel.len() - 1];
        let mut rule = noise_rule(dirs);
        if rule.is_none() && under(p, &found.worktrees).is_some() {
            rule = Some("git-worktree");
        }
        let rar_dir = under(p, &found.rar_roots);
        if rule.is_none() {
            if let Some(r) = rar_dir {
                rule = Some("inside-rar-checkout");
                row["rar_checkout"] = json!(ctx.show(Path::new(r)));
            }
        }
        let Ok(data) = std::fs::read(p) else { continue };
        let sha = util::sha256(&data);
        row["sha256"] = json!(sha);
        if let Some(w) = acc.by_sha.get(&sha) {
            row["status"] = json!("in_rar");
            row["where"] = json!(w.iter().collect::<Vec<_>>());
        } else if let Some(r) = rule {
            row["status"] = json!("noise");
            row["rule"] = json!(r);
        } else if acc.names.contains(row["name"].as_str().unwrap_or("")) {
            row["status"] = json!("drifted");
        } else {
            row["status"] = json!("orphan");
            row["has_manifest"] = json!(data.windows(12).any(|w| w == b"__manifest__"));
            let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let v = crate::rapp::verdict(&data, &stem);
            row["rapp"] = v["rapp"].clone();
            row["rapp_problems"] = v["rapp_problems"].clone();
            row["secret"] = json!(secret_text(&String::from_utf8_lossy(&data)));
        }
        let s = p.to_string_lossy().to_string();
        let sep = std::path::MAIN_SEPARATOR;
        let b = bs_roots.iter().find(|b| s.starts_with(&format!("{b}{sep}")));
        row["brainstem"] = b.map(|b| json!(ctx.show(Path::new(b)))).unwrap_or(Value::Null);
        row["source"] = json!(match b {
            Some(b) => slug(&ctx.show(Path::new(b)).replace("~/", "")),
            None => slug(&repo_of(p, root)),
        });
        rows.push(row);
    }
    let brainstems: Vec<Value> = bs.iter().map(|(p, kind, rule)| {
        let me = ctx.show(p);
        let mine: Vec<&Value> = rows.iter().filter(|r| r["brainstem"].as_str() == Some(&me)).collect();
        let mut counts = BTreeMap::new();
        for r in &mine { *counts.entry(r["status"].as_str().unwrap_or("").to_string()).or_insert(0) += 1; }
        let list: BTreeSet<(String, String)> = mine.iter().map(|r| (r["name"].as_str().unwrap_or("").into(), r["status"].as_str().unwrap_or("").into())).collect();
        json!({"path": me, "kind": kind, "noise": rule, "agents": counts, "agent_list": list.into_iter().map(|(n, s)| json!([n, s])).collect::<Vec<_>>()})
    }).collect();
    let groups = group(&rows);
    let count = |st: &str| rows.iter().filter(|r| r["status"] == st).count();
    let mut noise: BTreeMap<String, usize> = BTreeMap::new();
    let mut unreg: BTreeMap<String, usize> = BTreeMap::new();
    for r in rows.iter().filter(|r| r["status"] == "noise") {
        *noise.entry(r["rule"].as_str().unwrap_or("").into()).or_default() += 1;
        if r["rule"] == "inside-rar-checkout" {
            *unreg.entry(r["rar_checkout"].as_str().unwrap_or("").into()).or_default() += 1;
        }
    }
    let mut where_: BTreeMap<String, usize> = BTreeMap::new();
    for g in &groups {
        *where_.entry(g["source"].as_str().unwrap_or("").into()).or_default() += 1;
    }
    let real = bs.iter().filter(|b| b.2.is_none());
    json!({
        "schema": "rar-orphans-report/1", "at": util::iso(util::now_secs()),
        "roots": roots.iter().map(|r| ctx.show(r)).collect::<Vec<_>>(),
        "brainstems": {"total": bs.len(), "real": real.clone().count(), "kernels": real.clone().filter(|b| b.1 == "kernel").count(),
            "synapse_homes": real.filter(|b| b.1 == "synapse-home").count(), "noise": bs.iter().filter(|b| b.2.is_some()).count()},
        "agents": {"total": rows.len(), "in_rar": count("in_rar"), "drifted": count("drifted"), "noise": count("noise"), "orphan": count("orphan")},
        "noise_rules": NOISE_RULES.iter().chain(STRUCTURAL_RULES).map(|(id, why)| json!({"id": id, "why": why, "files": noise.get(*id).copied().unwrap_or(0)})).collect::<Vec<_>>(),
        "rar_unregistered": unreg, "orphan_count": groups.len(), "where": where_, "rars_unreadable": acc.problems,
        "orphans": groups, "brainstem_list": brainstems,
        "rar_cards": found.rar_cards.iter().filter(|p| noise_rule(&p.strip_prefix(&ctx.home).unwrap_or(p).components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>()).is_none()).map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
        "files": rows.iter().map(|r| { let mut o = json!({"path": r["path"], "status": r["status"]}); if let Some(x) = r.get("rule") { o["rule"] = x.clone(); } o }).collect::<Vec<_>>(),
    })
}

/// One entry per (source, file name), the most common content as the copy to keep; content already kept under
/// another source folds into that entry.
pub fn group(rows: &[Value]) -> Vec<Value> {
    let mut groups: BTreeMap<(String, String), Vec<&Value>> = BTreeMap::new();
    for r in rows.iter().filter(|r| r["status"] == "orphan") {
        groups.entry((r["source"].as_str().unwrap_or("").into(), r["name"].as_str().unwrap_or("").into())).or_default().push(r);
    }
    let path = |c: &Value| c["path"].as_str().unwrap_or("").to_string();
    let mut ordered: Vec<_> = groups.into_iter().collect();
    ordered.sort_by_key(|(k, v)| (v.iter().map(|c| path(c).chars().count()).min().unwrap_or(0), k.clone()));
    let mut out: Vec<Value> = vec![];
    for ((source, name), copies) in ordered {
        let mut count: BTreeMap<String, usize> = BTreeMap::new();
        for c in &copies {
            *count.entry(c["sha256"].as_str().unwrap_or("").into()).or_default() += 1;
        }
        let mut sorted = copies.clone();
        sorted.sort_by_key(|c| (std::cmp::Reverse(count[c["sha256"].as_str().unwrap_or("")]), path(c).chars().count(), path(c)));
        let canon = sorted[0];
        let mut by_path = copies.clone();
        by_path.sort_by_key(|c| path(c));
        out.push(json!({"name": name, "source": source, "origin": canon["path"], "sha256": canon["sha256"], "brainstem": canon["brainstem"],
            "has_manifest": canon["has_manifest"], "rapp": canon["rapp"], "rapp_problems": canon["rapp_problems"], "secret": copies.iter().any(|c| c["secret"] == true), "shas": count.keys().collect::<Vec<_>>(),
            "copies": by_path.iter().map(|c| json!({"path": c["path"], "sha256": c["sha256"]})).collect::<Vec<_>>()}));
    }
    let mut kept: Vec<Value> = vec![];
    let mut covered: BTreeMap<String, usize> = BTreeMap::new();
    for g in out {
        let shas: Vec<String> = g["shas"].as_array().unwrap().iter().filter_map(|s| s.as_str().map(String::from)).collect();
        if let Some(&i) = shas.iter().find_map(|s| covered.get(s)) {
            let home_shas: BTreeSet<String> =
                kept[i]["shas"].as_array().unwrap().iter().filter_map(|s| s.as_str().map(String::from)).collect();
            if shas.iter().all(|s| home_shas.contains(s)) {
                let extra = g["copies"].as_array().cloned().unwrap_or_default();
                kept[i]["copies"].as_array_mut().unwrap().extend(extra);
                continue;
            }
        }
        kept.push(g);
        let i = kept.len() - 1;
        for s in shas {
            covered.entry(s).or_insert(i);
        }
    }
    kept.sort_by_key(|g| (g["source"].as_str().unwrap_or("").to_string(), g["name"].as_str().unwrap_or("").to_string()));
    kept
}

pub fn roots(ctx: &Ctx, args: &Args) -> Vec<PathBuf> {
    match args
        .opt("roots")
        .map(String::from)
        .or_else(|| ctx.config()["scan_roots"].as_array().map(|a| a.iter().filter_map(|s| s.as_str()).collect::<Vec<_>>().join(",")))
    {
        Some(r) if !r.is_empty() => r.split(',').map(|s| util::untilde(&ctx.home, s.trim())).collect(),
        _ => vec![ctx.home.clone()],
    }
}

/// Scan and save the report; `new` counts entries not in the previous report.
pub fn run_scan(ctx: &Ctx, roots: &[PathBuf]) -> Value {
    let acc = accounted(ctx);
    let mut rep = report(ctx, roots, &acc);
    let full = roots.len() == 1 && roots[0] == ctx.home;
    let path = ctx.p(if full { "orphans.json" } else { "orphans-watch.json" });
    let before: Option<BTreeSet<(String, String)>> = util::read_json(&path).map(|v| {
        v["orphans"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|g| (g["source"].as_str().unwrap_or("").into(), g["name"].as_str().unwrap_or("").into()))
            .collect()
    });
    let new: Vec<Value> = rep["orphans"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|g| {
            before
                .as_ref()
                .map(|b| !b.contains(&(g["source"].as_str().unwrap_or("").into(), g["name"].as_str().unwrap_or("").into())))
                .unwrap_or(false)
        })
        .map(|g| json!({"name": g["name"], "source": g["source"]}))
        .collect();
    rep["new_since_last"] = if before.is_some() { json!(new.len()) } else { Value::Null };
    rep["new"] = json!(new);
    if !ctx.dry_run {
        let _ = ctx.write_json(&path, &rep);
    }
    rep
}

pub fn say(ctx: &Ctx, rep: &Value) -> String {
    let n = rep["orphan_count"].as_u64().unwrap_or(0);
    let b = &rep["brainstems"];
    let a = &rep["agents"];
    let mut s = if n == 0 {
        format!(
            "All set. Every agent on this computer is filed: {} agent files and {} Brainstems, all accounted for.",
            a["total"], b["real"]
        )
    } else {
        format!(
            "{n} agents on this computer aren't filed in a RAR yet ({} agent files and {} Brainstems looked at).",
            a["total"], b["real"]
        )
    };
    if n > 0 {
        let top: Vec<String> = rep["where"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(k, v)| (v.as_u64().unwrap_or(0), k.clone()))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .rev()
            .take(5)
            .map(|(v, k)| format!("{k} {v}"))
            .collect();
        s.push_str(&format!(" Most are in: {}. RarKeeper files them for you (undo any time).", top.join(", ")));
    }
    let _ = ctx;
    s
}

pub fn cmd_orphans(ctx: &Ctx, args: &Args) -> Out {
    let rep = run_scan(ctx, &roots(ctx, args));
    let strict = args.flag("strict") && rep["orphan_count"].as_u64().unwrap_or(0) > 0;
    Out { text: say(ctx, &rep), data: rep, code: if strict { 4 } else { 0 } }
}

// ---- filing (adopt), the log and undo ----

fn log_append(ctx: &Ctx, entry: &Value) -> Result<(), String> {
    let path = ctx.log_path();
    let mut text = std::fs::read_to_string(&path).unwrap_or_default();
    text.push_str(&(serde_json::to_string(entry).map_err(|e| e.to_string())? + "\n"));
    ctx.write_bytes(&path, text.as_bytes())
}

pub fn log_entries(ctx: &Ctx) -> Vec<Value> {
    std::fs::read_to_string(ctx.log_path()).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

fn log_rewrite(ctx: &Ctx, entries: &[Value]) -> Result<(), String> {
    let text: String = entries.iter().map(|e| serde_json::to_string(e).unwrap_or_default() + "\n").collect();
    ctx.write_bytes(&ctx.log_path(), text.as_bytes())
}

/// File unfiled agents into the user's own RAR. A local folder RAR gets a commit; a GitHub home RAR set to
/// `file_by: "pr"` gets a branch and a draft PR. Every filing is logged with an id and can be undone.
pub fn cmd_adopt(ctx: &Ctx, args: &Args) -> Out {
    let Some((rid, rar, folder)) = rars::home(ctx) else {
        return Out {
            text: "You don't have a RAR yet. Run rar-keeper init and I'll make one.".into(),
            data: json!({"error": "no home RAR", "needs": "init"}),
            code: 3,
        };
    };
    if rid == rars::PUBLIC_RAR || rar["visibility"].as_str().map(|v| v.eq_ignore_ascii_case("public")).unwrap_or(false) {
        return Out::err(1, format!("{rid} is public; RarKeeper never files your agents into a public RAR."));
    }
    let Some(folder) = folder else { return Out::err(1, format!("There's no copy of {rid} on this computer to file into.")) };
    let rep = run_scan(ctx, &roots(ctx, args));
    let want_path = args.opt("path").map(String::from).or_else(|| args.cmd.get(1).cloned());
    let excluded: Vec<String> =
        ctx.config()["exclude"].as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    let mut todo = vec![];
    let mut held = vec![];
    for g in rep["orphans"].as_array().unwrap() {
        let origin = g["origin"].as_str().unwrap_or("");
        if let Some(w) = &want_path {
            let wp = ctx.show(&util::untilde(&ctx.home, w));
            if !g["copies"].as_array().unwrap().iter().any(|c| c["path"].as_str() == Some(&wp)) {
                continue;
            }
        }
        if g["secret"] == true {
            held.push(json!({"path": origin, "why": "looks like it holds a secret"}));
        } else if excluded.iter().any(|x| origin.starts_with(x.as_str())) {
            held.push(json!({"path": origin, "why": "you excluded it"}));
        } else {
            todo.push(g.clone());
        }
    }
    if todo.is_empty() {
        return Out::ok(
            if held.is_empty() {
                "All set. Nothing new to file.".to_string()
            } else {
                format!("Nothing to file; {} held back (they look private).", held.len())
            },
            json!({"filed": [], "held": held}),
        );
    }
    let by_pr = ctx.config()["file_by"] == "pr" || args.flag("pr");
    if ctx.dry_run {
        return Out::ok(
            format!("Would file {} agents into {rid}{}.", todo.len(), if by_pr { " by draft PR" } else { "" }),
            json!({"would_file": todo, "held": held, "rar": rid, "by_pr": by_pr}),
        );
    }
    let owner = rid.split('/').next().unwrap_or("me").trim_start_matches("local:").to_string();
    let owner = if rid.starts_with("local:") { ctx.config()["owner"].as_str().unwrap_or("me").to_string() } else { owner };
    let now = util::now_secs();
    let id = format!("f-{}", util::stamp(now));
    let (tree, branch) = if by_pr {
        let _ = util::git(&folder, &["fetch", "-q", "origin"]);
        let base = util::git(&folder, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).out.trim().to_string();
        let base = if base.is_empty() { "origin/main".to_string() } else { base };
        let branch = format!("rar-keeper/file-{}", util::stamp(now));
        let tree = folder.with_file_name(format!("{}-{}", folder.file_name().unwrap_or_default().to_string_lossy(), id));
        let r = util::git(&folder, &["worktree", "add", "-q", &tree.to_string_lossy(), "-b", &branch, &base]);
        if !r.ok {
            return Out::err(1, format!("Couldn't make a branch to file into: {}", r.err.trim()));
        }
        (tree, Some(branch))
    } else {
        (folder.clone(), None)
    };
    let idx_path = tree.join("orphans/index.json");
    let mut idx = util::read_json(&idx_path).unwrap_or_else(|| json!({"schema": "rar-orphans/1", "owner": owner, "orphans": []}));
    let mut filed = vec![];
    for g in &todo {
        let rel = format!("orphans/@{owner}/{}/{}", g["source"].as_str().unwrap_or("misc"), g["name"].as_str().unwrap_or("x.py"));
        let src = util::untilde(&ctx.home, g["origin"].as_str().unwrap_or(""));
        let Ok(data) = std::fs::read(&src) else {
            held.push(json!({"path": g["origin"], "why": "couldn't read it"}));
            continue;
        };
        if util::sha256(&data) != g["sha256"].as_str().unwrap_or("") {
            held.push(json!({"path": g["origin"], "why": "it changed while filing; next pass gets it"}));
            continue;
        }
        let dest = tree.join(&rel);
        let existed = dest.exists();
        if let Err(e) = util::write_atomic(&dest, &data) {
            held.push(json!({"path": g["origin"], "why": e}));
            continue;
        }
        let entry = json!({"name": g["name"], "file": rel, "source": g["source"], "origin": g["origin"], "sha256": g["sha256"], "brainstem": g["brainstem"],
            "has_manifest": g["has_manifest"], "rapp": g["rapp"].as_bool().unwrap_or(false), "rapp_problems": g["rapp_problems"], "shas": g["shas"], "copies": g["copies"], "adopted": util::iso(now)[..10].to_string()});
        let list = idx["orphans"].as_array_mut().unwrap();
        list.retain(|o| !(o["source"] == g["source"] && o["name"] == g["name"]));
        list.push(entry.clone());
        filed.push(json!({"name": g["name"], "file": rel, "origin": g["origin"], "sha256": g["sha256"], "shas": g["shas"], "rapp": g["rapp"].as_bool().unwrap_or(false), "replaced": existed}));
    }
    // Cards: an agent filed without one gets a card beside it (`x_agent.py.card`), minted by RAPP; one that already
    // wears a card keeps it. The filed copy itself stays exactly as found.
    let bare: Vec<PathBuf> = filed
        .iter()
        .filter_map(|f| f["file"].as_str())
        .filter(|r| r.ends_with("_agent.py"))
        .map(|r| tree.join(r))
        .filter(|p| std::fs::read_to_string(p).map(|t| !crate::cards::has_card(&t)).unwrap_or(false))
        .collect();
    if !bare.is_empty() && ctx.config()["cards"] != false {
        let shells = crate::cards::reshell(ctx, &bare);
        for f in filed.iter_mut() {
            let p = tree.join(f["file"].as_str().unwrap_or("-"));
            match shells.get(&p) {
                Some(Ok(text)) => {
                    let card = PathBuf::from(format!("{}.card", p.display()));
                    if util::write_atomic(&card, text.as_bytes()).is_ok() {
                        f["card"] = json!(format!("{}.card", f["file"].as_str().unwrap_or("")));
                    }
                }
                Some(Err(e)) => f["card_problem"] = json!(e),
                None => {}
            }
        }
        if let Some(list) = idx["orphans"].as_array_mut() {
            for o in list.iter_mut() {
                if let Some(c) = filed.iter().find(|f| f["file"] == o["file"]).and_then(|f| f.get("card")) {
                    o["card"] = c.clone();
                }
            }
        }
    }
    idx["orphans"]
        .as_array_mut()
        .unwrap()
        .sort_by_key(|o| (o["source"].as_str().unwrap_or("").to_string(), o["name"].as_str().unwrap_or("").to_string()));
    if let Err(e) = util::write_atomic(&idx_path, (serde_json::to_string_pretty(&idx).unwrap_or_default() + "\n").as_bytes()) {
        return Out::err(1, e);
    }
    let machine = util::host_name();
    let bdoc = json!({"schema": "rar-brainstems/1", "machine": machine, "home_rar": rid, "at": rep["at"],
        "brainstems": rep["brainstem_list"].as_array().unwrap().iter().map(|b| { let mut b = b.clone(); b["home_rar"] = json!(rid); b }).collect::<Vec<_>>()});
    let _ = util::write_atomic(
        &tree.join("orphans/brainstems.json"),
        (serde_json::to_string_pretty(&bdoc).unwrap_or_default() + "\n").as_bytes(),
    );
    if let Some(py) = util::which("python3") {
        if tree.join("build_registry.py").exists() {
            let _ =
                util::run(std::process::Command::new(py).arg("build_registry.py").current_dir(&tree), std::time::Duration::from_secs(120));
        }
    }
    let mut commit = None;
    let mut pr = None;
    if tree.join(".git").exists() {
        let mut add = vec!["add", "orphans"];
        if tree.join("registry.json").exists() {
            add.push("registry.json");
        }
        util::git(&tree, &add);
        let msg = format!(
            "Filed {} agents from {machine} (RarKeeper {id})\n\nCopied as they are; the originals stay where they were.{}",
            filed.len(),
            std::env::var("RAR_KEEPER_COMMIT_TRAILER").unwrap_or_default()
        );
        let r = util::git(&tree, &["commit", "-q", "-m", &msg]);
        if r.ok {
            commit = Some(util::git(&tree, &["rev-parse", "HEAD"]).out.trim().to_string());
        }
        if let (Some(b), false) = (&branch, args.flag("no-pr")) {
            if util::git(&tree, &["push", "-q", "-u", "origin", b]).ok {
                pr = util::gh(
                    ctx,
                    &[
                        "pr",
                        "create",
                        "--repo",
                        &rid,
                        "--draft",
                        "--head",
                        b,
                        "--title",
                        &format!("File {} agents from {machine}", filed.len()),
                        "--body",
                        &msg,
                    ],
                    120,
                )
                .map(|s| s.trim().to_string());
            }
        }
    }
    let mut adopted = util::read_json(&ctx.p("adopted.json")).unwrap_or_else(|| json!({"shas": {}}));
    for f in &filed {
        for s in f["shas"].as_array().into_iter().flatten() {
            if let Some(s) = s.as_str() {
                adopted["shas"][s] = json!(format!("{rid} {}", f["file"].as_str().unwrap_or("")));
            }
        }
    }
    let _ = ctx.write_json(&ctx.p("adopted.json"), &adopted);
    if branch.is_none() && commit.is_some() && util::git(&tree, &["remote", "get-url", "origin"]).ok {
        util::git(&tree, &["push", "-q"]);
    }
    let by = std::env::var("RAR_KEEPER_BY").unwrap_or_else(|_| "person".into());
    let entry = json!({"id": id, "at": util::iso(now), "action": "file", "by": by, "rar": rid, "tree": tree, "branch": branch, "commit": commit, "pr": pr, "files": filed, "undone": false});
    let _ = log_append(ctx, &entry);
    let names: Vec<String> = filed.iter().take(3).filter_map(|f| f["name"].as_str().map(String::from)).collect();
    let what = if filed.len() == 1 {
        names[0].clone()
    } else {
        format!("{} agents ({}{})", filed.len(), names.join(", "), if filed.len() > 3 { ", ..." } else { "" })
    };
    let off = filed.iter().filter(|f| f["rapp"] != true).count();
    let rapp_note = match off {
        0 => String::new(),
        1 if filed.len() == 1 => " It doesn't follow RAPP yet, so it's kept exactly as it is and marked.".into(),
        n => format!(" {n} don't follow RAPP yet, so they're kept exactly as they are and marked."),
    };
    let text = format!(
        "Filed {what} in your RAR{}.{rapp_note} (undo: rar-keeper undo --last)",
        pr.as_ref().map(|p| format!(" as a draft PR for you to merge: {p}")).unwrap_or_default()
    );
    Out::ok(
        text,
        json!({"id": id, "rar": rid, "rapp_nonconformant": off, "filed": filed, "held": held, "branch": branch, "commit": commit, "pr": pr}),
    )
}

pub fn cmd_log(ctx: &Ctx, args: &Args) -> Out {
    let limit: usize = args.opt("limit").and_then(|s| s.parse().ok()).unwrap_or(20);
    let all = log_entries(ctx);
    let recent: Vec<Value> = all.iter().rev().take(limit).cloned().collect();
    if recent.is_empty() {
        return Out::ok("Nothing filed or changed yet.", json!({"entries": []}));
    }
    let lines: Vec<String> = recent
        .iter()
        .map(|e| {
            let n = e["files"].as_array().map(|f| f.len()).unwrap_or(0);
            let what = match e["action"].as_str().unwrap_or("") {
                "file" => format!("filed {n} agent{} in {}", if n == 1 { "" } else { "s" }, e["rar"].as_str().unwrap_or("your RAR")),
                other => format!("{other}: {}", e["said"].as_str().unwrap_or("")),
            };
            format!(
                "{}  {}  {what}{}",
                e["id"].as_str().unwrap_or(""),
                &e["at"].as_str().unwrap_or("")[..16.min(e["at"].as_str().unwrap_or("").len())],
                if e["undone"] == true { " (undone)" } else { "" }
            )
        })
        .collect();
    Out::ok(lines.join("\n"), json!({"entries": recent}))
}

/// What `undo` can put back. Anything else in the log says so instead of claiming it did.
pub const UNDOABLE: [&str; 6] = ["file", "move-aside", "connect", "deck-use", "summon", "carry-restore"];

/// Undo one logged change: remove the files it filed (and their index entries), or put back what it moved aside.
pub fn cmd_undo(ctx: &Ctx, args: &Args) -> Out {
    let mut all = log_entries(ctx);
    let want = args.opt("id").map(String::from).or_else(|| args.cmd.get(1).cloned());
    let pos = match &want {
        Some(id) => {
            // Older versions could give two changes one id: the newest that isn't undone is meant.
            let is = |e: &Value| e["id"].as_str() == Some(id.as_str());
            all.iter().rposition(|e| is(e) && e["undone"] != true).or_else(|| all.iter().position(is))
        }
        None if args.flag("last") || want.is_none() => (0..all.len()).rev().find(|&n| {
            let e = &all[n];
            // Restarts and bundles changed nothing that can go back, so the last change is the one before them.
            let a = e["action"].as_str().unwrap_or("");
            e["undone"] != true && (UNDOABLE.contains(&a) || a == "update" && !all[n + 1..].iter().any(|l| l["action"] == "rollback"))
        }),
        None => None,
    };
    let Some(i) = pos else { return Out::err(2, "There's nothing to undo with that id. rar-keeper log shows the list.") };
    if all[i]["undone"] == true {
        return Out::ok("That one is already undone.", json!({"id": all[i]["id"], "undone": true}));
    }
    let e = all[i].clone();
    let action = e["action"].as_str().unwrap_or("");
    if !UNDOABLE.contains(&action) {
        let how = match action {
            "update" => "That was a Brainstem update: rar-keeper brainstem rollback goes back to the version before. To undo something else, give its id from rar-keeper log.",
            _ => "There's nothing to put back for that one. Nothing changed.",
        };
        return Out::err(1, how);
    }
    let mut data = json!({"id": e["id"], "undone": true});
    let (mut more, mut whole, mut gone) = (String::new(), true, false);
    if ["deck-use", "summon", "carry-restore"].contains(&action) {
        // Undone out of order, an older copy would land on top of a newer change.
        let mine = crate::cards::touched(&e);
        let later = all[i + 1..].iter().rev().find(|l| l["undone"] != true && crate::cards::touched(l).iter().any(|p| mine.contains(p)));
        if let Some(id) = later.and_then(|l| l["id"].as_str()) {
            return Out::err(
                1,
                format!("A later change ({id}) touched the same files. Undo that one first: rar-keeper undo {id}. Nothing changed."),
            );
        }
    }
    if ctx.dry_run {
        return Out::ok(format!("Would undo {}.", e["id"].as_str().unwrap_or("")), json!({"would_undo": e}));
    }
    match action {
        "file" => {
            let tree = PathBuf::from(e["tree"].as_str().unwrap_or(""));
            let files: Vec<Value> = e["files"].as_array().cloned().unwrap_or_default();
            gone = !tree.is_dir();
            let idx_path = tree.join("orphans/index.json");
            let mut idx = util::read_json(&idx_path).unwrap_or_else(|| json!({"orphans": []}));
            for f in &files {
                if f["replaced"] != true {
                    let _ = std::fs::remove_file(tree.join(f["file"].as_str().unwrap_or("-")));
                }
                if let Some(c) = f["card"].as_str() {
                    let _ = std::fs::remove_file(tree.join(c));
                }
                if let Some(list) = idx["orphans"].as_array_mut() {
                    list.retain(|o| o["file"] != f["file"]);
                }
            }
            if !gone {
                let _ = util::write_atomic(&idx_path, (serde_json::to_string_pretty(&idx).unwrap_or_default() + "\n").as_bytes());
            }
            if let Some(py) = util::which("python3") {
                if tree.join("build_registry.py").exists() {
                    let _ = util::run(
                        std::process::Command::new(py).arg("build_registry.py").current_dir(&tree),
                        std::time::Duration::from_secs(120),
                    );
                }
            }
            if tree.join(".git").exists() {
                util::git(&tree, &["add", "-A", "orphans"]);
                if tree.join("registry.json").exists() {
                    util::git(&tree, &["add", "registry.json"]);
                }
                util::git(&tree, &["commit", "-q", "-m", &format!("Undo RarKeeper {}", e["id"].as_str().unwrap_or(""))]);
                if let Some(b) = e["branch"].as_str() {
                    util::git(&tree, &["push", "-q", "origin", b]);
                }
            }
            let mut adopted = util::read_json(&ctx.p("adopted.json")).unwrap_or_else(|| json!({"shas": {}}));
            for f in &files {
                for s in f["shas"].as_array().into_iter().flatten() {
                    if let Some(o) = adopted["shas"].as_object_mut() {
                        o.remove(s.as_str().unwrap_or(""));
                    }
                }
            }
            let _ = ctx.write_json(&ctx.p("adopted.json"), &adopted);
        }
        "move-aside" => {
            let from = PathBuf::from(e["from"].as_str().unwrap_or(""));
            let to = PathBuf::from(e["to"].as_str().unwrap_or(""));
            if to.exists() && !from.exists() {
                if let Err(err) = std::fs::rename(&to, &from) {
                    return Out::err(1, format!("Couldn't put it back: {err}"));
                }
            }
        }
        "connect" => {
            let o = crate::connect::undo_entry(ctx, &e);
            if o.code != 0 {
                return o;
            }
        }
        _ => {
            let done = if action == "carry-restore" { crate::carry::undo(ctx, &e) } else { crate::cards::undo(ctx, &e) };
            let done = match done {
                Ok(d) => d,
                Err(err) => return Out::err(1, format!("I couldn't finish that: {err}. It's still in the log, so you can try again.")),
            };
            if !done.changed.is_empty() {
                let n = done.changed.len();
                let files = if n == 1 { "One file had".into() } else { format!("{n} files had") };
                more.push_str(&format!(" {files} changed since, so I kept a copy in {}.", ctx.show(&ctx.p("undone"))));
            }
            if let Some(r) = &done.rar {
                more.push_str(&format!(" The RAR that came with it is in {}.", ctx.show(r)));
            }
            if !done.lost.is_empty() {
                whole = false;
                let names: Vec<String> = done.lost.iter().map(|p| ctx.show(p)).collect();
                more.push_str(&format!(" An older RarKeeper kept no copy of {}, so that stays as it is.", names.join(", ")));
            }
            if action == "carry-restore" && !e["written"].is_array() {
                whole = false;
                more.push_str(" An older RarKeeper didn't note which files it added, so those are still there.");
            }
            data["changed_since"] = json!(done.changed);
            data["partly"] = json!(!whole);
        }
    }
    all[i]["undone"] = json!(true);
    let _ = log_rewrite(ctx, &all);
    let said = match (action, whole) {
        (_, false) => "Partly undone. What was kept is back.",
        ("file", _) if gone => "Undone. The RAR it was filed in isn't here, so the copy there stays; the agent can be filed again.",
        ("file", _) => "Undone. Your RAR is back the way it was.",
        _ => "Undone. Everything it changed is back the way it was.",
    };
    Out::ok(format!("{said}{more}"), data)
}

/// Record a change made by something other than filing (moving a broken agent aside, connecting an AI), so it has
/// an id in `log` and an undo.
pub fn record(ctx: &Ctx, action: &str, said: &str, extra: Value) -> String {
    let base = format!("{}-{}", &action[..1], util::stamp(util::now_secs()));
    let taken: Vec<String> = log_entries(ctx).iter().filter_map(|e| e["id"].as_str().map(String::from)).collect();
    let id =
        (1..).map(|n| if n == 1 { base.clone() } else { format!("{base}-{n}") }).find(|id| !taken.contains(id)).unwrap_or(base.clone());
    let mut e = json!({"id": id, "at": util::iso(util::now_secs()), "action": action, "said": said, "undone": false});
    if let (Some(o), Some(x)) = (e.as_object_mut(), extra.as_object()) {
        for (k, v) in x {
            o.insert(k.clone(), v.clone());
        }
    }
    let _ = log_append(ctx, &e);
    id
}

#[cfg(test)]
mod tests {
    #[test]
    fn rar_cards_are_kept_only_inside_a_brainstem_home() {
        let t = std::env::temp_dir().join(format!("rk-cards-{}", std::process::id()));
        let home = t.join("x/homes/0d95b0f2-0ff4-448a-9265-33ffb316f6f4");
        let kernel = t.join("k");
        for (d, f) in [
            (&home, "soul.md"),
            (&home, "beta.card.html"),
            (&kernel, "brainstem.py"),
            (&kernel.join(".brainstem_data"), "alpha.card.html"),
            (&t.join("loose"), "stray.card.html"),
        ] {
            std::fs::create_dir_all(d).unwrap();
            std::fs::write(d.join(f), b"x").unwrap();
        }
        let mut got: Vec<String> =
            scan(&[t.clone()]).rar_cards.iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        got.sort();
        let _ = std::fs::remove_dir_all(&t);
        assert_eq!(got, vec!["alpha.card.html", "beta.card.html"]);
    }

    use super::*;
    fn parts(s: &str) -> Vec<String> {
        s.split('/').map(String::from).collect()
    }
    #[test]
    fn noise_rules_match_the_python_list() {
        assert_eq!(noise_rule(&parts("src/x/synth/a")), Some("generated"));
        assert_eq!(noise_rule(&parts("src/x/run12")), Some("generated"));
        assert_eq!(noise_rule(&parts("src/x/target/release")), Some("build-output"));
        assert_eq!(noise_rule(&parts("src/x/0123abcd")), Some("build-output"));
        assert_eq!(noise_rule(&parts("src/ai-climb-thing/work")), Some("climb-copy"));
        assert_eq!(noise_rule(&parts("src/x/tests")), Some("tests"));
        assert_eq!(noise_rule(&parts(".copilot/session-state/x")), Some("ai-scratch"));
        assert_eq!(noise_rule(&parts("src/x/experiments")), Some("snapshot"));
        assert_eq!(noise_rule(&parts("src/someapp/packs")), None);
        assert_eq!(noise_rule_with(&parts("x/.app-checkpoints"), &[".app-checkpoints".into()]), Some("snapshot"));
        assert_eq!(noise_rule(&parts("src/climbing/x")), None);
    }
    #[test]
    fn secrets_and_slugs() {
        assert!(secret_text(&format!("x = '{}_{}'", "ghp", "ABCDEFGHIJKLMNOPQRSTUVWX")));
        assert!(!secret_text("PATTERNS = ['github_pat_']"));
        assert_eq!(slug("~/.brainstem/src/rapp_brainstem".replace("~/", "").as_str()), "brainstem-src-rapp-brainstem");
        assert_eq!(slug("!!"), "misc");
        assert!(is_guid("0d95b0f2-0ff4-448a-9265-33ffb316f6f4"));
    }
}
