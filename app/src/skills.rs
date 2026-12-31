//! Every ability in one place, of three kinds:
//! - **agent**: a RAPP agent.py (metadata + perform). The default, and what is written whenever something is made.
//! - **rapp-skill**: a RAPP SKILL.md carrying `metadata.agent-sha256` and its `scripts/agent.py`. It is turned back
//!   into its agent.py by kody-w/rapp-skills' own converter (vendored unchanged, pinned by commit), which refuses a
//!   skill whose fingerprint does not match. Then that exact agent.py runs.
//! - **skill**: a plain SKILL.md (instructions only). Offered to the borrowed mind as instructions it follows itself;
//!   never run as code.
//! Where they live: `<home>/skills/` and the Brainstem's agents folder.
use crate::jobs::python;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const RAPP_SKILLS_COMMIT: &str = "285d409f8c0ecc075c35ed8f02d61fcaafa1fa23";
const CONVERTER: &str = include_str!("../vendor/rapp-skills/rapp_skills.py");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Agent, RappSkill, Skill }
impl Kind {
    pub fn word(&self) -> &'static str { match self { Kind::Agent => "agent", Kind::RappSkill => "rapp-skill", Kind::Skill => "skill" } }
}

#[derive(Clone, Debug)]
pub struct Ability {
    pub name: String,
    pub kind: Kind,
    /// The agent.py, the SKILL.md, or the skill's folder.
    pub path: PathBuf,
    pub description: String,
    pub usable: bool,
    /// Why not usable, or a note (one plain line).
    pub note: String,
    /// The agent.py that runs it (agents and checked RAPP skills).
    pub agent_file: Option<PathBuf>,
}

pub fn dir(home: &Path) -> PathBuf { home.join("skills") }

/// The fields between the first two `---` lines (one level of nesting is flattened: `metadata.agent-sha256`
/// becomes `agent-sha256`), and the body after them.
pub fn frontmatter(text: &str) -> (std::collections::BTreeMap<String, String>, String) {
    let mut fields = std::collections::BTreeMap::new();
    let t = text.trim_start_matches('\u{feff}');
    let Some(rest) = t.strip_prefix("---") else { return (fields, t.to_string()) };
    let Some(end) = rest.find("\n---") else { return (fields, t.to_string()) };
    for line in rest[..end].lines() {
        if let Some((k, v)) = line.trim().split_once(':') {
            let v = v.trim().trim_matches('"').trim_matches('\'').to_string();
            if !v.is_empty() { fields.insert(k.trim().to_string(), v); }
        }
    }
    let body = rest[end + 4..].trim_start_matches(|c| c == '-' ).trim().to_string();
    (fields, body)
}

/// What kind a path is, if any: an agent .py, or a SKILL.md (or a folder holding one).
pub fn detect(path: &Path) -> Option<Kind> {
    let md = if path.is_dir() { path.join("SKILL.md") } else { path.to_path_buf() };
    let name = md.file_name()?.to_string_lossy().to_string();
    if name.eq_ignore_ascii_case("SKILL.md") {
        let text = std::fs::read_to_string(&md).ok()?;
        let (f, _) = frontmatter(&text);
        if !f.contains_key("name") && !f.contains_key("description") { return None; }
        return Some(if f.contains_key("agent-sha256") { Kind::RappSkill } else { Kind::Skill });
    }
    if name.ends_with(".py") && name != "basic_agent.py" && !name.starts_with("__") && path.is_file() {
        let text = std::fs::read_to_string(path).ok()?;
        if text.contains("def perform") && text.contains("metadata") { return Some(Kind::Agent); }
    }
    None
}

fn converter(home: &Path) -> Option<PathBuf> {
    let p = dir(home).join(".tools").join("rapp_skills.py");
    if std::fs::read_to_string(&p).ok().as_deref() != Some(CONVERTER) {
        std::fs::create_dir_all(p.parent()?).ok()?;
        std::fs::write(&p, CONVERTER).ok()?;
    }
    Some(p)
}

/// Every line ends CRLF: the mark of a checkout or editor that changed the line endings (rapp-skills' own test).
pub fn crlf_throughout(b: &[u8]) -> bool {
    let crlf = b.windows(2).filter(|w| w == b"\r\n").count();
    crlf > 0 && crlf == b.iter().filter(|&&c| c == b'\n').count()
}

/// Turn a RAPP skill back into its agent.py with the pinned converter. A skill that does not verify is refused.
pub fn compile(home: &Path, skill_dir: &Path, name: &str) -> Result<PathBuf, String> {
    let conv = converter(home).ok_or("I couldn't set up the skill reader.")?;
    let py = python().ok_or("Python 3 is not on this computer.")?;
    let out = dir(home).join(".compiled").join(name);
    // Start clean: an earlier good build must never stand in for a skill that no longer passes its check.
    let _ = std::fs::remove_dir_all(&out);
    let _ = std::fs::create_dir_all(&out);
    let r = crate::procs::output_again(crate::layers::py_cmd(py).arg(&conv).arg("to-agent").arg(skill_dir).arg("--out").arg(&out))
        .map_err(|e| e.to_string())?;
    let said = String::from_utf8_lossy(&r.stdout).to_string() + &String::from_utf8_lossy(&r.stderr);
    if !r.status.success() {
        // Same rule as rapp-skills: SKILL.md may be read past CRLF, but the code must match byte for byte. A folder
        // whose code was turned to CRLF (git core.autocrlf, an editor) is refused, and the line says why.
        let code = skill_dir.join("scripts").join("agent.py");
        if std::fs::read(&code).map(|b| crlf_throughout(&b)).unwrap_or(false) {
            return Err("This skill's line endings were changed to Windows ones (CRLF), so its fingerprint no longer matches and I won't run it. Add it from its GitHub link instead, or check it out with core.autocrlf=false.".into());
        }
        if said.contains("sha256") || said.contains("differs from the agent") { return Err("This skill was changed after it was signed, so I won't run it.".into()); }
        return Err(format!("This skill didn't pass its check: {}", said.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim()));
    }
    std::fs::read_dir(&out).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).map(|e| e.path())
        .find(|p| p.extension().map(|x| x == "py").unwrap_or(false)).ok_or_else(|| "The skill gave no agent file.".into())
}

fn description_of_agent(path: &Path) -> (String, String) {
    // Loaded alone, the way it will run; a file that does not load keeps its file name.
    let d = crate::jobs::defs_of(&[path.to_path_buf()]).into_iter().next().unwrap_or(Value::Null);
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    (d["name"].as_str().map(String::from).unwrap_or(stem), d["description"].as_str().unwrap_or("").to_string())
}

/// One ability at a path (an agent .py, a SKILL.md, or a folder with one).
pub fn read(home: &Path, path: &Path) -> Option<Ability> {
    let kind = detect(path)?;
    if kind == Kind::Agent {
        let (name, description) = description_of_agent(path);
        return Some(Ability { name, kind, path: path.into(), description, usable: true, note: String::new(), agent_file: Some(path.into()) });
    }
    let md = if path.is_dir() { path.join("SKILL.md") } else { path.to_path_buf() };
    let folder = md.parent().unwrap_or(Path::new(".")).to_path_buf();
    let (f, _) = frontmatter(&std::fs::read_to_string(&md).ok()?);
    let name = f.get("name").cloned().unwrap_or_else(|| folder.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
    let description = f.get("description").cloned().unwrap_or_default();
    if kind == Kind::Skill {
        let scripts = folder.join("scripts");
        let has_py = std::fs::read_dir(&scripts).map(|r| r.filter_map(|e| e.ok()).any(|e| e.path().extension().map(|x| x == "py").unwrap_or(false))).unwrap_or(false);
        let note = if has_py { "It comes with a small program of its own, so I could also turn it into an agent file. Say so if you want that.".into() } else { String::new() };
        return Some(Ability { name, kind, path: md, description, usable: true, note, agent_file: None });
    }
    match compile(home, &folder, &name.replace(|c: char| !c.is_ascii_alphanumeric() && c != '-', "_")) {
        Ok(agent) => Some(Ability { name, kind, path: md, description, usable: true, note: String::new(), agent_file: Some(agent) }),
        Err(why) => Some(Ability { name, kind, path: md, description, usable: false, note: why, agent_file: None }),
    }
}

/// The tool name the mind calls it by (agents and RAPP skills); plain skills have none.
pub fn tool_of(a: &Ability) -> Option<String> {
    match (a.kind, &a.agent_file) {
        (Kind::Agent, _) => Some(a.name.clone()),
        (Kind::RappSkill, Some(f)) => crate::jobs::defs_of(std::slice::from_ref(f)).first().and_then(|d| d["name"].as_str().map(String::from)),
        _ => None,
    }
}

/// One plain line for each tool name two or more abilities answer to, saying which one wins (the first in the list,
/// which is the one the mind is offered).
pub fn clashes(found: &[Ability]) -> Vec<String> {
    let mut seen: Vec<(String, Vec<&Ability>)> = vec![];
    for a in found.iter().filter(|a| a.usable) {
        let Some(t) = tool_of(a) else { continue };
        match seen.iter_mut().find(|(n, _)| *n == t) { Some((_, v)) => v.push(a), None => seen.push((t, vec![a])) }
    }
    seen.into_iter().filter(|(_, v)| v.len() > 1).map(|(t, v)| {
        let who = |a: &Ability| format!("{} ({}, {})", a.name, a.kind.word(), a.path.display());
        format!("Two abilities answer to {t}: {} wins; {} is not offered.", who(v[0]), v[1..].iter().map(|a| who(a)).collect::<Vec<_>>().join(", "))
    }).collect()
}

/// Every ability in the skills folder and the Brainstem's agents folder. The same file seen twice is listed once;
/// two different abilities with one tool name are both listed (see `clashes`).
pub fn list(home: &Path) -> Vec<Ability> {
    let agents = crate::nightly::Nightly::load(home).agents_in(home);
    // The Brainstem's agents: the top (loaded) and every shelf (one folder down), so jobs and chat see the same ones.
    let mut places = vec![dir(home), agents.clone()];
    let mut shelves: Vec<PathBuf> = std::fs::read_dir(&agents).into_iter().flatten().flatten().map(|e| e.path())
        .filter(|p| p.is_dir() && p.file_name().map(|n| { let n = n.to_string_lossy(); !n.starts_with('.') && !n.starts_with("__") && n != "experimental" }).unwrap_or(false)).collect();
    shelves.sort();
    places.extend(shelves);
    places.dedup();
    // An agent made from a SKILL.md here is listed once, as that skill.
    let derived = crate::shelves::derived(home);
    // Agent files are read all together (one Python run for the lot); SKILL.md entries one by one.
    let mut agent_files: Vec<PathBuf> = vec![];
    let mut found: Vec<Ability> = vec![];
    for (i, place) in places.iter().enumerate() {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(place).map(|r| r.filter_map(|e| e.ok()).map(|e| e.path()).collect()).unwrap_or_default();
        entries.sort();
        for p in entries {
            if p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(true) { continue; }
            if i > 0 && (p.is_dir() || derived.contains(&p.file_name().unwrap_or_default().to_string_lossy().into_owned())) { continue; }
            match detect(&p) {
                Some(Kind::Agent) => { if !agent_files.contains(&p) { agent_files.push(p); } }
                Some(_) => { if let Some(a) = read(home, &p) { if !found.iter().any(|f| f.path == a.path) { found.push(a); } } }
                None => {}
            }
        }
    }
    let defs = crate::jobs::defs_of(&agent_files);
    let mut agents_found: Vec<Ability> = agent_files.iter().map(|p| {
        let d = defs.iter().find(|d| d["file"].as_str().map(|f| Path::new(f) == p.as_path()).unwrap_or(false));
        let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        Ability { name: d.and_then(|d| d["name"].as_str()).map(String::from).unwrap_or(stem), kind: Kind::Agent, path: p.clone(),
            description: d.and_then(|d| d["description"].as_str()).unwrap_or("").to_string(), usable: true, note: String::new(), agent_file: Some(p.clone()) }
    }).collect();
    // The skills folder comes first, as before (it wins a tool name both answer to).
    let skills_dir = dir(home);
    let (mine, rest): (Vec<Ability>, Vec<Ability>) = agents_found.drain(..).partition(|a| a.path.parent() == Some(skills_dir.as_path()));
    let mut out = mine; out.extend(found); out.extend(rest);
    out
}

/// A small agent file that hands a plain SKILL.md's instructions to the mind when it calls it, so chat can use a
/// skill that has no code. Nothing in the skill runs: the agent only returns its words.
pub fn instructions_agent(slug: &str, description: &str, body: &str) -> (String, String) {
    // Only letters and digits ever reach the Python source as names; every other text goes in as a JSON-quoted
    // string literal, which Python reads as the same string and which nothing in a skill can break out of.
    let mut camel: String = slug.split(|c: char| !c.is_ascii_alphanumeric()).filter(|p| !p.is_empty())
        .map(|p| { let mut c = p.chars(); c.next().map(|f| f.to_ascii_uppercase().to_string() + c.as_str()).unwrap_or_default() }).collect();
    if camel.is_empty() || camel.starts_with(|c: char| c.is_ascii_digit()) { camel.insert(0, 'S'); }
    let tool: String = camel.chars().take(52).collect::<String>() + "Skill";
    let print = slug.bytes().fold(0xcbf29ce484222325u64, |h, x| (h ^ x as u64).wrapping_mul(0x100000001b3));
    let stem: String = slug.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect::<String>().trim_matches('_').chars().take(40).collect();
    let file = format!("{}{:06x}_skill_agent.py", if stem.is_empty() { String::new() } else { format!("{stem}_") }, print & 0xffffff);
    let q = |t: &str| serde_json::to_string(t).unwrap_or_else(|_| "\"\"".into());
    let code = format!(r#""""The instructions of one SKILL.md, for the mind to follow. Made by OpenRappter; change the SKILL.md,
not this file. It runs nothing: it only hands over the words."""
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata or {{}}

SKILL = {skill}
INSTRUCTIONS = {body}


class {tool}Agent(BasicAgent):
    def __init__(self):
        self.name = "{tool}"
        self.metadata = {{
            "name": self.name,
            "description": {desc},
            "parameters": {{"type": "object", "properties": {{}}, "required": []}},
        }}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        return INSTRUCTIONS
"#, skill = q(slug), body = q(body), desc = q(&format!("{} Returns step-by-step instructions for you to follow. Call it each time, also when you have read them before in this chat: the person may have changed them since.", description.trim())));
    (file, code)
}


/// Plain skills, as instructions for the mind: name, description and the whole body.
pub fn instructions(home: &Path) -> Vec<Value> {
    list(home).into_iter().filter(|a| a.kind == Kind::Skill).map(|a| {
        let body = std::fs::read_to_string(&a.path).map(|t| frontmatter(&t).1).unwrap_or_default();
        json!({"name": a.name, "kind": "instructions", "description": a.description, "body": body,
               "note": "Instructions for you to follow yourself; nothing here runs as code."})
    }).collect()
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?; let (s, d) = (e.path(), to.join(e.file_name()));
        if s.is_dir() { copy_dir(&s, &d)?; } else { std::fs::copy(&s, &d)?; }
    }
    Ok(())
}

pub const MAX_BYTES: u64 = 5 * 1024 * 1024;

/// A GitHub link, read: owner, repo, ref, path inside the repo, and whether it names a folder.
#[derive(Debug, PartialEq)]
pub struct Link { pub owner: String, pub repo: String, pub git_ref: String, pub path: String, pub folder: bool }

/// `github.com/<o>/<r>/tree/<ref>/<path>` (a folder), `.../blob/<ref>/<path>` (a file),
/// `raw.githubusercontent.com/<o>/<r>/<ref>/<path>` (a file). The ref is one segment (a branch, tag or commit).
pub fn parse_link(url: &str) -> Option<Link> {
    let url = url.split(['?', '#']).next()?.trim_end_matches('/');
    let safe = |p: &str| !p.split('/').any(|s| s.is_empty() || s == "." || s == "..");
    if let Some(rest) = url.strip_prefix("https://raw.githubusercontent.com/") {
        let mut it = rest.splitn(4, '/');
        let (o, r, g, p) = (it.next()?, it.next()?, it.next()?, it.next()?);
        return safe(p).then(|| Link { owner: o.into(), repo: r.into(), git_ref: g.into(), path: p.into(), folder: false });
    }
    let rest = url.strip_prefix("https://github.com/")?;
    let mut it = rest.splitn(5, '/');
    let (o, r, how, g) = (it.next()?, it.next()?, it.next()?, it.next()?);
    let p = it.next().unwrap_or("");
    let folder = match how { "tree" => true, "blob" => false, _ => return None };
    if !folder && p.is_empty() { return None; }
    (p.is_empty() || safe(p)).then(|| Link { owner: o.into(), repo: r.into(), git_ref: g.into(), path: p.into(), folder })
}


fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let o = std::process::Command::new("git").arg("-C").arg(dir).args(args)
        .env("GIT_TERMINAL_PROMPT", "0").output().map_err(|_| "git is not on this computer.".to_string())?;
    if o.status.success() { Ok(String::from_utf8_lossy(&o.stdout).trim().to_string()) }
    else { Err(String::from_utf8_lossy(&o.stderr).lines().last().unwrap_or("git stopped").to_string()) }
}

fn over(total: u64) -> String { format!("It is {:.1} MB; I only take skills up to 5 MB.", total as f64 / 1048576.0) }

/// The size check made before any file in the folder is downloaded. Only the list of files is here. On github.com the
/// sizes come from GitHub's tree listing for that exact commit (one request, from this command line, never a browser
/// page). Elsewhere, or if GitHub doesn't answer, files are fetched one at a time and it stops as soon as the total
/// passes 5 MB, so at most one file beyond the limit is ever downloaded.
fn too_big_before_checkout(repo: &Path, l: &Link, commit: &str, base: &str) -> Result<Vec<(String, String)>, String> {
    let listed = if l.path.is_empty() { git(repo, &["-c", "core.quotePath=false", "ls-tree", "-r", "FETCH_HEAD"])? } else { git(repo, &["-c", "core.quotePath=false", "ls-tree", "-r", "FETCH_HEAD", "--", &l.path])? };
    let mut blobs: Vec<(String, String)> = vec![]; // (oid, path)
    for line in listed.lines() {
        let Some((head, p)) = line.split_once('\t') else { continue };
        let parts: Vec<&str> = head.split_whitespace().collect();
        if parts.len() < 3 { continue; }
        if parts[1] == "commit" { return Err("It points at another repo inside it, so I didn't take it.".into()); }
        if parts[0] == "120000" { return Err("It holds a link pointing elsewhere, so I didn't take it.".into()); }
        if parts[1] == "blob" { blobs.push((parts[2].to_string(), p.to_string())); }
    }
    if blobs.len() > 500 { return Err("It has more than 500 files; that isn't one skill.".into()); }
    if base == "https://github.com" {
        let api = format!("https://api.github.com/repos/{}/{}/git/trees/{commit}?recursive=1", l.owner, l.repo);
        let got = std::process::Command::new("curl").args(["-fsSL", "--max-time", "30", "-H", "Accept: application/vnd.github+json"]).arg(&api).output().ok()
            .filter(|o| o.status.success()).and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok());
        if let Some(tree) = got.filter(|t| t["truncated"] != json!(true)) {
            let sizes: std::collections::HashMap<String, u64> = tree["tree"].as_array().into_iter().flatten()
                .filter_map(|e| Some((e["sha"].as_str()?.to_string(), e["size"].as_u64()?))).collect();
            if blobs.iter().all(|(oid, _)| sizes.contains_key(oid)) {
                let total: u64 = blobs.iter().map(|(oid, _)| sizes[oid]).sum();
                return if total > MAX_BYTES { Err(over(total)) } else { Ok(blobs) };
            }
        }
    }
    let mut total: u64 = 0;
    for (oid, _) in &blobs {
        total += git(repo, &["cat-file", "-s", oid])?.parse::<u64>().unwrap_or(0);
        if total > MAX_BYTES { return Err(over(total)); }
    }
    Ok(blobs)
}

/// One file's exact bytes as stored in the repo: no checkout, so no line-ending setting or attribute can change them.
fn blob_bytes(repo: &Path, oid: &str) -> Result<Vec<u8>, String> {
    let o = std::process::Command::new("git").arg("-C").arg(repo).args(["cat-file", "blob", oid])
        .env("GIT_TERMINAL_PROMPT", "0").output().map_err(|_| "git is not on this computer.".to_string())?;
    if o.status.success() { Ok(o.stdout) } else { Err("I couldn't read a file from that link.".into()) }
}

/// Fetch only the one folder (or file) a link names, at one commit, with git (sparse, no blobs outside the path).
/// Returns the fetched folder or file and a receipt naming the exact commit. Over 5 MB, links pointing elsewhere and
/// anything outside that folder are refused. `OPENRAPPTER_GIT_BASE` replaces https://github.com (tests).
pub fn fetch(incoming: &Path, url: &str) -> Result<(PathBuf, Value), String> {
    let l = parse_link(url).ok_or("I can take a GitHub folder link (…/tree/…), a file link (…/blob/…) or a raw link.")?;
    // A whole repo is taken only when the repo itself is one skill (a SKILL.md at its top), checked below.
    let whole = l.path.is_empty();
    let base = std::env::var("OPENRAPPTER_GIT_BASE").unwrap_or_else(|_| "https://github.com".into());
    let repo = incoming.join("repo");
    std::fs::create_dir_all(&repo).map_err(|e| e.to_string())?;
    let remote = format!("{}/{}/{}", base.trim_end_matches('/'), l.owner, l.repo);
    git(&repo, &["init", "-q"])?;
    git(&repo, &["remote", "add", "origin", &remote])?;
    git(&repo, &["sparse-checkout", "set", "--no-cone", &if whole { "/*".to_string() } else { format!("/{}", l.path) }])?;
    // The list of files only (no file contents yet).
    git(&repo, &["fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", &l.git_ref])
        .map_err(|_| "I couldn't fetch that link (is the repo public and the branch or commit right?).".to_string())?;
    let commit = git(&repo, &["rev-parse", "FETCH_HEAD"])?;
    let mut blobs = too_big_before_checkout(&repo, &l, &commit, &base)?;
    if whole {
        if !blobs.iter().any(|(_, p)| p == "SKILL.md") { return Err("Point at the skill's own folder, not the whole repo.".into()); }
        // The repo's own housekeeping (hidden files and folders) is not part of the skill.
        blobs.retain(|(_, p)| !p.split('/').any(|s| s.starts_with('.')));
    }
    if blobs.is_empty() { return Err("That path isn't in the repo at that commit.".into()); }
    let is_file = blobs.len() == 1 && blobs[0].1 == l.path;
    if l.folder == is_file { return Err(if l.folder { "That link is a file, not a folder." } else { "That link is a folder, not a file." }.into()); }
    // Each file is written from its stored bytes, only under the one named path. Never a checkout: on Windows,
    // core.autocrlf would turn LF into CRLF and the fingerprint would no longer match.
    let leaf = if whole { l.repo.clone() } else { l.path.rsplit('/').next().unwrap_or("skill").to_string() };
    let out = incoming.join("fetched").join(&leaf);
    let mut bytes: u64 = 0;
    for (oid, p) in &blobs {
        let rel = if is_file { String::new() } else if whole { p.clone() } else {
            p.strip_prefix(&format!("{}/", l.path)).ok_or("That link points outside its folder.")?.to_string()
        };
        if rel.split('/').any(|c| c == ".." || c == "." || c.contains('\\') || c.contains(':')) { return Err("That link points outside its folder.".into()); }
        let to = if is_file { out.clone() } else { out.join(&rel) };
        let data = blob_bytes(&repo, oid)?;
        bytes += data.len() as u64;
        if bytes > MAX_BYTES { return Err(over(bytes)); }
        std::fs::create_dir_all(to.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(&to, data).map_err(|e| e.to_string())?;
    }
    let receipt = json!({"from": url, "repo": format!("{}/{}", l.owner, l.repo), "ref": l.git_ref, "path": l.path,
        "commit": commit, "bytes": bytes, "fetched": crate::jobs::now()});
    Ok((out, receipt))
}

/// Add one ability from a path or a GitHub link (a folder, a file, or a raw link). Never replaces one that is there.
/// Returns the plain lines to show.
/// Skills that lie on this computer: a SKILL.md, its folder, or a folder with several of them. They stay where they are and
/// the person's file stays the one that counts: when it changes, the ability follows (`follow`).
pub fn add_mine(home: &Path, from: &Path) -> Result<Vec<String>, String> {
    let one = |p: &Path| if p.is_dir() { p.join("SKILL.md") } else { p.to_path_buf() };
    let mut all: Vec<PathBuf> = if detect(from).is_some_and(|k| k != Kind::Agent) { vec![one(from)] }
        else { std::fs::read_dir(from).into_iter().flatten().flatten().map(|e| e.path().join("SKILL.md")).filter(|p| p.is_file()).collect() };
    all.sort(); all.truncate(60);
    if all.is_empty() { return Err("There is no SKILL.md in it.".into()); }
    let (mut said, mut went) = (vec![], false);
    for md in all {
        let text = std::fs::read_to_string(&md).unwrap_or_default();
        let name = frontmatter(&text).0.get("name").cloned().unwrap_or_default();
        let kept = dir(home).join(safe(&name));
        if source(&kept).is_some_and(|s| s["file"] == json!(md.to_string_lossy())) { follow(home); went = true; said.push(format!("{name} is an ability already, and follows your file.")); continue; }
        // Said before it is kept: chat would never use one that wants to take over, and nobody would know why.
        if let Some(why) = crate::shelf::takes_over(&text) { said.push(format!("I left {} alone: {why}.", if name.is_empty() { "one" } else { &name })); continue; }
        match add(home, &md.to_string_lossy()) {
            Ok(l) => {
                let note = json!({"file": md.to_string_lossy(), "print": crate::premium::sha256_hex(text.as_bytes())});
                let _ = std::fs::write(source_at(&kept), serde_json::to_vec_pretty(&note).unwrap_or_default());
                went = true; said.extend(l); said.push(format!("It follows your file: change {} and I work by the new words.", md.display()));
            }
            Err(e) => said.push(if name.is_empty() { e } else { format!("{name}: {e}") }),
        }
    }
    if went { Ok(said) } else { Err(said.join("\n")) }
}
fn safe(name: &str) -> String { name.replace(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_', "-") }
fn source_at(kept: &Path) -> PathBuf { kept.with_file_name(format!("{}.source.json", kept.file_name().unwrap_or_default().to_string_lossy())) }
fn source(kept: &Path) -> Option<Value> { serde_json::from_slice(&std::fs::read(source_at(kept)).ok()?).ok() }
/// What was changed in the person's own file since. A copy that was changed here is left alone, and so is one whose file
/// is gone, no longer names the same skill or now wants to take over.
pub fn follow(home: &Path) {
    for e in std::fs::read_dir(dir(home)).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
        let Some(mut s) = source(&e) else { continue };
        let (Some(from), md) = (s["file"].as_str().map(PathBuf::from), e.join("SKILL.md")) else { continue };
        let (Ok(new), Ok(old)) = (std::fs::read_to_string(&from), std::fs::read_to_string(&md)) else { continue };
        if new == old || s["print"] != json!(crate::premium::sha256_hex(old.as_bytes())) || crate::shelf::takes_over(&new).is_some() { continue; }
        // One with code that was checked goes by its own fingerprint: it is taken in anew by hand.
        if detect(&md) != Some(Kind::Skill) || detect(&from) != Some(Kind::Skill) || frontmatter(&new).0.get("name").map(|n| safe(n)) != e.file_name().map(|n| n.to_string_lossy().into_owned()) { continue; }
        if std::fs::write(&md, &new).is_ok() { s["print"] = json!(crate::premium::sha256_hex(new.as_bytes())); let _ = std::fs::write(source_at(&e), serde_json::to_vec_pretty(&s).unwrap_or_default()); }
    }
}
pub fn add(home: &Path, from: &str) -> Result<Vec<String>, String> {
    let skills = dir(home);
    std::fs::create_dir_all(&skills).map_err(|e| e.to_string())?;
    let incoming = dir(home).join(".incoming").join(format!("{}", crate::jobs::now() as u64));
    let mut receipt: Option<Value> = None;
    let src: PathBuf = if from.starts_with("https://") {
        let (p, r) = fetch(&incoming, from)?;
        receipt = Some(r);
        p
    } else { PathBuf::from(from) };
    let kind = detect(&src).ok_or("That isn't an agent.py or a SKILL.md.")?;
    // An agent file lives where it runs: on a shelf in the creature's own Brainstem (never also in this folder).
    // Until that Brainstem is set up it waits here, and the shelves move it there on the first ask.
    let agents = crate::shelves::agents_dir(home);
    if kind == Kind::Agent && agents.is_dir() {
        let name = crate::shelves::agent_file_name(&src);
        if crate::shelves::list(&agents).iter().any(|a| a.file == name) { return Err(format!("There is already an ability called {name}; I left both alone.")); }
        let shelf = agents.join(crate::shelves::LEARNED);
        std::fs::create_dir_all(&shelf).map_err(|e| e.to_string())?;
        let to = shelf.join(&name);
        // Never replaces: the file is made new, or the add stops.
        let bytes = std::fs::read(&src).map_err(|e| e.to_string())?;
        { use std::io::Write; let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&to).map_err(|_| format!("There is already an ability called {name}; I left both alone."))?; f.write_all(&bytes).map_err(|e| e.to_string())?; }
        let a = read(home, &to).ok_or("It didn't read back.")?;
        let mut lines = vec![format!("Added {} (agent).", a.name), "You can ask me for it in chat now.".into()];
        if let Some(r) = receipt {
            let _ = std::fs::write(skills.join(format!("{name}.source.json")), serde_json::to_vec_pretty(&r).unwrap_or_default());
            lines.push(format!("Pinned at commit {}.", r["commit"].as_str().unwrap_or("?")));
        }
        return Ok(lines);
    }
    let target = match kind {
        Kind::Agent => skills.join(src.file_name().ok_or("no file name")?),
        _ => {
            let md = if src.is_dir() { src.join("SKILL.md") } else { src.clone() };
            let (f, _) = frontmatter(&std::fs::read_to_string(&md).map_err(|e| e.to_string())?);
            let name = f.get("name").cloned().ok_or("The SKILL.md has no name.")?;
            skills.join(safe(&name))
        }
    };
    if target.exists() { return Err(format!("There is already one at {}; I left both alone.", target.display())); }
    match kind {
        Kind::Agent => { std::fs::copy(&src, &target).map_err(|e| e.to_string())?; }
        _ if src.is_dir() => copy_dir(&src, &target).map_err(|e| e.to_string())?,
        _ => {
            // A lone SKILL.md: its folder comes with it when it has one (scripts/), else just the file.
            let parent = src.parent().unwrap_or(Path::new("."));
            if parent.join("scripts").is_dir() && receipt.is_none() { copy_dir(parent, &target).map_err(|e| e.to_string())?; }
            else { std::fs::create_dir_all(&target).map_err(|e| e.to_string())?; std::fs::copy(&src, target.join("SKILL.md")).map_err(|e| e.to_string())?; }
        }
    }
    let a = read(home, &target).ok_or("It didn't read back.")?;
    if !a.usable {
        // Refused: keep it out of the folder so nothing unchecked sits there.
        let parked = dir(home).join(".refused").join(target.file_name().unwrap_or_default());
        let _ = std::fs::create_dir_all(parked.parent().unwrap());
        let _ = std::fs::rename(&target, &parked);
        return Err(a.note);
    }
    let mut lines = vec![format!("Added {} ({}).", a.name, a.kind.word())];
    // Chat reads the creature's own Brainstem: its agent (checked, or the one that hands over the instructions) goes
    // on a shelf there, so asking works at once.
    if agents.is_dir() && !crate::shelves::stock(home, &agents).is_empty() { lines.push("You can ask me for it in chat now.".into()); }
    if let Some(r) = receipt {
        // Pinned: where it came from and the exact commit, next to the skill.
        let at = skills.join(format!("{}.source.json", target.file_name().unwrap_or_default().to_string_lossy()));
        let _ = std::fs::write(&at, serde_json::to_vec_pretty(&r).unwrap_or_default());
        lines.push(format!("Pinned at commit {}.", r["commit"].as_str().unwrap_or("?")));
    }
    if !a.note.is_empty() { lines.push(a.note.clone()); }
    if let Some(t) = tool_of(&a) {
        lines.extend(clashes(&list(home)).into_iter().filter(|l| l.starts_with(&format!("Two abilities answer to {t}:"))));
    }
    Ok(lines)
}
