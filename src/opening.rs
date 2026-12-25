//! The opening: the first thing a new person sees of OpenRappter, and the way it gets what it needs from a Mac.
//!
//! The order, the permission step, the wording rules and the way out of every "no" are Opensky's (0.9.12, MIT License,
//! Copyright (c) 2026 Saad Kamal and Opensky contributors; NOTICE). The scene and the words are OpenRappter's own.
//!
//! What it keeps to: it works once before it asks for anything big; it names what it can do, never the permission; it
//! notices by itself; every "no" has a way on; and it can always be finished. Pure logic here. The window, the tile and
//! the questions to macOS are in mac_opening.rs, the page in ui/opening.html.
use crate::creature::{Posture, TalkMode};
use crate::perms::{Granted, Perm};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const PAGE: &str = include_str!("../ui/opening.html");
/// In the order they come. `voice` is the second half of `mic`, and `github` of `mind`.
pub const STEPS: [&str; 9] = ["welcome", "mic", "voice", "mind", "github", "access", "shortcut", "practice", "ready"];

/// How far somebody has got. One small file, so that closing the window, or a restart macOS asks for, loses nothing.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Opening {
    pub schema: u32,
    pub step: String,
    /// The person closed it. Then it waits in the menu and does not come back by itself.
    pub closed: bool,
    /// From the practice on it counts as finished.
    pub done: bool,
    /// They would rather type.
    pub typing: bool,
    /// What they said "Not now" to (`Perm::key`): never a card about it, until it was on once.
    pub not_now: Vec<String>,
}
impl Default for Opening { fn default() -> Self { Opening { schema: 1, step: STEPS[0].into(), closed: false, done: false, typing: false, not_now: vec![] } } }

fn file(home: &Path) -> PathBuf { crate::onboard::dir(home).join("opening.json") }

impl Opening {
    /// A file that cannot be read is a fresh start, never an error in front of the person.
    pub fn load(home: &Path) -> Opening {
        let mut o: Opening = std::fs::read(file(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        if !STEPS.contains(&o.step.as_str()) { o.step = STEPS[0].into(); }
        o
    }
    pub fn save(&self, home: &Path) {
        let (f, Ok(b)) = (file(home), serde_json::to_vec_pretty(self)) else { return };
        let tmp = f.with_extension(format!("{}.tmp", std::process::id()));
        let _ = f.parent().map(std::fs::create_dir_all);
        if std::fs::write(&tmp, b).is_ok() { let _ = std::fs::rename(&tmp, &f); }
    }
    /// Does it show by itself? Only on a computer that was never opened, and not after the person closed it.
    pub fn by_itself(&self, opened: bool) -> bool { !opened && !self.done && !self.closed }
    /// What the menu calls it, when there is something left to do there.
    pub fn menu_words(&self, opened: bool, g: Granted) -> Option<&'static str> {
        if !opened && !self.done { return Some("Finish setting up"); }
        (!g.screen || !g.ax).then_some("Turn on access…")
    }
    /// The step to open at from the menu.
    pub fn from_menu(&self, opened: bool) -> &str { if !opened && !self.done { &self.step } else { "access" } }
    /// The page went to this step. False: there is no such step.
    pub fn moved(&mut self, step: &str) -> bool {
        if !STEPS.contains(&step) { return false; }
        self.step = step.into();
        self.closed = false;
        if matches!(step, "practice" | "ready") { self.done = true; }
        true
    }
    pub fn not_now(&mut self, g: Granted) {
        for p in [Perm::Accessibility, Perm::Screen] { if !g.has(p) && !self.not_now.iter().any(|k| k == p.key()) { self.not_now.push(p.key().into()); } }
    }
    /// What is on now is no longer "not now", so that losing it later is told. True: something changed.
    pub fn noticed(&mut self, g: Granted) -> bool {
        let before = self.not_now.len();
        self.not_now.retain(|k| !crate::perms::ALL.iter().any(|p| p.key() == k && g.has(*p)));
        before != self.not_now.len()
    }
    pub fn put_off(&self) -> Vec<Perm> { crate::perms::ALL.into_iter().filter(|p| self.not_now.iter().any(|k| k == p.key())).collect() }
}

/// What the page may ask of the app. Anything else is not heard.
#[derive(Debug, PartialEq)]
pub enum Act {
    Hello, Step(String),
    /// Ask macOS for the microphone and for turning speech into words. Its own page in System Settings after a "no".
    Mic, MicSettings, Typing,
    Listen, Quiet,
    /// Open the list for this one, with the tile to drag.
    Access(Perm), NotNow,
    SignIn, Copy(String), OpenUrl(String),
    AtLogin(bool),
    /// The practice: which task it is on.
    Task(String),
    Drag, Close, Finish,
}

pub fn act(raw: &str) -> Option<Act> {
    if raw.len() > 4096 { return None; }
    let m: Value = serde_json::from_str(raw).ok()?;
    let s = |k: &str| m[k].as_str().unwrap_or("").to_string();
    Some(match m["t"].as_str()? {
        "hello" => Act::Hello,
        "step" => Act::Step(Some(s("step")).filter(|x| STEPS.contains(&x.as_str()))?),
        "mic" => Act::Mic,
        "mic-settings" => Act::MicSettings,
        "typing" => Act::Typing,
        "listen" => Act::Listen,
        "quiet" => Act::Quiet,
        "access" => Act::Access(match m["kind"].as_str()? { "ax" => Perm::Accessibility, "screen" => Perm::Screen, _ => return None }),
        "not-now" => Act::NotNow,
        "signin" => Act::SignIn,
        "copy" => Act::Copy(Some(s("text")).filter(|c| (4..=16).contains(&c.len()) && c.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))?),
        "open" => Act::OpenUrl(Some(s("url")).filter(|u| u.starts_with("https://github.com/"))?),
        "at-login" => Act::AtLogin(m["on"].as_bool()?),
        "task" => Act::Task(Some(s("task")).filter(|t| t.is_empty() || TASKS.iter().any(|x| x.0 == t.as_str()))?),
        "drag" => Act::Drag,
        "close" => Act::Close,
        "finish" => Act::Finish,
        _ => return None,
    })
}

/// Did they say it? The two words, or what they are easily heard as. Where the Mac hears another language, any two
/// words prove the same thing: it hears.
pub fn woke(words: &str, english: bool) -> bool {
    let w: Vec<String> = words.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|x| !x.is_empty()).map(String::from).collect();
    if !english { return w.len() >= 2 || w.first().is_some_and(|x| !x.is_ascii() && x.chars().count() >= 3); }
    w.iter().any(|x| matches!(x.as_str(), "wake" | "woke" | "awake" | "wakey" | "wakeup")) || w.windows(2).any(|p| p[1] == "up" && matches!(p[0].as_str(), "make" | "week" | "weak" | "wait" | "wick" | "way"))
}
/// The end of what was heard, for the line that says so.
pub fn tail(words: &str) -> String {
    let w: Vec<&str> = words.split_whitespace().collect();
    let t = w[w.len().saturating_sub(6)..].join(" ");
    t.chars().take(60).collect()
}

/// The practice: each task is one hold of the keys, on the person's own desktop, and shows one of the abilities.
pub const TASKS: [(&str, TalkMode); 3] = [("ask", TalkMode::Ask), ("look", TalkMode::Screen), ("write", TalkMode::Dictate)];
/// Only what can work: nothing is practiced that was put off.
pub fn tasks(g: Granted, typing: bool, keys: bool) -> Vec<&'static str> {
    if typing || !keys || !g.mic { return vec![]; }
    TASKS.iter().map(|t| t.0).filter(|t| match *t { "look" => g.screen, "write" => g.ax, _ => true }).collect()
}

/// Watches one task: the right keys, then work, then an answer. Not the person's word for it, and not a timer.
#[derive(Default, Debug)]
pub struct Trying { task: String, keys: bool, worked: bool, over: bool }
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Tried { Done, Trouble }
impl Trying {
    pub fn at(task: &str) -> Trying { Trying { task: task.into(), ..Default::default() } }
    pub fn key(&mut self, mode: TalkMode) {
        let right = TASKS.iter().any(|t| t.0 == self.task && t.1 == mode);
        if !self.over { (self.keys, self.worked) = (right, false); }
    }
    pub fn saw(&mut self, p: Posture) -> Option<Tried> {
        if !self.keys || self.over { return None; }
        match p {
            Posture::Thinking => { self.worked = true; None }
            Posture::Speaking if self.worked => { self.over = true; Some(Tried::Done) }
            Posture::NeedsYou => { (self.keys, self.worked) = (false, false); Some(Tried::Trouble) }
            _ => None,
        }
    }
}

/// The script that tells the page something.
pub fn event(ev: Value) -> String { format!("window.opening&&opening.event({ev})") }

/// What the page needs to draw itself.
pub fn hello(o: &Opening, g: Granted, more: Value) -> Value {
    let mut v = json!({"type": "hello", "step": o.step, "typing": o.typing, "put_off": !o.not_now.is_empty(), "perms": perms(g)});
    if let (Some(v), Some(m)) = (v.as_object_mut(), more.as_object()) { v.extend(m.clone()); }
    v
}
pub fn perms(g: Granted) -> Value { json!({"mic": g.mic, "screen": g.screen, "ax": g.ax}) }

/// The app's own folder, which is what macOS takes in its lists: `…/OpenRappter.app` for the program inside it.
pub fn bundle(program: &Path) -> Option<PathBuf> { program.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf) }
/// The id in an app's Info.plist, as written there.
pub fn bundle_id(plist: &str) -> Option<String> {
    let after = plist.split("<key>CFBundleIdentifier</key>").nth(1)?;
    let id = after.split("<string>").nth(1)?.split("</string>").next()?.trim();
    // Without a full id, tccutil would reset every app on the Mac.
    (id.contains('.') && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')).then(|| id.to_string())
}
/// macOS ties a permission to an app's id and signature. An entry an earlier build left can show as switched on while
/// macOS still refuses this one: what takes away that entry, for this app alone. None: not something to take away.
pub fn forget_old(p: Perm, id: &str) -> Option<[String; 3]> {
    let list = match p { Perm::Accessibility => "Accessibility", Perm::Screen => "ScreenCapture", Perm::Microphone => return None };
    Some(["reset".into(), list.into(), Some(id).filter(|i| i.contains('.'))?.into()])
}

#[cfg(test)]
mod tests {
    use super::*;
    fn home(n: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("opening-{n}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

    #[test]
    fn it_comes_once_by_itself_and_never_to_somebody_who_was_here() {
        let mut o = Opening::default();
        assert!(o.by_itself(false));
        assert!(!o.by_itself(true), "somebody who updates is left alone");
        o.closed = true;
        assert!(!o.by_itself(false), "closed: it waits in the menu");
        assert_eq!(o.menu_words(false, Granted::default()), Some("Finish setting up"));
        assert!(o.moved("mind") && !o.closed && !o.done);
        assert!(o.moved("practice") && o.done && !o.by_itself(false));
        assert!(!o.moved("nowhere") && o.step == "practice");
    }
    #[test]
    fn closing_or_a_restart_comes_back_to_the_same_step() {
        let h = home("step");
        let mut o = Opening::load(&h);
        assert_eq!(o, Opening::default());
        o.moved("access"); o.typing = true; o.save(&h);
        assert_eq!(Opening::load(&h), o);
        std::fs::write(file(&h), "{ broken").unwrap();
        assert_eq!(Opening::load(&h).step, "welcome");
        std::fs::write(file(&h), r#"{"step":"from-a-later-version","done":true}"#).unwrap();
        assert!(Opening::load(&h).step == "welcome" && Opening::load(&h).done);
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn not_now_is_never_nagged_about_and_a_loss_later_is_told() {
        use crate::perms::{what_to_show_unless, Show};
        let mut o = Opening::default();
        o.not_now(Granted::parse("mic,ax"));
        assert_eq!(o.put_off(), vec![Perm::Screen]);
        let later: Vec<Show> = o.put_off().into_iter().map(Show::Fix).collect();
        assert_eq!(what_to_show_unless(true, Granted::parse("mic,ax"), &later), None);
        assert!(o.noticed(Granted::parse("mic,ax,screen")) && o.put_off().is_empty());
        assert_eq!(what_to_show_unless(true, Granted::parse("mic,ax"), &[]), Some(Show::Fix(Perm::Screen)));
        assert_eq!(o.menu_words(true, Granted::parse("screen,ax")), None);
        assert_eq!((o.menu_words(true, Granted::parse("ax")), o.from_menu(true)), (Some("Turn on access…"), "access"));
    }
    #[test]
    fn the_page_can_ask_for_these_things_and_no_others() {
        assert_eq!(act(r#"{"t":"access","kind":"ax"}"#), Some(Act::Access(Perm::Accessibility)));
        assert_eq!(act(r#"{"t":"step","step":"mind"}"#), Some(Act::Step("mind".into())));
        assert_eq!(act(r#"{"t":"copy","text":"AB12-CD34"}"#), Some(Act::Copy("AB12-CD34".into())));
        assert_eq!(act(r#"{"t":"open","url":"https://github.com/login/device"}"#), Some(Act::OpenUrl("https://github.com/login/device".into())));
        for bad in ["", "x", "{}", r#"{"t":"run"}"#, r#"{"t":"access","kind":"disk"}"#, r#"{"t":"step","step":"../x"}"#, r#"{"t":"open","url":"file:///etc/passwd"}"#,
            r#"{"t":"open","url":"https://github.com.evil.example/"}"#, r#"{"t":"copy","text":"rm -rf ~"}"#, r#"{"t":"task","task":"pay"}"#, r#"{"t":"at-login"}"#] { assert_eq!(act(bad), None, "{bad}"); }
        assert_eq!(act(&format!(r#"{{"t":"mic","x":"{}"}}"#, "a".repeat(5000))), None);
    }
    #[test]
    fn it_wakes_to_two_words() {
        for yes in ["Wake up", "wake up.", "uh, wake up!", "Hey wake up please", "Woke up", "Make up", "awake"] { assert!(woke(yes, true), "{yes}"); }
        for no in ["", "hello there", "what's up", "up", "make it"] { assert!(!woke(no, true), "{no}"); }
        assert!(woke("wach auf", false) && woke("起きて", false) && !woke("ja", false) && !woke("", false));
        assert_eq!(tail("one two three four five six seven eight"), "three four five six seven eight");
    }
    #[test]
    fn a_task_is_done_when_it_really_answered() {
        let mut t = Trying::at("look");
        assert_eq!(t.saw(Posture::Speaking), None, "something else it said");
        t.key(TalkMode::Ask); t.saw(Posture::Thinking);
        assert_eq!(t.saw(Posture::Speaking), None, "the wrong keys");
        t.key(TalkMode::Screen); assert_eq!(t.saw(Posture::Listening), None);
        assert_eq!(t.saw(Posture::NeedsYou), Some(Tried::Trouble));
        assert_eq!(t.saw(Posture::Speaking), None);
        t.key(TalkMode::Screen); t.saw(Posture::Thinking);
        assert_eq!((t.saw(Posture::Speaking), t.saw(Posture::Speaking)), (Some(Tried::Done), None));
    }
    #[test]
    fn nothing_is_practiced_that_was_put_off() {
        assert_eq!(tasks(Granted::parse("mic,screen,ax"), false, true), ["ask", "look", "write"]);
        assert_eq!(tasks(Granted::parse("mic,ax"), false, true), ["ask", "write"]);
        assert!(tasks(Granted::parse("mic,screen,ax"), true, true).is_empty());
        assert!(tasks(Granted::parse("mic,screen,ax"), false, false).is_empty() && tasks(Granted::parse("screen,ax"), false, true).is_empty());
    }
    #[test]
    fn only_its_own_old_entry_is_taken_away() {
        let me = Path::new("/Applications/OpenRappter.app/Contents/MacOS/openrappter");
        assert_eq!(bundle(me), Some("/Applications/OpenRappter.app".into()));
        assert_eq!(bundle(Path::new("/x/target/release/openrappter")), None);
        let plist = "<dict><key>CFBundleName</key><string>X</string>\n<key>CFBundleIdentifier</key>\n<string>com.airaptr.openrappter</string></dict>";
        assert_eq!(bundle_id(plist).as_deref(), Some("com.airaptr.openrappter"));
        assert_eq!((bundle_id("<dict/>"), bundle_id("<key>CFBundleIdentifier</key><string>All</string>")), (None, None));
        assert_eq!(forget_old(Perm::Screen, "com.a.b").unwrap().join(" "), "reset ScreenCapture com.a.b");
        assert!(forget_old(Perm::Accessibility, "").is_none() && forget_old(Perm::Microphone, "com.a.b").is_none());
    }
    /// Opensky's rules for words, held to: short headings without a full stop, no begging, the ability and not the permission.
    #[test]
    fn the_page_keeps_to_the_wording_rules() {
        let page = PAGE.split("/* words */").nth(1).and_then(|p| p.split("/* end of words */").next()).expect("the page's words");
        let heads: Vec<&str> = page.split("h: \"").skip(1).filter_map(|x| x.split('"').next()).collect();
        assert!(heads.len() >= 12, "{heads:?}");
        for h in &heads { assert!(h.split_whitespace().count() <= 6 && !h.ends_with('.'), "{h}"); }
        let low = page.to_lowercase();
        for no in ["please", "oops", "sorry", "accessibility", "screen recording", "permission", "wizard", "!\""] { assert!(!low.contains(no), "{no}"); }
        let loads = PAGE.replace("http://www.w3.org/2000/svg", "");   // a name, not an address that is fetched
        assert!(!loads.contains("http://") && !loads.contains("src=\"https") && !loads.contains("url(http"), "nothing is loaded from outside");
    }
}
