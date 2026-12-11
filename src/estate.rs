//! Estate: everything AI on this computer, gathered under the creature. On load it looks for every other Brainstem
//! (the same look Find does), and offers, once per Brainstem, to take it in:
//! - **Use it**: that Brainstem becomes the creature's mind (`settings.json` "mind"), with its sign-in and all of its
//!   abilities. If it stops answering, the creature's own mind is used again. Undo is one press.
//! - **Copy its abilities**: its agent files are copied onto a shelf in the creature's own Brainstem, so the
//!   creature can bring them down when an ask needs them (shelves.rs). Folders a person made inside that
//!   Brainstem's agents (or its organized library, `AGENT_LIBRARY_PATH`) are read too.
//! The other Brainstem is never changed: it is only asked `/health` and its files are only read.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// One Brainstem that is not the creature's own.
#[derive(Clone, Debug, PartialEq)]
pub struct Stem { pub port: u16, pub folder: PathBuf, pub abilities: usize, pub signed_in: bool }
impl Stem {
    pub fn url(&self) -> String { format!("http://127.0.0.1:{}", self.port) }
}

/// The creature's own Brainstem folder under its home.
pub fn own_folder(home: &Path) -> PathBuf { home.join("kernel").join("src").join("rapp_brainstem") }

fn same(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) { (Ok(x), Ok(y)) => x == y, _ => a == b }
}

/// A folder this person owns. Anything on this computer can answer on a port and name a folder, so a Brainstem
/// whose folder belongs to someone else (another user on a shared computer) is never offered or used.
pub fn owned_by_me(dir: &Path) -> bool {
    #[cfg(unix)] {
        use std::os::unix::fs::MetadataExt;
        match (std::fs::metadata(dir), std::fs::metadata(crate::needs::home())) { (Ok(d), Ok(h)) => d.uid() == h.uid(), _ => false }
    }
    #[cfg(not(unix))] { dir.is_dir() }
}

/// The Brainstems in `/health` replies, one per folder, leaving out the creature's own and folders not this person's.
pub fn stems_from(replies: &[(u16, Value)], own: &Path) -> Vec<Stem> {
    let mut out: Vec<Stem> = vec![];
    for (port, h) in replies {
        let Some(dir) = h["brainstem_dir"].as_str().map(PathBuf::from) else { continue };
        if same(&dir, own) || out.iter().any(|s| same(&s.folder, &dir)) || !owned_by_me(&dir) { continue; }
        let abilities = h["agents"].as_array().map(|a| a.len()).unwrap_or(0);
        let signed_in = h["copilot"].as_str().map(|c| c == "\u{2713}" || c == "ok").unwrap_or(false);
        out.push(Stem { port: *port, folder: dir, abilities, signed_in });
    }
    out
}

/// Every other Brainstem answering on this computer now.
pub fn look(home: &Path) -> Vec<Stem> {
    let Some(plug) = crate::find::BUILT_IN.iter().filter_map(|t| crate::find::parse_plug(t).ok()).find(|p| p.name == "RAPP Brainstem") else { return vec![] };
    let ports: Vec<u16> = crate::find::find_all(&[plug]).into_iter().flat_map(|f| f.ports).collect();
    let replies: Vec<(u16, Value)> = ports.into_iter().filter_map(|p| crate::find::get_local(p, "/health", Duration::from_secs(2)).map(|h| (p, h))).collect();
    stems_from(&replies, &own_folder(home))
}

/// A `KEY=value` line in a Brainstem's `.env`, resolved against its folder.
fn env_path(folder: &Path, key: &str) -> Option<PathBuf> {
    let text = std::fs::read_to_string(folder.join(".env")).ok()?;
    let v = text.lines().find_map(|l| l.trim().strip_prefix(&format!("{key}=")).map(|v| v.trim().trim_matches('"').to_string()))?;
    if v.is_empty() { return None; }
    let p = PathBuf::from(&v);
    Some(if p.is_absolute() { p } else { folder.join(p) })
}

/// Where a Brainstem's agent files are kept: its organized library if it has one, else its agents folder.
pub fn agents_of(folder: &Path) -> PathBuf {
    env_path(folder, "AGENT_LIBRARY_PATH").filter(|p| p.is_dir())
        .or_else(|| env_path(folder, "AGENTS_PATH").filter(|p| p.is_dir()))
        .unwrap_or_else(|| folder.join("agents"))
}

/// Never copied: files every Brainstem has already, and agents that run their own Brainstem's folders (the Agent
/// Organizer rewrites its host's AGENTS_PATH and loads every subfolder, which would undo the shelves here).
const KERNEL_OWN: [&str; 4] = ["basic_agent.py", "context_memory_agent.py", "manage_memory_agent.py", "agent_organizer_agent.py"];

/// Every agent file in a Brainstem's agents (folders included), leaving out hidden, private and parked folders.
pub fn agent_files(agents: &Path) -> Vec<PathBuf> {
    let mut out = vec![];
    let mut stack = vec![agents.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let p = e.path(); let name = e.file_name().to_string_lossy().into_owned();
            if p.is_dir() {
                if !(name.starts_with('.') || name.starts_with('_') || name == "experimental" || name == "node_modules") { stack.push(p); }
            } else if name.ends_with("_agent.py") && !KERNEL_OWN.contains(&name.as_str()) { out.push(p); }
        }
    }
    out.sort();
    out
}

/// The shelf a Brainstem's abilities are copied onto.
pub fn shelf_name(folder: &Path) -> String {
    let leaf = folder.parent().and_then(|p| p.parent()).and_then(|p| p.file_name()).map(|n| n.to_string_lossy().trim_start_matches('.').to_string()).filter(|n| !n.is_empty());
    format!("From {}", leaf.unwrap_or_else(|| "another Brainstem".into()))
}

fn every_file_name(dir: &Path) -> std::collections::HashSet<String> {
    let mut names = std::collections::HashSet::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            if e.path().is_dir() { stack.push(e.path()); } else { names.insert(e.file_name().to_string_lossy().into_owned()); }
        }
    }
    names
}

fn copies_file(home: &Path) -> PathBuf { home.join("estate.json") }

/// A fingerprint of a file's bytes (FNV-1a), to tell an untouched copy from one the person changed.
fn print_of(p: &Path) -> Option<String> {
    let b = std::fs::read(p).ok()?;
    Some(format!("{:016x}", b.iter().fold(0xcbf29ce484222325u64, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3))))
}

/// Copy a Brainstem's abilities onto a shelf of the creature's own. A file whose name is already anywhere in the
/// creature's agents is left out (nothing is ever replaced). Returns (copied, left out).
pub fn copy_abilities(home: &Path, from: &Path, agents: &Path) -> (Vec<String>, Vec<String>) {
    let shelf = agents.join(shelf_name(from));
    let have = every_file_name(agents);
    let (mut copied, mut left) = (vec![], vec![]);
    for f in agent_files(&agents_of(from)) {
        let name = f.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if have.contains(&name) || copied.contains(&name) { left.push(name); continue; }
        if std::fs::create_dir_all(&shelf).is_ok() && std::fs::copy(&f, shelf.join(&name)).is_ok() { copied.push(name); }
    }
    if !copied.is_empty() {
        let mut all: Value = std::fs::read(copies_file(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
        let key = from.display().to_string();
        let mut list: Vec<Value> = all["copied"][&key].as_array().cloned().unwrap_or_default();
        list.extend(copied.iter().map(|n| json!({"name": n, "print": print_of(&shelf.join(n))})));
        all["copied"][&key] = json!(list);
        let _ = std::fs::write(copies_file(home), serde_json::to_vec_pretty(&all).unwrap_or_default());
    }
    (copied, left)
}

/// Undo a copy: take back only the copies still exactly as they were copied, wherever the shelves moved them (the
/// top of the agents folder or any shelf). Copies the person changed stay, and stay remembered. Keyed by the
/// other Brainstem's folder, so it works even when that Brainstem is not running.
pub fn uncopy(home: &Path, from: &Path, agents: &Path) -> usize {
    let mut all: Value = std::fs::read(copies_file(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
    let key = from.display().to_string();
    let places = crate::shelves::list(agents);
    let (mut n, mut kept) = (0, vec![]);
    for entry in all["copied"][&key].as_array().cloned().unwrap_or_default() {
        let (Some(name), Some(print)) = (entry["name"].as_str(), entry["print"].as_str()) else { continue };
        let at = places.iter().filter(|a| a.file == name).map(|a| match &a.shelf { Some(s) => agents.join(s).join(name), None => agents.join(name) })
            .find(|p| print_of(p).as_deref() == Some(print));
        match at { Some(p) if std::fs::remove_file(&p).is_ok() => n += 1, _ => kept.push(entry) }
    }
    if kept.is_empty() { if let Some(m) = all["copied"].as_object_mut() { m.remove(&key); } } else { all["copied"][&key] = json!(kept); }
    let _ = std::fs::write(copies_file(home), serde_json::to_vec_pretty(&all).unwrap_or_default());
    n
}

/// The chosen mind, only while the Brainstem answering on its port is the very folder the person chose. Anything
/// else that took the port (another program, another user) never receives the person's words.
pub fn chosen_checked(home: &Path) -> Option<String> {
    let url = chosen(home)?;
    let folder = crate::settings::get(home, "mind_folder").and_then(|v| v.as_str().map(PathBuf::from))?;
    let port: u16 = url.rsplit(':').next()?.parse().ok()?;
    let h = crate::find::get_local(port, "/health", Duration::from_secs(2))?;
    let dir = h["brainstem_dir"].as_str().map(PathBuf::from)?;
    (same(&dir, &folder) && owned_by_me(&dir)).then_some(url)
}

/// The mind the person chose (a Brainstem's address), if any.
pub fn chosen(home: &Path) -> Option<String> {
    crate::settings::get(home, "mind").and_then(|v| v.as_str().map(String::from)).filter(|u| u.starts_with("http://127.0.0.1:") || u.starts_with("http://localhost:"))
}

/// The words on a Brainstem's card.
pub fn card_words(s: &Stem, home_dir: &Path) -> String {
    let at = s.folder.strip_prefix(home_dir).map(|p| format!("~/{}", p.display())).unwrap_or_else(|_| s.folder.display().to_string());
    let n = if s.abilities == 1 { "1 ability".to_string() } else { format!("{} abilities", s.abilities) };
    if s.signed_in { format!("I found your Brainstem with {n} ({at}), already signed in. Should I use it as my mind, so you only talk to me?") }
    else { format!("I found your Brainstem with {n} ({at}). Should I copy its abilities to me, so you only talk to me?") }
}

fn seen_key(s: &Stem) -> String { s.folder.display().to_string() }

/// Offer each Brainstem not offered before: one card each. Returns how many cards were made.
pub fn offer(home: &Path, stems: &[Stem]) -> usize { offer_from(home, stems, false) }

/// Asks that mean "find my Brainstems", and nothing else about a Brainstem.
pub fn is_find_ask(asked: &str) -> bool {
    let l: String = asked.to_lowercase().chars().filter(|c| c.is_alphanumeric() || c.is_whitespace()).collect();
    let l = l.split_whitespace().collect::<Vec<_>>().join(" ");
    ["find my brainstem", "my other brainstem", "other brainstems", "which brainstems", "list my brainstems", "show my brainstems", "any other brainstem"].iter().any(|p| l.contains(p))
        && !["signed in", "undo", "write", "make", "agent"].iter().any(|w| l.contains(w))
}

/// The answer to "find my Brainstems": what is here, with each card offered again.
pub fn answer(home: &Path) -> String { answer_for(home, &look(home)) }
pub fn answer_for(home: &Path, stems: &[Stem]) -> String {
    let mind = chosen(home);
    if stems.is_empty() { return "I don't see another Brainstem on this computer, so I use my own.".into(); }
    offer_from(home, stems, true);
    let each: Vec<String> = stems.iter().map(|s| format!("one with {} abilities on port {}{}", s.abilities, s.port, if mind.as_deref() == Some(s.url().as_str()) { " (I use it as my mind)" } else { "" })).collect();
    format!("I found {} other Brainstem{}: {}. I put a card up for each.", stems.len(), if stems.len() == 1 { "" } else { "s" }, each.join("; "))
}

fn offer_from(home: &Path, stems: &[Stem], again: bool) -> usize {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    let seen: Vec<String> = if again { vec![] } else { crate::settings::get(home, "estate_offered").and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default() };
    let mut now_seen: Vec<String> = crate::settings::get(home, "estate_offered").and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default(); let mut made = 0;
    for s in stems.iter().filter(|s| !seen.contains(&seen_key(s))) {
        let (use_it, copy) = (NeedOption::new("Use it").action(&format!("estate:use:{}", s.port)), NeedOption::new("Copy its abilities").action(&format!("estate:copy:{}", s.port)));
        let opts = if s.signed_in { vec![use_it.rec(), copy, NeedOption::new("Not now").action("estate:no:")] } else { vec![copy.rec(), use_it, NeedOption::new("Not now").action("estate:no:")] };
        NeedsQueue::new(Some(home.join("needs"))).add(&Need::new(&format!("estate-{}-{}", s.port, (crate::jobs::now() * 1000.0) as u64), &card_words(s, &crate::needs::home()), opts).source("openrappter-estate").created(crate::jobs::now()));
        if !now_seen.contains(&seen_key(s)) { now_seen.push(seen_key(s)); } made += 1;
    }
    if made > 0 { let _ = crate::settings::set(home, "estate_offered", Some(json!(now_seen))); }
    made
}

/// On load, in the background: look, then offer. The app calls this; tests call `offer` with their own Brainstems.
pub fn offer_on_load(home: PathBuf) {
    std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(8)); offer(&home, &look(&home)); });
}

/// A press on an estate card (or `--estate use|copy|own|uncopy <port>`). None when it is not an estate action.
pub fn apply(home: &Path, action: &str) -> Option<String> {
    let mut parts = action.splitn(3, ':');
    let (Some("estate"), Some(verb), rest) = (parts.next(), parts.next(), parts.next().unwrap_or("")) else { return None };
    if verb == "no" { return Some("Okay. Say \"find my Brainstems\" any time.".into()); }
    if verb == "own" {
        let _ = crate::settings::set(home, "mind", None);
        let _ = crate::settings::set(home, "mind_folder", None);
        let _ = crate::record::log_in(home, &crate::record::Event::new("you", "estate", "Went back to my own mind"));
        return Some("I'm using my own mind again.".into());
    }
    // Undo needs no running Brainstem: it is keyed by that Brainstem's folder.
    if verb == "uncopy" {
        let folder = rest.parse::<u16>().ok().and_then(|p| look_at(home, p)).map(|s| s.folder).unwrap_or_else(|| PathBuf::from(rest));
        return Some(format!("Took back {} copied abilities. Your Brainstem was never changed.", uncopy(home, &folder, &crate::shelves::agents_dir(home))));
    }
    let port: u16 = rest.parse().ok()?;
    let Some(stem) = look_at(home, port) else { return Some("That Brainstem isn't answering right now, so I left everything as it was.".into()) };
    match verb {
        "use" => {
            if crate::settings::set(home, "mind", Some(json!(stem.url()))).and_then(|_| crate::settings::set(home, "mind_folder", Some(json!(stem.folder.display().to_string())))).is_err() { return Some("I couldn't save that choice.".into()); }
            let _ = crate::record::log_in(home, &crate::record::Event::new("you", "estate", &format!("Made the Brainstem in {} my mind", stem.folder.display())).undo("openrappter --estate own"));
            Some(format!("Done. I'm using your Brainstem now, with its {} abilities.", stem.abilities))
        }
        "copy" => {
            let (copied, left) = copy_abilities(home, &stem.folder, &crate::shelves::agents_dir(home));
            let _ = crate::record::log_in(home, &crate::record::Event::new("you", "estate", &format!("Copied {} abilities from the Brainstem in {}", copied.len(), stem.folder.display())).undo(&format!("openrappter --estate uncopy {}", stem.folder.display())));
            Some(match (copied.len(), left.len()) {
                (0, 0) => "That Brainstem has no abilities of its own to copy.".into(),
                (0, _) => "I already have all of its abilities.".into(),
                (c, 0) => format!("Copied {c} abilities. I bring each one down when you ask for it."),
                (c, l) => format!("Copied {c} abilities. {l} I already had stayed as they were."),
            })
        }
        _ => None,
    }
}

fn look_at(home: &Path, port: u16) -> Option<Stem> {
    let h = crate::find::get_local(port, "/health", Duration::from_secs(3))?;
    stems_from(&[(port, h)], &own_folder(home)).into_iter().next()
}

/// `--estate` lists the other Brainstems; `--estate use|copy|uncopy <port>` and `--estate own` do what the card does.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--estate")?;
    let (verb, port) = (args.get(i + 1).map(String::as_str), args[(i + 2).min(args.len())..].join(" "));
    let port = port.as_str();
    match verb {
        Some(v @ ("use" | "copy" | "uncopy" | "own" | "no")) => {
            match apply(home, &format!("estate:{v}:{port}")) { Some(l) => { println!("{l}"); Some(0) } None => { eprintln!("Give the port, e.g. --estate {v} 7071"); Some(2) } }
        }
        _ => {
            let all = look(home);
            if all.is_empty() { println!("No other Brainstem is answering on this computer."); }
            for s in &all { println!("port {}  {} abilities  {}  {}", s.port, s.abilities, if s.signed_in { "signed in" } else { "not signed in" }, s.folder.display()); }
            println!("My mind: {}", chosen(home).unwrap_or_else(|| "my own".into()));
            Some(0)
        }
    }
}
