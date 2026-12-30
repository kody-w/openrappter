//! Hearing, typing and reading the front window: the parts of the creature that touch the computer itself. The Mac's are
//! in native/Senses.swift; elsewhere, and in tests and proofs, there are none, and the keys do nothing.
use crate::creature::{CreatureEvent, CreatureFailure, HearingFailure, HearingPermission, TalkMode};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

pub type Words = std::sync::Arc<dyn Fn(i64, String) + Send + Sync>;
/// Why it could not listen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Deaf { NoMicrophone, NoRecognizer }

pub trait Senses: Send + Sync {
    /// May it listen? Asks the first time, and waits for the answer.
    fn may_hear(&self) -> HearingPermission;
    fn listen(&self, id: i64, partial: Words) -> Result<(), Deaf>;
    /// Stop listening: the words.
    fn heard(&self, id: i64) -> String;
    fn cancel(&self);
    /// Hear what is said while the creature itself speaks, with its own sound taken out. False: it cannot, here.
    fn over(&self, _id: i64, _partial: Words) -> bool { false }
    /// How long it has been quiet for those ears: None when they can't tell, or no voice was heard yet.
    fn over_quiet(&self) -> Option<std::time::Duration> { None }
    fn over_done(&self) {}
    fn type_words(&self, words: &str) -> bool;
    fn read_window(&self) -> Result<String, CreatureFailure>;
    /// The picture `read_window` just took, as a JPEG in base64: handed over once, and kept nowhere.
    fn window_picture(&self) -> Option<String> { None }
}

pub struct NoSenses;
impl Senses for NoSenses {
    fn may_hear(&self) -> HearingPermission { HearingPermission::Allowed }
    fn listen(&self, _: i64, _: Words) -> Result<(), Deaf> { Err(Deaf::NoRecognizer) }
    fn heard(&self, _: i64) -> String { String::new() }
    fn cancel(&self) {}
    fn type_words(&self, _: &str) -> bool { false }
    fn read_window(&self) -> Result<String, CreatureFailure> { Err(CreatureFailure::NothingToRead) }
}

/// The ears' own thread: start, stop and cancel happen in the order they were asked for.
pub enum Ear { Start(i64), Stop(i64), Cancel }
pub fn ear_worker(senses: std::sync::Arc<dyn Senses>, back: Sender<CreatureEvent>) -> Sender<Ear> {
    let (tx, rx) = channel::<Ear>();
    std::thread::spawn(move || for ask in rx {
        let _ = back.send(match ask {
            Ear::Start(id) => {
                let b = std::sync::Mutex::new(back.clone());
                match senses.listen(id, std::sync::Arc::new(move |id, words| { if let Ok(b) = b.lock() { let _ = b.send(CreatureEvent::Partial(id, words)); } })) {
                    Ok(()) => CreatureEvent::EarsStarted(id, true),
                    Err(Deaf::NoMicrophone) => CreatureEvent::EarsStarted(id, false),
                    Err(Deaf::NoRecognizer) => CreatureEvent::HearingFailed(id, HearingFailure::RecognizerUnavailable),
                }
            }
            Ear::Stop(id) => CreatureEvent::Heard(id, senses.heard(id)),
            Ear::Cancel => { senses.cancel(); continue }
        });
    });
    tx
}

/// A press this short is a tap: it goes on listening until the next press, for whoever cannot hold a key.
pub const TAP: Duration = Duration::from_millis(300);
/// A tap somebody forgot does not leave the microphone open for longer than this.
pub const LONGEST: Duration = Duration::from_secs(120);

/// What the keys mean: hold to talk, or tap to talk and tap again.
#[derive(Default)]
pub struct PressGate { down: Option<(TalkMode, Instant)>, latched: Option<(TalkMode, Instant)>, ending: bool }
impl PressGate {
    /// `listening`: whether it still listens. When it ended some other way, the next press begins anew.
    pub fn press(&mut self, mode: TalkMode, at: Instant, listening: bool) -> Option<CreatureEvent> {
        if self.latched.is_some() && listening { self.ending = true; return None; }
        if self.down.is_some() { return None; }   // Another of the keys is held already.
        (self.latched, self.ending, self.down) = (None, false, Some((mode, at)));
        Some(CreatureEvent::KeyDown(mode))
    }
    pub fn release(&mut self, mode: TalkMode, at: Instant) -> Option<CreatureEvent> {
        if self.ending { self.ending = false; return self.latched.take().map(|(m, _)| CreatureEvent::KeyUp(m)); }
        let (held, since) = self.down.filter(|(m, _)| *m == mode)?;
        self.down = None;
        if at.duration_since(since) < TAP { self.latched = Some((held, at)); return None; }
        Some(CreatureEvent::KeyUp(held))
    }
    /// Time is up for a tap nobody ended.
    pub fn tick(&mut self, at: Instant) -> Option<CreatureEvent> {
        let (mode, _) = self.latched.filter(|(_, since)| at.duration_since(*since) >= LONGEST)?;
        (self.latched, self.ending) = (None, false);
        Some(CreatureEvent::KeyUp(mode))
    }
}

/// Follow the keys: `(mode, pressed)` in, talking out.
pub fn follow_keys(send: impl Fn(CreatureEvent) + Send + 'static, listening: impl Fn() -> bool + Send + 'static) -> Sender<(TalkMode, bool)> {
    let (tx, rx) = channel::<(TalkMode, bool)>();
    std::thread::spawn(move || {
        let mut gate = PressGate::default();
        loop {
            let said = match rx.recv_timeout(Duration::from_secs(1)) {
                Ok((mode, true)) => gate.press(mode, Instant::now(), listening()),
                Ok((mode, false)) => gate.release(mode, Instant::now()),
                Err(RecvTimeoutError::Timeout) => gate.tick(Instant::now()),
                Err(RecvTimeoutError::Disconnected) => return,
            };
            if let Some(event) = said { send(event); }
        }
    });
    tx
}

#[cfg(target_os = "macos")]
pub use mac::{alike, days, remind, unremind, escape, form, hold_keys, look, mail, mark, overview, page_in, paper, pdf_unseen, picture_in, pace, photo, press, small, voice_for, words_in, MacSenses, Recording};
#[cfg(target_os = "macos")]
pub use mac::ask_key_taken;
/// The words in a PDF or a picture need the Mac's own eyes.
#[cfg(not(target_os = "macos"))]
pub fn words_in(_: &std::path::Path) -> Result<String, String> { Err("On this computer I can read texts, Word, Excel and PowerPoint files, but not PDFs, pictures or recordings yet.".into()) }
#[cfg(not(target_os = "macos"))]
pub fn picture_in(_: &std::path::Path, _: &std::path::Path, _: bool, _: u32) -> bool { false }
/// The buttons of other programs are seen on a Mac only.
#[cfg(not(target_os = "macos"))]
pub fn look(_: i32) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn mark(_: &serde_json::Value, _: f64, _: fn()) -> i32 { 2 }
#[cfg(not(target_os = "macos"))]
pub fn press(_: &serde_json::Value) -> i32 { 3 }
#[cfg(not(target_os = "macos"))]
pub fn escape() -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn alike(_: &str) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn small(_: &std::path::Path, _: &std::path::Path, _: i32) -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn overview(_: &str, _: &std::path::Path) -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn page_in(_: &str, _: u16, _: f64, _: f64) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn photo(_: &str, _: &std::path::Path) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn pace(_: &std::path::Path, _: &std::path::Path, _: f64) -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn voice_for(_: &str) -> Option<(String, String)> { None }
#[cfg(not(target_os = "macos"))]
pub fn paper(_: &str, _: &std::path::Path) -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn pdf_unseen(_: &std::path::Path, _: Option<&std::path::Path>, _: Option<&str>) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn days(_: &str, _: &str, _: bool) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn remind(_: &str, _: bool) -> Option<String> { None }
#[cfg(not(target_os = "macos"))]
pub fn unremind(_: &str) -> bool { false }
#[cfg(not(target_os = "macos"))]
pub fn form(_: &std::path::Path, _: Option<(String, &std::path::Path)>) -> Option<String> { None }
#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::{c_char, CStr, CString};
    use std::sync::{Mutex, OnceLock};
    extern "C" {
        fn rappter_keys(on: extern "C" fn(u32, bool)) -> i32;
        fn rappter_ask_key() -> i32;
        fn rappter_may_hear() -> i32;
        fn rappter_listen(id: i64, partial: extern "C" fn(i64, *const c_char)) -> i32;
        fn rappter_heard(id: i64) -> *mut c_char;
        fn rappter_deaf();
        fn rappter_over(id: i64, file: *const c_char, partial: extern "C" fn(i64, *const c_char)) -> i32;
        fn rappter_over_done();
        fn rappter_over_quiet() -> f64;
        fn rappter_free(text: *mut c_char);
        fn rappter_type(words: *const c_char) -> i32;
        fn rappter_read_window(out: *mut *mut c_char) -> i32;
        fn rappter_window_picture() -> *mut c_char;
        fn rappter_words_in(path: *const c_char, out: *mut *mut c_char) -> i32;
        fn rappter_picture_in(path: *const c_char, to: *const c_char, whole: i32, page: i32) -> i32;
        fn rappter_alike(json: *const c_char) -> *mut c_char;
        fn rappter_small(path: *const c_char, to: *const c_char, most: i32) -> i32;
        fn rappter_overview(json: *const c_char, to: *const c_char) -> i32;
        fn rappter_page_in(url: *const c_char, gate: u16, longest: f64, asking: f64, more: *const c_char) -> *mut c_char;
        fn rappter_voice_for(words: *const c_char) -> *mut c_char;
        fn rappter_pace(from: *const c_char, to: *const c_char, pace: f32) -> i32;
        fn rappter_photo(what: *const c_char, to: *const c_char) -> *mut c_char;
        fn rappter_paper(what: *const c_char, to: *const c_char) -> i32;
        fn rappter_mail(draft: *const c_char, only: i32) -> i32;
        fn rappter_look(only: i32) -> *mut c_char;
        fn rappter_mark(pid: i32, window: i32, name: *const c_char, menu: i32, x: f64, y: f64, w: f64, h: f64, seconds: f64, shown: extern "C" fn()) -> i32;
        fn rappter_press(pid: i32, window: i32, name: *const c_char, title: *const c_char, x: f64, y: f64, w: f64, h: f64) -> i32;
        fn rappter_escape() -> i32;
        fn rappter_days(from: *const c_char, to: *const c_char, ask: i32) -> *mut c_char;
        fn rappter_remind(said: *const c_char, ask: i32) -> *mut c_char;
        fn rappter_unremind(id: *const c_char) -> i32;
        fn rappter_pdf_unseen(path: *const c_char, to: *const c_char, black: *const c_char) -> *mut c_char;
        fn rappter_form(path: *const c_char, values: *const c_char, to: *const c_char) -> *mut c_char;
    }
    /// Takes over words the Swift side made.
    unsafe fn owned(text: *mut c_char) -> String {
        if text.is_null() { return String::new(); }
        let words = CStr::from_ptr(text).to_string_lossy().into_owned();
        rappter_free(text);
        words
    }

    /// The words in a PDF or a picture (native/Read.swift), read on this Mac.
    pub fn words_in(path: &std::path::Path) -> Result<String, String> {
        let at = CString::new(path.display().to_string()).map_err(|_| "That is no file name.".to_string())?;
        let mut out = std::ptr::null_mut();
        let code = unsafe { rappter_words_in(at.as_ptr(), &mut out) };
        let words = unsafe { owned(out) };
        match code { 0 => Ok(words), 2 => Err("It is locked with a password. Open it, save it without one, and give it to me again.".into()),
            3 => Err("To listen to a recording I need macOS 26 or newer, with its own speech recognition.".into()), 5 => Err("There is no sound in it.".into()),
            _ => Err("That is not a PDF, a picture or a recording I can open.".into()) }
    }

    /// The fields of a PDF form as JSON; with values and a place, a filled copy there (forms.rs).
    pub fn form(path: &std::path::Path, fill: Option<(String, &std::path::Path)>) -> Option<String> {
        let c = |s: String| CString::new(s).ok();
        let at = c(path.display().to_string())?;
        let fill = match fill { Some((v, to)) => Some((c(v)?, c(to.display().to_string())?)), None => None };
        let (v, to) = fill.as_ref().map_or((std::ptr::null(), std::ptr::null()), |(v, t)| (v.as_ptr(), t.as_ptr()));
        Some(unsafe { owned(rappter_form(at.as_ptr(), v, to)) })
    }

    /// What goes along with a PDF unseen, as JSON; with a place, a clean copy there, in which the words of a JSON list are blacked out (native/Unseen.swift).
    pub fn pdf_unseen(path: &std::path::Path, to: Option<&std::path::Path>, black: Option<&str>) -> Option<String> {
        let c = |p: &std::path::Path| CString::new(p.display().to_string()).ok();
        let at = c(path)?;
        let to = match to { Some(t) => Some(c(t)?), None => None };
        let black = match black { Some(b) => Some(CString::new(b).ok()?), None => None };
        let p = |s: &Option<CString>| s.as_ref().map_or(std::ptr::null(), |t| t.as_ptr());
        Some(unsafe { owned(rappter_pdf_unseen(at.as_ptr(), p(&to), p(&black))) })
    }

    /// Which of these photos look alike (native/Alike.swift): a list of paths in, sets of them out, both as JSON.
    pub fn alike(json: &str) -> Option<String> {
        let json = CString::new(json).ok()?;
        Some(unsafe { owned(rappter_alike(json.as_ptr())) }).filter(|t| !t.is_empty())
    }
    /// A small copy of a photo, to look at in the window.
    pub fn small(path: &std::path::Path, to: &std::path::Path, most: i32) -> bool {
        let c = |p: &std::path::Path| CString::new(p.display().to_string()).ok();
        let (Some(from), Some(to)) = (c(path), c(to)) else { return false };
        unsafe { rappter_small(from.as_ptr(), to.as_ptr(), most) == 0 }
    }

    /// What can be pressed in the front window, and its menus (native/Show.swift), as JSON. `only`: of this program, for a trial; 0 is any.
    pub fn look(only: i32) -> Option<String> { Some(unsafe { owned(rappter_look(only)) }).filter(|t| !t.is_empty()) }
    /// One press on one of them, if all is as it was (press.rs).
    pub fn press(m: &serde_json::Value) -> i32 {
        let (n, i, s) = (|k: &str| m[k].as_f64().unwrap_or(0.0), |k: &str| m[k].as_i64().unwrap_or(0) as i32, |k: &str| CString::new(m[k].as_str().unwrap_or("")));
        let (Ok(name), Ok(title)) = (s("name"), s("title")) else { return 3 };
        unsafe { rappter_press(i("pid"), i("window"), name.as_ptr(), title.as_ptr(), n("x"), n("y"), n("w"), n("h")) }
    }
    pub fn escape() -> bool { unsafe { rappter_escape() == 1 } }
    /// A mark on one of them, on the main thread, until `seconds` are over or it changes. `shown` once it stands.
    pub fn mark(m: &serde_json::Value, seconds: f64, shown: fn()) -> i32 {
        static SHOWN: std::sync::OnceLock<fn()> = std::sync::OnceLock::new();
        extern "C" fn stands() { if let Some(f) = SHOWN.get() { f(); } }
        let _ = SHOWN.set(shown);
        let (n, i) = (|k: &str| m[k].as_f64().unwrap_or(0.0), |k: &str| m[k].as_i64().unwrap_or(0) as i32);
        let Ok(name) = CString::new(m["name"].as_str().unwrap_or("")) else { return 2 };
        unsafe { rappter_mark(i("pid"), i("window"), name.as_ptr(), (m["menu"] == true) as i32, n("x"), n("y"), n("w"), n("h"), seconds, stands) }
    }

    /// What stands in this Mac's calendars from one day to another (native/Days.swift), as JSON.
    pub fn days(from: &str, to: &str, ask: bool) -> Option<String> {
        let (from, to) = (CString::new(from).ok()?, CString::new(to).ok()?);
        Some(unsafe { owned(rappter_days(from.as_ptr(), to.as_ptr(), ask as i32)) })
    }

    /// Into the Mac's own Reminders (native/Reminders.swift): what became of it, as JSON.
    pub fn remind(said: &str, ask: bool) -> Option<String> { let said = CString::new(said).ok()?; Some(unsafe { owned(rappter_remind(said.as_ptr(), ask as i32)) }) }
    pub fn unremind(id: &str) -> bool { CString::new(id).is_ok_and(|id| unsafe { rappter_unremind(id.as_ptr()) } == 0) }

    /// The language of a text, and the voice of this Mac that reads it: nothing when it is the one the Mac speaks with, `?` when there is none.
    pub fn voice_for(words: &str) -> Option<(String, String)> {
        let w = CString::new(words.replace('\0', "")).ok()?;
        let said = unsafe { owned(rappter_voice_for(w.as_ptr())) };
        said.split_once('\n').map(|(l, v)| (l.into(), v.into()))
    }

    /// A spoken file slower or faster, at the same pitch.
    pub fn pace(from: &std::path::Path, to: &std::path::Path, pace: f64) -> bool {
        let c = |p: &std::path::Path| CString::new(p.display().to_string()).ok();
        let (Some(from), Some(to)) = (c(from), c(to)) else { return false };
        unsafe { rappter_pace(from.as_ptr(), to.as_ptr(), pace as f32) == 0 }
    }

    /// A photo changed, or several laid out as one, as a new picture there (native/Photo.swift): JSON in, JSON out.
    pub fn photo(what: &str, to: &std::path::Path) -> Option<String> {
        let (w, t) = (CString::new(what).ok()?, CString::new(to.display().to_string()).ok()?);
        Some(unsafe { owned(rappter_photo(w.as_ptr(), t.as_ptr())) }).filter(|t| !t.is_empty())
    }

    /// Draw a letter or a table as a PDF (native/Paper.swift).
    pub fn paper(what: &str, to: &std::path::Path) -> bool {
        let (Ok(w), Ok(t)) = (CString::new(what), CString::new(to.display().to_string())) else { return false };
        unsafe { rappter_paper(w.as_ptr(), t.as_ptr()) == 0 }
    }

    /// Hand a finished mail with its files to the person's mail program (mail.rs). `only`: whether it could, opening nothing. Main thread.
    pub fn mail(draft: &str, only: bool) -> bool { CString::new(draft).is_ok_and(|d| unsafe { rappter_mail(d.as_ptr(), only as i32) } == 1) }

    /// What a person would see on a page, as JSON (page_in.rs). Only on the main thread.
    pub fn page_in(url: &str, gate: u16, longest: f64, asking: f64) -> Option<String> {
        let url = CString::new(url).ok()?;
        let more = CString::new(crate::page_in::MORE).ok()?;
        let words = unsafe { owned(rappter_page_in(url.as_ptr(), gate, longest, asking, more.as_ptr())) };
        (!words.is_empty()).then_some(words)
    }

    /// A small copy of a picture, with nothing in it but the picture, for an AI that can look at one.
    pub fn picture_in(path: &std::path::Path, to: &std::path::Path, whole: bool, page: u32) -> bool {
        let c = |p: &std::path::Path| CString::new(p.display().to_string()).ok();
        let (Some(from), Some(to)) = (c(path), c(to)) else { return false };
        unsafe { rappter_picture_in(from.as_ptr(), to.as_ptr(), i32::from(whole), page as i32) == 0 }
    }

    /// Up to twelve pictures on one sheet, their names under them. `json`: [[path, name], ...].
    pub fn overview(json: &str, to: &std::path::Path) -> bool {
        let (Ok(json), Ok(to)) = (CString::new(json), CString::new(to.display().to_string())) else { return false };
        unsafe { rappter_overview(json.as_ptr(), to.as_ptr()) == 0 }
    }

    static KEYS: OnceLock<Mutex<Sender<(TalkMode, bool)>>> = OnceLock::new();
    extern "C" fn key(id: u32, pressed: bool) {
        let mode = match id { 1 => TalkMode::Ask, 2 => TalkMode::Dictate, 3 => TalkMode::Screen, _ => return };
        if let Some(Ok(keys)) = KEYS.get().map(|k| k.lock()) { let _ = keys.send((mode, pressed)); }
    }
    /// Hold Option Space to ask, Control Option Space to dictate, Option Shift Space to ask about the front window.
    /// Main thread. How many of the three the system gave; none in tests and proofs.
    pub fn hold_keys(to: Sender<(TalkMode, bool)>) -> i32 {
        if !crate::no_ui::allowed() || KEYS.set(Mutex::new(to)).is_err() { return 0; }
        unsafe { rappter_keys(key) }
    }

    /// Option Space is this program's (another one may have taken it first).
    pub fn ask_key_taken() -> bool { unsafe { rappter_ask_key() == 1 } }

    static PARTIAL: Mutex<Option<Words>> = Mutex::new(None);
    extern "C" fn partial(id: i64, words: *const c_char) {
        let to = PARTIAL.lock().ok().and_then(|p| p.clone());
        if let Some(to) = to { to(id, unsafe { CStr::from_ptr(words) }.to_string_lossy().into_owned()); }
    }

    static OVER: Mutex<Option<Words>> = Mutex::new(None);
    extern "C" fn over(id: i64, words: *const c_char) {
        let to = OVER.lock().ok().and_then(|p| p.clone());
        if let Some(to) = to { to(id, unsafe { CStr::from_ptr(words) }.to_string_lossy().into_owned()); }
    }
    fn listen_over(id: i64, file: Option<&std::path::Path>, to: Words) -> bool {
        let file = file.and_then(|f| CString::new(f.display().to_string()).ok());
        if let Ok(mut p) = OVER.lock() { *p = Some(to); }
        unsafe { rappter_over(id, file.as_ref().map(|f| f.as_ptr()).unwrap_or(std::ptr::null()), over) == 0 }
    }
    fn quiet_over() -> Option<std::time::Duration> { let s = unsafe { rappter_over_quiet() }; (s >= 0.0).then(|| std::time::Duration::from_secs_f64(s)) }
    fn stop_over() { unsafe { rappter_over_done() } if let Ok(mut p) = OVER.lock() { *p = None; } }

    /// Ears that hear a recording in place of a person, for tests and proofs. No microphone is opened.
    /// The words of the first question, then the recording that talks over the answer.
    pub struct Recording(pub String, pub std::path::PathBuf);
    impl Senses for Recording {
        fn may_hear(&self) -> HearingPermission { HearingPermission::Allowed }
        fn listen(&self, _: i64, _: Words) -> Result<(), Deaf> { Ok(()) }
        fn heard(&self, _: i64) -> String { self.0.clone() }
        fn cancel(&self) {}
        fn over(&self, id: i64, to: Words) -> bool { listen_over(id, Some(&self.1), to) }
        fn over_done(&self) { stop_over() }
        fn over_quiet(&self) -> Option<std::time::Duration> { quiet_over() }
        fn type_words(&self, _: &str) -> bool { false }
        fn read_window(&self) -> Result<String, CreatureFailure> { Err(CreatureFailure::NothingToRead) }
    }

    pub struct MacSenses;
    impl Senses for MacSenses {
        fn over(&self, id: i64, to: Words) -> bool { self.may_hear() == HearingPermission::Allowed && listen_over(id, None, to) }
        fn over_done(&self) { stop_over() }
        fn over_quiet(&self) -> Option<std::time::Duration> { quiet_over() }
        fn may_hear(&self) -> HearingPermission {
            match unsafe { rappter_may_hear() } { 0 => HearingPermission::Allowed, 1 => HearingPermission::Microphone, _ => HearingPermission::Speech }
        }
        fn listen(&self, id: i64, to: Words) -> Result<(), Deaf> {
            if let Ok(mut p) = PARTIAL.lock() { *p = Some(to); }
            match unsafe { rappter_listen(id, partial) } { 0 => Ok(()), 1 => Err(Deaf::NoMicrophone), _ => Err(Deaf::NoRecognizer) }
        }
        fn heard(&self, id: i64) -> String { unsafe { owned(rappter_heard(id)) } }
        fn cancel(&self) { unsafe { rappter_deaf() } }
        fn type_words(&self, words: &str) -> bool {
            CString::new(words.replace('\0', "")).map(|w| unsafe { rappter_type(w.as_ptr()) } == 0).unwrap_or(false)
        }
        fn read_window(&self) -> Result<String, CreatureFailure> {
            let mut out = std::ptr::null_mut();
            let code = unsafe { rappter_read_window(&mut out) };
            let words = unsafe { owned(out) };
            match code { 0 => Ok(words), 1 => Err(CreatureFailure::Unavailable), _ => Err(CreatureFailure::NothingToRead) }
        }
        fn window_picture(&self) -> Option<String> { Some(unsafe { owned(rappter_window_picture()) }).filter(|p| !p.is_empty()) }
    }
    #[cfg(test)]
    #[test]
    fn a_pdf_gives_its_words_a_picture_opens_and_a_text_is_neither() {
        let d = std::env::temp_dir().join(format!("words-in-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
        let mut pdf = String::from("%PDF-1.4\n"); let mut at = vec![];
        let page = "BT /F1 18 Tf 40 100 Td (The deposit is 500 dollars) Tj ET";
        for (n, o) in ["<</Type/Catalog/Pages 2 0 R>>".to_string(), "<</Type/Pages/Kids[3 0 R]/Count 1>>".into(), "<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>".into(),
            format!("<</Length {}>>stream\n{page}\nendstream", page.len()), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".into()].iter().enumerate() { at.push(pdf.len()); pdf += &format!("{} 0 obj{o}endobj\n", n + 1); }
        let x = pdf.len(); pdf += "xref\n0 6\n0000000000 65535 f \n"; for a in at { pdf += &format!("{a:010} 00000 n \n"); }
        pdf += &format!("trailer<</Size 6/Root 1 0 R>>\nstartxref\n{x}\n%%EOF");
        std::fs::write(d.join("a.pdf"), pdf).unwrap(); std::fs::write(d.join("a.txt"), "words").unwrap();
        assert_eq!(words_in(&d.join("a.pdf")).unwrap().trim(), "The deposit is 500 dollars");
        assert!(words_in(std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/icon/pack-1024.png"))).is_ok());
        let small = d.join("small.jpg");
        assert!(picture_in(std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/icon/pack-1024.png")), &small, false, 0) && std::fs::read(&small).unwrap().starts_with(&[0xff, 0xd8]));
        assert!(!picture_in(&d.join("a.txt"), &d.join("no.jpg"), true, 0));
        std::fs::write(d.join("no.m4a"), "no sound").unwrap();
        assert!(words_in(&d.join("no.m4a")).is_err_and(|e| e.contains("recording")), "a broken recording says so");
        assert!(words_in(&d.join("a.txt")).unwrap_err().contains("not a PDF") && words_in(&d.join("none")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
    /// The Swift side is in this program and answers. Asks for nothing and opens no microphone.
    #[cfg(test)]
    #[test]
    fn the_mac_side_is_built_in() { MacSenses.cancel(); assert_eq!(MacSenses.heard(7), ""); assert_eq!(hold_keys(channel().0), 0); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use CreatureEvent::{KeyDown, KeyUp};
    use TalkMode::{Ask, Dictate};

    #[test]
    fn hold_talks_and_tap_goes_on_until_the_next_press() {
        let (mut g, t) = (PressGate::default(), Instant::now());
        let ms = |n| t + Duration::from_millis(n);
        assert_eq!(g.press(Ask, ms(0), false), Some(KeyDown(Ask)));
        assert_eq!(g.press(Dictate, ms(100), true), None);
        assert_eq!(g.release(Dictate, ms(150)), None);
        assert_eq!(g.release(Ask, ms(900)), Some(KeyUp(Ask)));
        // A tap, then any of the keys ends it, as what it was begun as.
        assert_eq!(g.press(Ask, ms(2000), false), Some(KeyDown(Ask)));
        assert_eq!(g.release(Ask, ms(2100)), None);
        assert_eq!(g.press(Dictate, ms(5000), true), None);
        assert_eq!(g.release(Dictate, ms(5100)), Some(KeyUp(Ask)));
    }
    #[test]
    fn a_forgotten_tap_ends_and_one_that_failed_is_forgotten() {
        let (mut g, t) = (PressGate::default(), Instant::now());
        g.press(Ask, t, false); g.release(Ask, t);
        assert_eq!(g.tick(t + LONGEST - Duration::from_secs(1)), None);
        assert_eq!(g.tick(t + LONGEST), Some(KeyUp(Ask)));
        assert_eq!(g.tick(t + LONGEST * 2), None);
        // It stopped listening by itself (no microphone): the next press begins, and is not taken for the end.
        g.press(Ask, t, false); g.release(Ask, t);
        assert_eq!(g.press(Dictate, t, false), Some(KeyDown(Dictate)));
    }
}
