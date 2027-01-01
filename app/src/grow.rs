//! It builds itself. When an ability breaks in a chat, what broke it is written down; also when the ability caught its own
//! mistake and only answered "error". Later, when nobody has asked
//! anything for a while, OpenRappter mends it with nobody there: it makes the fault happen again in a copy, one AI
//! writes the mended file, the copy is run on the call that broke it and on calls that went well, a second AI reads the
//! change and tries to break it, and only then does the file take the old one's place. The way back is kept
//! (abilities.rs), and when the mended ability breaks again it is taken back by itself.
//! An ability that ran without breaking can still have missed what was wanted. When the person asks the same again in other
//! words, both turns are kept, and an AI judges later whether the first answer fell
//! short, and of what. Only then is it a fault.
//! The same round can be given a folder of source code with its own tests (`--grow source <folder> <test command>`):
//! there the mended copy ends as a branch in that folder, `grow/<n>`, and nothing that is checked out is touched.
//!
//! The AIs only write words. What they wrote is first read, not run: a mended ability may reach no further than the old
//! one (synapse/reach.py). Then it runs in a sandbox: an ability cannot send anything, start another program or write
//! outside a folder of its own that is gone afterwards; the tests of a source folder can start programs and talk to
//! themselves on this computer, but not to anything of OpenRappter's or to other programs. What is kept is what was read,
//! never what a run left behind. What cannot be shown to work is left, with the reason.
//! (From Many Machines' builder, `typescript/src/builder/index.ts`: a copy, the checks, a second reader who did not
//! write it, a number a day.)
use crate::one_mind::Door;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// How many times one fault is written for, how many rounds a day, and how long it must have been quiet.
const TRIES: usize = 3;
const PER_DAY: u64 = 6;
const QUIET: u64 = 600;
const MOST: usize = 40;
/// When nobody could answer, one fault waits this long; the others go on.
const LATER: f64 = 1800.0;
/// How long after the first a second question counts as the same one again, and how long the two turns are kept unjudged.
const AGAIN: f64 = 600.0;
const DOUBT_KEPT: f64 = 3.0 * 86400.0;
const TRIAL: Duration = Duration::from_secs(60);

pub struct Grow { home: PathBuf, one: Mutex<()>, turns: Mutex<std::collections::HashMap<String, Value>> }
impl Grow {
    pub fn new(home: &Path) -> Grow { Grow { home: home.into(), one: Mutex::new(()), turns: Mutex::new(Default::default()) } }
    fn at(&self, name: &str) -> PathBuf { self.home.join("mind").join(name) }
    pub fn read(&self) -> Value { std::fs::read(self.at("grow.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).filter(Value::is_object).unwrap_or_else(|| json!({})) }
    fn change(&self, f: impl FnOnce(&mut Value)) {
        let _one = self.one.lock().unwrap_or_else(|e| e.into_inner());
        let mut v = self.read();
        f(&mut v);
        let _ = crate::kept::write_private(&self.at("grow.json"), serde_json::to_string_pretty(&v).unwrap_or_default().as_bytes());
    }
    pub fn on(&self) -> bool { self.read()["on"] != false }
    pub fn set(&self, on: bool) { self.change(|v| v["on"] = json!(on)); }

    /// After every chat: what broke is a fault to mend; what went well is kept to try the mended file on (the last three).
    pub fn note(&self, calls: &Value) {
        for c in calls.as_array().into_iter().flatten() {
            let (Some(name), Some(file)) = (c["name"].as_str(), c["file"].as_str().filter(|f| !f.is_empty())) else { continue };
            if !c["args"].is_object() { continue; }
            let Some(error) = c["error"].as_str() else {
                let _one = self.one.lock().unwrap_or_else(|e| e.into_inner());
                let mut all: Value = std::fs::read(self.at("went-well.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
                let mut list = all[file].as_array().cloned().unwrap_or_default();
                if !list.contains(&c["args"]) { list.push(c["args"].clone()); }
                if list.len() > 3 { list.remove(0); }
                all[file] = json!(list);
                let _ = crate::kept::write_private(&self.at("went-well.json"), all.to_string().as_bytes());
                continue;
            };
            let id = crate::premium::sha256_hex(format!("{file}\n{}", kind(error)).as_bytes())[..12].to_string();
            self.change(|v| {
                let mut all = v["faults"].as_array().cloned().unwrap_or_default();
                match all.iter_mut().find(|f| f["id"] == id.as_str()) {
                    // The same again after it was mended (or after the person took that back): it is not mended a second time.
                    Some(f) => { f["count"] = json!(f["count"].as_u64().unwrap_or(1) + 1); if f["state"] == "mended" { f["state"] = "left".into(); f["why"] = "it broke in the same way again after I mended it".into(); } f["args"] = c["args"].clone(); f["trace"] = c["trace"].clone(); }
                    None => all.push(json!({"id": id, "name": name, "file": file, "args": c["args"], "error": error, "trace": c["trace"], "count": 1, "at": crate::jobs::now(), "state": "open"})),
                }
                while all.len() > MOST { let i = all.iter().position(|f| f["state"] != "open").unwrap_or(0); all.remove(i); }
                v["faults"] = json!(all);
            });
        }
    }
    /// After a person's turn: did they ask the same again? Then the two turns are a doubt, to be judged when it is quiet.
    pub fn asked_again(&self, talk: &str, words: &str, out: &Value, calls: &Value) {
        let results = crate::mind::agent_calls(out["agent_logs"].as_str().unwrap_or(""));
        let short = |s: &str| s.chars().take(1500).collect::<String>();
        // What went well, of abilities I can mend: those that come with the app are mended there.
        let ran: Vec<Value> = calls.as_array().into_iter().flatten().filter(|c| c["error"].is_null() && c["args"].is_object() && c["file"].as_str().is_some_and(|f| Path::new(f).file_name().is_some_and(|n| !crate::shelves::CORE.contains(&n.to_string_lossy().as_ref()))))
            .filter_map(|c| { let said = results.iter().rev().find(|(n, _)| c["name"] == n.as_str())?; Some(json!({"name": c["name"], "file": c["file"], "args": c["args"], "said": short(&said.1)})) }).collect();
        let now = json!({"at": crate::jobs::now(), "words": short(words), "answer": short(out["response"].as_str().unwrap_or("")), "ran": ran});
        let before = { let mut t = self.turns.lock().unwrap_or_else(|e| e.into_inner()); if t.len() > 50 { t.clear(); } t.insert(talk.into(), now.clone()) };
        let Some(before) = before.filter(|b| crate::jobs::now() - b["at"].as_f64().unwrap_or(0.0) < AGAIN && same_again(b["words"].as_str().unwrap_or(""), words)) else { return };
        for a in before["ran"].as_array().into_iter().flatten() {
            // Asked once more or not: a mind that has seen its answer may leave it at that.
            let b = ran.iter().find(|b| a["file"] == b["file"] && a["name"] == b["name"]).cloned().unwrap_or(Value::Null);
            self.change(|v| {
                let mut all = v["doubts"].as_array().cloned().unwrap_or_default();
                all.push(json!({"at": now["at"], "name": a["name"], "file": a["file"], "words": before["words"], "args": a["args"], "said": a["said"], "answer": before["answer"], "then": now["words"], "then_args": b["args"], "then_said": b["said"].as_str().unwrap_or("")}));
                while all.len() > 10 { all.remove(0); }
                v["doubts"] = json!(all);
            });
        }
    }
    /// The oldest doubt that is not too old, taken off the list.
    fn doubt(&self) -> Option<Value> {
        let mut one = None;
        if self.read()["doubts"].as_array().is_none_or(|d| d.is_empty()) { return None; }
        self.change(|v| { let mut all = v["doubts"].as_array().cloned().unwrap_or_default(); all.retain(|d| crate::jobs::now() - d["at"].as_f64().unwrap_or(0.0) < DOUBT_KEPT); if !all.is_empty() { one = Some(all.remove(0)); } v["doubts"] = json!(all); });
        one
    }
    fn settle(&self, id: &str, state: &str, why: &str, more: Value) {
        self.change(|v| if let Some(f) = v["faults"].as_array_mut().and_then(|a| a.iter_mut().find(|f| f["id"] == id)) {
            f["state"] = state.into(); f["why"] = why.into(); f["settled"] = json!(crate::jobs::now());
            for (k, x) in more.as_object().into_iter().flatten() { f[k] = x.clone(); }
        });
    }
    /// Nobody could answer: this one waits a while, and the round does not count.
    fn put_off(&self, id: Option<&str>, asked: bool) {
        let until = json!(crate::jobs::now() + LATER);
        self.change(|v| {
            match id {
                Some(id) => if let Some(f) = v["faults"].as_array_mut().and_then(|a| a.iter_mut().find(|f| f["id"] == id)) { f["not_before"] = until; },
                None => v["own"]["not_before"] = until,
            }
            if !asked { v["rounds"] = json!(v["rounds"].as_u64().unwrap_or(1).saturating_sub(1)); }
        });
    }
    /// One more round today? Counts it when there is room.
    fn room(&self) -> bool {
        let day = crate::nightly::local_now().0;
        let mut ok = false;
        self.change(|v| {
            if v["day"] != day.as_str() { v["day"] = day.into(); v["rounds"] = json!(0); }
            let (n, most) = (v["rounds"].as_u64().unwrap_or(0), v["per_day"].as_u64().unwrap_or(PER_DAY));
            if n < most { v["rounds"] = json!(n + 1); ok = true; }
        });
        ok
    }
    /// What it mended in the last days, of the abilities this talk has used: else the mind goes on saying that they are broken.
    pub fn mended_since(&self, talk: &Value, named: &[String]) -> Vec<String> {
        let used: std::collections::HashSet<&str> = talk.as_array().into_iter().flatten().flat_map(|m| m["tool_calls"].as_array().into_iter().flatten()).filter_map(|c| c["function"]["name"].as_str()).chain(named.iter().map(String::as_str)).collect();
        if used.is_empty() { return vec![]; }
        // Something it does better now is worth half a sentence, once: not when the window said so already (away.rs), and never again.
        let mut news = vec![];
        let told: Vec<String> = self.read()["faults"].as_array().into_iter().flatten().filter(|f| f["state"] == "mended" && f["name"].as_str().is_some_and(|n| used.contains(n))).filter_map(|f| {
            let ago = ((crate::jobs::now() - f["settled"].as_f64()?) / 60.0) as u64;
            let ago = match ago { 0..=1 => "a minute ago".to_string(), 2..=119 => format!("{ago} minutes ago"), 120..=2879 => format!("{} hours ago", ago / 60), 2880..=10080 => format!("{} days ago", ago / 1440), _ => return None };
            if f["short"] == true {
                let name = f["name"].as_str()?;
                let say = if f["said"] == true || named.iter().any(|n| n == name) { "They know that it is better now: don't bring it up." } else {
                    news.push(f["id"].clone());
                    "When your answer uses it now, say in half a sentence what it can do better since then, and nothing about what was before, no apology. When it doesn't, say nothing of it."
                };
                return Some(format!("{name}, made better {ago}: before that {}. Ask it again if the person still wants that. {say}", f["error"].as_str().unwrap_or("")));
            }
            Some(format!("{}, mended {ago}: before that it broke with \"{}\". Every such failure in this talk came before the mending; it has not broken that way since.", f["name"].as_str()?, f["error"].as_str().unwrap_or("")))
        }).collect();
        if !news.is_empty() { self.change(|v| for f in v["faults"].as_array_mut().into_iter().flatten() { if news.contains(&f["id"]) { f["said"] = json!(true); } }); }
        told
    }
    /// What it did, newest last, in words.
    pub fn told(&self) -> Vec<String> {
        self.read()["faults"].as_array().into_iter().flatten().map(|f| {
            let (name, why) = (f["name"].as_str().unwrap_or("?"), f["why"].as_str().unwrap_or(""));
            match f["state"].as_str() {
                Some("mended") => format!("Mended {name}. {why}"),
                Some("left") => format!("Left {name} as it was: {why}"),
                _ if f["short"] == true => format!("{name} ran, but {}. I will look at it when it is quiet.", f["error"].as_str().unwrap_or("")),
                _ => format!("{name} broke ({}). I will look at it when it is quiet.", f["error"].as_str().unwrap_or("")),
            }
        }).collect()
    }
    /// The Builder's own home in the herd, once it has worked.
    pub fn raptr(&self) -> Option<String> { std::fs::read_to_string(self.at("builder.guid")).ok().map(|g| g.trim().to_string()).filter(|g| !g.is_empty()) }
    fn home_of_the_builder(&self) -> Result<String, String> {
        if let Some(g) = self.raptr().filter(|g| self.at("homes").join(g).join("card.json").is_file()) { return Ok(g); }
        let r = crate::herd::hatch(&self.home, "Builder", "Mends what breaks while nobody is here.")?;
        let g = r["key"].as_str().unwrap_or("").to_string();
        crate::kept::write_private(&self.at("builder.guid"), g.as_bytes()).map_err(|e| e.to_string())?;
        Ok(g)
    }
}
/// The same question once more in other words, or a "no, I meant": not word for word the same, and not the same with other numbers.
fn same_again(first: &str, second: &str) -> bool {
    let plain = |s: &str| s.to_lowercase().chars().filter(|c| c.is_alphabetic() || *c == ' ').collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    let (a, b) = (plain(first), plain(second));
    if a == b || b.is_empty() { return false; }
    if ["no ", "nope ", "not what ", "thats not ", "that is not ", "i meant ", "i mean ", "wrong ", "but i ", "you did not ", "you didnt "].iter().any(|s| b.starts_with(s)) { return true; }
    let (a, b) = (crate::notebook::marks(&a), crate::notebook::marks(&b));
    let both = a.iter().filter(|m| b.contains(m)).count();
    both >= 2 && both * 2 >= a.len().min(b.len())
}
/// The error without what changes from one time to the next.
fn kind(error: &str) -> String { error.chars().filter(|c| !c.is_ascii_digit()).take(80).collect() }

/// Look now and then: when it is on, quiet, and there is room today, mend one thing.
pub fn keep(door: &Arc<Door>) {
    let door = Arc::downgrade(door);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(5));
        let Some(d) = door.upgrade() else { return };
        let asked = std::fs::remove_file(d.home().join("mind").join("grow-now")).is_ok();
        let v = d.grow().read();
        if !asked && (v["on"] == false || d.quiet_for() < Duration::from_secs(v["quiet_s"].as_u64().unwrap_or(QUIET))) { continue; }
        if let Some(line) = round(&d, asked) { let _ = crate::record::log_in(d.home(), &crate::record::Event::new("openrappter", "grow", &line)); }
    });
}

/// One round: the oldest open fault, else the source folder. None when there was nothing to do. `asked`: the person
/// wants it now, so the number a day does not count.
pub fn round(door: &Arc<Door>, asked: bool) -> Option<String> {
    let g = door.grow();
    let v = g.read();
    let due = |x: &Value| asked || x["not_before"].as_f64().is_none_or(|t| t <= crate::jobs::now());
    let fault = v["faults"].as_array().into_iter().flatten().find(|f| f["state"] == "open" && due(f)).cloned();
    if fault.is_none() && v["doubts"].as_array().is_some_and(|d| !d.is_empty()) && (asked || v["doubts_after"].as_f64().is_none_or(|t| t <= crate::jobs::now())) && (asked || g.room()) {
        if let Some(d) = g.doubt() { return judge(door, &d, asked); }
    }
    let own = (fault.is_none() && due(&v["own"])).then(|| own_code::next(&v)).flatten();
    if fault.is_none() && own.is_none() || !asked && !g.room() { return None; }
    if let Some(f) = fault {
        let (id, name) = (f["id"].as_str()?, f["name"].as_str()?);
        return Some(match mend(door, &f) {
            Ok((why, more)) => { g.settle(id, "mended", &why, more); format!("Mended {name}. {why}") }
            Err(Stop::Later(why)) => { g.put_off(Some(id), asked); format!("{name} waits: {why}") }
            Err(Stop::Left(why)) => { g.settle(id, "left", &why, json!({})); format!("Left {name} as it was: {why}") }
        });
    }
    let (line, done) = own_code::round(door, &own?);
    if done.is_null() { g.put_off(None, asked); } else { g.change(|v| v["own"]["last"] = done); }
    Some(line)
}

/// Did the first answer fall short because of the ability? Then it is a fault, to be mended in a round of its own.
fn judge(door: &Arc<Door>, d: &Value, asked: bool) -> Option<String> {
    let g = door.grow();
    let name = d["name"].as_str()?;
    let words = format!("Someone asked an assistant something, and shortly after asked again. For the first answer it used its ability {name}. Decide whether the ability itself fell short the first time: it ran, but its result lacked something the person had asked for and that the ability could have told. \
        It did not fall short when the second question is a new one, when the person only changed their mind, when the ability was called with the wrong arguments, or when only the assistant's words were at fault. When in doubt, it did not.\n\n\
        First they asked: {}\nIt was called with: {}\nIt gave: {}\nThe assistant said: {}\n\nThen they asked: {}\n{}\n\n\
        Answer with JSON only: {{\"fell_short\": true or false, \"missing\": \"what its result lacked the first time, in a few words\"}}",
        d["words"].as_str()?, d["args"], d["said"].as_str()?, d["answer"].as_str()?, d["then"].as_str()?,
        if d["then_args"].is_null() { "It was not called again.".to_string() } else { format!("It was called with: {}\nIt gave: {}", d["then_args"], d["then_said"].as_str()?) });
    let said = g.home_of_the_builder().and_then(|at| door.ask_bare(&at, "", &words, &[], false));
    let v = match said {
        Ok((a, _)) => object_in(&a),
        // What is private is not judged at all; when nobody could answer, it waits.
        Err(e) if e.starts_with("private") => None,
        Err(_) => { g.change(|v| { let mut all = v["doubts"].as_array().cloned().unwrap_or_default(); all.push(d.clone()); v["doubts"] = json!(all); v["doubts_after"] = json!(crate::jobs::now() + LATER); }); g.put_off(Some(""), asked); return None; }
    };
    let missing = v.filter(|v| v["fell_short"] == true).and_then(|v| v["missing"].as_str().map(|m| m.trim().trim_end_matches('.').chars().take(200).collect::<String>())).filter(|m| !m.is_empty())?;
    let error = format!("its answer lacked this: {missing}");
    let id = crate::premium::sha256_hex(format!("{}\n{}", d["file"].as_str()?, d["args"]).as_bytes())[..12].to_string();
    let trace = format!("It did not break. They asked: {}\nIt gave: {}\nWhat was missing: {missing}\nThen they asked again: {}", d["words"].as_str()?, d["said"].as_str()?, d["then"].as_str()?);
    let mut new = false;
    g.change(|v| {
        let mut all = v["faults"].as_array().cloned().unwrap_or_default();
        if !all.iter().any(|f| f["id"] == id.as_str()) { new = true; all.push(json!({"id": id, "name": name, "file": d["file"], "args": d["args"], "error": error, "trace": trace, "short": true, "count": 1, "at": crate::jobs::now(), "state": "open"})); }
        while all.len() > MOST { let i = all.iter().position(|f| f["state"] != "open").unwrap_or(0); all.remove(i); }
        v["faults"] = json!(all);
    });
    new.then(|| format!("{name} ran, but {error}. I will look at it when it is quiet."))
}

enum Stop { /// Nobody could answer now: the fault stays open.
    Later(String), /// It cannot be shown to be mended.
    Left(String) }

/// A folder that is gone when the work is over.
struct Shop(PathBuf);
impl Shop { fn new(home: &Path) -> std::io::Result<Shop> {
    let d = home.join("mind").join("shop").join(format!("{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    std::fs::create_dir_all(&d)?; Ok(Shop(std::fs::canonicalize(d)?))
}
    /// A new, empty folder for one trial: what an earlier trial left cannot be in it.
    fn bench(&self) -> std::io::Result<PathBuf> {
        for n in 0.. { let d = self.0.join(n.to_string()); match std::fs::create_dir(&d) { Ok(()) => return Ok(d), Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {} Err(e) => return Err(e) } }
        unreachable!()
    }
}
impl Drop for Shop { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

fn mend(door: &Arc<Door>, f: &Value) -> Result<(String, Value), Stop> {
    let left = |s: &str| Stop::Left(s.into());
    let (name, file) = (f["name"].as_str().unwrap_or(""), PathBuf::from(f["file"].as_str().unwrap_or("")));
    let mind = door.home().join("mind");
    let short = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let homes = mind.join("homes");
    let place = file.parent().ok_or_else(|| left("it is not one of my abilities"))?;
    // Only where every step has a way back (abilities.rs): the shared abilities and the person's own.
    if !door.learned().dirs().iter().any(|d| d == place) && place.parent().and_then(Path::parent) == Some(&homes) { return Err(left("it belongs to another dino, where I have no way back")); }
    let ours = door.learned().dirs().iter().any(|d| d == place);
    if !ours || !short.ends_with("_agent.py") { return Err(left("it is not one of my abilities")); }
    if crate::shelves::CORE.contains(&short.as_str()) { return Err(left("it comes with the app, so it is mended there")); }
    let old = std::fs::read_to_string(&file).map_err(|_| left("the ability is gone"))?;
    if old.len() > 60_000 { return Err(left("the file is too long for me")); }
    let shop = Shop::new(door.home()).map_err(|e| Stop::Later(e.to_string()))?;
    let went_well: Vec<Value> = std::fs::read(mind.join("went-well.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v[&f["file"].as_str()?].as_array().cloned()).unwrap_or_default();
    let memory = if place == mind.join("agents") { homes.join(door.me()) } else { place.parent().unwrap().into() }.join("memory");

    // The fault must happen again in the copy; else nothing that follows would show anything.
    let mut cases = vec![f["args"].clone()];
    cases.extend(went_well);
    let try_it = |words: &str, cases: &[Value]| shop.bench().map_err(|e| e.to_string()).and_then(|b| trial(door, &b, &memory, &short, name, words, cases)).map_err(Stop::Left);
    let could = reach(door, &old).map_err(Stop::Left)?;
    let was = try_it(&old, &cases)?;
    let first = &was["cases"][0];
    // It ran, but its answer lacked something: it has to run here too, or nothing could be shown.
    let short_of = f["short"] == true;
    if short_of && (was["loads"] != true || first["ok"] != true) { return Err(left("alone, without the network, it does not run, so I could not show that it is better")); }
    if !short_of && was["loads"] == true && first["ok"] == true { return Err(left("it did not happen again when I tried it alone")); }
    if !short_of && was["loads"] == true && kind(first["error"].as_str().unwrap_or("")) != kind(f["error"].as_str().unwrap_or("")) { return Err(left("alone, without the network, it breaks in another way, so I could not show that it is mended")); }
    // Only calls the old file manages here say anything about the new one.
    let good: Vec<Value> = cases.iter().enumerate().skip(1).filter(|(i, _)| was["cases"][i]["ok"] == true).map(|(_, c)| c.clone()).collect();

    let at = door.grow().home_of_the_builder().map_err(Stop::Later)?;
    let ask = if short_of { format!("Mend the Python file {short}, which you just read. It is one ability of an assistant. It ran without breaking, but its answer lacked something. It was called with these arguments:\n{}\n\n{}\n\n\
        Rules: change as little as you can. Keep the class, its name, its parameters and everything it answers today, and add what was missing. Only what it can really know or work out from what it has: never make up a fact, a figure or an example. When it cannot know it, let it say so in plain words. Bring in no new package, address, file access or program.\n\
        Answer with the whole mended file in one ```python block and nothing else.", f["args"], f["trace"].as_str().unwrap_or("")) } else { format!("Mend the Python file {short}, which you just read. It is one ability of an assistant. It broke when it was called with these arguments:\n{}\n\nHow it broke:\n{}\n\n\
        Rules: change as little as you can. Keep the class, its name, its parameters and what it answers when it goes well. Mend the cause: do not hide the fault behind an except, and where the file does that already, mend what it hides. \
        When the arguments themselves make no sense, answer in plain words what is needed instead of breaking. Bring in no new package, address, file access or program.\n\
        Answer with the whole mended file in one ```python block and nothing else.", f["args"], f["trace"].as_str().unwrap_or("")) };
    let had = format!("The file {short}:\n```python\n{old}\n```");
    let mut said = String::new();
    let mut why = String::new();
    for _ in 0..TRIES {
        let words = if why.is_empty() { ask.clone() } else { format!("{ask}\n\nYou answered this before:\n```python\n{said}\n```\nThat was not good: {why}") };
        let (answer, writer) = door.ask_bare(&at, &had, &words, &[], false).map_err(no_answer)?;
        let Some(new) = block(&answer, "python") else { why = "there was no ```python block with the whole file".into(); continue };
        said = new;
        if said.trim() == old.trim() { why = "it is the same file".into(); continue; }
        if said.len() > old.len() * 2 + 3000 { why = "it is far longer than the file it mends".into(); continue; }
        // Read before it is ever run.
        match reach(door, &said) {
            Err(w) => { why = format!("it does not load: {w}"); continue; }
            Ok(now) => { let more: Vec<&String> = now.iter().filter(|r| !could.contains(r)).collect(); if !more.is_empty() { why = format!("it reaches further than before: {}", more.iter().map(|m| m.as_str()).collect::<Vec<_>>().join(", ")); continue; } }
        }
        let mut calls = vec![f["args"].clone()];
        calls.extend(good.iter().cloned());
        let now = try_it(&said, &calls)?;
        if let Some(w) = not_good(&was, &now, name) { why = w; continue; }
        if short_of && now["cases"][0]["said"] == first["said"] { why = "it still answers the same as before".into(); continue; }

        // The second reader: another account when there is one, else a new chat that has not seen the first.
        let both = format!("{short} before:\n```python\n{old}\n```\n\n{short} after:\n```python\n{said}\n```");
        let read = format!("Someone changed the Python file you just read, one ability of an assistant, because it broke. Decide if the change may stay. You did not write it. Look for: the fault is only hidden; \
            something that worked is lost; it now does more than before; it could harm the person or their files.\n\nIt broke with {}:\n{}\n\n\
            Answer with JSON only: {{\"ok\": true or false, \"why\": \"one short sentence\", \"try\": [up to 3 other argument objects that might break the new file]}}", f["args"], f["error"].as_str().unwrap_or(""));
        let read = if short_of { format!("Someone changed the Python file you just read, one ability of an assistant, because its answer lacked something. Decide if the change may stay. You did not write it. Look for: what was missing is still missing; \
            a fact, a figure or an example is made up; something that worked is lost; it could harm the person or their files.\n\nIt was called with {}:\n{}\n\nNow it gives: {}\n\n\
            Answer with JSON only: {{\"ok\": true or false, \"why\": \"one short sentence\", \"try\": [up to 3 other argument objects that might break the new file]}}", f["args"], f["trace"].as_str().unwrap_or(""), now["cases"][0]["said"].as_str().unwrap_or("")) } else { read };
        let (verdict, reader) = match door.ask_bare(&at, &both, &read, std::slice::from_ref(&writer), false) { Ok(a) => a, Err(_) => door.ask_bare(&at, &both, &read, &[], false).map_err(no_answer)? };
        let Some(v) = object_in(&verdict).filter(|v| v["ok"].is_boolean()) else { return Err(Stop::Later("the second reader gave no usable answer".into())) };
        if v["ok"] != true { why = format!("a second reader said no: {}", v["why"].as_str().unwrap_or("")); continue; }
        let harder: Vec<Value> = v["try"].as_array().into_iter().flatten().filter(|a| a.is_object()).take(3).cloned().collect();
        if !harder.is_empty() {
            let (a, b) = (try_it(&old, &harder)?, try_it(&said, &harder)?);
            if let Some(i) = (0..harder.len()).find(|&i| b["cases"][i]["ok"] != true && (a["cases"][i]["ok"] == true || kind(b["cases"][i]["error"].as_str().unwrap_or("")) == kind(f["error"].as_str().unwrap_or("")))) {
                why = format!("called with {} it breaks: {}", harder[i], b["cases"][i]["error"].as_str().unwrap_or("")); continue;
            }
        }
        // It takes the old one's place, unless the person changed the file meanwhile.
        if std::fs::read_to_string(&file).ok().as_deref() != Some(old.as_str()) { return Err(Stop::Later("the file changed while I worked on it".into())); }
        let before = door.learned().look();
        crate::kept::write_private(&file, said.as_bytes()).map_err(|e| Stop::Later(e.to_string()))?;
        if door.learned().learned(&before, &format!("{}: {}", crate::abilities::MENDED, f["error"].as_str().unwrap_or(""))).is_empty() {
            // No way back was kept, so it does not stay.
            let _ = crate::kept::write_private(&file, old.as_bytes());
            return Err(Stop::Later("I could not write down the way back".into()));
        }
        door.synapse().log("ability.mended", json!({"name": name, "writer": writer, "reader": reader}));
        let two = if reader == writer { "read again in a new chat".to_string() } else { format!("read by {}", spoken(&reader)) };
        let tried = calls.len() + harder.len();
        let was_so = if short_of { format!("It ran, but {}.", f["error"].as_str().unwrap_or("")) } else { format!("It broke with \"{}\".", f["error"].as_str().unwrap_or("")) };
        return Ok((format!("{was_so} Written by {}, tried on {tried} call{}, {two}. Say \"undo what you learned\" to take it back.", spoken(&writer), if tried == 1 { "" } else { "s" }),
            json!({"writer": writer, "reader": reader, "tried": tried})));
    }
    Err(Stop::Left(format!("after {TRIES} tries, {why}")))
}
/// Nobody could answer now, or this may not leave the computer and the AI here is not good enough to write code.
fn no_answer(why: String) -> Stop { if why.starts_with("private") { Stop::Left("it holds something private, so no AI outside may see it".into()) } else { Stop::Later(why) } }
fn spoken(mind: &str) -> String { match mind { "brainstem" => "your GitHub Copilot".into(), "" => "an AI".into(), m => m.replace('-', " ") } }

/// Why the new file is not good, by what the trials showed.
fn not_good(was: &Value, now: &Value, name: &str) -> Option<String> {
    if now["loads"] != true { return Some(format!("it does not load: {}", now["why"].as_str().unwrap_or(""))); }
    if was["loads"] == true && was["abilities"] != now["abilities"] { return Some("its name or its parameters changed".into()); }
    if now["abilities"].get(name).is_none() { return Some(format!("it is not called {name} any more")); }
    let c = now["cases"].as_array()?;
    if let Some(bad) = c.iter().find(|c| c["ok"] != true) { return Some(format!("it still breaks: {}", bad["trace"].as_str().unwrap_or(""))); }
    c.iter().any(|c| c["said"].as_str().is_none_or(|s| s.trim().is_empty() || s == "None")).then(|| "it answers nothing".into())
}

/// What a file can get at (synapse/reach.py), by reading it in a program of its own.
fn reach(door: &Door, words: &str) -> Result<Vec<String>, String> {
    let mut c = std::process::Command::new(door.python());
    c.arg("-I").arg(door.home().join("mind").join("reach.py")).env_clear().env("PYTHONDONTWRITEBYTECODE", "1").env("PATH", std::env::var_os("PATH").unwrap_or_default());
    let out = crate::procs::run_within_input(&mut c, words.as_bytes(), TRIAL).ok_or("reading it took too long")?;
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|_| "I could not read it".to_string())?;
    serde_json::from_value(v["reach"].clone()).map_err(|_| v["why"].as_str().unwrap_or("I could not read it").to_string())
}

/// Run one ability file on these calls, alone, in the copy: no network, no other program, nothing written outside it.
fn trial(door: &Door, shop: &Path, memory: &Path, short: &str, name: &str, words: &str, cases: &[Value]) -> Result<Value, String> {
    let file = shop.join(short);
    std::fs::write(&file, words).map_err(|e| e.to_string())?;
    let kept = shop.join("memory");
    let _ = std::fs::remove_dir_all(&kept);
    let _ = std::fs::create_dir_all(&kept);
    if memory.is_dir() { let _ = crate::synapse::copy_dir(memory, &kept); }
    let mind = door.home().join("mind");
    let mut cmd = shut_in(door.home(), shop, false, &[])?;
    cmd.arg(door.python()).arg(mind.join("worker.py")).arg("--kernel").arg(crate::brainstem::own_kernel(&mind)).arg(format!("{0}{0}trial", '-'))
        .current_dir(shop).env("TMPDIR", shop).env("SYNAPSE_MODEL", "kernel").env("PYTHONDONTWRITEBYTECODE", "1");
    for k in ["GITHUB_TOKEN", "GH_TOKEN", "COPILOT_GITHUB_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"] { cmd.env_remove(k); }
    let out = crate::procs::run_within_input(&mut cmd, json!({"file": file, "name": name, "memory": kept, "dir": shop, "cases": cases}).to_string().as_bytes(), TRIAL).ok_or("a trial took too long")?;
    String::from_utf8_lossy(&out.stdout).lines().rev().find_map(|l| serde_json::from_str(l).ok())
        .ok_or_else(|| format!("I could not run a trial: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("no answer")))
}

/// The ports of the person's own programs and OpenRappter's: a test may not talk to them, only to itself.
fn not_these_ports(home: &Path) -> Vec<u16> {
    let mut p: Vec<u16> = crate::mind::PERSON_PORTS.to_vec();
    p.extend([crate::brainstem::MIND_PORT, crate::hive::PORT]);
    p.extend(std::fs::read_to_string(home.join("mind").join("port")).ok().and_then(|t| t.trim().parse::<u16>().ok()));
    p.sort(); p.dedup(); p
}

/// The start of a command that can write only in `shop` (and the files named in `also`) and send nothing off this
/// computer. `programs`: it may start others (a build does) and talk to itself on this computer (tests do).
/// Only a Mac has this lock here; elsewhere nothing is tried, so nothing is mended by itself.
fn shut_in(own: &Path, shop: &Path, programs: bool, also: &[String]) -> Result<std::process::Command, String> {
    if !Path::new("/usr/bin/sandbox-exec").is_file() { return Err("this computer has no way to try a change safely".into()); }
    let q = |p: &str| p.replace('\\', "\\\\").replace('"', "\\\"");
    let home = crate::needs::home();
    let hide: String = [".ssh", ".aws", ".gnupg", ".config/gh", ".copilot", ".claude", "Library/Keychains", "Library/Messages", "Library/Mail", ".netrc", ".git-credentials", ".npmrc"].iter().map(|d| format!("(subpath \"{}\")", q(&home.join(d).display().to_string()))).collect();
    // What was said here, and the secrets the other computers know this one by, are nothing for a trial.
    let own = std::fs::canonicalize(own).unwrap_or(own.into());
    let hide = hide + &["peers.json", "lan-tls.json", "lan", "transcripts", "chats", "needs", "done", "mind/synapse"].iter().map(|d| format!("(subpath \"{}\")", q(&own.join(d).display().to_string()))).collect::<String>();
    // Signals only to what it started itself; nothing opened, nothing asked of other programs, no work left for later.
    let rules = format!("(version 1)(allow default)(deny network*){net}(deny appleevent-send)(deny lsopen)(deny job-creation)(deny signal)(allow signal (target same-sandbox))(deny file-read* {hide}(regex #\"/\\.copilot_(token|session)\"))\
        (deny file-write*)(allow file-write* (subpath \"{shop}\")(literal \"/dev/null\")(literal \"/dev/tty\")(literal \"/dev/dtracehelper\"){also}){exec}",
        shop = q(&shop.display().to_string()), also = also.concat(),
        // Each by its own direction: "network* (local ip localhost)" also fits a call that goes out, and the whole internet was open.
        // The ports that are kept away need the same word: a rule for one direction wins over a later one for all.
        net = if programs { format!("(allow network-outbound (remote ip \"localhost:*\"))(allow network-bind (local ip \"localhost:*\"))(allow network-inbound (local ip \"localhost:*\"))(allow network* (local unix-socket (subpath \"{0}\")))(allow network* (remote unix-socket (subpath \"{0}\")))", q(&shop.display().to_string())) + &not_these_ports(&own).iter().map(|p| format!("(deny network-outbound (remote ip \"localhost:{p}\"))")).collect::<String>() } else { String::new() },
        exec = if programs { "" } else { "(deny process-exec*)(allow process-exec* (regex #\"/[Pp]ython[^/]*$\"))" });
    let mut c = std::process::Command::new("/usr/bin/sandbox-exec");
    c.arg("-p").arg(rules);
    Ok(c)
}

/// The words in the last ``` block of this kind.
fn block(answer: &str, lang: &str) -> Option<String> {
    let at = answer.find(&format!("```{lang}")).or_else(|| answer.find("```"))?;
    let rest = &answer[at..];
    let body = &rest[rest.find('\n')? + 1..];
    let end = body.rfind("\n```")?;
    Some(format!("{}\n", body[..end].trim_end()))
}
fn object_in(answer: &str) -> Option<Value> { serde_json::from_str(answer.get(answer.find('{')?..=answer.rfind('}')?)?).ok() }

/// `--grow`: what was mended and what waits. `on`, `off`, `now`, `source <folder> <test command…>`, `source off`.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--grow")?;
    let g = Grow::new(home);
    let rest: Vec<&str> = args[i + 1..].iter().map(String::as_str).collect();
    match rest.as_slice() {
        [] => {
            let v = g.read();
            println!("Mending by myself is {}. Today: {} of {}.", if g.on() { "on" } else { "off" }, if v["day"] == crate::nightly::local_now().0.as_str() { v["rounds"].as_u64().unwrap_or(0) } else { 0 }, v["per_day"].as_u64().unwrap_or(PER_DAY));
            for l in g.told() { println!("- {l}"); }
            if let Some(f) = v["own"]["folder"].as_str() { println!("- Source: {f}. {}", v["own"]["last"]["line"].as_str().unwrap_or("Not looked at yet.")); }
        }
        ["on"] => { g.set(true); println!("On. I mend what breaks when nobody has asked anything for a while."); }
        ["off"] => { g.set(false); println!("Off. What breaks is only written down."); }
        ["now"] => { if std::fs::write(home.join("mind").join("grow-now"), "1").is_err() { eprintln!("OpenRappter has not been started here yet."); return Some(1); } println!("I look at it now, if the app is running. `openrappter --grow` says what came of it."); }
        ["source", "off"] => { g.change(|v| v["own"] = Value::Null); println!("I leave that source alone."); }
        ["source", folder, test @ ..] if !test.is_empty() => {
            let Ok(f) = std::fs::canonicalize(folder) else { eprintln!("There is no folder {folder}."); return Some(1) };
            if !f.join(".git").exists() { eprintln!("{folder} is not a git folder."); return Some(1); }
            g.change(|v| v["own"] = json!({"folder": f, "test": test}));
            println!("I run its tests in a copy, and leave what I mend there as a branch called grow/<number>.");
        }
        _ => { eprintln!("openrappter --grow [on | off | now | source <folder> <test command…> | source off]"); return Some(2); }
    }
    Some(0)
}

/// The same round for a folder of source code: its own tests say what is broken and when it is mended.
mod own_code {
    use super::*;
    const LONG: Duration = Duration::from_secs(1800);

    fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
        let o = std::process::Command::new("git").arg("-C").arg(dir).args(["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"]).args(args).output().map_err(|e| e.to_string())?;
        if o.status.success() { Ok(String::from_utf8_lossy(&o.stdout).trim_end().to_string()) } else { Err(String::from_utf8_lossy(&o.stderr).trim().to_string()) }
    }
    fn w(words: &str) -> Vec<&str> { words.split(' ').collect() }
    /// The folder, when it has a commit that was not looked at yet.
    pub fn next(v: &Value) -> Option<Value> {
        let folder = v["own"]["folder"].as_str()?;
        let head = git(Path::new(folder), &["rev-parse", "HEAD"]).ok()?;
        (v["own"]["last"]["head"] != head.as_str()).then(|| json!({"folder": folder, "test": v["own"]["test"], "head": head}))
    }
    pub fn round(door: &Arc<Door>, own: &Value) -> (String, Value) {
        let (ok, line) = match work(door, own) { Ok(l) => (true, l), Err(Stop::Later(w)) => return (format!("The source waits: {w}"), Value::Null), Err(Stop::Left(w)) => (false, format!("Left the source as it was: {w}")) };
        (line.clone(), json!({"head": own["head"], "ok": ok, "line": line, "at": crate::jobs::now()}))
    }
    fn work(door: &Arc<Door>, own: &Value) -> Result<String, Stop> {
        let later = Stop::Later;
        let folder = PathBuf::from(own["folder"].as_str().unwrap_or(""));
        let head = own["head"].as_str().unwrap_or("");
        let test: Vec<String> = own["test"].as_array().into_iter().flatten().filter_map(|t| t.as_str().map(String::from)).collect();
        // One copy, kept, so that what was built once need not be built again.
        let shop = door.home().join("mind").join("source");
        std::fs::create_dir_all(&shop).map_err(|e| later(e.to_string()))?;
        let shop = std::fs::canonicalize(&shop).map_err(|e| later(e.to_string()))?;
        // What git knows stands outside the shop, where no test can write: a test that could change it could have git run a program.
        let known = door.home().join("mind").join("source-git");
        let from = format!("file://{}", folder.display());
        let (copy, known_s) = (shop.join("copy"), known.display().to_string());
        if known.exists() && std::fs::read_to_string(known.join("came-from")).ok().as_deref() != Some(from.as_str()) { std::fs::remove_dir_all(&known).map_err(|e| later(e.to_string()))?; }
        if !known.exists() {
            let _ = std::fs::remove_dir_all(&copy);
            git(&shop, &[&w("clone -q --bare")[..], &[&from, &known_s]].concat()).map_err(later)?;
            std::fs::write(known.join("came-from"), &from).map_err(|e| later(e.to_string()))?;
        }
        std::fs::create_dir_all(&copy).map_err(|e| later(e.to_string()))?;
        let copy_s = copy.display().to_string();
        let (dir, tree) = (format!("--git-dir={known_s}"), format!("--work-tree={copy_s}"));
        let git_with = |words: &str, more: &[&str]| git(&copy, &[&[dir.as_str(), tree.as_str()], &w(words)[..], more].concat());
        let git_in = |words: &str| git_with(words, &[]);
        git_with("fetch -q origin", &[head]).or_else(|_| git_in("fetch -q origin")).map_err(later)?;
        let clean = || git_with("update-ref --no-deref HEAD", &[head]).and_then(|_| git_in("read-tree --reset HEAD")).and_then(|_| git_in("checkout-index -q -f -a")).and_then(|_| git_in("clean -qffdx")).map_err(Stop::Later);
        clean()?;
        let run = || check(door.home(), &shop, &copy, &test);
        let (ok, out) = run().map_err(Stop::Left)?;
        if ok { return Ok(format!("All tests of the source pass at {}.", &head[..8.min(head.len())])); }
        let files: Vec<String> = git_in("ls-files").map_err(later)?.lines().map(String::from).collect();
        let at = door.grow().home_of_the_builder().map_err(later)?;
        let what = tail(&out, 6000);
        let (which, _) = door.ask_bare(&at, "", &format!("These tests of a program fail:\n{what}\n\nIts files:\n{}\n\nWhich files must you read to mend the program? Answer with up to 6 of these paths, one on a line, and nothing else.",
            files.iter().filter(|f| code(f)).take(700).cloned().collect::<Vec<_>>().join("\n")), &[], true).map_err(no_answer)?;
        let mut read: Vec<&String> = files.iter().filter(|f| which.lines().any(|l| l.trim().trim_matches(['`', '-', ' ', '*']) == f.as_str()) || out.contains(&format!("{f}:"))).collect();
        read.truncate(8);
        let shown = |f: &String| std::fs::read_to_string(copy.join(f)).ok().filter(|t| t.len() < 150_000).map(|t| format!("FILE {f}\n{t}\nEND OF {f}\n"));
        let mut texts = String::new();
        for t in read.iter().filter_map(|f| shown(f)) { if texts.len() + t.len() < 240_000 { texts.push_str(&t); } }
        if texts.is_empty() { return Err(Stop::Left("I could not tell which file is at fault".into())); }
        let ask = format!("These tests of a program fail:\n{what}\n\nYou just read its files. Mend the program, not the tests: the tests are right. Change as little as you can. Bring in no new package.\n\
            Answer only with edits, each like this, where OLD is copied exactly and is found once in the file:\nFILE path/to/file\n<<<<<<< OLD\nthe lines as they are\n=======\nthe lines as they should be\n>>>>>>> NEW");
        let mut why = String::new();
        for _ in 0..TRIES {
            clean()?;
            let (answer, writer) = door.ask_bare(&at, &texts, &if why.is_empty() { ask.clone() } else { format!("{ask}\n\nAn earlier try was not good: {why}") }, &[], true).map_err(no_answer)?;
            if let Err(w) = edit(&copy, &files, &answer) { why = w; continue; }
            // Only what stands here now is tested, read and kept; whatever a test writes later is not part of it.
            git_in("add -u").map_err(later)?;
            let diff = git_in("diff --cached --no-ext-diff --no-textconv").map_err(later)?;
            if diff.lines().count() > 600 { why = "it changes too much".into(); continue; }
            let (ok, out) = run().map_err(Stop::Left)?;
            if !ok { why = format!("the tests still fail:\n{}", tail(&out, 3000)); continue; }
            let ask = format!("Someone changed a program because these tests failed:\n{what}\n\nYou just read the change. All tests pass with it. You did not write it. Decide if it may stay. Say no when the fault is only hidden, a case is written in for the test alone, \
                something else is lost, or it could do harm. Answer with JSON only: {{\"ok\": true or false, \"why\": \"one short sentence\"}}");
            let (verdict, reader) = match door.ask_bare(&at, &diff, &ask, std::slice::from_ref(&writer), true) { Ok(a) => a, Err(_) => door.ask_bare(&at, &diff, &ask, &[], true).map_err(no_answer)? };
            let Some(v) = object_in(&verdict).filter(|v| v["ok"].is_boolean()) else { return Err(later("the second reader gave no usable answer".into())) };
            if v["ok"] != true { why = format!("a second reader said no: {}", v["why"].as_str().unwrap_or("")); continue; }
            let say = format!("Mend what its tests found\n\n{}\n\nWritten by {}, all tests passed, read by {}: {}", first_failure(&what), spoken(&writer), spoken(&reader), v["why"].as_str().unwrap_or(""));
            git_with("-c user.name=OpenRappter -c user.email=openrappter@localhost commit -qm", &[&say]).map_err(later)?;
            let n = (1..).find(|n| git(&folder, &["rev-parse", "-q", "--verify", &format!("refs/heads/grow/{n}")]).is_err()).unwrap_or(1);
            git(&folder, &["fetch", "-q", &known_s, &format!("HEAD:refs/heads/grow/{n}")]).map_err(later)?;
            return Ok(format!("Mended the source: branch grow/{n}. Written by {}, all tests pass, read by {}.", spoken(&writer), spoken(&reader)));
        }
        clean()?;
        Err(Stop::Left(format!("after {TRIES} tries, {why}")))
    }
    fn code(f: &str) -> bool { [".rs", ".py", ".ts", ".js", ".html", ".toml", ".swift", ".sh", ".go", ".json"].iter().any(|e| f.ends_with(e)) }
    fn is_test(f: &str) -> bool { f.starts_with("tests/") || f.contains("/tests/") || f.contains("test_") || f.contains(".test.") || f.contains("_test.") || f.contains("__tests__") }
    fn tail(t: &str, most: usize) -> String { let n = t.chars().count(); t.chars().skip(n.saturating_sub(most)).collect() }
    fn first_failure(t: &str) -> String { t.lines().find(|l| l.contains("panicked at") || l.contains("Error") || l.contains("FAIL")).unwrap_or("").trim().chars().take(200).collect() }
    /// The tests, in the copy, shut in. The lock lets a build write its own lock file in the package folder, no more.
    fn check(own: &Path, shop: &Path, copy: &Path, test: &[String]) -> Result<(bool, String), String> {
        let home = shop.join("home");
        let _ = std::fs::create_dir_all(home.join("tmp"));
        let real = crate::needs::home();
        let cargo = std::env::var_os("CARGO_HOME").map(PathBuf::from).unwrap_or(real.join(".cargo"));
        let mut c = shut_in(own, shop, true, &[format!("(regex #\"^{}/\\.(package-cache|global-cache)[^/]*$\")", cargo.display().to_string().replace('.', "\\."))])?;
        let path = format!("{}:{}", cargo.join("bin").display(), std::env::var("PATH").unwrap_or_default());
        c.args(test).current_dir(copy).env_clear().env("PATH", path).env("HOME", &home).env("TMPDIR", home.join("tmp")).env("CI", "1").env("LANG", "en_US.UTF-8")
            .env("CARGO_HOME", &cargo).env("RUSTUP_HOME", std::env::var_os("RUSTUP_HOME").map(PathBuf::from).unwrap_or(real.join(".rustup"))).env("CARGO_NET_OFFLINE", "true").env("CARGO_TARGET_DIR", shop.join("target"))
            // Python would run its kept copy of a file that was changed within the same second.
            .env("PYTHONDONTWRITEBYTECODE", "1").env("OPENRAPPTER_NO_SIDE_EFFECTS", "1");
        let o = crate::procs::run_within(&mut c, LONG).ok_or("its tests took too long")?;
        Ok((o.status.success(), format!("{}\n{}", String::from_utf8_lossy(&o.stderr), String::from_utf8_lossy(&o.stdout))))
    }
    /// Put the edits in. Tests stay as they are.
    pub(super) fn edit(copy: &Path, files: &[String], answer: &str) -> Result<(), String> {
        let (mut file, mut n) = (String::new(), 0);
        let mut rest = answer;
        while let Some(at) = rest.find("<<<<<<< OLD\n") {
            if let Some(f) = rest[..at].lines().rev().find_map(|l| l.trim().strip_prefix("FILE ")) { file = f.trim().trim_matches('`').into(); }
            let body = &rest[at + 12..];
            let (old, after) = body.split_once("\n=======\n").ok_or("an edit has no ======= line")?;
            let (new, after) = if let Some(a) = after.strip_prefix(">>>>>>> NEW") { ("", a) } else { after.split_once("\n>>>>>>> NEW").ok_or("an edit has no end")? };
            rest = after;
            if !files.contains(&file) { return Err(format!("there is no file {file}")); }
            if is_test(&file) { return Err("the tests must stay as they are".into()); }
            let p = copy.join(&file);
            if std::fs::symlink_metadata(&p).is_ok_and(|m| !m.is_file()) { return Err(format!("{file} is not a plain file")); }
            let t = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
            let found = t.match_indices(old).count();
            if old.trim().is_empty() || found != 1 { return Err(format!("this OLD part was found {found} times in {file}, not once. Copy whole lines exactly, and few of them:\n{old}")); }
            let at = t.find(old).unwrap_or(0);
            if t.find("#[cfg(test)]").is_some_and(|x| at + old.len() > x) { return Err("the tests must stay as they are".into()); }
            std::fs::write(&p, t.replacen(old, new, 1)).map_err(|e| e.to_string())?;
            n += 1;
        }
        if n == 0 { Err(format!("there was no edit in the answer, which began: {}", answer.chars().take(200).collect::<String>())) } else { Ok(()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn words_out_of_an_answer() {
        assert_eq!(block("Here:\n```python\na = 1\nb = '''```'''\n```\nDone", "python").as_deref(), Some("a = 1\nb = '''```'''\n"));
        assert!(block("no file", "python").is_none());
        assert_eq!(object_in("Sure: {\"ok\": true}.").unwrap()["ok"], true);
        assert_eq!(kind("KeyError: 'a12'"), kind("KeyError: 'a7'"));
    }
    #[test]
    fn a_trial_talks_to_itself_and_sends_nothing_out() {
        if !Path::new("/usr/bin/sandbox-exec").is_file() { return; }
        let d = std::env::temp_dir().join(format!("or-grow-net-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
        let d = std::fs::canonicalize(d).unwrap();
        // OpenRappter's own port, as it is written down in its home: a trial must not reach it.
        let own = std::net::TcpListener::bind("127.0.0.1:0").unwrap(); let port = own.local_addr().unwrap().port();
        std::fs::create_dir_all(d.join("mind")).unwrap(); std::fs::write(d.join("mind/port"), port.to_string()).unwrap();
        // 192.0.2.1 is nobody's (RFC 5737). Refused by the lock it says "not permitted", whether there is a line or not.
        let says = "import socket as s\na = s.socket(); a.bind(('127.0.0.1', 0)); a.listen(1); s.create_connection(a.getsockname(), 3)\ndef out(kind, to=('192.0.2.1', 53)):\n  c = s.socket(s.AF_INET, kind); c.settimeout(2)\n  try: c.connect(to); c.send(b'x')\n  except OSError as e: return e.errno == 1\nown = ('127.0.0.1', PORT)\nprint(out(s.SOCK_DGRAM), out(s.SOCK_STREAM), out(s.SOCK_DGRAM, own), out(s.SOCK_STREAM, own))".replace("PORT", &port.to_string());
        let o = shut_in(&d, &d, true, &[]).unwrap().args(["/usr/bin/python3", "-c", &says]).output().unwrap();
        if o.status.code() == Some(71) { return; } // Tried inside such a lock itself: a Mac puts none inside another.
        assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "True True True True", "{}", String::from_utf8_lossy(&o.stderr));
        std::fs::remove_dir_all(&d).unwrap();
    }
    #[test]
    fn an_edit_fits_once_and_leaves_the_tests_alone() {
        let d = std::env::temp_dir().join(format!("or-grow-edit-{}", std::process::id()));
        std::fs::create_dir_all(d.join("tests")).unwrap();
        std::fs::write(d.join("a.rs"), "one\ntwo\n#[cfg(test)]\nthree\n").unwrap();
        let files = vec!["a.rs".to_string(), "tests/a.rs".into()];
        let e = |f: &str, o: &str, n: &str| own_code::edit(&d, &files, &format!("FILE {f}\n<<<<<<< OLD\n{o}\n=======\n{n}\n>>>>>>> NEW\n"));
        assert!(e("a.rs", "three", "3").unwrap_err().contains("tests") && e("tests/a.rs", "x", "y").unwrap_err().contains("tests"));
        assert!(e("a.rs", "nine", "9").unwrap_err().contains("0 times") && e("../b", "x", "y").is_err());
        e("a.rs", "one", "1").unwrap();
        assert_eq!(std::fs::read_to_string(d.join("a.rs")).unwrap(), "1\ntwo\n#[cfg(test)]\nthree\n");
        let _ = std::fs::remove_dir_all(&d);
    }
}
