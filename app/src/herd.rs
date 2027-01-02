//! The herd and the binder: one page of the window (ui/chat.html) where every raptr stands in a grid and its cards lie
//! beside it. A raptr is one mind of its own, with its own memory: a home on this computer (`mind/homes/<guid>`), or
//! another of the person's computers (hive.rs). A card is one ability; dropped on the chat, the next words use it.
//! (From Wingman's dimension tiles, `o-table/beta/ui/dimension-tiles.js`, and the Herd Pocket.)
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn root(home: &Path) -> PathBuf { home.join("mind") }
pub fn me(home: &Path) -> String { std::fs::read_to_string(root(home).join("me.guid")).unwrap_or_default().trim().to_string() }
pub fn guid(key: &str) -> Option<String> { crate::synapse::guid_home(&json!({"user_guid": key})) }
fn plain(words: &str, most: usize) -> String { words.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(most).collect() }
fn about(home: &Path, id: &str) -> Value { std::fs::read(root(home).join("homes").join(id).join("raptr.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null) }
pub fn name_of(home: &Path, id: &str) -> String {
    if id == me(home) { return crate::name::get(home).unwrap_or_else(|| "Rappter".into()); }
    about(home, id)["name"].as_str().map(|n| plain(n, 40)).filter(|n| !n.is_empty()).unwrap_or_else(|| format!("Dino {}", id.get(..4).unwrap_or("")))
}

/// Every raptr on this computer (the person's own first), and the person's other computers.
pub fn raptrs(home: &Path) -> Vec<Value> {
    let own = me(home);
    let mut here: Vec<String> = std::fs::read_dir(root(home).join("homes")).into_iter().flatten().flatten()
        .filter(|e| e.path().join("card.json").is_file()).filter_map(|e| guid(&e.file_name().to_string_lossy()))
        .filter(|g| about(home, g)["play"].is_null()).collect();   // a home at work on one long job (play.rs) is not one of the herd
    here.sort_by_key(|g| (*g != own, name_of(home, g).to_lowercase()));
    here.iter().map(|g| json!({"key": g, "name": name_of(home, g), "about": if *g == own { json!("Yours. It remembers what you tell it.") } else { json!(about(home, g)["about"].as_str().unwrap_or("Has its own memory.")) }, "kind": if *g == own { "me" } else { "here" }, "dino": about(home, g)["dino"], "own": about(home, g)["own"], "newborn": about(home, g)["newborn"]}))
        .chain(crate::hive::peers(home).into_iter().map(|p| json!({"key": p.id, "name": p.name, "about": "Another of your computers. It asks for a yes before it does a job.", "kind": "computer"}))).collect()
}

/// Where its own part of the soul begins; what stands after it is written anew when its purpose changes (purpose_agent.py).
const MARK: &str = "\n\n## Who you are in this home\n\n";
const ALONE: &str = "\nWhat you remember stays with you: the other dinos do not hear it.\n";
const NAMES: [&str; 16] = ["Pip", "Fern", "Moss", "Juno", "Pebble", "Ziggy", "Clover", "Tuck", "Nova", "Bramble", "Koda", "Olive", "Dot", "Maple", "Remy", "Sol"];

/// The dinos the window can draw (ui/chat.html, `faceOf`).
const KINDS: [&str; 6] = ["rex", "bronto", "trike", "stego", "ptero", "anky"];

fn make(home: &Path, soul: &str, card: &Value) -> Result<String, String> {
    let g = crate::one_mind::hatch(home, &format!("{MARK}{soul}{ALONE}")).map_err(|e| format!("It did not hatch: {e}."))?;
    let dir = root(home).join("homes").join(&g);
    let (file, words) = crate::mind::PURPOSE;
    std::fs::write(dir.join("agents").join(file), words).and_then(|_| crate::kept::write_private(&dir.join("raptr.json"), card.to_string().as_bytes())).map_err(|e| e.to_string())?;
    Ok(g)
}
/// A new raptr: its own memory and its own character. With words, they say what it is for. Without, it comes out of its egg
/// with a name of its own and asks its person: that question is the first thing in its talk, and the answer is its purpose.
pub fn hatch(home: &Path, name: &str, what: &str) -> Result<Value, String> {
    let (name, what) = (plain(name, 40), plain(what, 300));
    let there: Vec<String> = raptrs(home).iter().filter_map(|r| r["name"].as_str().map(str::to_lowercase)).collect();
    let free = |n: &str| !there.contains(&n.to_lowercase());
    let newborn = name.is_empty();
    let turn = crate::jobs::now() as usize;
    let name = if !newborn { name } else { (0..NAMES.len()).map(|i| NAMES[(i + turn) % NAMES.len()]).find(|n| free(n)).map_or_else(|| format!("Dino {}", there.len()), String::from) };
    if !free(&name) { return Err(format!("There is a {name} already.")); }
    // A shape that nobody here has, as long as there is one; the person's own is a T. rex.
    let has = |k: &str| raptrs(home).iter().filter(|r| r["dino"] == k || r["kind"] == "me" && k == "rex").count();
    let dino = (0..KINDS.len()).map(|i| KINDS[(i + turn) % KINDS.len()]).min_by_key(|k| has(k)).unwrap_or("rex");
    if !newborn {
        let g = make(home, &format!("Your name is {name}.{}", if what.is_empty() { String::new() } else { format!(" What you are for: {what}") }),
            &json!({"name": name, "about": if what.is_empty() { "Has its own memory.".to_string() } else { what }, "dino": dino, "own": true}))?;
        return Ok(json!({"key": g, "name": name, "dino": dino}));
    }
    let g = make(home, &format!("Your name is {name}. You just hatched and do not know yet what you are for. You have asked your person. As soon as they say it, use Purpose \
        to remember it, then say in one or two short sentences what you understood and ask the one question that helps you begin. Until you know, ask again in a friendly way."),
        &json!({"name": name, "about": "Just hatched", "dino": dino, "own": true, "newborn": true}))?;
    let hello = format!("Hi! I'm {name}. I just hatched.\n\nWhat am I here for?");
    crate::transcript::begin(&talks(home, &g), crate::chat::WINDOW, &hello);
    Ok(json!({"key": g, "name": name, "dino": dino, "newborn": true}))
}
/// The herd everybody starts with, so that a new window is not bare: a name, what it is for, and its soul's words.
const FIRST: [(&str, &str, &str, &str); 3] = [
    ("Rex", "rex", "Business", "You are the person's T. rex for business: customers, money, meetings, mail and what is due at work. Be short and get things done."),
    ("Bronto", "bronto", "Personal", "You are the person's brontosaurus for their own life: home, family, health, friends and free time. Be warm and unhurried."),
    ("Trike", "trike", "Side venture", "You are the person's triceratops for what they build on the side: ideas, plans, first customers and the next small step. Be curious and practical."),
];
/// Hatch the first herd, once for each computer, beside whoever is there already (a worker of another program, a raptr of
/// the person's own). A name that is taken stays theirs, and one that was let go does not come back by itself.
pub fn first(home: &Path) {
    let mark = root(home).join(MARKED);
    if mark.exists() || me(home).is_empty() { return; }
    let there = raptrs(home);
    for (name, dino, what, soul) in FIRST {
        if there.iter().any(|r| r["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name))) { continue; }
        if make(home, &format!("Your name is {name}. {soul}"), &json!({"name": name, "about": what, "for": soul, "dino": dino})).is_err() { return; }
    }
    let _ = std::fs::write(mark, "1");
}
/// `1`: they have hatched; `seen`: and somebody saw it.
const MARKED: &str = "base-herd";
/// The opening frame's herd. `fresh`: nobody has seen it hatch yet. `ready`: there is nothing more to wait for.
pub fn opened(home: &Path) -> Value {
    let mark = std::fs::read_to_string(root(home).join(MARKED)).unwrap_or_default();
    let herd = opening(home);
    json!({"ok": true, "fresh": mark == "1" && !herd.is_empty(), "ready": !mark.is_empty(), "herd": herd})
}
/// The three that stand in the opening frame: the ones the person hatched themselves, the last one they talked with first; then
/// business, personal and side venture.
pub fn opening(home: &Path) -> Vec<Value> {
    let mut all: Vec<Value> = raptrs(home).into_iter().filter(|r| r["kind"] == "here" && r["name"] != "Builder").collect();
    let talked = |r: &Value| std::fs::metadata(crate::transcript::file(&talks(home, r["key"].as_str().unwrap_or("")), crate::chat::WINDOW)).and_then(|m| m.modified()).ok();
    all.sort_by_cached_key(|r| match FIRST.iter().position(|f| r["dino"] == f.1 && r["name"] == f.0) { Some(n) => (1, None, n), None => (0, Some(std::cmp::Reverse(talked(r))), 0) });
    all.truncate(3);
    all
}
/// Let one go. Its folder is only put aside, with everything it remembers; `back` brings it home.
pub fn let_go(home: &Path, key: &str) -> Result<(), String> {
    let g = guid(key).filter(|g| *g != me(home)).ok_or("That one stays.")?;
    builder(home, &g, false);
    let to = root(home).join("let-go");
    std::fs::create_dir_all(&to).and_then(|_| std::fs::rename(root(home).join("homes").join(&g), to.join(&g))).map_err(|_| "It is not here.".into())
}
pub fn back(home: &Path, key: &str) -> Result<(), String> {
    let g = guid(key).ok_or("It is not here.")?;
    builder(home, &g, true);
    std::fs::rename(root(home).join("let-go").join(&g), root(home).join("homes").join(&g)).map_err(|_| "It is not here.".into())
}

/// The Builder (grow.rs) mends only while it is in the herd.
fn builder(home: &Path, g: &str, on: bool) { let b = crate::grow::Grow::new(home); if b.raptr().as_deref() == Some(g) { b.set(on); } }

/// What an ability says it does: the first words after "description" in its file.
fn does(file: &Path) -> String {
    let t = std::fs::read_to_string(file).unwrap_or_default();
    // Only words that stand right behind it: after a variable or an empty one the next pair of quotes belongs to
    // something else, and the card said "author".
    let said = t.match_indices("\"description\"").find_map(|(at, w)| {
        let rest = t[at + w.len()..].trim_start().strip_prefix(':')?.trim_start_matches(|c: char| c.is_whitespace() || c == '(');
        let q = rest.chars().next().filter(|c| matches!(c, '"' | '\''))?;
        let mut c = rest.trim_start_matches(q).chars();
        let mut out = String::new();
        while let Some(x) = c.next() { match x { x if x == q || x == '\n' => break, '\\' => { if let Some(n) = c.next() { out.push(if n == 'n' { ' ' } else { n }); } } x => out.push(x) } }
        Some(out).filter(|o| o.trim().len() > 2)
    });
    short(&plain(&said.unwrap_or_default(), 400))
}
/// What fits on a card: whole sentences, else whole words.
fn short(t: &str) -> String {
    if t.chars().count() <= 140 { return t.into(); }
    let cut: String = t.chars().take(140).collect();
    if let Some(i) = cut.rfind(". ").or_else(|| cut.strip_suffix('.').map(str::len)) { return cut[..=i].into(); }
    format!("{}...", cut.rsplit_once(' ').map_or(cut.as_str(), |(a, _)| a).trim_end_matches([',', ';', ':']))
}
/// Where one raptr's abilities lie: its own folder first, then the one all raptrs here share. The mind loads just these
/// two for a call (worker.py `_agent_files`), a raptr's own over a shared one of the same name, and nothing on a shelf.
fn places(home: &Path, id: &str) -> [PathBuf; 2] { [root(home).join("homes").join(id).join("agents"), crate::shelves::agents_dir(home)] }
/// The file of one card, also when it rests on a shelf.
pub fn place_of(home: &Path, id: &str, file: &str) -> Option<PathBuf> {
    places(home, id).iter().find_map(|d| crate::shelves::list(d).into_iter().find(|a| a.file == file).map(|a| match a.shelf { Some(s) => d.join(s).join(&a.file), None => d.join(&a.file) }))
}
/// What comes with every dino, in the words of somebody who never saw a program from inside, the most wanted first.
const SAID: [(&str, &str, &str); 29] = [
    ("find", "Find It in Your Files", "Looks for what you ask in your own files, and says what stands there. Asks you once."),
    ("this_computer", "This Computer", "How much room is left on the disk, and how the battery is."),
    ("keep_an_eye", "Keep an Eye on It", "Something I can look at, I look at again and again by myself. You hear when it is wrong."),
    ("read_file", "Read a File", "A PDF, a photo, a Word or Excel file, a mail or a recording."), ("make_file", "Make a File", "Word, Excel, PDF or slides, from what we wrote."),
    ("change_file", "Change a File", "Corrects or fills in a file of yours. You say whether it takes the place of the old one."), ("draft_mail", "Write a Mail", "You read it here and send it yourself."),
    ("fill_form", "Fill In a Form", "From what I know about you. You look at it first."), ("calendar", "Your Week", "What is on it, and dates from a letter into your calendar."),
    ("photo", "Photos", "Brighter, smaller, cut to size, or with words on them."), ("work_it_out", "Exact Figures", "Sums, averages and lists compared, counted and not guessed."),
    ("web", "Look It Up", "Reads a page, searches the web, tells the weather."), ("show_page", "Draw It", "A chart, a table or a timer, right under my words."),
    ("file_away", "Sort My Files", "Says where each one would go. Nothing moves before your yes."), ("tidy", "Tidy a Folder", "Puts loose things into dated folders, with a way back."),
    ("long_job", "Bigger Jobs", "Works on it while you do something else, or every morning."), ("past_talks", "Find in Old Chats", "What we said about it, and when."),
    ("context_memory", "What You Told Me", "Remembers it in the next talk."), ("manage_memory", "Remember This", "Keeps what you want me to know."),
    ("take_back", "Take It Back", "Shows what I did, each with a way back."), ("show_where", "Show Me Where", "Puts a mark on the button you look for. You press it."),
    ("press_button", "Press a Button", "In the window in front of you. Asks first."), ("chance", "Draw Lots", "Teams, an order, dice or a coin, by real chance."),
    ("herd", "Ask Another Dino", "With what that one knows."), ("purpose", "What I Am For", "You tell me once, and I keep to it."),
    ("lead", "My Other Computers", "Gives them a job and brings the answers back."), ("shelf", "Learn and Share", "Takes in a skill file of yours, and shares skills with your other AIs."),
    ("files", "Lists and Notes", "Lists a folder, or writes a small file."), ("controller_shelf", "Other Helpers", "Finds a helper that is already on this computer when none of the others can do the job."),
];
fn said(file: &str) -> Option<(usize, &'static str, &'static str)> { let f = file.strip_suffix("_agent.py")?; SAID.iter().position(|s| s.0 == f).map(|i| (i, SAID[i].1, SAID[i].2)) }
/// The binder of one raptr: each agent.py as a card. `own`: only this one has it. `ready`: it is loaded now. `loose`: it
/// can be taken away (this raptr's own, or learned by itself; not what the app brings, which would come back).
pub fn cards(home: &Path, id: &str) -> Vec<Value> {
    let [own, dir] = places(home, id);
    let mut seen = std::collections::HashSet::new();
    let kept = crate::abilities::Abilities::new(&root(home), vec![]);
    let mut all: Vec<Value> = [&own, &dir].into_iter().flat_map(|d| crate::shelves::list(d).into_iter().map(move |a| (d, a)))
        .filter(|(_, a)| a.file != "basic_agent.py" && seen.insert(a.file.clone()))
        .map(|(d, a)| { let f = match &a.shelf { Some(s) => d.join(s).join(&a.file), None => d.join(&a.file) };
            // Its own by name, or by the mark in it: somebody else's file of the same name keeps its own words.
            let ours = crate::shelves::CORE.contains(&a.file.as_str()) || std::fs::read_to_string(&f).is_ok_and(|t| t.contains(&format!("\"@openrappter/{}\"", a.file.trim_end_matches(".py")))); let plain = said(&a.file).filter(|_| ours && *d != own);
            json!({"file": a.file, "name": plain.map_or_else(|| spaced(&a.name), |s| s.1.into()), "about": plain.map_or_else(|| does(&f), |s| s.2.into()), "ready": a.shelf.is_none(), "shelf": a.shelf, "own": *d == own && !dir.join(&a.file).is_file(), "loose": *d == own || kept.by_itself(&a.file), "ours": crate::shelves::CORE.contains(&a.file.as_str())}) }).collect();
    all.sort_by_key(|c| (c["ready"] != true, c["own"] != true, c["file"].as_str().and_then(said).map_or(SAID.len(), |s| s.0), c["name"].as_str().unwrap_or("").to_lowercase()));
    all
}
/// "ShowPage" reads as "Show Page".
pub fn spaced(name: &str) -> String {
    let mut out = String::new();
    let mut before = ' ';
    for c in name.trim_end_matches("Agent").chars() { if c.is_uppercase() && before.is_lowercase() { out.push(' '); } out.push(if c == '_' { ' ' } else { c }); before = c; }
    if out.trim().is_empty() { name.into() } else { out.trim().into() }
}

fn here(home: &Path, key: &str) -> Result<String, String> {
    if key.is_empty() { return Ok(me(home)); }
    guid(key).filter(|g| *g == me(home) || root(home).join("homes").join(g).is_dir()).ok_or_else(|| "That dino is not here any more.".into())
}
/// Give a card of one raptr to another, for good: a copy in its own folder, loaded from the next call on.
pub fn give(home: &Path, from: &str, file: &str, to: &str) -> Result<String, String> {
    let (from, to) = (here(home, from)?, here(home, to)?);
    let name = name_of(home, &to);
    let card = cards(home, &from).into_iter().find(|c| c["file"] == file).ok_or("That card is not in the binder any more.")?;
    let what = card["name"].as_str().unwrap_or("it").to_string();
    let src = place_of(home, &from, file).ok_or("That card is not in the binder any more.")?;
    // Two loaded files with one name: the mind would leave one of them out.
    let called = crate::shelves::agent_name(&src);
    if places(home, &to).iter().flat_map(|d| crate::shelves::list(d)).any(|a| a.shelf.is_none() && (a.file == file || a.name == called)) { return Err(format!("{name} has {what} already.")); }
    let dir = places(home, &to)[0].clone();
    let new = dir.join(format!(".{file}.new"));
    std::fs::create_dir_all(&dir).and_then(|_| std::fs::copy(&src, &new)).and_then(|_| std::fs::rename(&new, dir.join(file))).map_err(|e| format!("I couldn't give it: {e}."))?;
    Ok(format!("{name} has {what} now."))
}
/// Take a card away from a raptr. What it learned for everybody goes from everybody; what the app brings stays.
fn forget(home: &Path, key: &str, file: &str) -> Value {
    let r = here(home, key).and_then(|id| {
        let card = cards(home, &id).into_iter().find(|c| c["file"] == file).ok_or("That card is not in the binder any more.")?;
        if card["loose"] != true { return Err("That one belongs to the app, so it stays.".to_string()); }
        let p = place_of(home, &id, file).ok_or("That card is not in the binder any more.")?;
        let back = crate::abilities::Abilities::new(&root(home), vec![]).put_away(&p)?;
        Ok(json!({"ok": true, "back": back, "sentence": format!("{} forgot {}. It is kept aside, not deleted.", if card["own"] == true { name_of(home, &id) } else { "Every dino here".into() }, card["name"].as_str().unwrap_or("it"))}))
    });
    r.unwrap_or_else(|e| json!({"ok": false, "sentence": e}))
}

/// Take a card in hand: it comes down from its shelf, and the mind is told to use it for these words.
fn in_hand(home: &Path, id: &str, file: &str) -> Option<String> {
    let card = cards(home, id).into_iter().find(|c| c["file"] == file)?;
    if card["ready"] != true { crate::shelves::take_down(home, &places(home, id)[usize::from(card["own"] != true)], file); }
    Some(format!("The person put the card \"{}\" on the table for this: use that ability (from {file}) to answer, unless it cannot help.", card["name"].as_str()?))
}

/// The person's words, for one raptr, maybe with a card. `files`: what the person hands over with them (given.rs); only the
/// window says which, for these words may also come from another raptr (`ask_cli`), and what an AI names opens nothing.
pub fn ask(home: &Path, key: &str, words: &str, card: Option<&str>, heard: Option<&str>, files: &[String]) -> Value {
    let words = words.trim();
    let sorry = |s: &str| json!({"ok": false, "sentence": s});
    if words.is_empty() { return sorry("Say what it should do."); }
    if crate::hive::is_id(key) {
        let Some(p) = crate::hive::peers(home).into_iter().find(|p| p.id == key) else { return sorry("That computer is not with you any more.") };
        // The card is in the binder of this computer; the other one has its own.
        if card.is_some() { return sorry(&format!("{} can't use a card from this computer's binder. Ask without it, or give the card to a dino here.", p.name)); }
        let h = match crate::hive::Hive::load(home, std::sync::Arc::new(|_: &str, _: &str| Err("not here".into()))) { Ok(h) => h, Err(e) => return sorry(&e) };
        return match h.send(&p.name, words, std::time::Duration::from_secs(600)) { Ok(a) => json!({"ok": true, "sentence": a}), Err(e) => sorry(&format!("{} did not do it: {e}.", p.name)) };
    }
    let own = me(home);
    let to = if key.is_empty() { own.clone() } else { match guid(key) { Some(g) if root(home).join("homes").join(&g).is_dir() => g, _ => return sorry("That dino is not here any more.") } };
    let note = match card { Some(f) => match in_hand(home, &to, f) { Some(n) => Some(n), None => return sorry("That card is not in the binder any more.") }, None => None };
    let note = match (note, heard.map(crate::chat::cut_off)) { (Some(n), Some(c)) => Some(format!("{n}; and {c}")), (n, c) => n.or(c) };
    let given = crate::given::hand(home, &to, files);
    let note = if given.is_empty() { note } else { Some(note.into_iter().chain([crate::given::note(&given)]).collect::<Vec<_>>().join("; and ")) };
    let mine = to == own;
    crate::chat::ask_mind_as(words, &crate::mind::own_mind_url(), home, (!mine).then_some(to.as_str()), note.as_deref())
}
/// What was said with one raptr before.
pub fn open(home: &Path, key: &str) -> Value {
    let Some(r) = raptrs(home).into_iter().find(|r| r["key"] == key) else { return json!({"ok": false, "sentence": "That dino is not here any more."}) };
    let turns: Vec<Value> = if r["kind"] == "here" { crate::transcript::shown_before(home, &talks(home, key), crate::chat::WINDOW, &guid(key).unwrap_or_default(), 20) } else { vec![] };
    let work = crate::grow::Grow::new(home);
    let turns = if work.raptr().as_deref() == Some(key) { work.told().into_iter().map(|w| json!({"role": "assistant", "content": w})).chain(turns).collect() } else { turns };
    json!({"key": key, "name": r["name"], "about": r["about"], "dino": r["dino"], "own": r["own"], "newborn": r["newborn"], "raptr": true, "provider": if r["kind"] == "computer" { "another computer" } else { "" }, "turns": turns})
}
/// Where the door keeps the talks of a home that is not the person's own (one_mind.rs).
pub fn talks(home: &Path, id: &str) -> PathBuf { root(home).join("synapse").join("talks").join(id) }

/// The raptr on this computer that goes by this name, other than the person's own: "Rex", "rex" and "Rex the Raptr" are one.
fn by_name(home: &Path, name: &str) -> Result<Value, String> {
    let (low, all) = (name.trim().to_lowercase(), raptrs(home).into_iter().filter(|r| r["kind"] == "here").collect::<Vec<_>>());
    let is = |r: &&Value, whole: bool| { let n = r["name"].as_str().unwrap_or("").to_lowercase(); if whole { n == low } else { low.split(|c: char| !c.is_alphanumeric()).any(|w| w == n) } };
    let mut found: Vec<&Value> = all.iter().filter(|r| is(r, true)).collect();
    if found.is_empty() { found = all.iter().filter(|r| is(r, false)).collect(); }
    match found[..] {
        [one] => Ok(one.clone()),
        [] => Err(format!("There is no dino called {} here. {}", plain(name, 40), if all.is_empty() { "There is no other one yet.".into() } else { format!("The others are {}.", all.iter().filter_map(|r| r["name"].as_str()).collect::<Vec<_>>().join(", ")) })),
        _ => Err(format!("There is more than one dino called {}.", plain(name, 40))),
    }
}

/// `openrappter --herd-ask <name>`, the words on standard input: for the Herd ability (agents/herd_agent.py). It is said in
/// that raptr's own talk, so it stays there and can be gone on with.
fn ask_cli(home: &Path, name: &str) -> i32 {
    let mut words = String::new();
    let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 100_000), &mut words);
    // The door of this same home, wherever it opened.
    if let Some(p) = crate::one_mind::port_of(home).filter(|p| !crate::brainstem::PERSON_PORTS.contains(p)) { crate::brainstem::mind_is_at(p); }
    let asker = crate::play::who_here(home).0;
    let files = crate::given::pass_on(home, &asker, &words);
    let words = if words.trim().is_empty() { words } else { crate::transcript::asks_for(&name_of(home, &asker), words.trim()) };
    let a = match by_name(home, name) { Ok(r) => ask(home, r["key"].as_str().unwrap_or(""), &words, None, None, &files), Err(e) => json!({"ok": false, "sentence": e}) };
    println!("{}", a["sentence"].as_str().unwrap_or(""));
    i32::from(a["ok"] != true)
}

/// `openrappter --hatch [name] [what it is for]`: without words it asks for its purpose itself.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if let Some(i) = args.iter().position(|a| a == "--herd-ask") { return Some(ask_cli(home, args.get(i + 1).map_or("", String::as_str))); }
    let i = args.iter().position(|a| a == "--hatch")?;
    let word = |n: usize| args.get(i + n).map(String::as_str).unwrap_or("");
    let r = hatch(home, word(1), word(2));
    println!("{}", match &r { Ok(v) => v.to_string(), Err(e) => e.clone() });
    Some(i32::from(r.is_err()))
}

fn known(home: &Path, m: &Value) -> Value {
    let own = me(home);
    let who = m["key"].as_str().filter(|k| !k.is_empty()).map_or(Some(own.clone()), guid);
    let Some(who) = who.filter(|w| !w.is_empty() && root(home).join("homes").join(w).is_dir()) else { return json!({"ok": true, "lines": []}) };
    let book = crate::notebook::Notebook::new(crate::notebook::of_home(&root(home).join("homes").join(&who)), (who == own).then(|| crate::factbook::FactBook::for_this_mind(home)));
    let line = m["line"].as_str().unwrap_or("");
    let done = |r: Result<(), String>| match r { Ok(()) => json!({"ok": true}), Err(_) => json!({"ok": false, "sentence": "I could not write that down."}) };
    // One memory with the gateway: its lines stand on the same page (bring.rs).
    if who == own && crate::gateway::on(home) {
        let k = line.strip_prefix(crate::bring::THERE);
        match (m["t"].as_str().unwrap_or(""), k) {
            ("known", _) => return json!({"ok": true, "lines": crate::bring::lines(home, &book).into_iter().map(|(l, w)| json!({"line": l, "words": w})).collect::<Vec<_>>()}),
            ("known-fix", Some(k)) => { let words: String = m["words"].as_str().unwrap_or("").trim().chars().take(2000).collect(); return if words.is_empty() { json!({"ok": false}) } else { done(crate::bring::fix(home, k, &words, |l| crate::one_mind::each_plain(l, &crate::brainstem::python()))) } }
            ("known-forget", Some(k)) => return match crate::bring::forget(home, k) { Ok(back) => json!({"ok": true, "back": back}), Err(e) => done(Err(e)) },
            ("known-back", Some(k)) => return done(crate::bring::put_back(home, k, &m["back"])),
            _ => {}
        }
    }
    match m["t"].as_str().unwrap_or("") {
        "known-fix" => { let words: String = m["words"].as_str().unwrap_or("").trim().chars().take(2000).collect(); if words.is_empty() { json!({"ok": false}) } else { done(book.fix(line, &words)) } }
        "known-forget" => { let was = book.whole(line); let mut r = done(book.forget(line)); if r["ok"] == true { r["back"] = was; } r }
        "known-back" => done(match line.strip_prefix("fact:") { Some(f) => book.add(f), None => book.put_back(line, m["back"].clone()) }),
        _ => json!({"ok": true, "lines": book.lines().into_iter().map(|l| json!({"line": l.id, "words": l.text})).collect::<Vec<_>>()}),
    }
}
/// The page's messages about the herd (thread_bridge.rs runs them off the main thread).
pub fn handle(home: &Path, m: &Value) -> Value {
    let key = m["key"].as_str().unwrap_or("");
    let done = |r: Result<(), String>| match r { Ok(()) => json!({"ok": true}), Err(e) => json!({"ok": false, "sentence": e}) };
    match m["t"].as_str().unwrap_or("") {
        // `cards`: the person's own, also before their raptr has its folder.
        "herd" => json!({"ok": true, "cards": cards(home, &me(home)), "raptrs": raptrs(home).into_iter().map(|mut r| {
            if r["kind"] != "computer" { r["cards"] = json!(cards(home, r["key"].as_str().unwrap_or(""))); }
            r
        }).collect::<Vec<_>>()}),
        "herd-computers" => {
            let Ok(h) = crate::hive::Hive::load(home, std::sync::Arc::new(|_: &str, _: &str| Err("not here".into()))) else { return json!({"ok": true, "computers": []}) };
            json!({"ok": true, "computers": h.members().into_iter().map(|(p, r)| json!({"key": p.id, "here": r.is_ok(), "words": match r { Ok(_) => "here".to_string(), Err(e) => e.words() }})).collect::<Vec<_>>()})
        }
        "hatch" => hatch(home, m["name"].as_str().unwrap_or(""), m["what"].as_str().unwrap_or("")).unwrap_or_else(|e| json!({"ok": false, "sentence": e})),
        "let-go" => done(let_go(home, key)),
        "come-back" => done(back(home, key)),
        "open-raptr" => open(home, key),
        "give-card" => match give(home, key, m["card"].as_str().unwrap_or(""), m["to"].as_str().unwrap_or("")) { Ok(s) => json!({"ok": true, "sentence": s}), Err(e) => json!({"ok": false, "sentence": e}) },
        "forget-card" => forget(home, key, m["card"].as_str().unwrap_or("")),
        "card-back" => done(crate::abilities::Abilities::new(&root(home), vec![]).put_back(m["back"].as_str().unwrap_or("")).map(|_| ())),
        // What this raptr knows about its person: seen, changed, forgotten (notebook.rs).
        "known" | "known-fix" | "known-forget" | "known-back" => known(home, m),
        "herd-seen" => { if root(home).join(MARKED).is_file() { let _ = std::fs::write(root(home).join(MARKED), "seen"); } json!({"ok": true}) }
        "first-herd" => opened(home),
        // It may have learned its purpose or a new name just now: the window shows that at once.
        "ask-raptr" => {
            crate::given::name_folders(home, &guid(key).unwrap_or_else(|| me(home)), m["words"].as_str().unwrap_or(""));
            let mut a = ask(home, key, m["words"].as_str().unwrap_or(""), m["card"].as_str(), m["heard"].as_str(), &[crate::chat::list(&m["files"]), crate::given::named(m["words"].as_str().unwrap_or(""))].concat());
            if let Some(r) = raptrs(home).into_iter().find(|r| r["key"] == key && r["kind"] == "here") { a["raptr"] = r; }
            a
        }
        _ => json!({"ok": false}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn home(n: &str) -> PathBuf {
        let h = std::env::temp_dir().join(format!("or-herd-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&h);
        let k = h.join("mind/kernel"); std::fs::create_dir_all(k.join("agents")).unwrap(); std::fs::create_dir_all(h.join("mind/agents/Sea")).unwrap();
        std::fs::write(k.join("soul.md"), "You are a rappter.").unwrap();
        std::fs::write(h.join("mind/agents/tide_times_agent.py"), "class TideTimesAgent(BasicAgent):\n  x = {\"name\": \"TideTimes\", \"description\": \"When the \\\"tide\\\" is in.\"}\n").unwrap();
        std::fs::write(h.join("mind/agents/Sea/whale_agent.py"), "x = {\"name\": \"Whale\", \"description\": \"Whales.\"}\n").unwrap();
        h
    }
    #[test]
    fn the_cards_that_come_with_it_have_names_people_say() {
        let h = std::env::temp_dir().join(format!("herd-said-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); let d = crate::shelves::agents_dir(&h); std::fs::create_dir_all(&d).unwrap();
        let w = |f: &str, n: &str, m: &str| std::fs::write(d.join(f), format!("{m}\nclass {n}Agent(BasicAgent):\n    def __init__(self):\n        self.name = '{n}'\n        self.metadata = {{\"name\": self.name, \"description\": \"Counts the birds. All of them.\"}}\n")).unwrap();
        w("long_job_agent.py", "LongJob", ""); w("read_file_agent.py", "ReadFile", ""); w("herd_agent.py", "Herd", "M = {\"name\": \"@openrappter/herd_agent\"}"); w("files_agent.py", "BirdFiles", ""); w("bird_count_agent.py", "BirdCount", "");
        let v = cards(&h, "x"); assert_eq!(v.iter().map(|c| c["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Read a File", "Bigger Jobs", "Ask Another Dino", "Bird Files", "Bird Count"], "{v:?}");
        assert!(v[1]["about"].as_str().unwrap().contains("while you do something else") && v[3]["about"].as_str().unwrap().contains("birds"));
        // Every one that is always loaded has such a name.
        assert!(crate::shelves::CORE.iter().filter(|f| **f != "basic_agent.py").all(|f| said(f).is_some())); let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn a_card_says_what_it_does_and_never_the_next_word_in_quotes() {
        let f = std::env::temp_dir().join(format!("orp-does-{}_agent.py", std::process::id()));
        for (file, says) in [("x = {\"description\": \"Adds up.\"}", "Adds up."), ("m = {\"description\": \"\",\n \"author\": \"kw\"}\ny = {\"description\": (\n  \"Counts the days.\"\n)}", "Counts the days."),
            ("m = {\"description\": __doc__, \"author\": \"kw\"}", ""), ("m = {'x': 1, \"description\" : 'It\\'s warm.'}", "It's warm.")] {
            std::fs::write(&f, file).unwrap(); assert_eq!(does(&f), says, "{file}");
        }
        std::fs::write(&f, "self.name = '{Name}'\n").unwrap();
        assert!(!crate::shelves::agent_name(&f).contains('{'), "a pattern to fill in is no name");
        let _ = std::fs::remove_file(&f);
    }

    #[test]
    fn a_card_never_breaks_off_in_a_word() {
        assert_eq!(short("Undo it."), "Undo it.");
        assert_eq!(short(&format!("Saves a note. You must {}", "call this ".repeat(20))), "Saves a note.");
        let s = short(&"every single word, ".repeat(12));
        assert!(s.ends_with("word...") || s.ends_with("single...") || s.ends_with("every..."), "{s}");
    }
    #[test]
    fn each_raptr_shows_only_what_it_knows() {
        let h = home("known"); let (mine, rex) = ("6faba43e-1111-4222-8333-bbbbbbbbbbbb", "6faba43e-1111-4222-8333-cccccccccccc");
        std::fs::write(root(&h).join("me.guid"), mine).unwrap();
        for (g, w) in [(mine, "The person lives in Denver."), (rex, "The person sells bikes.")] {
            let f = crate::notebook::of_home(&root(&h).join("homes").join(g)); std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, json!({"a": {"message": w}}).to_string()).unwrap();
        }
        let ask = |m: Value| handle(&h, &m);
        let words = |key: &str| ask(json!({"t": "known", "key": key}))["lines"].as_array().unwrap().iter().map(|l| l["words"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!((words(""), words(rex)), (vec!["You live in Denver.".into()], vec!["You sell bikes.".to_string()]));
        assert!(words("../..").is_empty() && words("6faba43e-1111-4222-8333-dddddddddddd").is_empty());
        assert_eq!(ask(json!({"t": "known-fix", "key": rex, "line": "a", "words": " "}))["ok"], false);
        assert_eq!(ask(json!({"t": "known-fix", "key": rex, "line": "a", "words": "I sell boats."}))["ok"], true); assert_eq!(words(rex), ["I sell boats."]);
        let gone = ask(json!({"t": "known-forget", "key": rex, "line": "a"})); assert!(words(rex).is_empty()); assert_eq!(words(""), ["You live in Denver."]);
        ask(json!({"t": "known-back", "key": rex, "line": "a", "back": gone["back"]})); assert_eq!(words(rex), ["I sell boats."]);
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn a_new_window_has_its_first_herd_once() {
        let h = home("first");
        let names = |h: &Path| raptrs(h).iter().filter(|r| r["kind"] == "here").map(|r| format!("{} {} {}", r["name"].as_str().unwrap(), r["about"].as_str().unwrap(), r["dino"].as_str().unwrap_or(""))).collect::<Vec<_>>();
        first(&h);
        assert!(names(&h).is_empty(), "not before the person's own home is there");
        std::fs::write(root(&h).join("me.guid"), "6faba43e-1111-4222-8333-bbbbbbbbbbbb").unwrap();
        first(&h);
        assert_eq!(names(&h), ["Bronto Personal bronto", "Rex Business rex", "Trike Side venture trike"]);
        assert_eq!(opening(&h).iter().map(|r| r["name"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["Rex", "Bronto", "Trike"]);
        // One the person hatched stands there first, then the others.
        let z = hatch(&h, "Ziggy", "the bakery").unwrap(); assert_eq!(opening(&h).iter().map(|r| r["name"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["Ziggy", "Rex", "Bronto"]);
        let_go(&h, z["key"].as_str().unwrap()).unwrap();
        let rex = raptrs(&h).into_iter().find(|r| r["name"] == "Rex").unwrap()["key"].as_str().unwrap().to_string();
        assert!(std::fs::read_to_string(root(&h).join("homes").join(&rex).join("soul.md")).unwrap().contains("Your name is Rex."));
        let_go(&h, &rex).unwrap();
        first(&h);
        assert_eq!(names(&h).len(), 2, "one that was let go stays away");
        let _ = std::fs::remove_dir_all(&h);
        // Whoever is there already stays, and keeps its name.
        let h = home("first-own");
        std::fs::write(root(&h).join("me.guid"), "6faba43e-1111-4222-8333-bbbbbbbbbbbb").unwrap();
        hatch(&h, "Pip", "").unwrap();
        hatch(&h, "rex", "my own").unwrap();
        first(&h);
        assert_eq!((names(&h).len(), names(&h).iter().filter(|n| n.to_lowercase().starts_with("rex")).count()), (4, 1), "{:?}", names(&h));
        let _ = std::fs::remove_dir_all(&h);
    }
    /// It comes with a name, asks what it is for, and what it is told becomes its purpose, by its own agent.py.
    #[test]
    fn a_newborn_asks_and_what_it_is_told_becomes_its_purpose() {
        let h = home("born");
        std::fs::write(root(&h).join("me.guid"), "6faba43e-1111-4222-8333-bbbbbbbbbbbb").unwrap();
        let v = hatch(&h, "", "").unwrap();
        let (key, name) = (v["key"].as_str().unwrap().to_string(), v["name"].as_str().unwrap().to_string());
        let o = open(&h, &key);
        assert_eq!((o["newborn"].as_bool(), o["turns"].as_array().unwrap().len(), o["turns"][0]["role"].as_str()), (Some(true), 1, Some("assistant")));
        assert!(o["turns"][0]["content"].as_str().unwrap().ends_with("What am I here for?"));
        assert_ne!(hatch(&h, "", "").unwrap()["name"], v["name"], "no two of one name");
        let dir = root(&h).join("homes").join(&key);
        std::fs::write(dir.join("agents/basic_agent.py"), "class BasicAgent:\n    def __init__(self, name, metadata): pass\n").unwrap();
        let say = |args: &str| {
            let o = std::process::Command::new("python3").arg("-B").arg("-c").arg(format!("import purpose_agent as p; print(p.PurposeAgent().perform({args}))")).current_dir(dir.join("agents")).output().unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        };
        let soul = || std::fs::read_to_string(dir.join("soul.md")).unwrap();
        assert!(soul().contains("do not know yet"));
        say("label='Garden', purpose='Help with the garden behind the house.'");
        let r = raptrs(&h).into_iter().find(|r| r["key"] == key.as_str()).unwrap();
        assert_eq!((r["about"].as_str(), r["name"].as_str(), r["newborn"].is_null()), (Some("Garden"), Some(name.as_str()), true));
        assert!(soul().contains("Help with the garden") && !soul().contains("do not know yet") && soul().starts_with("You are a rappter."), "{}", soul());
        say("name='Willow'");
        assert!(soul().contains("Your name is Willow. What you are for: Help with the garden") && soul().matches("Who you are in this home").count() == 1, "{}", soul());
        let _ = std::fs::remove_dir_all(&h);
    }
    /// Each new one looks like nobody else, as long as the window can draw a shape that is not here yet.
    #[test]
    fn a_newborn_gets_a_shape_nobody_has() {
        let h = home("shapes");
        for (n, k, about, _) in FIRST { let g = hatch(&h, n, about).unwrap()["key"].as_str().unwrap().to_string();
            let p = h.join("mind/homes").join(&g).join("raptr.json"); let mut c = super::about(&h, &g); c["dino"] = json!(k); std::fs::write(p, c.to_string()).unwrap(); }
        let mut new: Vec<String> = (0..3).map(|_| hatch(&h, "", "").unwrap()["dino"].as_str().unwrap().to_string()).collect(); new.sort();
        assert_eq!(new, ["anky", "ptero", "stego"], "the three that nobody had");
        let page = include_str!("../ui/chat.html");
        for k in &KINDS[2..] { assert!(page.contains(&format!("<template id=\"{k}\"><svg")), "the window can draw {k}"); }
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn a_raptr_hatches_with_its_own_memory_and_can_be_let_go_and_come_back() {
        let h = home("hatch");
        let r = hatch(&h, "  Rex ", "the business").unwrap();
        let key = r["key"].as_str().unwrap();
        let d = h.join("mind/homes").join(key);
        assert!(std::fs::read_to_string(d.join("soul.md")).unwrap().contains("Your name is Rex. What you are for: the business\n") && d.join("memory").is_dir() && d.join("card.json").is_file());
        assert_eq!((raptrs(&h)[0]["name"].as_str(), raptrs(&h)[0]["about"].as_str()), (Some("Rex"), Some("the business")));
        assert!(hatch(&h, "rex", "").is_err());
        let_go(&h, key).unwrap(); assert!(raptrs(&h).is_empty());
        back(&h, key).unwrap(); assert_eq!(raptrs(&h).len(), 1);
        assert!(let_go(&h, "../../x").is_err());
        std::fs::write(h.join("mind/me.guid"), key).unwrap();
        assert!(let_go(&h, key).is_err(), "the person's own stays");
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn the_binder_shows_every_ability_and_a_card_in_hand_comes_down() {
        let h = home("cards");
        let c = cards(&h, "");
        assert_eq!(handle(&h, &json!({"t": "herd"}))["cards"].as_array().unwrap().len(), c.len(), "a new home has its cards too");
        assert_eq!(c.iter().map(|c| (c["name"].as_str().unwrap(), c["about"].as_str().unwrap(), c["ready"] == true)).collect::<Vec<_>>(), [("Tide Times", "When the \"tide\" is in.", true), ("Whale", "Whales.", false)]);
        assert!(in_hand(&h, "", "whale_agent.py").unwrap().contains("\"Whale\""));
        assert!(h.join("mind/agents/whale_agent.py").is_file());
        assert!(in_hand(&h, "", "../../secret_agent.py").is_none());
        // What one raptr alone has is shown with it, and with no other.
        let (rex, bronto) = (hatch(&h, "Rex", "").unwrap(), hatch(&h, "Bronto", "").unwrap());
        let of = |r: &Value| cards(&h, r["key"].as_str().unwrap()).iter().map(|c| (c["file"].as_str().unwrap().to_string(), c["own"] == true)).collect::<Vec<_>>();
        std::fs::create_dir_all(h.join("mind/homes").join(rex["key"].as_str().unwrap()).join("agents")).unwrap();
        std::fs::write(h.join("mind/homes").join(rex["key"].as_str().unwrap()).join("agents/invoice_agent.py"), "x = {\"name\": \"Invoice\", \"description\": \"Bills.\"}\n").unwrap();
        assert!(of(&rex).contains(&("invoice_agent.py".into(), true)) && of(&rex).contains(&("whale_agent.py".into(), false)));
        assert!(!of(&bronto).iter().any(|c| c.0 == "invoice_agent.py") && of(&bronto).contains(&("whale_agent.py".into(), false)));
        let page = handle(&h, &json!({"t": "herd"}));
        assert!(page["raptrs"].as_array().unwrap().iter().all(|r| !r["cards"].as_array().unwrap().is_empty()));
        // A card is given to another raptr for good, taken away again, and put back.
        let say = |t: &str, k: &Value, more: Value| { let mut m = json!({"t": t, "key": k["key"], "card": "invoice_agent.py"}); for (a, b) in more.as_object().unwrap() { m[a] = b.clone(); } handle(&h, &m) };
        assert_eq!(say("give-card", &rex, json!({"to": bronto["key"]}))["sentence"], "Bronto has Invoice now.");
        assert_eq!(say("give-card", &rex, json!({"to": bronto["key"]}))["sentence"], "Bronto has Invoice already.");
        assert!(of(&bronto).contains(&("invoice_agent.py".into(), true)) && of(&rex).contains(&("invoice_agent.py".into(), true)));
        let gone = say("forget-card", &bronto, json!({}));
        assert_eq!(gone["sentence"], "Bronto forgot Invoice. It is kept aside, not deleted.");
        assert!(!of(&bronto).iter().any(|c| c.0 == "invoice_agent.py") && of(&rex).contains(&("invoice_agent.py".into(), true)));
        assert_eq!(say("card-back", &bronto, json!({"back": gone["back"]}))["ok"], true);
        assert!(of(&bronto).contains(&("invoice_agent.py".into(), true)));
        for bad in ["", "../x", "1"] { assert_eq!(say("card-back", &bronto, json!({"back": bad}))["ok"], false, "{bad}"); }
        assert_eq!(say("forget-card", &rex, json!({"card": "tide_agent.py"}))["ok"], false, "what the app brings stays");
        for bad in ["../../secret_agent.py", "", "nothing_agent.py"] { assert_eq!(say("give-card", &rex, json!({"card": bad, "to": bronto["key"]}))["ok"], false, "{bad}"); }
        assert_eq!(say("give-card", &rex, json!({"to": "../.."}))["ok"], false);
        let _ = std::fs::remove_dir_all(&h);
    }
}
