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
    /// Open GitHub's sign-in page, in the background.
    OpenUrl(String),
    Copy(String),
    /// Finished items waiting, for the menu-bar badge.
    Badge(usize),
    Background(Job),
}

impl std::fmt::Debug for Effect {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Effect::Js(s) => write!(f, "Js({s})"), Effect::OpenPath(p) => write!(f, "OpenPath({})", p.display()),
            Effect::OpenUrl(u) => write!(f, "OpenUrl({u})"), Effect::Copy(t) => write!(f, "Copy({t})"),
            Effect::Badge(n) => write!(f, "Badge({n})"), Effect::Background(_) => write!(f, "Background"),
        }
    }
}

/// Signed in for the thread: the own Brainstem holds a sign-in, a Brainstem was chosen with `--estate use`, or a
/// helper (Copilot CLI, Claude Code) is the mind.
pub fn signed_in(home: &Path) -> bool {
    crate::estate::own_signed_in(home) || crate::estate::chosen(home).is_some() || crate::helper_mind::chosen(home).is_some()
}

/// Only an existing, absolute path that is a file or folder of this person's opens; nothing else is passed on.
fn openable(p: &str) -> Option<PathBuf> {
    let path = PathBuf::from(p);
    (path.is_absolute() && !p.contains('\n') && path.exists()).then_some(path)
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
        "herd" | "herd-computers" | "hatch" | "let-go" | "come-back" | "open-raptr" | "ask-raptr" => {
            let root = home.to_owned();
            vec![Effect::Background(Box::new(move |sink| sink(crate::chat::reply_script(&id, crate::herd::handle(&root, &m)))))]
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
        "notify" => vec![],   // no pings (owner, 2026-12-23): a finished job shows in the chat and in the tooltip
        "badge" => vec![Effect::Badge(m["n"].as_u64().unwrap_or(0) as usize)],
        "copy" => m["text"].as_str().filter(|t| !t.is_empty() && t.len() < 4096).map(|t| vec![Effect::Copy(t.into())]).unwrap_or_default(),
        "open" => {
            if let Some(p) = m["path"].as_str().and_then(openable) { return vec![Effect::OpenPath(p)]; }
            if let Some(u) = m["url"].as_str().filter(|u| u.starts_with("https://github.com/")) { return vec![Effect::OpenUrl(u.into())]; }
            vec![]
        }
        "past" => vec![reply(crate::chat::past(home))],
        // The mind's own page. The window never names the address.
        "panel" => { let u = crate::mind::own_mind_url(); if u == crate::mind::NO_MIND { vec![] } else { vec![Effect::OpenUrl(format!("{u}/"))] } }
        "desk" => {
            // Words name the person's files ("plan my day from todo.txt"): they are read from the person's home,
            // never from the app's own folder.
            let words = m["words"].as_str().unwrap_or("").to_string();
            let files: Vec<String> = m["files"].as_array().map(|f| f.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            let cwd = files.first().map(PathBuf::from).filter(|p| p.is_absolute())
                .map(|p| if p.is_dir() { p } else { p.parent().map(Path::to_path_buf).unwrap_or(p) }).unwrap_or_else(crate::needs::home);
            let at = home.to_path_buf();
            vec![Effect::Background(Box::new(move |sink: &Sink| sink(crate::chat::reply_script(&id, crate::chat::answer(&words, &files, &cwd, &crate::mind::own_mind_url(), &at)))))]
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
