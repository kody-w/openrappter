//! Ability shelves (rule 3897). The Brainstem loads only the top level of its `agents/` folder on every chat, so a
//! folder inside `agents/` is a shelf: nothing on it is loaded. OpenRappter keeps the top level to what is in use:
//! before an ask it brings the agent files that ask needs down from their shelves, and it shelves what has gone
//! unused for 30 days. The kernel is never changed.
//!
//! Safety, by construction:
//! - A file only ever moves by rename, and only to a place where nothing is (never overwrites, never deletes).
//! - Two loaded files never share an agent name (the kernel would quarantine the second).
//! - Every batch of moves is written to a journal first; `undo` puts the last batch back exactly.
//! - Folders a person made are respected: OpenRappter never renames, empties or reorders them.
//! - The kernel's own files and OpenRappter's own hands always stay loaded.
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Always loaded: the kernel's own and OpenRappter's own hands.
pub const CORE: [&str; 26] = ["find_agent.py", "keep_an_eye_agent.py", "this_computer_agent.py", "work_it_out_agent.py", "press_button_agent.py", "show_where_agent.py", "chance_agent.py", "photo_agent.py", "change_file_agent.py", "draft_mail_agent.py", "past_talks_agent.py", "make_file_agent.py", "read_file_agent.py", "file_away_agent.py", "fill_form_agent.py", "calendar_agent.py", "take_back_agent.py", "lead_agent.py", "long_job_agent.py", "web_agent.py", "basic_agent.py", "context_memory_agent.py", "manage_memory_agent.py", "shelf_agent.py", "controller_shelf_agent.py", "show_page_agent.py"];
/// How many abilities may be loaded at once, beyond the core (see `docs/shelves.md` for why this number).
pub const CAP: usize = 12;
/// Unused this many days: back on the shelf.
pub const IDLE_DAYS: u64 = 30;
/// Where OpenRappter shelves what nobody used lately (a plain name a person can read; they may rename it).
pub const RESTING: &str = "Not used lately";

/// The shelf where skills added with `--add` (or dropped in `<home>/skills/`) wait, so chat can use them too.
pub const LEARNED: &str = "Skills I learned";

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// The agent name the kernel registers for a file: `self.name = "X"`, else the first `"name": "X"` that is not a package
/// name (`@who/what`), else the file name without `_agent.py`.
pub fn agent_name(p: &Path) -> String {
    let text = std::fs::read_to_string(p).unwrap_or_default();
    // The words in quotes right after `mark` and its sign; None when something else (a variable) stands there.
    let after = |mark: &str, sign: char| text.match_indices(mark).filter_map(|(i, _)| {
        let rest = text[i + mark.len()..].trim_start().strip_prefix(sign)?.trim_start();
        let q = rest.chars().next().filter(|c| matches!(c, '"' | '\''))?;
        rest[1..].split_once(q).map(|(n, _)| n.to_string())
    }).find(|n| !n.is_empty() && !n.starts_with('@') && !n.contains('{'));   // "{Name}": a pattern to be filled in, no name
    after("self.name", '=').or_else(|| after("\"name\"", ':')).or_else(|| after("'name'", ':'))
        .unwrap_or_else(|| p.file_name().map(|f| f.to_string_lossy().trim_end_matches("_agent.py").to_string()).unwrap_or_default())
}

/// Only a shell: made once by the Brainstem's LearnNew, with a description and no working part. No chat loads it
/// (synapse/worker.py, `_only_a_shell`), so none is brought down either. The file stays where it is.
pub fn shell(p: &Path) -> bool {
    std::fs::metadata(p).is_ok_and(|m| m.len() <= 8000) && std::fs::read_to_string(p).is_ok_and(|t| t.contains("# Default implementation - customize this") && t.contains("f\"Processed by {self.name}: {query}\""))
}

/// One ability: its file, the shelf it lives on (None = loaded), and its name.
#[derive(Debug, Clone, PartialEq)]
pub struct Ability { pub file: String, pub shelf: Option<String>, pub name: String }

fn is_agent(p: &Path) -> bool { p.is_file() && p.file_name().map(|f| f.to_string_lossy().ends_with("_agent.py")).unwrap_or(false) }
fn is_shelf(p: &Path) -> bool {
    p.is_dir() && p.file_name().map(|f| { let f = f.to_string_lossy(); !f.starts_with('.') && !f.starts_with("__") }).unwrap_or(false)
}

/// Every ability in `agents/`: loaded ones at the top, shelved ones one folder down.
pub fn list(agents: &Path) -> Vec<Ability> {
    let mut out = vec![];
    for e in std::fs::read_dir(agents).into_iter().flatten().flatten() {
        let p = e.path();
        if is_agent(&p) { out.push(Ability { file: fname(&p), shelf: None, name: agent_name(&p) }); }
        else if is_shelf(&p) {
            for f in std::fs::read_dir(&p).into_iter().flatten().flatten() {
                if is_agent(&f.path()) { out.push(Ability { file: fname(&f.path()), shelf: Some(fname(&p)), name: agent_name(&f.path()) }); }
            }
        }
    }
    out.sort_by(|a, b| a.file.cmp(&b.file).then(a.shelf.cmp(&b.shelf)));
    out
}
fn fname(p: &Path) -> String { p.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default() }

/// The index OpenRappter keeps: last use and count per file name.
fn index_path(home: &Path) -> PathBuf { home.join("shelves.json") }
fn journal_path(home: &Path) -> PathBuf { home.join("shelves-undo.json") }
fn read(p: &Path) -> Value { std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({})) }
fn write(p: &Path, v: &Value) { if let Some(d) = p.parent() { let _ = std::fs::create_dir_all(d); } let _ = std::fs::write(p, v.to_string()); }

/// Note that these files were used now.
pub fn used(home: &Path, files: &[String]) {
    let mut ix = read(&index_path(home));
    for f in files {
        let e = &mut ix[f]; let n = e["uses"].as_u64().unwrap_or(0) + 1;
        *e = json!({"last": now(), "uses": n});
    }
    write(&index_path(home), &ix);
}

/// One move: a file from one folder to another inside `agents/` ("" = the top level).
#[derive(Debug, Clone)]
struct Move { file: String, from: String, to: String }

fn path_of(agents: &Path, folder: &str, file: &str) -> PathBuf { if folder.is_empty() { agents.join(file) } else { agents.join(folder).join(file) } }

/// Do a batch of moves, safely: each only when its destination is free, and never two loaded files with one name.
/// The batch done is written to the journal, so `undo` can put it back. Returns how many moved.
fn apply(home: &Path, agents: &Path, moves: Vec<Move>) -> usize {
    let mut loaded: BTreeMap<String, String> = list(agents).into_iter().filter(|a| a.shelf.is_none()).map(|a| (a.name, a.file)).collect();
    let mut done = vec![];
    for m in moves {
        let (src, dst) = (path_of(agents, &m.from, &m.file), path_of(agents, &m.to, &m.file));
        if !src.is_file() || dst.exists() { continue; }
        if m.to.is_empty() {   // loading: never a second file with a name already loaded
            let n = agent_name(&src);
            if loaded.contains_key(&n) { continue; }
            loaded.insert(n, m.file.clone());
        } else if let Some(d) = dst.parent() { if std::fs::create_dir_all(d).is_err() { continue; } }
        if std::fs::rename(&src, &dst).is_ok() {
            if m.from.is_empty() { loaded.retain(|_, f| f != &m.file); }
            done.push(json!({"file": m.file, "from": m.from, "to": m.to}));
        }
    }
    if !done.is_empty() { write(&journal_path(home), &json!({"at": now(), "moves": done})); }
    done.len()
}

/// Undo the last batch of moves exactly (in reverse). Returns how many went back.
pub fn undo(home: &Path, agents: &Path) -> usize {
    let j = read(&journal_path(home));
    let Some(moves) = j["moves"].as_array() else { return 0 };
    let mut n = 0;
    for m in moves.iter().rev() {
        let (f, from, to) = (m["file"].as_str().unwrap_or(""), m["from"].as_str().unwrap_or(""), m["to"].as_str().unwrap_or(""));
        let (src, dst) = (path_of(agents, to, f), path_of(agents, from, f));
        if src.is_file() && !dst.exists() {
            if let Some(d) = dst.parent() { let _ = std::fs::create_dir_all(d); }
            if std::fs::rename(&src, &dst).is_ok() { n += 1; }
        }
    }
    let _ = std::fs::remove_file(journal_path(home));
    n
}

/// Tidy the nest: abilities unused for 30 days (or never used and older than 30 days) go to the resting shelf; if
/// more than the cap are loaded, the least used go too. Core files and anything a person shelved stay where they are.
pub fn organize(home: &Path, agents: &Path) -> usize {
    let ix = read(&index_path(home)); let t = now();
    let mut loaded: Vec<(String, u64, u64)> = list(agents).into_iter().filter(|a| a.shelf.is_none() && !CORE.contains(&a.file.as_str())).map(|a| {
        let last = ix[&a.file]["last"].as_u64().unwrap_or_else(|| modified(&agents.join(&a.file)));
        let uses = ix[&a.file]["uses"].as_u64().unwrap_or(0);
        (a.file, last, uses)
    }).collect();
    let mut moves = vec![];
    loaded.retain(|(f, last, _)| {
        let idle = t.saturating_sub(*last) > IDLE_DAYS * 86_400;
        if idle { moves.push(Move { file: f.clone(), from: String::new(), to: RESTING.into() }); }
        !idle
    });
    if loaded.len() > CAP {
        loaded.sort_by(|a, b| b.2.cmp(&a.2).then(b.1.cmp(&a.1)));   // most used, then most recent, stay
        for (f, _, _) in loaded.drain(CAP..) { moves.push(Move { file: f, from: String::new(), to: RESTING.into() }); }
    }
    apply(home, agents, moves)
}
fn modified(p: &Path) -> u64 {
    p.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0)
}

/// The words of an ability: its file name and what its file says it does, lowercased.
fn words_of(p: &Path) -> String {
    let t = std::fs::read_to_string(p).unwrap_or_default().to_lowercase();
    let d = t.find("\"description\"").map(|i| t[i..].chars().take(400).collect::<String>()).unwrap_or_default();
    format!("{} {}", fname(p).replace('_', " "), d)
}

/// Words every question has: they say nothing about which ability is needed.
const SMALL_WORDS: [&str; 46] = ["what", "when", "where", "which", "about", "know", "this", "that", "these", "those", "with", "from", "have", "your", "yours", "mine",
    "does", "doing", "tell", "please", "could", "would", "should", "there", "their", "then", "than", "them", "they", "just", "only", "some", "into", "will", "were",
    "been", "want", "need", "make", "give", "like", "sentence", "answer", "word", "words", "here"];

/// Bring down from their shelves the abilities this ask needs (up to `room`), best match first. A word counts when
/// it has 4 or more letters and appears in the ability's name or description. Returns the files brought down.
pub fn bring_for(home: &Path, agents: &Path, ask: &str, room: usize) -> Vec<String> {
    let words: Vec<String> = ask.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() >= 4 && !SMALL_WORDS.contains(w)).map(String::from).collect();
    if words.is_empty() { return vec![]; }
    let mut scored: Vec<(usize, Ability)> = list(agents).into_iter().filter_map(|a| {
        let shelf = a.shelf.clone()?;
        if shell(&path_of(agents, &shelf, &a.file)) { return None; }
        let text = words_of(&path_of(agents, &shelf, &a.file));
        let s = words.iter().filter(|w| text.contains(w.as_str())).count();
        (s > 0).then_some((s, a))
    }).collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.file.cmp(&b.1.file)));
    let moves: Vec<Move> = scored.into_iter().take(room).map(|(_, a)| Move { from: a.shelf.unwrap_or_default(), to: String::new(), file: a.file }).collect();
    let files: Vec<String> = moves.iter().map(|m| m.file.clone()).collect();
    let n = apply(home, agents, moves);
    if n > 0 { used(home, &files); }
    files.into_iter().filter(|f| agents.join(f).is_file()).collect()
}

/// Bring this one ability down from its shelf.
pub fn take_down(home: &Path, agents: &Path, file: &str) -> bool {
    let Some(a) = list(agents).into_iter().find(|a| a.file == file) else { return false };
    let Some(shelf) = a.shelf else { return true };
    let n = apply(home, agents, vec![Move { from: shelf, to: String::new(), file: a.file }]);
    if n > 0 { used(home, &[file.to_string()]); }
    n > 0
}

/// The agents folder abilities come down into: the person's Brainstem's (brainstem.rs). `home` is kept for callers.
pub fn agents_dir(home: &Path) -> PathBuf { crate::brainstem::agents_dir_for_home(home) }

/// A fingerprint of a file's bytes (FNV-1a): tells an untouched copy from one the person changed.
fn print_of(p: &Path) -> Option<String> {
    let b = std::fs::read(p).ok()?;
    Some(format!("{:016x}", b.iter().fold(0xcbf29ce484222325u64, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3))))
}

/// The newest change under a file or folder (seconds), hidden files left out.
fn newest(p: &Path) -> u64 {
    let own = p.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    if !p.is_dir() { return own; }
    std::fs::read_dir(p).into_iter().flatten().flatten().filter(|e| !fname(&e.path()).starts_with('.')).map(|e| newest(&e.path())).fold(own, u64::max)
}

/// The agent files on the shelves that were made from a SKILL.md in the skills folder (listed by their skill).
pub fn derived(home: &Path) -> std::collections::HashSet<String> {
    read(&index_path(home))["_learned"].as_object().map(|m| m.iter().filter(|(_, r)| r["from"] == json!("skill")).map(|(k, _)| k.clone()).collect()).unwrap_or_default()
}

/// The name an agent file must have for the Brainstem to load it: `<stem>_agent.py`.
pub fn agent_file_name(p: &Path) -> String {
    let stem = fname(p); let stem = stem.trim_end_matches(".py").trim_end_matches("_agent").to_string();
    format!("{stem}_agent.py")
}

/// One rule: code lives in `agents/`, a SKILL.md in the skills folder. Before each ask (and after `--add`):
/// - an agent file still in the skills folder (added before its Brainstem was set up, or by hand) is moved onto
///   the `LEARNED` shelf, unless an ability of that name is already in `agents/` (then it stays, untouched);
/// - each SKILL.md gets exactly one agent on the shelf: a RAPP skill its checked agent (the same check jobs use,
///   `skills::read`, run again only when the skill's files changed), a plain skill a small agent that hands its
///   instructions to the mind (never one that tells a tool to take over);
/// - such a made agent follows its skill (refreshed when it changes, taken away when it goes) while it is exactly
///   as made; one the person edited is theirs, and one the person deleted is never made again.
/// What was made is kept in `shelves.json` under `_learned`. Returns the files newly put on the shelf.
pub fn stock(home: &Path, agents: &Path) -> Vec<String> {
    let skills = crate::skills::dir(home);
    crate::skills::follow(home);
    let shelf = agents.join(LEARNED);
    let mut ix = read(&index_path(home));
    let mut learned = ix["_learned"].as_object().cloned().unwrap_or_default();
    let mut checked = ix["_learned_checked"].as_object().cloned().unwrap_or_default();
    let mut put = vec![];
    let mut have: std::collections::HashSet<String> = list(agents).into_iter().map(|a| a.file).collect();
    let mut wanted: BTreeMap<String, PathBuf> = BTreeMap::new();
    let mut entries: Vec<PathBuf> = std::fs::read_dir(&skills).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| !fname(p).starts_with('.')).collect();
    entries.sort();
    for p in entries {
        match crate::skills::detect(&p) {
            Some(crate::skills::Kind::Agent) => {
                let name = agent_file_name(&p);
                if CORE.contains(&name.as_str()) { continue; }
                // A copy an earlier version put on the shelf is this agent's home now, not something made.
                if learned.get(&name).map(|r| r["from"] != json!("skill")).unwrap_or(false) { learned.remove(&name); }
                if have.contains(&name) {
                    // The very same file is already an ability: this one is only a second copy.
                    let same = list(agents).iter().filter(|a| a.file == name).any(|a| print_of(&match &a.shelf { Some(s) => agents.join(s).join(&name), None => agents.join(&name) }) == print_of(&p));
                    if same { let _ = std::fs::remove_file(&p); }
                    continue;
                }
                let to = shelf.join(&name);
                let moved = std::fs::create_dir_all(&shelf).is_ok() && !to.exists()
                    && (std::fs::rename(&p, &to).is_ok() || (std::fs::copy(&p, &to).is_ok() && std::fs::remove_file(&p).is_ok()));
                if moved { have.insert(name.clone()); put.push(name); }
            }
            Some(kind) => {
                let (key, at) = (fname(&p), newest(&p));
                let cached = checked.get(&key).filter(|c| c["at"].as_u64() == Some(at)).map(|c| c["agent"].as_str().map(PathBuf::from));
                let made = match cached {
                    Some(agent) => agent.filter(|a| a.is_file()),
                    None => {
                        let agent = if kind == crate::skills::Kind::RappSkill {
                            crate::skills::read(home, &p).filter(|a| a.usable).and_then(|a| a.agent_file)
                        } else { wrap(home, &p) };
                        checked.insert(key, json!({"at": at, "agent": agent.as_ref().map(|a| a.display().to_string())}));
                        agent
                    }
                };
                if let Some(src) = made {
                    // Two skills that would make the same file: the first keeps it, and nothing is shared.
                    let name = agent_file_name(&src);
                    if !wanted.contains_key(&name) { wanted.insert(name, src); }
                }
            }
            None => {}
        }
    }
    let at = |a: &Ability| match &a.shelf { Some(s) => agents.join(s).join(&a.file), None => agents.join(&a.file) };
    let placed: BTreeMap<String, PathBuf> = list(agents).iter().map(|a| (a.file.clone(), at(a))).collect();
    for (name, rec) in learned.clone() {
        let mut rec = rec;
        // Only what was made from a skill is ever refreshed or taken away; an earlier version's copy of an agent
        // file is that agent's home, so its record just goes.
        if rec["from"] != json!("skill") { learned.remove(&name); continue; }
        match (wanted.get(&name), placed.get(&name)) {
            (None, None) => { learned.remove(&name); continue; }
            (Some(_), None) => { rec["gone"] = json!(true); }
            (None, Some(copy)) => {
                if print_of(copy).as_deref() == rec["copy"].as_str() { let _ = std::fs::remove_file(copy); }
                learned.remove(&name); continue;
            }
            (Some(src), Some(copy)) => {
                let (sp, cp) = (print_of(src), print_of(copy));
                if sp.as_deref() != rec["src"].as_str() && cp.as_deref() == rec["copy"].as_str() && std::fs::copy(src, copy).is_ok() {
                    rec["src"] = json!(sp); rec["copy"] = json!(sp);
                }
            }
        }
        learned.insert(name, rec);
    }
    for (name, src) in &wanted {
        if learned.contains_key(name) || have.contains(name) || CORE.contains(&name.as_str()) { continue; }
        if std::fs::create_dir_all(&shelf).is_ok() && std::fs::copy(src, shelf.join(name)).is_ok() {
            let pr = print_of(src);
            learned.insert(name.clone(), json!({"src": pr, "copy": pr, "from": "skill"}));
            put.push(name.clone());
        }
    }
    ix["_learned"] = Value::Object(learned); ix["_learned_checked"] = Value::Object(checked);
    write(&index_path(home), &ix);
    put
}

/// The agent that hands a plain SKILL.md's instructions to the mind, written under the skills folder. None for a
/// skill that tells a tool to take over (those are never made into abilities).
fn wrap(home: &Path, skill: &Path) -> Option<PathBuf> {
    let md = if skill.is_dir() { skill.join("SKILL.md") } else { skill.to_path_buf() };
    let text = std::fs::read_to_string(&md).ok()?;
    if crate::shelf::takes_over(&text).is_some() { return None; }
    let (f, body) = crate::skills::frontmatter(&text);
    let slug = f.get("name").cloned().unwrap_or_else(|| fname(skill));
    let (file, code) = crate::skills::instructions_agent(&slug, f.get("description").map(String::as_str).unwrap_or(""), &body);
    let out = crate::skills::dir(home).join(".made").join(&file);
    std::fs::create_dir_all(out.parent()?).ok()?;
    if std::fs::read_to_string(&out).ok().as_deref() != Some(code.as_str()) { std::fs::write(&out, code).ok()?; }
    Some(out)
}

/// Before an ask goes to the mind: tidy the nest at most once a day, then bring down what this ask needs, within
/// the cap. Quiet and quick; any trouble leaves the folder as it was.
pub fn before_ask(home: &Path, ask: &str) -> Vec<String> {
    let agents = agents_dir(home);
    if !agents.is_dir() { return vec![]; }
    let _ = stock(home, &agents);
    let mut ix = read(&index_path(home));
    if now().saturating_sub(ix["_organized"].as_u64().unwrap_or(0)) > 86_400 {
        organize(home, &agents);
        ix = read(&index_path(home)); ix["_organized"] = json!(now()); write(&index_path(home), &ix);
    }
    let loaded = list(&agents).iter().filter(|a| a.shelf.is_none() && !CORE.contains(&a.file.as_str())).count();
    bring_for(home, &agents, ask, CAP.saturating_sub(loaded).max(2))
}

/// The plain line Find shows: "I have 43 abilities: 6 ready, 37 on the shelf."
pub fn line(agents: &Path) -> String {
    let (empty, all): (Vec<_>, Vec<_>) = list(agents).into_iter().partition(|a| shell(&match &a.shelf { Some(s) => path_of(agents, s, &a.file), None => agents.join(&a.file) }));
    let ready = all.iter().filter(|a| a.shelf.is_none()).count();
    let more = match empty.len() { 0 => String::new(), 1 => " One more is only an empty shell.".into(), n => format!(" {n} more are only empty shells.") };
    format!("I have {} abilities: {} ready, {} on the shelf.{more}", all.len(), ready, all.len() - ready)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn nest(tag: &str) -> (PathBuf, PathBuf) {
        let t = std::env::temp_dir().join(format!("shelves-{tag}-{}-{}", std::process::id(), now()));
        let _ = std::fs::remove_dir_all(&t); let a = t.join("agents"); std::fs::create_dir_all(&a).unwrap(); (t, a)
    }
    #[test]
    fn an_empty_shell_is_never_brought_down() {
        let (home, a) = nest("shell"); let on = a.join("Mine"); std::fs::create_dir_all(&on).unwrap();
        let shell_ = "class A:\n    metadata = {\"name\": \"Janitor\", \"description\": \"cleans the downloads folder\"}\n    def perform(self, query=''):\n        # Default implementation - customize this\n        return f\"Processed by {self.name}: {query}\"\n";
        std::fs::write(on.join("janitor_agent.py"), shell_).unwrap(); agent(&on, "sweeper_agent.py", "Sweeper", "sorts the downloads folder");
        assert_eq!(bring_for(&home, &a, "clean my downloads folder please", 5), ["sweeper_agent.py"]);
        assert!(on.join("janitor_agent.py").is_file()); assert_eq!(line(&a), "I have 1 abilities: 1 ready, 0 on the shelf. One more is only an empty shell.");
        let _ = std::fs::remove_dir_all(&home);
    }
    fn agent(dir: &Path, file: &str, name: &str, desc: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(file), format!("class A:\n    metadata = {{\"name\": \"{name}\", \"description\": \"{desc}\"}}\n")).unwrap();
    }
    fn fingerprint(a: &Path) -> Vec<(String, Vec<u8>)> {
        let mut v = vec![];
        for x in list(a) { let p = path_of(a, x.shelf.as_deref().unwrap_or(""), &x.file); v.push((x.file.clone(), std::fs::read(p).unwrap())); }
        v.sort(); v
    }

    #[test]
    fn a_shelved_ability_comes_down_for_an_ask_that_needs_it() {
        let (h, a) = nest("need");
        agent(&a.join("Money"), "receipts_agent.py", "Receipts", "Adds up receipts from a folder");
        agent(&a.join("Money"), "budget_agent.py", "Budget", "Plans a monthly budget");
        assert_eq!(bring_for(&h, &a, "Sum my receipts for Friday", 4), vec!["receipts_agent.py".to_string()]);
        assert!(a.join("receipts_agent.py").is_file() && !a.join("Money/receipts_agent.py").exists());
        assert_eq!(line(&a), "I have 2 abilities: 1 ready, 1 on the shelf.");
    }

    #[test]
    fn a_name_is_the_agents_own_and_never_its_packages() {
        let d = std::env::temp_dir().join(format!("or-agent-name-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        for (body, want) in [
            ("m = {\"name\": \"@openrappter/lead_agent\"}\nself.name = \"Lead\"\nx = {\"name\": self.name, \"description\": \"D\"}", "Lead"),
            ("self.name = 'ContextMemory'\nx = {\"name\": self.name, \"description\": \"D\"}", "ContextMemory"),
            ("x = {\"name\": \"Whale\"}", "Whale"), ("x = 1", "sea"),
        ] {
            let f = d.join("sea_agent.py"); std::fs::write(&f, body).unwrap();
            assert_eq!(agent_name(&f), want);
        }
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn two_loaded_files_never_share_an_agent_name() {
        let (h, a) = nest("dup");
        agent(&a, "receipts_agent.py", "Receipts", "Adds up receipts");
        agent(&a.join("Old"), "receipts2_agent.py", "Receipts", "Adds up receipts, older copy");
        assert!(bring_for(&h, &a, "add up receipts", 4).iter().all(|f| f != "receipts2_agent.py"));
        assert!(a.join("Old/receipts2_agent.py").is_file(), "the second one stays on its shelf");
    }

    #[test]
    fn nothing_is_lost_after_twenty_reorganizings_and_undo_restores_the_exact_layout() {
        let (h, a) = nest("twenty");
        for i in 0..20 { agent(&a, &format!("tool{i:02}_agent.py"), &format!("Tool{i}"), &format!("does job number {i} with files")); }
        agent(&a.join("John projects"), "site_agent.py", "Site", "Builds a web site");
        let before = fingerprint(&a);
        let layout = list(&a);
        assert!(organize(&h, &a) > 0, "over the cap: the least used go to rest");
        assert!(list(&a).iter().filter(|x| x.shelf.is_none()).count() <= CAP);
        assert_eq!(undo(&h, &a), 20 - CAP);
        assert_eq!(list(&a), layout, "undo puts back the exact layout");
        for i in 0..20 {
            organize(&h, &a);
            bring_for(&h, &a, &format!("please do job number {i} with files"), 3);
        }
        assert_eq!(fingerprint(&a), before, "same files, same bytes, after twenty reorganizings");
    }

    #[test]
    fn a_folder_a_person_made_is_left_alone_and_core_files_stay_loaded() {
        let (h, a) = nest("hand");
        agent(&a.join("John projects"), "site_agent.py", "Site", "Builds a web site");
        agent(&a, "basic_agent.py", "Basic", "the base");
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(90 * 86_400);
        agent(&a, "stale_agent.py", "Stale", "nobody uses this");
        let f = std::fs::File::options().write(true).open(a.join("stale_agent.py")).unwrap(); f.set_modified(old).unwrap(); drop(f);
        let f = std::fs::File::options().write(true).open(a.join("basic_agent.py")).unwrap(); f.set_modified(old).unwrap(); drop(f);
        organize(&h, &a);
        assert!(a.join("John projects/site_agent.py").is_file(), "the person's folder is untouched");
        assert!(a.join("basic_agent.py").is_file(), "core stays loaded");
        assert!(a.join(RESTING).join("stale_agent.py").is_file(), "unused for 30 days: shelved");
    }

    #[test]
    fn a_move_never_overwrites() {
        let (h, a) = nest("over");
        agent(&a.join("Money"), "receipts_agent.py", "Receipts", "Adds up receipts");
        std::fs::write(a.join("receipts_agent.py"), "# the person's own edit\n").unwrap();
        bring_for(&h, &a, "add up receipts", 4);
        assert_eq!(std::fs::read_to_string(a.join("receipts_agent.py")).unwrap(), "# the person's own edit\n");
        assert!(a.join("Money/receipts_agent.py").is_file());
    }
}
