//! The chat window's bridge (ui/chat.html ⇄ the Mac face), with nothing of AppKit in it so every action can be run
//! in a test. One JSON message from the page comes in; what the face must do comes out as `Effect`s. The page's
//! contract is in its header: hello, desk, inbox, inbox-act, open, signin, copy, badge. Replies go back as
//! `rappter.reply({id, ...})`, pushes as `rappter.event({...})` (chat.rs makes both scripts).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Hands a script to the page from any thread (the face queues it for the main thread).
pub type Sink = Box<dyn Fn(String) + Send + Sync>;
/// Work that must not block the main thread: run it with a sink for the scripts it makes.
pub type Job = Box<dyn FnOnce(&Sink) + Send>;

pub enum Effect {
    /// Run in the page now.
    Js(String),
    /// Open a saved artifact or receipt, in the background (`open -g`): never takes the keyboard or the pointer.
    OpenPath(PathBuf),
    /// A finished mail, in the person's mail program (mail.rs).
    Mail(crate::mail::Draft),
    /// Open GitHub's sign-in page, in the background.
    OpenUrl(String),
    Copy(String),
    /// Everything in the window larger or smaller, 1.0 as it comes.
    Size(f64),
    /// Finished items waiting, for the menu-bar badge.
    Badge(usize),
    Background(Job),
    /// Start or stop hearing for the window's round button; the reply goes to this request.
    Ears(bool, String),
    /// Say this aloud and listen meanwhile (`say_over`): the words and the page's request.
    SayOver(String, String),
    /// The person pressed an answer on the card that asks.
    Answer { need: String, label: String },
    /// Open one of the computer's own settings pages.
    Settings(&'static str),
    /// Escape at the end: the window goes away.
    Hide,
    /// Show a kept page in a window of its own: the person pressed for it.
    Page(String),
}

/// The settings page behind "Open the setting" when it cannot hear.
fn pane(name: &str) -> Option<&'static str> {
    Some(match name {
        "Microphone" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        "SpeechRecognition" => "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition",
        "Sound" => "x-apple.systempreferences:com.apple.Sound-Settings.extension",
        _ => return None,
    })
}

/// Hold to talk in the window: `on` listens and sends the words as they come, else it hands over what was heard.
pub fn ears(senses: std::sync::Arc<dyn crate::senses::Senses>, on: bool, id: String) -> Job {
    use crate::creature::HearingPermission as May;
    use crate::senses::Deaf;
    static TURN: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(1 << 40);   // never one of the creature's own
    Box::new(move |sink| {
        let reply = |r: Value| sink(crate::chat::reply_script(&id, r));
        let no = |words: &str, pane: &str| reply(json!({"ok": false, "sentence": words, "open": {"label": "Open the setting", "pane": pane}}));
        if !on { return reply(json!({"ok": true, "words": senses.heard(TURN.load(std::sync::atomic::Ordering::SeqCst)).trim()})); }
        crate::voice::stop();   // whoever talks has the floor
        match senses.may_hear() {
            May::Microphone => return no("To hear you, I need permission to use your microphone.", "Microphone"),
            May::Speech => return no("To understand you, I need permission to turn speech into words.", "SpeechRecognition"),
            May::Allowed => {}
        }
        let turn = TURN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let heard = |_: i64, words: String| if let Ok(mut q) = HEARD.lock() { q.push(crate::chat::event_script(&json!({"type": "hear", "words": words}))); };
        match senses.listen(turn, std::sync::Arc::new(heard)) {
            Ok(()) => reply(json!({"ok": true})),
            Err(Deaf::NoMicrophone) => no("I can't hear a microphone. Pick one, then try again.", "Sound"),
            Err(Deaf::NoRecognizer) => reply(json!({"ok": false, "sentence": "I can't turn speech into words right now. Type to me."})),
        }
    })
}
/// A talk hands free: it says its answer and listens meanwhile. Whoever talks over it is heard out, and what they said comes
/// back with the reply (`asked`; empty: they only wanted it quiet), and how far its voice came (`heard`).
pub fn say_over(senses: std::sync::Arc<dyn crate::senses::Senses>, home: PathBuf, words: String, id: String) -> Job {
    Box::new(move |sink| {
        crate::voice::stop();
        let over = crate::driver::hear_over(senses, &words, |so_far, _| if let Ok(mut q) = HEARD.lock() { q.push(crate::chat::event_script(&json!({"type": "hear", "over": true, "words": so_far.unwrap_or_default()}))); });
        let said = crate::voice::say_until(&home, &words);
        let mut r = match said { Ok(None) => json!({"ok": true}), Ok(Some(h)) => json!({"ok": true, "heard": h}), Err(_) => json!({"ok": false}) };
        if let Some(asked) = over() { r["asked"] = json!(asked.unwrap_or_default()); }
        sink(crate::chat::reply_script(&id, r))
    })
}
/// Words heard so far, for the page (they come from the ears' own thread).
pub static HEARD: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// An answer as it is said aloud: without the marks of writing, and not longer than a person listens.
pub fn aloud(words: &str) -> String {
    let (mut code, mut table) = (false, false);
    let plain: Vec<String> = words.lines()
        .filter_map(|l| {
            if l.trim_start().starts_with("```") { code = !code; return None; }
            if code { return None; }
            // A table is for the eyes.
            let before = std::mem::replace(&mut table, l.trim_start().starts_with('|'));
            if !table { Some(l) } else { (!before).then_some("The table is on the screen.") }
        })
        .map(|l| l.trim().trim_start_matches(['#', '-', '>', ' ']).replace(['*', '`', '_'], "")).filter(|l| !l.is_empty())
        .map(|l| if l.ends_with(['.', '!', '?', ':', ',']) { l } else { format!("{l}.") }).collect();
    let all = plain.join(" ");
    if all.chars().count() <= 600 { return all; }
    let cut: String = all.chars().take(600).collect();
    let end = cut.rfind(['.', '!', '?']).map_or(cut.len(), |i| i + 1);
    format!("{} The rest is on the screen.", &cut[..end])
}

impl std::fmt::Debug for Effect {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Effect::Ears(on, _) => write!(f, "Ears({on})"), Effect::SayOver(..) => write!(f, "SayOver"), Effect::Answer { need, label } => write!(f, "Answer({need}, {label})"),
            Effect::Settings(p) => write!(f, "Settings({p})"), Effect::Hide => write!(f, "Hide"), Effect::Page(s) => write!(f, "Page({s})"),
            Effect::Js(s) => write!(f, "Js({s})"), Effect::OpenPath(p) => write!(f, "OpenPath({})", p.display()),
            Effect::OpenUrl(u) => write!(f, "OpenUrl({u})"), Effect::Mail(d) => write!(f, "Mail({})", d.json()), Effect::Copy(t) => write!(f, "Copy({t})"),
            Effect::Badge(n) => write!(f, "Badge({n})"), Effect::Size(s) => write!(f, "Size({s})"), Effect::Background(_) => write!(f, "Background"),
        }
    }
}

/// Signed in for the thread: the own Brainstem or the global one holds a sign-in, a Brainstem was chosen with `--estate use`, or a
/// helper (Copilot CLI, Claude Code) is the mind.
pub fn signed_in(home: &Path) -> bool {
    (crate::estate::own_signed_in(home) || crate::brainstem::signed_in()) && !crate::brainstem::turned_down(home) || crate::estate::chosen(home).is_some() || crate::helper_mind::chosen(home).is_some()
}

/// Only an existing, absolute path that is a file or folder of this person's opens; nothing else is passed on.
fn openable(p: &str) -> Option<PathBuf> {
    let path = PathBuf::from(p);
    (path.is_absolute() && !p.contains('\n') && path.exists()).then_some(path)
}

/// The page sees it read, type, stop and type on while the answer is awaited (pace.rs).
fn paced(home: &Path, who: &str, id: &str, sink: &Sink, work: impl FnOnce() -> Value) -> Value {
    crate::pace::tell(&home.join("mind"), who, id, &|ev| sink(crate::chat::event_script(&ev)), work)
}

/// One message from the page.
pub fn handle(home: &Path, raw: &str) -> Vec<Effect> {
    let Ok(m) = serde_json::from_str::<Value>(raw) else { return vec![] };
    let id = m["id"].as_str().unwrap_or("").to_string();
    let reply = |r: Value| Effect::Js(crate::chat::reply_script(&id, r));
    match m["t"].as_str().unwrap_or("") {
        "hello" => {
            let mut h = crate::chat::hello(home);
            h["signed_in"] = json!(signed_in(home));
            h["assistant"] = assistant(home);
            if let Some(w) = crate::own_brainstem::words() { h["getting"] = json!(w); }
            let signed_in = h["signed_in"] == json!(true);
            // With no account the AI of this computer itself may answer: then it can think, only not as well.
            if !signed_in { h["small"] = json!(crate::here_mind::ready()); }
            let mut all = vec![reply(h)];
            // Another account of the person's may answer (Claude Code): then nothing needs signing in. Finding out takes a moment.
            if !signed_in { let root = home.to_owned(); all.push(Effect::Background(Box::new(move |sink| if crate::minds::outside(&root) { sink(crate::chat::event_script(&json!({"type": "auth", "signed_in": true}))) }))); }
            all
        }
        "device-status" | "helpers" | "new-helper" | "open-helper" | "ask-helper"
        | "export-helper" | "interruptions" | "preview-chat" | "keep-chat" | "continue-chat"
        | "import-wingman" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| {
                let result = crate::helpers::handle(&root, &m)
                    .unwrap_or_else(|line| json!({"ok":false,"sentence":line}));
                sink(crate::chat::reply_script(&id, result));
            }))]
        }
        "ask-raptr" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| {
                let who = m["key"].as_str().filter(|k| !k.is_empty()).map(String::from).unwrap_or_else(|| crate::herd::me(&root));
                let r = paced(&root, &who, &id, sink, || crate::herd::handle(&root, &m));
                sink(crate::chat::reply_script(&id, r))
            }))]
        }
        "herd" | "herd-seen" | "first-herd" | "herd-computers" | "hatch" | "let-go" | "come-back" | "open-raptr" | "give-card" | "forget-card" | "card-back" | "known" | "known-fix" | "known-forget" | "known-back" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::herd::handle(&root, &m)))))]
        }
        // The person cuts in while an answer is being worked on (budge.rs). Not ok: there is none, so it is asked by itself.
        "budge" => {
            let who = m["key"].as_str().filter(|k| !k.is_empty()).map(String::from).unwrap_or_else(|| crate::herd::me(home));
            vec![reply(json!({"ok": crate::budge::say(&home.join("mind"), &who, m["words"].as_str().unwrap_or(""))}))]
        }
        // The window was opened, or the person said something in it (away.rs).
        "away" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::away::handle(&root, &m, crate::jobs::now())))))]
        }
        "jobs" | "stop-job" | "tell-job" | "job-now" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::play::handle(&root, &m)))))]
        }
        // The person's yes or no to one press in another program (press.rs).
        "press-yes" | "press-no" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::press::handle(&root, &m)))))]
        }
        // The person gives it what it asked to read, or not (let_read.rs).
        "let-yes" | "let-no" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::let_read::handle(&root, &m)))))]
        }
        // The way back of one thing it did (did.rs).
        "show-kept" => match crate::did::kept_at(home, m["who"].as_str().unwrap_or(""), m["key"].as_str().unwrap_or("")) {
            Some(p) => vec![reply(json!({"ok": true})), Effect::OpenPath(p)], None => vec![reply(json!({"ok": false}))],
        },
        "did-back" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::did::handle(&root, &m)))))]
        }
        // The person's word on a list of files to move (filing.rs). It comes from here and from nowhere else.
        "file-yes" | "file-no" | "file-always" | "file-back" | "file-pics" | "keep-made" | "made-text" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::filing::handle(&root, &m)))))]
        }
        "assistants" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| {
                let offer = crate::onboard::client_offer(&root, None);
                sink(crate::chat::reply_script(&id, json!({"offer":offer})));
            }))]
        }
        "choose" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| {
                let result = match (m["ticket"].as_str(), m["index"].as_u64()) {
                    (Some(key), Some(i)) if key.len() == 32 => crate::onboard::connect(&root, &format!("{key} {i}"), false),
                    _ if m["disconnect"] == true && assistant(&root) == m["assistant"] && m["assistant"].is_object() =>
                        crate::onboard::answer(&root, "disconnect my ai").unwrap_or_default(),
                    _ => "Nothing changed. Choose an assistant again.".into(),
                };
                sink(crate::chat::reply_script(&id, json!({"assistant":assistant(&root),"sentence":plain(&result)})));
            }))]
        }
        "message" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| {
                let selected = crate::settings::get(&root, "relay").unwrap_or_default();
                let words = m["words"].as_str().unwrap_or("").trim();
                let result = if !words.is_empty() && selected["thread"].is_string()
                    && selected["thread"] == m["assistant"]["thread"] && selected["name"] == m["assistant"]["name"] {
                    crate::onboard::relay(&root, words, &selected)
                } else {
                    "Nothing sent. Choose who should answer and try again.".into()
                };
                sink(crate::chat::reply_script(&id, json!({"sentence":plain(&result)})));
            }))]
        }
        "inbox" => vec![reply(json!({"items": crate::chat::inbox(home)}))],
        "inbox-act" => {
            // The page sends the item as `item` (`id` is its request number); `id` alone is read only without `item`.
            let item = m["item"].as_str().unwrap_or("");
            let ok = crate::chat::act(home, item, m["act"].as_str().unwrap_or(""), m["text"].as_str());
            let left = crate::chat::inbox(home).len();
            vec![reply(json!({"ok": ok})), Effect::Badge(left)]
        }
        // No pings (owner, 2026-12-23): a finished job shows in the chat and in the tooltip. A proof run with no UI
        // (scripts/proof-chat-window.sh) reads here what its page says.
        "notify" => { if !crate::no_ui::allowed() { eprintln!("page: {}", m["text"].as_str().unwrap_or("")); } vec![] }
        "badge" => vec![Effect::Badge(m["n"].as_u64().unwrap_or(0) as usize)],
        "text-size" => { let s = crate::chat::text_size_by(home, m["by"].as_i64().unwrap_or(0)); vec![reply(json!({"ok": true, "size": s})), Effect::Size(s)] }
        "copy" => m["text"].as_str().filter(|t| !t.is_empty() && t.len() < 200_000).map(|t| vec![Effect::Copy(t.into())]).unwrap_or_default(),
        "open" => {
            if let Some(p) = m["path"].as_str().and_then(openable) { return vec![Effect::OpenPath(p)]; }
            if let Some(u) = m["url"].as_str().filter(|u| u.starts_with("https://github.com/") || crate::chat::was_shown(u)) { return vec![Effect::OpenUrl(u.into())]; }
            vec![]
        }
        "open-read" => m["path"].as_str().and_then(|p| crate::filing::to_open(home, p)).map(|p| vec![match crate::mail::read(home, &p) { Some(d) if cfg!(target_os = "macos") => Effect::Mail(d), _ => Effect::OpenPath(p) }]).unwrap_or_else(|| vec![reply(json!({"ok": false}))]),
        // A page that came with an answer: asked for by its fingerprint, shown in a frame with no way out (ui_page.rs).
        "page" => {
            let (root, sha) = (home.to_owned(), m["sha"].as_str().unwrap_or("").to_string());
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, match crate::ui_page::place_of(&root, &sha) { Some(at) => json!({"ok": true, "at": at}), None => json!({"ok": false}) }))))]
        }
        "page-keep" => { let _ = crate::ui_page::save_in_talk(home, m["sha"].as_str().unwrap_or(""), m["content"].as_str().unwrap_or("")); vec![] }
        "page-window" => m["sha"].as_str().filter(|s| crate::ui_page::page_path(home, s).is_some_and(|p| p.is_file())).map(|s| vec![Effect::Page(s.into())]).unwrap_or_default(),
        // A picture that was pasted, or a file that came without its path: kept, so that it can be read (given.rs).
        "hand-over" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| {
                let at = crate::given::keep(&root, m["name"].as_str().unwrap_or(""), m["b64"].as_str().unwrap_or(""));
                sink(crate::chat::reply_script(&id, json!({"ok": at.is_some(), "path": at})));
            }))]
        }
        "past" => vec![reply(crate::chat::past(home))],
        "ears" => vec![Effect::Ears(m["on"] == true, id)],
        "speak" => {
            let (root, words) = (home.to_owned(), aloud(m["words"].as_str().unwrap_or("")));
            if m["over"] == true && !words.is_empty() { return vec![Effect::SayOver(words, id)]; }
            vec![Effect::Background(Box::new(move |sink| {
                crate::voice::stop();
                let said = if words.is_empty() { Err(String::new()) } else { crate::voice::say_until(&root, &words) };
                // `heard`: it was cut off, and this is as far as it came. The next question takes it along.
                sink(crate::chat::reply_script(&id, match said { Ok(None) => json!({"ok": true}), Ok(Some(h)) => json!({"ok": true, "heard": h}), Err(_) => json!({"ok": false}) }));
            }))]
        }
        "need" => match (m["need"].as_str(), m["label"].as_str()) {
            (Some(n), Some(l)) => vec![Effect::Answer { need: n.into(), label: l.into() }],
            _ => vec![],
        },
        "settings" => m["pane"].as_str().and_then(pane).map(|p| vec![Effect::Settings(p)]).unwrap_or_default(),
        "hide" => vec![Effect::Hide],
        "desk" => {
            // Words name the person's files ("plan my day from todo.txt"): they are read from the person's home,
            // never from the app's own folder.
            let words = m["words"].as_str().unwrap_or("").to_string();
            let heard = m["heard"].as_str().map(String::from);
            let files = crate::chat::list(&m["files"]);
            let cwd = files.first().map(PathBuf::from).filter(|p| p.is_absolute())
                .map(|p| if p.is_dir() { p } else { p.parent().map(Path::to_path_buf).unwrap_or(p) }).unwrap_or_else(crate::needs::home);
            let at = home.to_path_buf();
            vec![Effect::Background(Box::new(move |sink: &Sink| {
                let r = paced(&at, &crate::herd::me(&at), &id, sink, || crate::chat::answer_after(heard.as_deref(), &words, &files, &cwd, &crate::mind::own_mind_url(), &at));
                sink(crate::chat::reply_script(&id, r))
            }))]
        }
        "signin" => vec![Effect::Background(sign_in_job(home.to_path_buf(), crate::premium::Curl, std::time::Duration::from_secs(1)))],
        _ => vec![],
    }
}

fn assistant(home: &Path) -> Value {
    match crate::settings::get(home, "relay") {
        Some(c) if c["thread"].is_string() && c["name"].is_string() => json!({"name":c["name"],"thread":c["thread"]}),
        _ => Value::Null,
    }
}

fn plain(answer: &str) -> &str {
    answer.split(crate::ui_page::MARK).next().unwrap_or_default().trim()
}

/// The thread's sign-in (login.rs): the code card first, then one look every few seconds, the card updated in place,
/// and `{type:"auth", signed_in:true}` once done. Ten minutes at most.
pub fn sign_in_job<N: crate::premium::Net + Send + 'static>(home: PathBuf, net: N, tick: std::time::Duration) -> Job {
    use crate::login::{card_event, poll, start, Step};
    Box::new(move |sink: &Sink| {
        let push = |ev: Value| sink(crate::chat::event_script(&ev));
        let mind = std::env::var("OPENRAPPTER_MIND").ok().filter(|s| !s.is_empty())
            .or_else(|| crate::estate::chosen_checked(&home))
            .into_iter().chain([crate::mind::own_mind_url()])
            .find(|u| crate::mind::MindClient::with_timeout(u, std::time::Duration::from_secs(3)).health().is_ok());
        // No GitHub and no Brainstem /login from a test, a proof or a redirected HOME (no_ui.rs). A test's own fake
        // Brainstem on loopback may answer when it says so; with no Brainstem there is never a fall-back to GitHub.
        if !crate::no_ui::allowed() && !crate::login::fake_mind_ok(mind.as_deref()) {
            crate::no_ui::allow_or_say("asked for a sign-in code and waited for you to type it on GitHub");
            return push(card_event(None, &Step::Failed("Signing in is switched off here (no side effects).".into())));
        }
        let s = match start(&net, mind.as_deref()) { Ok(s) => s, Err(why) => return push(card_event(None, &Step::Failed(why))) };
        push(card_event(Some(&s), &Step::Waiting));
        let own = crate::own_brainstem::folder(&home);   // never into the person's own Brainstem
        let rounds = (600 / s.interval.max(1)).max(1);
        for _ in 0..rounds {
            std::thread::sleep(tick * s.interval as u32);
            match poll(&net, &s, &own) {
                Step::Waiting => continue,
                Step::Slower => { std::thread::sleep(tick * 5); continue }
                Step::Done => {
                    let _ = crate::record::log_in(&home, &crate::record::Event::new("you", "sign-in", "Signed in from the chat window"));
                    push(card_event(Some(&s), &Step::Done));
                    return push(json!({"type": "auth", "signed_in": true}));
                }
                failed => return push(card_event(Some(&s), &failed)),
            }
        }
        push(card_event(Some(&s), &Step::Failed("That code expired. Sign in again for a fresh one.".into())));
    })
}

/// New finished items since `seen`, each as a `done` event; `seen` is updated.
pub fn new_items(home: &Path, seen: &mut Vec<String>) -> (Vec<String>, usize) {
    let items = crate::chat::inbox(home);
    let mut out = vec![];
    for it in &items {
        let k = it["id"].as_str().unwrap_or("").to_string();
        if !seen.contains(&k) { out.push(crate::chat::event_script(&json!({"type": "done", "item": it}))); seen.push(k); }
    }
    (out, items.len())
}

/// Whether a real system notification may be posted: only from the real app with the account's own HOME, never with
/// `OPENRAPPTER_TEST`/`OPENRAPPTER_NO_UI` set or HOME redirected (no_ui.rs).
pub fn notify_allowed(home_env: Option<&str>, account_home: Option<&str>, test_flag: bool) -> bool {
    crate::no_ui::decide(false, test_flag, home_env, account_home)
}

pub fn notify_allowed_now() -> bool { crate::no_ui::allowed() }
