//! OpenRappter's own mind: `/chat` as a Brainstem speaks it, answered by Synapse inside this program.
//!
//! One warm, unchanged Brainstem kernel; every person, dinosaur or helper is a home (soul, agents, memory) it takes on
//! for one answer. A chat with no `user_guid` is for the person's own home. A `user_guid` is that home, when the access
//! list (Synapse's own) lets callers on this computer in. The request and the reply are the Brainstem's own, so whoever
//! asks cannot tell the difference. The door itself keeps no conversation: the asker sends the history, and each
//! talk is written down as brainstem.json (transcript.rs).
//!
//! On disk, all under `<openrappter home>/mind`: `kernel/` (a copy of the person's Brainstem's program files and access
//! token), `homes/<guid>/`, `me.guid` (which home is the person's own), `synapse/` (logs, undo). The person's Brainstem is read, never
//! written, and its port is never used.
use crate::synapse::{Card, Config, Lane, Style, Synapse};
use crate::synapse_swarm::{BACKGROUND, PERSON};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The Synapse worker, carried inside this program so there is nothing extra to install.
const WORKER: &str = include_str!("../synapse/worker.py");
/// What may leave this computer (synapse/gate.py), read by the worker from beside it.
const GATE: &str = include_str!("../synapse/gate.py");
/// Which addresses an ability gets once a chat has read something from outside.
const ADDRESSES: &str = include_str!("../synapse/addresses.py");
/// What a mended ability may reach (synapse/reach.py), read before it is ever run (grow.rs).
const REACH: &str = include_str!("../synapse/reach.py");
const MOST_BODY: usize = 16 << 20;
const HEALTH_FRESH: Duration = Duration::from_secs(20);

pub struct Setup {
    /// The OpenRappter home (`~/.openrappter`).
    pub home: PathBuf,
    /// The person's Brainstem folder: read only.
    pub brainstem: PathBuf,
    pub python: PathBuf,
    pub max_wakes: usize,
    /// How long a chat waits in line for its turn.
    pub wait_ms: u64,
    /// The AI accounts to think with. None: find them on this computer (minds.rs).
    pub minds: Option<Vec<crate::minds::Mind>>,
}

impl Setup {
    /// As this computer has it. Up to 8 homes awake at once; a chat waits up to two minutes in line.
    pub fn here(home: &Path) -> Setup {
        Setup { home: home.into(), brainstem: crate::own_brainstem::in_use(home), python: crate::brainstem::python(), max_wakes: seats(), wait_ms: 120_000, minds: None }
    }
}

pub struct Door {
    home: PathBuf,
    root: PathBuf,
    brainstem: PathBuf,
    me: String,
    sy: Arc<Synapse>,
    minds: Arc<crate::minds::Minds>,
    model: Mutex<Option<Vec<u8>>>,
    health: Mutex<Option<(Instant, u16, Value)>>,
    looking: AtomicBool,
    stopped: AtomicBool,
    once: Mutex<std::collections::HashMap<String, Arc<Once>>>,
    shelves: Mutex<()>,
    learned: crate::abilities::Abilities,
    grow: crate::grow::Grow,
    last: Mutex<Instant>,
    python: PathBuf,
    signing: Mutex<Option<Signing>>,
    /// By talk: what the gateway gave back and was answered here, until it has heard of it (gateway.rs, `Exchange`).
    meanwhile: Mutex<std::collections::HashMap<String, Vec<Value>>>,
}

/// A sign-in under way: GitHub's code, when it was last looked at, and how it ended.
struct Signing { with: crate::login::Started, began: Instant, looked: Instant, ended: Option<crate::login::Step> }

/// What the gateway hears in the place of an exchange that could be private.
pub const WITHHELD: (&str, &str) = ("(Something the person asked in the window.)", "(Answered in the window. What it was about stays there: give a question that goes on from it back.)");
/// Marks a question for this mind alone. Whoever says it only keeps the question here.
const STAYS: &str = "stays_here";

/// How a chat went, beside its answer: what its abilities did, whether no account at all could think, whether it was too
/// private for any outside, what was asked in the person's own words, and the question as the gateway had it when that one gave it back.
#[derive(Default)]
struct Went { calls: Value, nobody: bool, stayed: bool, asked: String, back: Option<Value> }

/// One send that carries a key (`idempotency_key`): what was asked, and the answer once there is one.
struct Once { asked: String, at: Instant, answer: Mutex<Option<(u16, Value)>> }
/// How long a repeated send gets the first answer again, and how many are remembered.
const ONCE_FOR: Duration = Duration::from_secs(600);
const ONCE_MOST: usize = 512;

/// Get the mind ready: its kernel copy, the person's own home (made once, then only theirs), the sign-in. Starts nothing.
pub fn open(s: &Setup) -> Result<Arc<Door>, String> {
    let root = s.home.join("mind");
    let say = |e: std::io::Error| format!("I can't set up my mind in {}: {e}", root.display());
    std::fs::create_dir_all(root.join("homes")).map_err(say)?;
    std::fs::create_dir_all(root.join("agents")).map_err(say)?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).map_err(say)?; }
    crate::brainstem::copy_kernel(&s.brainstem, &root)?;
    // Its own hands first, always those of this version: an older OpenRappter may have left its own of the same name in the
    // person's Brainstem, and that one would come along below and stand in the way of every later one.
    for (name, words) in [crate::mind::TAKE_BACK, crate::mind::LEAD, crate::mind::LONG_JOB, crate::mind::WEB, crate::mind::READ_FILE, crate::mind::FIND, crate::mind::KEEP_AN_EYE, crate::mind::THIS_COMPUTER, crate::mind::FILE_AWAY, crate::mind::FILL_FORM, crate::mind::CALENDAR, crate::mind::MAKE_FILE, crate::mind::CHANGE_FILE, crate::mind::WORK_IT_OUT, crate::mind::PAST_TALKS, crate::mind::DRAFT_MAIL, crate::mind::PHOTO, crate::mind::CHANCE, crate::mind::SHOW_WHERE, crate::mind::PRESS].into_iter().chain(crate::mind::hands()) {
        if std::fs::read_to_string(root.join("agents").join(name)).ok().as_deref() != Some(words) { std::fs::write(root.join("agents").join(name), words).map_err(say)?; }
    }
    crate::estate::drop_copies(&s.home, &s.brainstem, &root.join("agents"), &crate::mind::hands().map(|(n, _)| n));
    // What the person's Brainstem can do comes along, on a shelf of its own (shelves.rs); nothing there is changed.
    crate::estate::copy_abilities(&s.home, &s.brainstem, &root.join("agents"));
    let worker = root.join("worker.py");
    if std::fs::read_to_string(&worker).ok().as_deref() != Some(WORKER) { crate::kept::write_private(&worker, WORKER.as_bytes()).map_err(say)?; }
    for (name, words) in [("gate.py", GATE), ("reach.py", REACH), ("addresses.py", ADDRESSES)] {
        let at = root.join(name);
        if std::fs::read_to_string(&at).ok().as_deref() != Some(words) { crate::kept::write_private(&at, words.as_bytes()).map_err(say)?; }
    }
    // The class every ability starts from stands beside them, as in any Brainstem: LearnNew tries a new file from there.
    if let Ok(b) = std::fs::read(crate::brainstem::own_kernel(&root).join("agents").join("basic_agent.py")) {
        let at = root.join("agents").join("basic_agent.py");
        if std::fs::read(&at).ok().as_ref() != Some(&b) { std::fs::write(at, b).map_err(say)?; }
    }
    let me = own_home(&s.home, &root).map_err(say)?;
    let (name, words) = crate::mind::HERD;
    let at = root.join("homes").join(&me).join("agents").join(name);
    if std::fs::read_to_string(&at).ok().as_deref() != Some(words) { std::fs::write(at, words).map_err(say)?; }
    let learned = crate::abilities::Abilities::new(&root, vec![root.join("agents"), root.join("homes").join(&me).join("agents")]);
    let sy = Synapse::new(Config { root: root.clone(), kernel: crate::brainstem::own_kernel(&root), python: s.python.clone(), worker, layer: None,
        // Where nothing can be forked (Windows), each call has a fresh worker too: one that was kept would sit in its home for ever.
        spares: 2, main_port: 0, style: Style::default_here(), keep_pinned: false, site: None, model: Some("kernel".into()),
        max_wakes: s.max_wakes, wait_ms: s.wait_ms, socket: None, machines: Default::default() });
    let minds = match &s.minds { Some(v) => Arc::new(crate::minds::Minds::only(&s.home, v.clone())), None => crate::minds::Minds::here(&s.home) };
    let door = Arc::new(Door { grow: crate::grow::Grow::new(&s.home), last: Mutex::new(Instant::now()), learned, python: s.python.clone(), minds, home: s.home.clone(), root, brainstem: s.brainstem.clone(), me, sy, model: Mutex::new(None),
        health: Mutex::new(None), looking: AtomicBool::new(false), stopped: AtomicBool::new(false), once: Default::default(), shelves: Mutex::new(()), signing: Mutex::new(None), meanwhile: Default::default() });
    door.keep_in_step();
    door.sy.sweep();
    crate::budge::sweep(&door.root);
    Ok(door)
}

/// The person's own home: which one it is (`me.guid`), made on the first start with the rappter's soul (else the kernel's)
/// and the kernel's own memory agents. What is there is never touched again.
fn own_home(openrappter: &Path, root: &Path) -> std::io::Result<String> {
    let named = root.join("me.guid");
    let guid = match std::fs::read_to_string(&named).ok().and_then(|g| crate::synapse::guid_home(&json!({"user_guid": g}))) {
        Some(g) => g,
        None => { let g = new_guid()?; crate::kept::write_private(&named, g.as_bytes())?; g }
    };
    let dir = root.join("homes").join(&guid);
    if dir.join("card.json").exists() {
        // A rappter that came after the mind was made gives its soul once, while the home still has the plain one.
        let kernel = crate::brainstem::own_kernel(root);
        let (has, bare, now) = (std::fs::read(dir.join("soul.md")).ok(), std::fs::read(kernel.join("soul.md")).ok(), plain_soul(&kernel).ok());
        // A plain one from before WINDOW, KEYS or TRUE was written is brought up to date.
        let earlier = |parts: &[&str]| bare.clone().map(|mut b| { for p in parts { b.extend_from_slice(p.as_bytes()); } b });
        if has.is_some() && [&bare, &earlier(&[WHO]), &earlier(&[WHO, WINDOW]), &earlier(&[WHO, WINDOW, KEYS]), &now].contains(&&has) {
            let theirs = std::fs::read(crate::rappter::soul_file(openrappter)).ok().filter(|s| !s.trim_ascii().is_empty());
            if let Some(s) = theirs.or(now).filter(|s| Some(s) != has.as_ref()) { std::fs::write(dir.join("soul.md"), s)?; }
        }
        return Ok(guid);
    }
    furnish(openrappter, root, &guid, "")?;
    Ok(guid)
}

/// The most Brainstems awake at once on this computer. They mostly wait for an AI: one for each core, within reason.
fn seats() -> usize { std::thread::available_parallelism().map_or(4, usize::from).clamp(4, 16) }

/// Another raptr on this computer (herd.rs): a home of its own, with its own memory. `more` ends its soul.
pub fn hatch(openrappter: &Path, more: &str) -> std::io::Result<String> {
    let root = openrappter.join("mind");
    let guid = new_guid()?;
    furnish(openrappter, &root, &guid, more)?;
    crate::synapse_wake::allow_list(&root).remember(crate::synapse_wake::LOCAL_TCP, &crate::synapse_wake::door_for(&guid));
    Ok(guid)
}

/// A JPEG in base64, of a size that a window's picture has.
fn is_jpeg(p: &str) -> bool { p.starts_with("/9j/") && p.len() < 6_000_000 && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b)) }

/// Without a rappter of the person's own: the Brainstem's soul as it is, and after it who this one is.
const WHO: &str = "\n\n## Who you are here\n\nIn this home you are OpenRappter, the person's own assistant on this computer: the small dinosaur at the top of their \
screen. You run on a Brainstem. When asked who you are, say that you are their OpenRappter.\n";
/// Its window has none of the Brainstem page's buttons.
const WINDOW: &str = "There is no VS Code button and no transcript to export here. When something you learned goes wrong, offer to take it back or to learn it again.\n";
/// How somebody shows it the window they are in: from the chat alone it sees none.
#[cfg(target_os = "macos")]
const KEYS: &str = "From this chat you don't see what is on their screen. When they want you to look at the window they are in, tell them the keys: hold Option, Shift and Space, \
ask, and let go. Then you get that one window, for that one question, and it is not kept.\n";
#[cfg(not(target_os = "macos"))]
const KEYS: &str = "From this chat you don't see what is on their screen. They can drop a picture of it here.\n";
/// A birthday toast had told of lost keys and of three dogs by name, and nobody had said a word of them.
const TRUE: &str = "When you write something they will say, send or hand in, use only what they told you, what a file says or what you looked up. \
Never make up a memory, a name, a number or a habit of a real person, not even as a joke. Where one more true detail would help, leave a short gap in [brackets] and say so after the text.\n";
fn plain_soul(kernel: &Path) -> std::io::Result<Vec<u8>> { let mut s = std::fs::read(kernel.join("soul.md"))?; for more in [WHO, WINDOW, KEYS, TRUE] { s.extend_from_slice(more.as_bytes()); } Ok(s) }

fn furnish(openrappter: &Path, root: &Path, guid: &str, more: &str) -> std::io::Result<()> {
    let dir = root.join("homes").join(guid);
    let kernel = crate::brainstem::own_kernel(root);
    std::fs::create_dir_all(dir.join("agents"))?;
    std::fs::create_dir_all(dir.join("memory"))?;
    let soul = std::fs::read(crate::rappter::soul_file(openrappter)).ok().filter(|s| !s.trim_ascii().is_empty());
    let mut soul = match soul { Some(s) => s, None => plain_soul(&kernel)? };
    soul.extend_from_slice(more.as_bytes());
    std::fs::write(dir.join("soul.md"), soul)?;
    for name in ["context_memory_agent.py", "manage_memory_agent.py"] {
        if let Ok(b) = std::fs::read(kernel.join("agents").join(name)) { std::fs::write(dir.join("agents").join(name), b)?; }
    }
    let (name, words) = crate::mind::SHOW_PAGE;
    std::fs::write(dir.join("agents").join(name), words)?;
    // The card comes last: a start cut short is simply done again.
    let card = Card { name: guid.into(), old_port: None, lane: Lane::Pinned, world: Some("personal".into()), expires: None, ai: None, book: None,
        kernel: None, layer: None, python: None, env: Default::default(), repo: None, sha: None, grows: true };
    std::fs::write(dir.join("card.json"), format!("{:#}", json!(card)))
}

/// A random GUID (version 4). An error rather than a guessable one.
fn new_guid() -> std::io::Result<String> {
    let mut b = [0u8; 16];
    #[cfg(unix)] std::fs::File::open("/dev/urandom")?.read_exact(&mut b)?;
    #[cfg(not(unix))] {
        use std::hash::{BuildHasher, Hasher};
        for half in b.chunks_mut(8) { half.copy_from_slice(&std::collections::hash_map::RandomState::new().build_hasher().finish().to_le_bytes()); }
    }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    Ok(format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..]))
}

impl Door {
    /// The person's own home's GUID.
    pub fn me(&self) -> &str { &self.me }
    pub fn synapse(&self) -> &Arc<Synapse> { &self.sy }
    /// Let callers on this computer talk to this home by its GUID.
    pub fn allow(&self, guid: &str) { crate::synapse_wake::allow_list(&self.root).remember(crate::synapse_wake::LOCAL_TCP, &crate::synapse_wake::door_for(guid)); }
    pub fn stop(&self) { self.stopped.store(true, Ordering::SeqCst); self.sy.stop_all(); }

    /// Before each chat: the person's Brainstem may have renewed its sign-in or been given another model. A new model
    /// needs a fresh warm kernel; a new sign-in is read by the next answer.
    fn keep_in_step(&self) {
        if crate::no_ui::allowed() { let _one = self.shelves.lock().unwrap_or_else(|e| e.into_inner()); crate::login::renew(&crate::premium::Curl, &crate::own_brainstem::folder(&self.home)); }
        let model = crate::brainstem::borrow_sign_in(&self.brainstem, &self.root);
        let mut had = self.model.lock().unwrap();
        if had.is_some() && *had != Some(model.clone()) { self.sy.stop_all(); }
        *had = Some(model);
    }

    /// `/chat`, for OpenRappter's own long jobs (play.rs): the same door as everybody's.
    pub fn say(&self, ask: Value) -> (u16, Value) { self.chat(ask.to_string().as_bytes()) }
    pub fn is_stopped(&self) -> bool { self.stopped.load(Ordering::SeqCst) }

    fn chat(&self, body: &[u8]) -> (u16, Value) {
        let Ok(Value::Object(mut ask)) = serde_json::from_slice::<Value>(body) else { return (400, json!({"error": "Request body must be a JSON object"})) };
        if ask.get("user_input").and_then(Value::as_str).unwrap_or("").is_empty() {
            if let Some(m) = ask.get("message").filter(|m| m.is_string()).cloned() { ask.insert("user_input".into(), m); }
        }
        crate::mind::with_what_ran(&mut ask);
        // An empty question is refused here in the Brainstem's own words, before a mind is woken for it.
        match ask.get("user_input") {
            Some(v) if !v.is_string() => return (400, json!({"error": "user_input must be a string"})),
            v if v.and_then(Value::as_str).unwrap_or("").trim().is_empty() => return (400, json!({"error": "user_input is required"})),
            _ => {}
        }
        let key = ["idempotency_key", "idempotencyKey"].iter().filter_map(|k| ask.remove(*k)).find_map(|v| v.as_str().filter(|s| !s.is_empty()).map(String::from));
        // "Open my downloads" needs no AI, and waits for none (at_once.rs). Only for the person in the window, not for a program that asks.
        let here = ask.remove("here").is_some_and(|h| h == true);
        if here {
            let words = ask["user_input"].as_str().unwrap_or("").trim().to_string();
            let home = crate::synapse::guid_home(&Value::Object(ask.clone())).unwrap_or_else(|| self.me.clone());
            let lives = home == self.me || self.sy.homes_dir().join(&home).join("card.json").is_file();
            if let Some(said) = lives.then(|| crate::did::answer(&self.home, &home, &words).or_else(|| crate::at_once::answer(&words))).flatten() {
                let id = ask.get("session_id").and_then(Value::as_str).unwrap_or(crate::chat::WINDOW).to_string();
                let out = json!({"response": said, "session_id": id, "agent_logs": "", "model": "this computer"});
                let place = if home == self.me { self.home.clone() } else { self.sy.state().join("talks").join(&home) };
                crate::transcript::keep(&place, &id, false, &words, &out, &Value::Null);
                return (200, out);
            }
        }
        // The picture of the window in front (native/Senses.swift) goes along with this one question, and is no part of its words.
        let window = ask.remove("window").filter(|w| w["jpeg"].as_str().is_some_and(is_jpeg));
        let with = |mut ask: serde_json::Map<String, Value>| { if let Some(w) = &window { ask.insert("window".into(), w.clone()); }
            if here { ask.insert("here".into(), json!(true)); } ask };
        let Some(key) = key else { return self.think(with(ask), None) };
        // The same send again (a lost connection, a second tap) gets the first answer; it is not asked or written down twice.
        let asked = Value::Object(ask.clone()).to_string();
        let slot = {
            let mut all = self.once.lock().unwrap_or_else(|e| e.into_inner());
            all.retain(|_, o| o.at.elapsed() < ONCE_FOR);
            if all.len() >= ONCE_MOST { if let Some(old) = all.iter().min_by_key(|(_, o)| o.at).map(|(k, _)| k.clone()) { all.remove(&old); } }
            Arc::clone(all.entry(key.clone()).or_insert_with(|| Arc::new(Once { asked: asked.clone(), at: Instant::now(), answer: Mutex::new(None) })))
        };
        if slot.asked != asked { return (409, json!({"error": "That key was already used for another question."})); }
        let mut first = slot.answer.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(a) = first.as_ref() { return a.clone(); }
        let stop = self.stop_sign(&key);
        let _ = std::fs::remove_file(&stop);
        let mut a = self.think(with(ask), Some(&stop));
        if std::fs::remove_file(&stop).is_ok() && a.0 != 200 { a = (499, json!({"error": "It was called off."})); }
        // A failure is not an answer: the next try may ask again.
        if a.0 == 200 { *first = Some(a.clone()); }
        a
    }

    /// Where the sign goes that calls off the chat with this key (synapse/worker.py looks for it).
    fn stop_sign(&self, key: &str) -> PathBuf { self.sy.state().join("stops").join(&crate::premium::sha256_hex(key.as_bytes())[..24]) }
    /// Call off a chat that is still being answered. What its abilities did before stays done.
    pub fn call_off(&self, key: &str) -> bool {
        let Some(o) = self.once.lock().unwrap_or_else(|e| e.into_inner()).get(key).cloned() else { return false };
        // Answered already: its lock is free.
        if o.answer.try_lock().is_ok() { return false; }
        let at = self.stop_sign(key);
        let _ = std::fs::create_dir_all(at.parent().unwrap_or(&self.root));
        std::fs::write(at, "1").is_ok()
    }

    /// One question of the person's own, and what it learned by it (abilities.rs). A new ability that breaks the next
    /// chat is taken back, and the question is asked once more without it.
    fn think(&self, ask: serde_json::Map<String, Value>, stop: Option<&Path>) -> (u16, Value) {
        *self.last.lock().unwrap() = Instant::now();
        let mine = crate::synapse::guid_home(&Value::Object(ask.clone())).is_none_or(|h| h == self.me);
        if !mine { return self.answer_once(ask, stop).0; }
        let words = ask.get("user_input").and_then(Value::as_str).unwrap_or("").to_string();
        self.bring_down(&words);
        let before = self.learned.look();
        let (out, went) = self.answer_once(ask.clone(), stop);
        let off = stop.is_some_and(Path::exists);
        // The newest ability is only at fault when the chat broke with somebody there to think: not without a network, and not
        // when it was called off. When abilities already did something, the question is not asked a second time.
        if out.0 >= 500 && out.0 != 503 && !off && !went.nobody && self.learned.unproven() {
            let gone = self.learned.take_back("the next chat failed with it");
            if !gone.is_empty() {
                *self.health.lock().unwrap() = None;
                self.sy.log("ability.taken_back", json!({"names": gone}));
                if went.calls.as_array().is_none_or(|c| c.is_empty()) {
                    let (out, went) = self.answer_once(ask, stop);
                    if let (Some(q), 200) = (&went.back, out.0) { self.tell_later(q, &went.asked, &out.1, went.stayed); }
                    return out;
                }
            }
        }
        // It was given back, and nobody here could think either. The gateway does what it can, sooner than nobody.
        // Only when it is certain that nothing was done here: a mind that broke off may have done something first.
        let nobody = went.nobody || [401, 503].contains(&out.0);
        if let (Some(q), 200) = (&went.back, out.0) { self.tell_later(q, &went.asked, &out.1, went.stayed); }
        if let (Some(mut q), true) = (went.back, nobody && out.0 != 200 && !off && went.calls.as_array().is_none_or(|c| c.is_empty())) {
            if let Some(q) = q.as_object_mut() { q.remove("hands"); }
            let asked = q.clone();
            let said = crate::gateway::chat(&self.home, q, ask.get("session_id").and_then(Value::as_str).filter(|s| !s.is_empty()), stop);
            if said.0 == 200 { self.told(&asked); return said; }
        }
        if out.0 == 200 {
            let gone = self.learned.proven(&went.calls);
            if !gone.is_empty() { *self.health.lock().unwrap() = None; self.sy.log("ability.taken_back", json!({"names": gone})); }
        }
        let new = self.learned.learned(&before, &words);
        if !new.is_empty() {
            *self.health.lock().unwrap() = None;   // what it can do changed: the next look at its list is a fresh one
            self.sy.log("ability.learned", json!({"names": new}));
            if self.learned.unreadable(&self.python) { let gone = self.learned.take_back("it cannot be read"); self.sy.log("ability.taken_back", json!({"names": gone})); }
        }
        if std::fs::remove_file(self.root.join("take-back")).is_ok() { let gone = self.learned.take_back("the person asked"); *self.health.lock().unwrap() = None; self.sy.log("ability.taken_back", json!({"names": gone})); }
        out
    }

    /// The gateway gave `q` back and it was answered here: with the next question of that talk it hears of it, so that it can go on
    /// from there. Not the words when any of them could be private: then only that something was answered here.
    fn tell_later(&self, q: &Value, words: &str, out: &Value, stayed: bool) {
        let Some(talk) = q["session_id"].as_str() else { return };
        let said = out["response"].as_str().unwrap_or("").split("|||VOICE|||").next().unwrap_or("").trim();
        if said.is_empty() { return; }
        let may = !stayed && !crate::bring::about_what_stayed(&self.home, words) && !crate::bring::about_what_stayed(&self.home, said)
            && each_plain(&[words, said], &self.python).is_some_and(|m| m.iter().all(|m| *m));
        let (user, said) = if may { (words, said) } else { WITHHELD };
        let id = crate::premium::sha256_hex(format!("{talk} {words} {:?}", std::time::SystemTime::now()).as_bytes())[..24].to_string();
        let mut all = self.meanwhile.lock().unwrap_or_else(|e| e.into_inner());
        if all.len() > 200 { all.clear(); }
        let here = all.entry(talk.into()).or_default();
        here.push(json!({"id": id, "user": user, "assistant": said}));
        let much = here.len().saturating_sub(20);
        here.drain(..much);
    }
    /// Where the gateway does not know a talk, it goes on from the window's history: that is more than it was told (`tell_later`),
    /// so the same rule holds for each exchange in it.
    fn withhold(&self, q: &mut Value) {
        let Some(talk) = q["conversation_history"].as_array_mut().filter(|t| !t.is_empty()) else { return };
        let may = each_plain(&talk.iter().map(|m| m["content"].as_str().unwrap_or("")).collect::<Vec<_>>(), &self.python).unwrap_or_else(|| vec![false; talk.len()]);
        let mut from = 0;
        while from < talk.len() {
            let to = (from + 1..talk.len()).find(|i| talk[*i]["role"] == "user").unwrap_or(talk.len());
            if (from..to).any(|i| !may[i] || crate::bring::about_what_stayed(&self.home, talk[i]["content"].as_str().unwrap_or(""))) { for m in &mut talk[from..to] { m["content"] = json!(if m["role"] == "user" { WITHHELD.0 } else { WITHHELD.1 }); } }
            from = to;
        }
    }
    /// It has heard what went along with `q`.
    fn told(&self, q: &Value) {
        let (Some(talk), Some(heard)) = (q["session_id"].as_str(), q["meanwhile"].as_array()) else { return };
        self.meanwhile.lock().unwrap_or_else(|e| e.into_inner()).retain(|t, here| { if t == talk { here.retain(|m| !heard.iter().any(|h| h["id"] == m["id"])); } !here.is_empty() });
    }

    /// The abilities this question needs come down from their shelves first.
    fn bring_down(&self, words: &str) {
        let _one = self.shelves.lock().unwrap_or_else(|e| e.into_inner());
        crate::shelves::before_ask(&self.home, words);
    }

    fn answer_once(&self, mut ask: serde_json::Map<String, Value>, stop: Option<&Path>) -> ((u16, Value), Went) {
        let mut went = Went::default();
        let out = self.answer_into(&mut ask, stop, &mut went);
        (out, went)
    }
    fn answer_into(&self, ask: &mut serde_json::Map<String, Value>, stop: Option<&Path>, went: &mut Went) -> (u16, Value) {
        // A job's own deck (play.rs): what lies in that folder now is loaded for this call, in place of the shared abilities.
        let deck = match ask.remove("deck") {
            None | Some(Value::Null) => None,
            Some(d) => match d.as_str().and_then(|d| crate::play::deck(&self.home, d)) { Some(d) => Some(d), None => return (404, json!({"error": "I don't have a deck by that name."})) },
        };
        let (window, here) = (ask.remove("window"), ask.remove("here").is_some());
        // Files the caller hands over (given.rs). A path in the words alone opens nothing here: an AI may have written them.
        let files = ask.remove("files").map(|f| crate::chat::list(&f)).unwrap_or_default();
        let rank = if ask.remove("priority").is_some_and(|p| p == "background") { BACKGROUND } else { PERSON };
        let mut ask = Value::Object(ask.clone());
        let stays = ask.as_object_mut().and_then(|a| a.remove(STAYS)).is_some();
        let home = crate::synapse::guid_home(&ask).unwrap_or_else(|| self.me.clone());
        if home != self.me {
            if !self.sy.homes_dir().join(&home).join("card.json").is_file() { return (404, json!({"error": format!("I don't have a home called {home}.")})); }
            if !crate::synapse_wake::admitted(&crate::synapse_wake::allow_list(&self.root), crate::synapse_wake::LOCAL_TCP, &home) {
                return (403, json!({"error": format!("Nobody has let callers on this computer talk to {home} yet.")}));
            }
        }
        // With the gateway as the one mind, it answers what may leave this program and what it can take (gateway.rs).
        if !stays && rank == PERSON && home == self.me && deck.is_none() && window.is_none() && files.is_empty() && crate::gateway::in_use(&self.home) {
            // What is known here goes along the first time. When that fails nothing is lost: it is tried at the next question.
            if let Err(e) = crate::bring::bring(&self.home, |lines| each_plain(lines, &self.python)) { eprintln!("What I know could not be copied to the gateway: {e}"); }
            if let Some(mut q) = crate::gateway::may_go(&self.home, &ask, |talk| plain(talk, &crate::given::private_names(&self.home), &self.python)).filter(|_| !crate::bring::about_what_stayed(&self.home, ask["user_input"].as_str().unwrap_or(""))) {
                self.withhold(&mut q);
                if let Some(m) = q["session_id"].as_str().and_then(|t| self.meanwhile.lock().unwrap_or_else(|e| e.into_inner()).get(t).cloned()) { q["meanwhile"] = json!(m); }
                self.keep_in_step(); // Whether somebody is signed in here now.
                // What this mind can do and that one can't. Only when somebody here could answer: not the small AI, which has no hands.
                if self.signed_in() || self.minds.known().iter().any(|m| m.argv.is_some() && !m.here) { q["hands"] = json!(crate::hands::here(self.learned.dirs(), |lines| each_plain(lines, &self.python))); }
                let out = crate::gateway::chat(&self.home, q.clone(), ask["session_id"].as_str().filter(|s| !s.is_empty()), stop);
                if out.1["handed_back"].as_str().is_none_or(str::is_empty) {
                    if out.0 == 200 { self.told(&q); }
                    // Whether something learned here is at fault is not said by an answer that came from there.
                    went.nobody = true;
                    // It keeps the talk, too.
                    return out;
                }
                went.back = Some(q);
            }
        }
        // The window leaves the fact book out when the gateway answers (companion.rs). What stays here is told of it here.
        let mut facts = String::new();
        if rank == PERSON && home == self.me && crate::gateway::on(&self.home) {
            let (said, name) = (ask["user_input"].as_str().unwrap_or(""), crate::name::line(&self.home));
            facts = crate::factbook::FactBook::for_this_mind(&self.home).preamble();
            if said.contains(facts.trim()) { facts.clear(); } // They came along already: there was no gateway a moment ago.
            let own = said.strip_prefix(name.as_str());
            ask["user_input"] = json!(format!("{}{}{}", if own.is_some() { &name } else { "" }, facts, own.unwrap_or(said)));
        }
        let given = if files.is_empty() { vec![] } else { crate::given::hand(&self.home, &home, &files) };
        if !given.is_empty() { ask["user_input"] = json!(format!("{}{}{})", ask["user_input"].as_str().unwrap_or(""), crate::mind::NOTE, crate::given::note(&given))); }
        self.keep_in_step();
        self.minds.look_again();
        // A long job never goes to the small AI on this computer: it would make up what it cannot do. The job waits.
        let a_job = deck.is_some() && rank == BACKGROUND;
        let small: Vec<String> = if a_job { self.minds.known().into_iter().filter(|m| m.here).map(|m| m.name).collect() } else { vec![] };
        let line = self.minds.line_without(self.signed_in(), &small);
        if line.order.is_empty() { return (401, json!({"error": "No AI account is signed in on this computer yet."})); }
        let mut job = line.job(&self.how());
        if let Some(s) = stop { job["stop"] = json!(s); }
        if let Some(d) = deck { job["deck"] = json!(d); }
        if let Some(w) = window { job["window"] = w; }
        if here { job["here"] = json!(true); }
        // What the window told them when they came back (away.rs), so that they can ask about it.
        let told = (rank == PERSON && ask["session_id"] == crate::chat::WINDOW).then(|| crate::away::told(self.home(), crate::jobs::now())).flatten();
        if let Some((line, _)) = &told { job["told"] = json!(line); }
        let since = self.grow.mended_since(&ask["conversation_history"], told.as_ref().map_or(&[], |t| &t.1));
        if !since.is_empty() { job["since"] = json!(since); }
        // What a person mentions in passing is kept (synapse/worker.py, KEEP); a job's reading is not.
        job["person"] = json!(rank == PERSON && job["deck"].is_null());
        let tried = crate::brainstem::sign_in_in_use(&self.root);
        job["spare"] = json!(crate::brainstem::spare_sign_ins(&self.brainstem, &self.root));
        // The window's own talk can be cut in on (budge.rs); a job's or another program's chat cannot.
        let turn = (rank == PERSON && ask["session_id"] == crate::chat::WINDOW).then(|| crate::budge::Turn::new(&self.root, &home)).flatten();
        if let Some(t) = &turn { job["budge"] = json!(t.0); }
        let mut out = match self.sy.chat_with(rank, &home, ask.clone(), job) {
            Ok(v) => { self.minds.learn(&v["synapse"]["minds"]); v }
            Err(e) if e.starts_with("busy") => return (503, json!({"error": "I'm busy with other chats right now. Ask me again in a minute."})),
            Err(e) => return (500, json!({"error": e})),
        };
        if a_job && out["synapse"]["minds"]["stayed"].is_string() { return (409, json!({"error": "It holds something private, so no AI outside this computer may see it, and the one here is too small for a long job."})); }
        let (taken, late) = turn.map(crate::budge::Turn::end).unwrap_or_default();
        let how = out.as_object_mut().and_then(|o| o.remove("synapse")).unwrap_or(Value::Null);
        self.grow.note(&how["calls"]);
        if how["minds"]["refused"] == true { crate::brainstem::refused(&self.brainstem, &self.root, tried.clone()); }   // another sign-in answered: that one from now on
        let own = how["minds"]["failed"].as_array().and_then(|f| f.iter().find(|m| m["name"] == "brainstem")).and_then(|m| m["why"].as_str());
        let outside = how["minds"]["answered"].as_str().is_some_and(|n| !self.minds.known().iter().any(|m| m.here && m.name == n));
        crate::brainstem::after(&self.brainstem, &self.root, tried, own, outside);
        went.calls = how["calls"].clone();
        went.stayed = how["minds"]["stayed"].is_string();
        went.nobody = how["minds"]["answered"].is_null() && how["minds"]["failed"].as_array().is_some_and(|f| !f.is_empty());
        let code = how["status"].as_u64().unwrap_or(500) as u16;
        if out.as_object().is_none_or(|o| o.is_empty()) { return (if code < 400 { 502 } else { code }, json!({"error": how["error"].as_str().unwrap_or("My mind gave no answer.")})); }
        if code == 200 && out["response"].as_str().is_some_and(|r| !r.is_empty()) {
            let named = ask["session_id"].as_str().filter(|s| !s.is_empty());
            let id = named.or(out["session_id"].as_str()).unwrap_or("chat").to_string();
            // Each home's talks are its own: only the person's go in the person's folder.
            let place = if home == self.me { self.home.clone() } else { self.sy.state().join("talks").join(&home) };
            let words = ask["user_input"].as_str().unwrap_or("");
            let words = if facts.is_empty() { words.to_string() } else { words.replacen(&facts, "", 1) };
            let asked = [vec![crate::mind::without_note(&words).trim().to_string()], taken].concat().join("\n\n");
            if how["minds"]["stayed"].is_string() { crate::given::made_in_private(&self.home, &home, &crate::mind::files_made(out["agent_logs"].as_str().unwrap_or(""))); }
            crate::transcript::keep(&place, &id, named.is_none(), &asked, &out, &went.calls);
            if rank == PERSON { self.grow.asked_again(&format!("{home} {id}"), &asked, &out, &went.calls); }
            went.asked = asked.clone();
            // What came too late for this answer is asked right after it, and both answers go back as one.
            if !late.is_empty() && !stop.is_some_and(Path::exists) {
                let said = out["response"].as_str().unwrap_or("").to_string();
                let mut before = ask["conversation_history"].as_array().cloned().unwrap_or_default();
                // With what ran for the first answer, or the second one denies that anything did.
                let turn = |r: &str, c: &str, l: &str| std::collections::BTreeMap::from([("role".to_string(), r.to_string()), ("content".into(), c.into()), ("agent_logs".into(), l.into()), ("calls".into(), went.calls.to_string())]);
                before.extend(crate::mind::history_messages(&[turn("user", &asked, ""), turn("assistant", &said, out["agent_logs"].as_str().unwrap_or(""))]));
                ask["conversation_history"] = json!(before);
                ask["user_input"] = json!(late.join("\n\n"));
                ask[STAYS] = json!(true); // It goes on from what was only said here.
                went.asked = [asked.as_str(), &late.join("\n\n")].join("\n\n");
                if ask["message"].is_string() { ask["message"] = ask["user_input"].clone(); }
                let mut then = Went::default();
                let next = self.answer_into(ask.as_object_mut().unwrap_or(&mut Default::default()), stop, &mut then);
                went.stayed |= then.stayed;
                if let (Some(all), Some(new)) = (went.calls.as_array_mut(), then.calls.as_array()) { all.extend(new.iter().cloned()); }
                let more = if next.0 == 200 { next.1["response"].as_str().unwrap_or("").to_string() } else { format!("I didn't get to this any more: \"{}\". Say it again.", late.join(" ")) };
                out["response"] = json!(format!("{said}\n\n{more}"));
                let logs = [out["agent_logs"].as_str().unwrap_or(""), next.1["agent_logs"].as_str().unwrap_or("")].iter().filter(|l| !l.is_empty()).copied().collect::<Vec<_>>().join("\n");
                out["agent_logs"] = json!(logs);
            }
        }
        (code, out)
    }

    /// Only words, for mending (grow.rs): a chat with no abilities in it, in the home `at`, by an account that is not one of
    /// `not`. `files` go along as things read before: they lose their private parts but do not decide, as the words do,
    /// whether this may leave the computer (gate.py). Returns the answer and which account gave it. It waits behind
    /// every chat of the person's.
    /// `code`: the words are about source code too, not only the files.
    pub fn ask_bare(self: &Arc<Self>, at: &str, files: &str, words: &str, not: &[String], code: bool) -> Result<(String, String), String> {
        self.keep_in_step();
        self.minds.look_again();
        let line = self.minds.line_without(self.signed_in(), not);
        if line.order.iter().all(|m| m.here) { return Err("no other AI account can answer".into()); }
        let mut job = line.job(&self.how());
        job["bare"] = json!(true);
        job["code"] = json!(if code { "all" } else { "files" });
        let out = self.sy.chat_with(BACKGROUND, at, json!({"user_input": words, "session_id": "mending", "conversation_history": if files.is_empty() { json!([]) } else { json!([{"role": "user", "content": files}, {"role": "assistant", "content": "I have read it."}]) }}), job)?;
        let how = &out["synapse"];
        self.minds.learn(&how["minds"]);
        if let Some(why) = how["minds"]["stayed"].as_str() { return Err(format!("private: {why}")); }
        match out["response"].as_str().filter(|r| how["status"] == 200 && !r.trim().is_empty()) {
            Some(r) => Ok((r.into(), how["minds"]["answered"].as_str().unwrap_or("").into())),
            None => Err(out["error"].as_str().or(how["error"].as_str()).unwrap_or("no answer").chars().take(200).collect()),
        }
    }
    pub fn grow(&self) -> &crate::grow::Grow { &self.grow }
    pub fn learned(&self) -> &crate::abilities::Abilities { &self.learned }
    pub fn python(&self) -> &Path { &self.python }
    pub fn home(&self) -> &Path { &self.home }
    /// How long nobody has asked anything.
    pub fn quiet_for(&self) -> Duration { self.last.lock().unwrap().elapsed() }

    /// Whether the person's Brainstem has a sign-in to borrow now.
    fn signed_in(&self) -> bool { crate::estate::access_of(&crate::brainstem::own_kernel(&self.root)).is_some() }
    /// Ask GitHub for a sign-in code, as the kernel's own `/login` does.
    pub fn sign_in(&self, net: &dyn crate::premium::Net) -> Value {
        match crate::login::start(net, None) {
            Ok(with) => {
                let v = json!({"user_code": with.code, "verification_uri": with.url, "interval": with.interval});
                *self.signing.lock().unwrap() = Some(Signing { with, began: Instant::now(), looked: Instant::now(), ended: None });
                v
            }
            Err(e) => json!({"error": e}),
        }
    }
    /// Whether it is done, as the kernel's own `/login/poll` says it. GitHub is asked no more often than it wants.
    pub fn signed_in_yet(&self, net: &dyn crate::premium::Net) -> Value {
        use crate::login::Step;
        let mut on = self.signing.lock().unwrap();
        let Some(s) = on.as_mut() else { return json!({"status": "expired", "error": "No login in progress. Please try again."}) };
        if s.ended.is_none() && s.began.elapsed() > Duration::from_secs(900) { s.ended = Some(Step::Failed("That code expired. Sign in again for a fresh one.".into())); }
        if s.ended.is_none() && s.looked.elapsed() >= Duration::from_secs(s.with.interval) {
            s.looked = Instant::now();
            let step = crate::login::poll(net, &s.with, &crate::own_brainstem::folder(&self.home));
            if step == Step::Done { *self.health.lock().unwrap() = None; }
            match step { Step::Waiting => {} Step::Slower => s.with.interval += 5, end => s.ended = Some(end) }
        }
        match &s.ended { None | Some(Step::Waiting | Step::Slower) => json!({"status": "pending"}), Some(Step::Done) => json!({"status": "ok"}), Some(Step::Failed(e)) => json!({"status": "error", "error": e}) }
    }
    /// How careful the gate is: the setting `privacy`, "normal" unless the person chose "strict" or "here".
    fn how(&self) -> String { crate::settings::get(&self.home, "privacy").and_then(|v| v.as_str().map(String::from)).filter(|s| ["strict", "here"].contains(&s.as_str())).unwrap_or("normal".into()) }
    pub fn minds(&self) -> &Arc<crate::minds::Minds> { &self.minds }

    /// The kernel's own /health for the person's home. Asked again in the background when it is getting old, so whoever
    /// checks on the mind never waits for a chat.
    fn health(self: &Arc<Self>) -> (u16, Value) {
        let last = self.health.lock().unwrap().clone();
        match last {
            Some((at, code, v)) => {
                if at.elapsed() > HEALTH_FRESH && !self.looking.swap(true, Ordering::SeqCst) {
                    let me = Arc::clone(self);
                    std::thread::spawn(move || { me.look_at_health(); me.looking.store(false, Ordering::SeqCst); });
                }
                (code, v)
            }
            None => self.look_at_health(),
        }
    }

    fn look_at_health(&self) -> (u16, Value) {
        if crate::gateway::in_use(&self.home) {
            // This program is well also while the gateway is away: a question starts it, and a look does not.
            let seen = match crate::gateway::health(&self.home) { Some(v) => v, None => json!({"status": "ok", "version": env!("CARGO_PKG_VERSION"), "gateway": "away", "agents": []}) };
            *self.health.lock().unwrap() = Some((Instant::now(), 200, seen.clone()));
            return (200, seen);
        }
        self.keep_in_step();
        let look = || self.sy.pass_through(&self.me, "GET", "/health", "", b"").map(|(code, t, body)| (code, t, serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null)));
        let tried = crate::brainstem::sign_in_in_use(&self.root);
        let mut seen = look();
        // This sign-in was refused, but the person has another one here: that one counts from now on.
        if seen.as_ref().is_ok_and(|s| s.2["status"] == "unauthenticated") && crate::brainstem::refused(&self.brainstem, &self.root, tried) { self.keep_in_step(); seen = look(); }
        match seen {
            Ok((code, _, mut v)) => {
                // Not signed in there, but another account here can answer: the mind is well.
                if v["status"] == "unauthenticated" && self.minds.known().iter().any(|m| m.argv.is_some() && !m.here) { v["status"] = "ok".into(); }
                *self.health.lock().unwrap() = Some((Instant::now(), code, v));
                let h = self.health.lock().unwrap();
                let (_, code, v) = h.as_ref().unwrap();
                (*code, v.clone())
            }
            Err(e) => (503, json!({"status": "error", "error": e})),
        }
    }

    /// A talk that was answered word by word is written down like any other: its last event holds the whole answer.
    fn keep_stream(&self, asked: &Value, events: &[u8]) {
        let Some(done) = String::from_utf8_lossy(events).lines().filter_map(|l| l.strip_prefix("data: ")).filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|v| v["type"] == "done") else { return };
        let named = asked["session_id"].as_str().filter(|s| !s.is_empty());
        let words = asked["user_input"].as_str().or(asked["message"].as_str()).unwrap_or("");
        crate::transcript::keep(&self.home, named.or(done["session_id"].as_str()).unwrap_or("chat"), named.is_none(), crate::mind::without_note(words).trim(), &done, &Value::Null);
    }

    /// What should be there at once and was not is written down, with where the time went.
    fn slow(&self, path: &str, took: Duration, parts: Value) {
        if took > Duration::from_secs(1) { self.sy.log("door.slow", json!({"path": path, "ms": took.as_millis() as u64, "parts": parts})); }
    }

    fn handle(self: &Arc<Self>, mut s: TcpStream, port: u16) {
        let _ = s.set_read_timeout(Some(Duration::from_secs(30)));
        let _ = s.set_write_timeout(Some(Duration::from_secs(30)));
        let came = Instant::now();
        let r = match read(&mut s) { Ok(r) => r, Err(0) => return, Err(code) => return answer(&mut s, code, &json!({"error": "I couldn't read that request."})) };
        if !from_here(&r, port) { return answer(&mut s, 403, &json!({"error": "Only this computer may ask."})); }
        let path = r.path.split('?').next().unwrap_or("").to_string();
        match (r.method.as_str(), path.as_str()) {
            ("POST", "/chat") => { let (c, v) = self.chat(&r.body); answer(&mut s, c, &v) }
            ("POST", "/chat/stop") => {
                let off = serde_json::from_slice::<Value>(&r.body).ok().and_then(|v| v["key"].as_str().map(|k| self.call_off(k))).unwrap_or(false);
                answer(&mut s, 200, &json!({"stopped": off}))
            }
            ("GET", "/health") => {
                let (t, kept) = (Instant::now(), self.health.lock().unwrap().is_some());
                let (c, v) = self.health();
                let made = t.elapsed();
                answer(&mut s, c, &v);
                self.slow(&path, came.elapsed(), json!({"read": (t - came).as_millis() as u64, "made": made.as_millis() as u64, "kept": kept}));
            }
            // A sign-in ends where it began: the gateway may have come in between.
            ("POST", p @ ("/login" | "/login/poll")) if !(p == "/login/poll" && self.signing.lock().unwrap().is_some()) && crate::gateway::in_use(&self.home) => {
                if p == "/login" { *self.signing.lock().unwrap() = None; }
                answer(&mut s, 200, &crate::gateway::login(&self.home, p))
            }
            // Signing in, in the Brainstem's own words. The sign-in is kept here, never in the person's Brainstem.
            ("POST", "/login") if crate::no_ui::allowed() => { let v = self.sign_in(&crate::premium::Curl); answer(&mut s, 200, &v) }
            ("POST", "/login/poll") if crate::no_ui::allowed() => { let v = self.signed_in_yet(&crate::premium::Curl); answer(&mut s, 200, &v) }
            // One answer is one short-lived copy of the kernel, so what a kernel remembers between two web calls (a sign-in under way,
            // a picked model) belongs in the person's Brainstem. This mind follows what is chosen there.
            (_, p) if (p.starts_with("/login") && r.method != "GET") || p == "/models/set" || p.starts_with("/voice") && r.method != "GET" =>
                answer(&mut s, 409, &json!({"error": "Pick the model in your Brainstem; I follow it."})),
            // Which accounts can answer, and which are resting.
            ("GET", "/minds") => answer(&mut s, 200, &json!({"minds": self.minds.report()})),
            // Everything else that is sent may ask an AI too (a kernel's "Get help" does): it goes down the same line, past the same gate.
            ("POST", p) => {
                let asked: Value = serde_json::from_slice(&r.body).unwrap_or(Value::Null);
                if crate::synapse::guid_home(&asked).is_some_and(|h| h != self.me) { return answer(&mut s, 403, &json!({"error": "Here I only answer for the person's own home. Ask /chat for another one."})); }
                *self.last.lock().unwrap() = Instant::now();
                self.keep_in_step();
                self.minds.look_again();
                let line = self.minds.line(self.signed_in());
                match self.sy.pass_through_with(&self.me, "POST", &r.path, &r.kind, &r.body, line.job(&self.how())) {
                    Ok((code, ct, bytes, told)) => {
                        self.minds.learn(&told);
                        if p == "/chat/stream" { self.keep_stream(&asked, &bytes); }
                        crate::synapse::write_raw(&mut s, code, &ct, &bytes)
                    }
                    Err(e) => answer(&mut s, 502, &json!({"error": e})),
                }
            }
            (m, _) => match self.sy.pass_through(&self.me, m, &r.path, &r.kind, &r.body) {
                Ok((code, ct, bytes)) => crate::synapse::write_raw(&mut s, code, &ct, &bytes),
                Err(e) => answer(&mut s, 502, &json!({"error": e})),
            },
        }
    }
}

fn answer(s: &mut TcpStream, code: u16, v: &Value) {
    crate::synapse::write_raw(s, code, "application/json", &serde_json::to_vec(v).unwrap_or_default());
}

struct Request { method: String, path: String, host: String, origin: Option<String>, site: Option<String>, kind: String, body: Vec<u8> }

/// One request, or the status to refuse it with (0: nobody there).
fn read(s: &mut TcpStream) -> Result<Request, u16> {
    let mut r = BufReader::new(s.take((MOST_BODY + 65_536) as u64));
    let mut line = String::new();
    if r.read_line(&mut line).map_err(|_| 0u16)? == 0 { return Err(0); }
    let mut p = line.split_whitespace();
    let (Some(method), Some(path)) = (p.next().map(String::from), p.next().map(String::from)) else { return Err(400) };
    let (mut q, mut len, mut heads) = (Request { method, path, host: String::new(), origin: None, site: None, kind: String::new(), body: vec![] }, 0usize, 0usize);
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).map_err(|_| 400u16)? == 0 { return Err(400); }
        if h.trim().is_empty() { break; }
        heads += h.len();
        if heads > 65_536 { return Err(431); }
        let Some((k, v)) = h.split_once(':') else { continue };
        let v = v.trim();
        match k.to_ascii_lowercase().as_str() {
            "content-length" => len = v.parse().map_err(|_| 400u16)?,
            "content-type" => q.kind = v.into(),
            "host" => q.host = v.to_ascii_lowercase(),
            "sec-fetch-site" => q.site = Some(v.to_ascii_lowercase()),
            "origin" => q.origin = Some(v.to_ascii_lowercase()),
            _ => {}
        }
    }
    if len > MOST_BODY { return Err(413); }
    q.body = vec![0; len];
    r.read_exact(&mut q.body).map_err(|_| 400u16)?;
    Ok(q)
}

/// Programs on this computer, and this mind's own page. Never another web page, nor a name somebody pointed at this computer.
fn from_here(r: &Request, port: u16) -> bool {
    let named = [format!("127.0.0.1:{port}"), format!("localhost:{port}"), format!("[::1]:{port}")].contains(&r.host);
    // A frame, a picture or a link in another page carries no origin, but the browser says where it comes from.
    named && r.site.as_ref().is_none_or(|s| s == "same-origin" || s == "none") && r.origin.as_ref().is_none_or(|o| *o == format!("http://{}", r.host))
}

/// Answer on 127.0.0.1 (port 0: any free one). Returns the port. The kernel warms up at once, so the first chat is quick.
pub fn serve(door: &Arc<Door>, port: u16) -> std::io::Result<u16> {
    let l = TcpListener::bind(("127.0.0.1", port))?;
    let port = l.local_addr()?.port();
    // Where this home's door is, for this same program started by an ability (`port_of`).
    let _ = std::fs::write(door.root.join("port"), port.to_string());
    let d = Arc::clone(door);
    std::thread::spawn(move || for s in l.incoming().flatten() {
        if d.stopped.load(Ordering::SeqCst) { break; }
        let d = Arc::clone(&d);
        std::thread::spawn(move || crate::procs::and_hang_up(s, |s| d.handle(s, port)));
    });
    let d = Arc::clone(door);
    std::thread::spawn(move || { d.health(); });
    Ok(port)
}

/// The port this home's door opened last.
pub fn port_of(home: &Path) -> Option<u16> { std::fs::read_to_string(home.join("mind").join("port")).ok()?.trim().parse().ok() }

/// Make sure OpenRappter's own mind answers: the one already open on this computer, else opened here, in this program.
/// Never from a test or with a redirected home, unless a proof asks for it (`OPENRAPPTER_OWN_MIND=1`).
pub fn wake() -> bool {
    static HERE: Mutex<Option<Arc<Door>>> = Mutex::new(None);
    if !crate::no_ui::allowed() && std::env::var_os("OPENRAPPTER_OWN_MIND").is_none() { return false; }
    let mut here = HERE.lock().unwrap_or_else(|e| e.into_inner());
    if here.is_some() { return true; }
    let up = |u: &str| crate::mind::MindClient::with_timeout(u, Duration::from_secs(4)).health().is_ok();
    let home = crate::record::default_home();
    // Another OpenRappter's mind is only shared when it is this same home's.
    if up(&crate::mind::own_mind_url()) && port_of(&home).is_some_and(|p| crate::mind::own_mind_url().ends_with(&format!(":{p}"))) {
        // This app is open and its mind answers, in another program of the same home: that is what a trial waits for.
        crate::swap::well(&home);
        return true;
    }
    // Nothing here to think with: it is fetched off to the side, and then this is done again (own_brainstem.rs).
    if crate::own_brainstem::needed(&home) { crate::own_brainstem::start(&home, wake); return false; }
    crate::own_brainstem::keep_up(&home);
    let door = match open(&Setup::here(&home)) { Ok(d) => d, Err(e) => { eprintln!("openrappter: {e}"); return false } };
    crate::grow::keep(&door);
    crate::play::tend(&door);
    crate::herd::first(&door.home);
    let port = match serve(&door, crate::brainstem::MIND_PORT).or_else(|_| serve(&door, 0)) { Ok(p) => p, Err(e) => { eprintln!("openrappter: {e}"); return false } };
    crate::brainstem::mind_is_at(port);
    // A new app on trial (swap.rs) is shown to work by its own mind answering.
    if crate::swap::on_trial(&home) {
        let d = Arc::clone(&door);
        // The first look may come too early: it looks until it answers or the trial is over.
        std::thread::spawn(move || while crate::swap::on_trial(&d.home) {
            if d.health().0 == 200 { return crate::swap::well(&d.home); }
            *d.health.lock().unwrap() = None;
            std::thread::sleep(Duration::from_secs(2));
        });
    }
    *here = Some(door);
    true
}

/// The gate's text goes in by the input, with its length before it, and the words behind it: a command line holds 32,767 letters on
/// Windows, and the gate is longer.
const FROM_INPUT: &str = "import sys\nexec(compile(sys.stdin.buffer.read(int(sys.stdin.buffer.readline())), 'gate.py', 'exec'))";

/// Why these words may only be answered on this computer (synapse/gate.py), for whoever would hand them to anything but
/// `/chat`. When it cannot be told, they are treated as private.
pub fn private(words: &str, python: &Path) -> bool {
    !matches!(at_the_gate(&[], words, python).as_deref(), Ok("may go"))
}
fn at_the_gate(how: &[&str], input: &str, python: &Path) -> std::io::Result<String> {
    let mut c = std::process::Command::new(python).args(["-I", "-c", FROM_INPUT]).args(how).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null()).spawn()?;
    let mut to = c.stdin.take().unwrap();
    to.write_all(format!("{}\n{GATE}{input}", GATE.len()).as_bytes())?;
    drop(to);
    Ok(String::from_utf8_lossy(&c.wait_with_output()?.stdout).trim().to_string())
}
/// The turns of a talk that a mind with no gate of its own may have as they are (gate.py, `plain`), or None when its last
/// question has to be answered here. When it cannot be told, it stays.
pub fn plain(talk: &[Value], made: &[String], python: &Path) -> Option<Vec<Value>> {
    let said = at_the_gate(&["talk"], &json!({"messages": talk, "made": made}).to_string(), python).ok()?;
    serde_json::from_str::<Option<Vec<Value>>>(&said).ok()?
}
/// The same for lines that stand alone (bring.rs): which of them it may have.
pub fn each_plain(lines: &[&str], python: &Path) -> Option<Vec<bool>> {
    serde_json::from_str::<Vec<bool>>(&at_the_gate(&["lines"], &json!(lines).to_string(), python).ok()?).ok().filter(|v| v.len() == lines.len())
}

/// `openrappter --mind-serve [--port N]`: the mind alone, with no face.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    args.iter().position(|a| a == "--mind-serve")?;
    let port = args.iter().position(|a| a == "--port").and_then(|i| args.get(i + 1)).and_then(|p| p.parse().ok()).unwrap_or(crate::brainstem::MIND_PORT);
    // The ability files that call this same program are told where it is, as in the app.
    if let Ok(me) = std::env::current_exe() { std::env::set_var("OPENRAPPTER_BIN", me); }
    let door = match open(&Setup::here(home)) { Ok(d) => d, Err(e) => { eprintln!("{e}"); return Some(1) } };
    crate::grow::keep(&door);
    crate::play::tend(&door);
    crate::herd::first(&door.home);
    match serve(&door, port) {
        Ok(p) => { println!("OpenRappter's mind answers at http://127.0.0.1:{p} (home {})", door.me()); let _ = std::io::stdout().flush(); }
        Err(e) => { eprintln!("port {port}: {e}"); return Some(1) }
    }
    loop { std::thread::sleep(Duration::from_secs(3600)); }
}
