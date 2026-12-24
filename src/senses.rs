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
    fn over_done(&self) {}
    fn type_words(&self, words: &str) -> bool;
    fn read_window(&self) -> Result<String, CreatureFailure>;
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
pub use mac::{hold_keys, MacSenses, Recording};
#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::{c_char, CStr, CString};
    use std::sync::{Mutex, OnceLock};
    extern "C" {
        fn rappter_keys(on: extern "C" fn(u32, bool)) -> i32;
        fn rappter_may_hear() -> i32;
        fn rappter_listen(id: i64, partial: extern "C" fn(i64, *const c_char)) -> i32;
        fn rappter_heard(id: i64) -> *mut c_char;
        fn rappter_deaf();
        fn rappter_over(id: i64, file: *const c_char, partial: extern "C" fn(i64, *const c_char)) -> i32;
        fn rappter_over_done();
        fn rappter_free(text: *mut c_char);
        fn rappter_type(words: *const c_char) -> i32;
        fn rappter_read_window(out: *mut *mut c_char) -> i32;
    }
    /// Takes over words the Swift side made.
    unsafe fn owned(text: *mut c_char) -> String {
        if text.is_null() { return String::new(); }
        let words = CStr::from_ptr(text).to_string_lossy().into_owned();
        rappter_free(text);
        words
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
        fn type_words(&self, _: &str) -> bool { false }
        fn read_window(&self) -> Result<String, CreatureFailure> { Err(CreatureFailure::NothingToRead) }
    }

    pub struct MacSenses;
    impl Senses for MacSenses {
        fn over(&self, id: i64, to: Words) -> bool { self.may_hear() == HearingPermission::Allowed && listen_over(id, None, to) }
        fn over_done(&self) { stop_over() }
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
