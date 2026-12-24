//! The herd and the binder: one page of the window (ui/chat.html) where every raptr stands in a grid and its cards lie
//! beside it. A raptr is one mind of its own, with its own memory: a home on this computer (`mind/homes/<guid>`), or
//! another of the person's computers (hive.rs). A card is one ability; dropped on the chat, the next words use it.
//! (From Wingman's dimension tiles, `o-table/beta/ui/dimension-tiles.js`, and the Herd Pocket.)
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn root(home: &Path) -> PathBuf { home.join("mind") }
fn me(home: &Path) -> String { std::fs::read_to_string(root(home).join("me.guid")).unwrap_or_default().trim().to_string() }
fn guid(key: &str) -> Option<String> { crate::synapse::guid_home(&json!({"user_guid": key})) }
fn plain(words: &str, most: usize) -> String { words.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(most).collect() }
fn about(home: &Path, id: &str) -> Value { std::fs::read(root(home).join("homes").join(id).join("raptr.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null) }
fn name_of(home: &Path, id: &str) -> String {
    if id == me(home) { return crate::name::get(home).unwrap_or_else(|| "Rappter".into()); }
    about(home, id)["name"].as_str().map(|n| plain(n, 40)).filter(|n| !n.is_empty()).unwrap_or_else(|| format!("Raptr {}", id.get(..4).unwrap_or("")))
}

/// Every raptr on this computer (the person's own first), and the person's other computers.
pub fn raptrs(home: &Path) -> Vec<Value> {
    let own = me(home);
    let mut here: Vec<String> = std::fs::read_dir(root(home).join("homes")).into_iter().flatten().flatten()
        .filter(|e| e.path().join("card.json").is_file()).filter_map(|e| guid(&e.file_name().to_string_lossy())).collect();
    here.sort_by_key(|g| (*g != own, name_of(home, g).to_lowercase()));
    here.iter().map(|g| json!({"key": g, "name": name_of(home, g), "about": if *g == own { json!("Yours. It remembers what you tell it.") } else { json!(about(home, g)["about"].as_str().unwrap_or("Has its own memory.")) }, "kind": if *g == own { "me" } else { "here" }}))
        .chain(crate::hive::peers(home).into_iter().map(|p| json!({"key": p.id, "name": p.name, "about": "Another of your computers. It asks for a yes before it does a job.", "kind": "computer"}))).collect()
}

/// A new raptr: its own memory and its own character. The person's words say what it is for.
pub fn hatch(home: &Path, name: &str, what: &str) -> Result<Value, String> {
    let (name, what) = (plain(name, 40), plain(what, 300));
    if name.is_empty() { return Err("Give it a name.".into()); }
    if raptrs(home).iter().any(|r| r["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(&name))) { return Err(format!("There is a {name} already.")); }
    let g = crate::one_mind::hatch(home, &format!("\n\nYour name is {name}.{}\n", if what.is_empty() { String::new() } else { format!(" What you are for: {what}") })).map_err(|e| format!("It did not hatch: {e}."))?;
    let v = json!({"name": name, "about": if what.is_empty() { "Has its own memory.".to_string() } else { what }});
    crate::kept::write_private(&root(home).join("homes").join(&g).join("raptr.json"), v.to_string().as_bytes()).map_err(|e| e.to_string())?;
    Ok(json!({"key": g, "name": v["name"]}))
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
    let Some(at) = t.find("\"description\"") else { return String::new() };
    let rest = &t[at + 13..];
    let Some(q) = rest.find('"') else { return String::new() };
    let mut out = String::new();
    let mut c = rest[q + 1..].chars();
    while let Some(x) = c.next() { match x { '"' | '\n' => break, '\\' => { if let Some(n) = c.next() { out.push(if n == 'n' { ' ' } else { n }); } } x => out.push(x) } }
    short(&plain(&out, 400))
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
/// The binder of one raptr: each agent.py as a card. `own`: only this one has it. `ready`: it is loaded now.
pub fn cards(home: &Path, id: &str) -> Vec<Value> {
    let [own, dir] = places(home, id);
    let mut seen = std::collections::HashSet::new();
    let mut all: Vec<Value> = [&own, &dir].into_iter().flat_map(|d| crate::shelves::list(d).into_iter().map(move |a| (d, a)))
        .filter(|(_, a)| a.file != "basic_agent.py" && seen.insert(a.file.clone()))
        .map(|(d, a)| { let f = match &a.shelf { Some(s) => d.join(s).join(&a.file), None => d.join(&a.file) };
            json!({"file": a.file, "name": spaced(&a.name), "about": does(&f), "ready": a.shelf.is_none(), "shelf": a.shelf, "own": *d == own && !dir.join(&a.file).is_file()}) }).collect();
    all.sort_by_key(|c| (c["ready"] != true, c["own"] != true, c["name"].as_str().unwrap_or("").to_lowercase()));
    all
}
/// "ShowPage" reads as "Show Page".
fn spaced(name: &str) -> String {
    let mut out = String::new();
    let mut before = ' ';
    for c in name.trim_end_matches("Agent").chars() { if c.is_uppercase() && before.is_lowercase() { out.push(' '); } out.push(if c == '_' { ' ' } else { c }); before = c; }
    if out.trim().is_empty() { name.into() } else { out.trim().into() }
}

/// Take a card in hand: it comes down from its shelf, and the mind is told to use it for these words.
fn in_hand(home: &Path, id: &str, file: &str) -> Option<String> {
    let card = cards(home, id).into_iter().find(|c| c["file"] == file)?;
    if card["ready"] != true { crate::shelves::take_down(home, &places(home, id)[usize::from(card["own"] != true)], file); }
    Some(format!("The person put the card \"{}\" on the table for this: use that ability (from {file}) to answer, unless it cannot help.", card["name"].as_str()?))
}

/// The person's words, for one raptr, maybe with a card.
pub fn ask(home: &Path, key: &str, words: &str, card: Option<&str>) -> Value {
    let words = words.trim();
    let sorry = |s: &str| json!({"ok": false, "sentence": s});
    if words.is_empty() { return sorry("Say what it should do."); }
    if crate::hive::is_id(key) {
        let Some(p) = crate::hive::peers(home).into_iter().find(|p| p.id == key) else { return sorry("That computer is not with you any more.") };
        // The card is in the binder of this computer; the other one has its own.
        if card.is_some() { return sorry(&format!("{} can't use a card from this computer's binder. Ask without it, or give the card to a raptr here.", p.name)); }
        let h = match crate::hive::Hive::load(home, std::sync::Arc::new(|_: &str, _: &str| Err("not here".into()))) { Ok(h) => h, Err(e) => return sorry(&e) };
        return match h.send(&p.name, words, std::time::Duration::from_secs(600)) { Ok(a) => json!({"ok": true, "sentence": a}), Err(e) => sorry(&format!("{} did not do it: {e}.", p.name)) };
    }
    let own = me(home);
    let to = if key.is_empty() { own.clone() } else { match guid(key) { Some(g) if root(home).join("homes").join(&g).is_dir() => g, _ => return sorry("That raptr is not here any more.") } };
    let note = match card { Some(f) => match in_hand(home, &to, f) { Some(n) => Some(n), None => return sorry("That card is not in the binder any more.") }, None => None };
    let mine = to == own;
    crate::chat::ask_mind_as(words, &crate::mind::own_mind_url(), home, (!mine).then_some(to.as_str()), note.as_deref())
}
/// What was said with one raptr before.
pub fn open(home: &Path, key: &str) -> Value {
    let Some(r) = raptrs(home).into_iter().find(|r| r["key"] == key) else { return json!({"ok": false, "sentence": "That raptr is not here any more."}) };
    let turns: Vec<Value> = if r["kind"] == "here" { crate::transcript::said_before(&talks(home, key), crate::chat::WINDOW, 20).into_iter().map(|(role, content)| json!({"role": role, "content": content})).collect() } else { vec![] };
    let work = crate::grow::Grow::new(home);
    let turns = if work.raptr().as_deref() == Some(key) { work.told().into_iter().map(|w| json!({"role": "assistant", "content": w})).chain(turns).collect() } else { turns };
    json!({"key": key, "name": r["name"], "raptr": true, "provider": if r["kind"] == "computer" { "another computer" } else { "" }, "turns": turns})
}
/// Where the door keeps the talks of a home that is not the person's own (one_mind.rs).
pub fn talks(home: &Path, id: &str) -> PathBuf { root(home).join("synapse").join("talks").join(id) }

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
        "ask-raptr" => ask(home, key, m["words"].as_str().unwrap_or(""), m["card"].as_str()),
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
    fn a_card_never_breaks_off_in_a_word() {
        assert_eq!(short("Undo it."), "Undo it.");
        assert_eq!(short(&format!("Saves a note. You must {}", "call this ".repeat(20))), "Saves a note.");
        let s = short(&"every single word, ".repeat(12));
        assert!(s.ends_with("word...") || s.ends_with("single...") || s.ends_with("every..."), "{s}");
    }
    #[test]
    fn a_raptr_hatches_with_its_own_memory_and_can_be_let_go_and_come_back() {
        let h = home("hatch");
        let r = hatch(&h, "  Rex ", "the business").unwrap();
        let key = r["key"].as_str().unwrap();
        let d = h.join("mind/homes").join(key);
        assert!(std::fs::read_to_string(d.join("soul.md")).unwrap().ends_with("Your name is Rex. What you are for: the business\n") && d.join("memory").is_dir() && d.join("card.json").is_file());
        assert_eq!((raptrs(&h)[0]["name"].as_str(), raptrs(&h)[0]["about"].as_str()), (Some("Rex"), Some("the business")));
        assert!(hatch(&h, "rex", "").is_err() && hatch(&h, " ", "").is_err());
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
        let _ = std::fs::remove_dir_all(&h);
    }
}
