//! The runner: it carries out what the creature decides. The creature (creature.rs) only thinks; this finds the
//! mind, asks it, waits, answers cards and saves each talk, then hands back what the person should see.
//! Nothing here draws: a face reads `view()` and sends events.
use crate::creature::{CreatureEffect as E, CreatureEvent, CreatureFailure, CreaturePresentation, CreatureStateMachine, MindHealth, MindReply};
use crate::mind::{MindClient, MindError};
use crate::needs::NeedsQueue;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The way to a mind. The real one talks to a Brainstem on this device; tests use a pretend one.
pub trait MindLink: Send + Sync {
    fn find(&self) -> Result<MindHealth, CreatureFailure>;
    fn chat(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure>;
    /// The same for the person's own turn: the one that `stop` calls off. Work in the background is never called off by it.
    fn turn(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> { self.chat(message, session, history) }
    /// The same with the picture of the window in front, for this one question. A mind that can't take one gets the words.
    fn turn_seeing(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>], _window: Option<&str>) -> Result<MindReply, CreatureFailure> { self.turn(message, session, history) }
    /// Call off the person's turn that is being answered, if there is one.
    fn stop(&self) {}
    /// The GitHub sign-in, when the mind can do it: a code to paste, then "is it done yet?". A mind that cannot says Unavailable.
    fn start_login(&self) -> Result<crate::creature::LoginCode, CreatureFailure> { Err(CreatureFailure::Unavailable) }
    fn login_progress(&self) -> Result<crate::creature::LoginProgress, CreatureFailure> { Err(CreatureFailure::Unavailable) }
}

/// What the runner does with the computer itself: open a page, show a file, use the clipboard. The app uses
/// `DeviceHands`; tests use `NoHands` (or their own) so nothing ever opens on the screen during a test.
pub use crate::senses::{NoSenses, Senses};

pub trait Hands: Send + Sync {
    fn open_page(&self, url: &str);
    fn show_file(&self, path: &Path);
    fn clipboard(&self) -> Option<String>;
    fn set_clipboard(&self, text: &str) -> bool;
}

/// After this long, a look for the mind says that it can take a while.
const LONG_LOOK: Duration = Duration::from_secs(4);

/// Hands that do nothing (the default for `Driver::start`).
pub struct NoHands;
impl Hands for NoHands {
    fn open_page(&self, _: &str) {}
    fn show_file(&self, _: &Path) {}
    fn clipboard(&self) -> Option<String> { None }
    fn set_clipboard(&self, _: &str) -> bool { false }
}

/// The real hands on Mac and Windows. Clipboard text goes in and out as UTF-8 exactly (nothing trimmed), no
/// window is shown on Windows, and every helper program is given at most five seconds.
pub struct DeviceHands;

/// Run a small helper program, feeding `input`; its output, or None if it failed or took over five seconds.
fn helper(mut cmd: std::process::Command, input: Option<&str>) -> Option<Vec<u8>> {
    use std::io::{Read, Write};
    use std::process::Stdio;
    #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }   // CREATE_NO_WINDOW
    #[cfg(target_os = "macos")] { cmd.env("LANG", "en_US.UTF-8").env("LC_ALL", "en_US.UTF-8"); }
    let mut child = cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    if let Some(text) = input { let mut s = child.stdin.take()?; if s.write_all(text.as_bytes()).is_err() { let _ = child.kill(); return None; } }
    let mut out = child.stdout.take()?;
    let reader = std::thread::spawn(move || { let mut b = vec![]; let _ = out.read_to_end(&mut b); b });
    let end = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => { let b = reader.join().ok()?; return status.success().then_some(b); }
            Ok(None) if std::time::Instant::now() < end => std::thread::sleep(Duration::from_millis(20)),
            _ => { let _ = child.kill(); let _ = child.wait(); return None; }
        }
    }
}

impl Hands for DeviceHands {
    fn open_page(&self, url: &str) {
        if !crate::no_ui::allow_or_say(&format!("opened {url} in the browser")) { return; }
        #[cfg(target_os = "macos")] { let _ = std::process::Command::new("/usr/bin/open").arg(url).spawn(); }
        #[cfg(windows)] { use std::os::windows::process::CommandExt; let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).creation_flags(0x0800_0000).spawn(); }
        #[cfg(not(any(target_os = "macos", windows)))] { let _ = std::process::Command::new("xdg-open").arg(url).spawn(); }
    }
    fn show_file(&self, path: &Path) {
        if !crate::no_ui::allow_or_say(&format!("shown {} in the Finder", path.display())) { return; }
        #[cfg(target_os = "macos")] { let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(path).spawn(); }
        #[cfg(windows)] { let _ = std::process::Command::new("explorer").arg(format!("/select,{}", path.display())).spawn(); }
        #[cfg(not(any(target_os = "macos", windows)))] { if let Some(p) = path.parent() { let _ = std::process::Command::new("xdg-open").arg(p).spawn(); } }
    }
    fn clipboard(&self) -> Option<String> {
        #[cfg(target_os = "macos")] let cmd = std::process::Command::new("/usr/bin/pbpaste");
        #[cfg(windows)] let cmd = { let mut c = std::process::Command::new("powershell"); c.args(["-NoProfile", "-NonInteractive", "-Command",
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $t = Get-Clipboard -Raw; if ($t -ne $null) { [Console]::Out.Write($t) }"]); c };
        #[cfg(not(any(target_os = "macos", windows)))] let cmd = { let mut c = std::process::Command::new("xclip"); c.args(["-selection", "clipboard", "-o"]); c };
        helper(cmd, None).map(|b| String::from_utf8_lossy(&b).into_owned())
    }
    fn set_clipboard(&self, text: &str) -> bool {
        if !crate::no_ui::allow_or_say(&format!("copied {text:?} to the clipboard")) { return false; }
        #[cfg(target_os = "macos")] let cmd = std::process::Command::new("/usr/bin/pbcopy");
        #[cfg(windows)] let cmd = { let mut c = std::process::Command::new("powershell"); c.args(["-NoProfile", "-NonInteractive", "-Command",
            "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"]); c };
        #[cfg(not(any(target_os = "macos", windows)))] let cmd = { let mut c = std::process::Command::new("xclip"); c.args(["-selection", "clipboard"]); c };
        helper(cmd, Some(text)).is_some()
    }
}

/// What a card's Open button may do: a web page (https) opens; a file or folder on this computer is shown in the
/// Finder or Explorer, never run. Anything else is ignored, so a card dropped in by another program can't start one.
pub fn open_for(hands: &dyn Hands, target: &str) -> bool {
    let t = target.trim();
    // One of Windows' own settings pages: "Open the setting" when it may not hear.
    let here = crate::words::for_this_device(&format!("open:{t}"));
    if let Some(page) = here.strip_prefix("open:").filter(|p| cfg!(windows) && p.starts_with("ms-settings:") && p.bytes().all(|b| b.is_ascii_lowercase() || b == b':' || b == b'-')) { hands.open_page(page); return true; }
    if t.starts_with("https://") && !t.chars().any(char::is_whitespace) { hands.open_page(t); return true; }
    let path = Path::new(t.strip_prefix("file://").unwrap_or(t));
    if path.is_absolute() && path.exists() { hands.show_file(path); return true; }
    false
}

/// The sign-in code: put it on the clipboard (keeping what was there) and open GitHub's page for it. Only a
/// github.com page is opened. Returns what was on the clipboard before, the first time.
pub fn show_code(hands: &dyn Hands, code: &crate::creature::LoginCode, kept: &mut Option<Option<String>>) {
    let before = hands.clipboard();
    if before.as_deref().map(str::trim) != Some(code.code.as_str()) && hands.set_clipboard(&code.code) && kept.is_none() { *kept = Some(before); }
    if code.url.starts_with("https://github.com/") { hands.open_page(&code.url); }
}

/// Sign-in is over: put back what was on the clipboard, but only if the code is still there (never undo a newer copy).
pub fn restore_clipboard(hands: &dyn Hands, code: Option<&str>, kept: &mut Option<Option<String>>) {
    let Some(before) = kept.take() else { return };
    if code.is_some() && hands.clipboard().as_deref().map(str::trim) == code { if let Some(b) = before { hands.set_clipboard(&b); } }
}

/// The thread that does the hands' work, one effect at a time, keeping what was on the clipboard before sign-in.
fn hand_worker(hands: Arc<dyn Hands>) -> Sender<E> {
    let (tx, rx) = channel::<E>();
    std::thread::spawn(move || {
        let (mut kept, mut shown): (Option<Option<String>>, Option<String>) = (None, None);
        for e in rx {
            match e {
                E::ShowCode(code) => { show_code(&*hands, &code, &mut kept); shown = Some(code.code); }
                E::RestoreClipboard => restore_clipboard(&*hands, shown.take().as_deref(), &mut kept),
                E::Open(target) => { if !open_for(&*hands, &target) { eprintln!("openrappter: a card asked to open something that is not a web page or a file here; ignored"); } }
                _ => {}
            }
        }
    });
    tx
}

/// Brainstems to try, in order. If none answers and there is a way to start one, it is started and waited for.
/// `choice`: a home whose settings may name the mind the person chose (estate.rs); it is tried first, every look.
/// `own`: (its own Brainstem's address, that Brainstem's home, the app's home). Once it answers signed in, it is
/// given the strongest model the account can use, once per run (mind::prefer_strongest).
pub struct Brainstems { pub addresses: Vec<String>, pub start: Option<Box<dyn Fn() -> bool + Send + Sync>>, pub choice: Option<PathBuf>, pub own: Option<(String, PathBuf, PathBuf)>, asking: Mutex<Option<(String, String)>>, found: Mutex<Option<String>>, last_choice: Mutex<Option<String>>, tuned: Arc<std::sync::atomic::AtomicBool> }
impl Brainstems {
    pub fn new(addresses: Vec<String>) -> Self { Self { addresses, start: None, choice: None, own: None, asking: Mutex::new(None), found: Mutex::new(None), last_choice: Mutex::new(None), tuned: Default::default() } }
    fn chosen(&self) -> Option<String> { self.choice.as_deref().and_then(crate::estate::chosen) }
    fn look(&self) -> Option<MindHealth> {
        // The chosen Brainstem only counts while the folder answering on its port is the one the person chose.
        let chosen = self.choice.as_deref().and_then(crate::estate::chosen_checked);
        *self.last_choice.lock().unwrap() = self.chosen();
        let opened = crate::brainstem::mind_opened();
        for a in chosen.iter().chain(opened.iter()).chain(self.addresses.iter()) {
            if let Ok(h) = MindClient::with_timeout(a, Duration::from_secs(10)).health() {
                *self.found.lock().unwrap() = Some(a.clone());
                if let Some((url, kernel_home, home)) = self.own.clone().filter(|(u, _, _)| u == a && h.status == "ok") {
                    if !self.tuned.swap(true, std::sync::atomic::Ordering::SeqCst) {
                        // Not ready yet (no real model list before sign-in finishes): the next look tries again.
                        let tuned = self.tuned.clone();
                        std::thread::spawn(move || { if crate::mind::prefer_strongest(&MindClient::with_timeout(&url, Duration::from_secs(30)), &kernel_home, &home).is_err() { tuned.store(false, std::sync::atomic::Ordering::SeqCst); } });
                    }
                }
                return Some(h);
            }
        }
        None
    }
    /// For tests: whether the own mind was given its model this run.
    pub fn tuned(&self) -> bool { self.tuned.load(std::sync::atomic::Ordering::SeqCst) }
}
impl Brainstems {
    /// Whether this address is the creature's own mind (the one it can start again itself).
    fn is_own(&self, address: &str) -> bool {
        self.own.as_ref().map(|o| o.0 == address).unwrap_or(false) || address == crate::mind::own_mind_url()
    }
    /// Where the next ask goes: the mind found last, unless the person changed the chosen mind since (to another
    /// Brainstem, or back to my own), then whichever answers first now.
    pub fn address_for_ask(&self) -> Option<String> {
        let mut found = self.found.lock().unwrap().clone();
        if *self.last_choice.lock().unwrap() != self.chosen() { found = None; }
        found.or_else(|| self.look().and_then(|_| self.found.lock().unwrap().clone()))
    }
}
impl Brainstems {
    /// A signed-in helper the person chose as the mind (helper_mind.rs), when it is here.
    fn helper(&self) -> Option<crate::helper_mind::Helper> {
        let kind = self.choice.as_deref().and_then(crate::helper_mind::chosen)?;
        crate::helper_mind::ready(kind)
    }
}
impl MindLink for Brainstems {
    fn find(&self) -> Result<MindHealth, CreatureFailure> {
        // A helper as the mind needs no Brainstem: it is ready as long as it is here and signed in.
        if let Some(h) = self.helper() { return Ok(MindHealth::new("ok", "helper", h.kind.label(), 0)); }
        if let Some(h) = self.look() { return Ok(h); }
        let Some(start) = &self.start else { return Err(CreatureFailure::Unavailable) };
        if !start() { return Err(CreatureFailure::Unavailable); }
        if let Some(h) = self.look() { return Ok(h); }
        for _ in 0..30 { std::thread::sleep(Duration::from_secs(2)); if let Some(h) = self.look() { return Ok(h); } }
        Err(CreatureFailure::Unavailable)
    }
    fn chat(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> { self.ask_mind(message, session, history, false, None) }
    fn turn(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> { self.ask_mind(message, session, history, true, None) }
    fn turn_seeing(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>], window: Option<&str>) -> Result<MindReply, CreatureFailure> { self.ask_mind(message, session, history, true, window) }
    fn stop(&self) {
        let Some((at, key)) = self.asking.lock().unwrap().take() else { return };
        std::thread::spawn(move || { MindClient::with_timeout(&at, Duration::from_secs(5)).stop(&key); });
    }
    fn start_login(&self) -> Result<crate::creature::LoginCode, CreatureFailure> {
        let a = self.found.lock().unwrap().clone().ok_or(CreatureFailure::Unavailable)?;
        MindClient::with_timeout(&a, Duration::from_secs(30)).start_login().map_err(failure)
    }
    fn login_progress(&self) -> Result<crate::creature::LoginProgress, CreatureFailure> {
        let a = self.found.lock().unwrap().clone().ok_or(CreatureFailure::Unavailable)?;
        MindClient::with_timeout(&a, Duration::from_secs(30)).login_progress().map_err(failure)
    }
}
impl Brainstems {
    fn ask_mind(&self, message: &str, session: Option<&str>, history: &[BTreeMap<String, String>], turn: bool, window: Option<&str>) -> Result<MindReply, CreatureFailure> {
        // Layers, if any are on, may add to the words, change the reply, or answer while the mind is not signed in.
        let home = crate::needs::home().join(".openrappter");
        let late = std::cell::Cell::new(false);   // it has the question and may still be at it: then it is not asked twice
        // No mind reachable: answer without a model (still.rs), never a "find my mind" stop.
        let still = |signed_in: bool| { let mut t = crate::still::answer_as(&home, message, clock_words(), signed_in); if turn && !late.get() && crate::still::unknown(&t) && crate::later::theirs(&home, message).is_some_and(|m| crate::later::keep(&home, m)) { t = crate::later::KEPT.into(); } Ok(MindReply { text: t.clone(), senses: Default::default(), session_id: None, raw: t, agent_logs: String::new() }) };
        // Private words never go to an outside helper: the door keeps them here (gate.py).
        let kept = self.helper().is_some() && crate::one_mind::private(message, &crate::brainstem::python()) && crate::one_mind::wake();
        if kept { *self.found.lock().unwrap() = Some(crate::mind::own_mind_url()); }
        if let Some(h) = self.helper().filter(|_| !kept) {
            let abilities = crate::jobs::agents_on_offer(&home);
            let asked = crate::helper_mind::answer(&abilities, history, message,
                &|p| crate::helper_mind::ask(&h, p, Duration::from_secs(180)), &|f, a| crate::jobs::run_agent_file(f, a));
            return match asked {
                Ok(t) => Ok(MindReply { text: t.clone(), senses: Default::default(), session_id: session.map(String::from), raw: t, agent_logs: String::new() }),
                Err(_) => still(true),
            };
        }
        let Some(mut a) = self.address_for_ask() else {
            // Its Brainstem was expected and isn't answering: one plain line, then what it can say without it.
            if crate::mind::own_mind_url() != crate::mind::NO_MIND { return still(true).map(|mut r: MindReply| { r.text = match crate::own_brainstem::words() { Some(w) if r.text == crate::later::KEPT => format!("{w} {}", crate::later::TOO), Some(w) => w, None => format!("{}. {}", crate::brainstem::DOWN_LINE, r.text) }; r.raw = r.text.clone(); r }); }
            return still(true);
        };
        let words = crate::layers::before_ask(&home, message);
        // Ability shelves: the abilities this ask needs come down from their shelves first (shelves.rs).
        let _ = crate::shelves::before_ask(&home, message);
        // The key lets it be called off, and makes a second send of the same words the same question.
        let key = crate::premium::sha256_hex(format!("{:?} {message}", std::time::SystemTime::now()).as_bytes());
        let longest = crate::synapse::LONGEST + Duration::from_secs(150);
        let ask = |at: &str| {
            if turn { *self.asking.lock().unwrap() = Some((at.to_string(), key.clone())); }
            // The picture goes to its own mind only, which knows when it has to stay here (synapse/worker.py).
            let see = window.filter(|_| at == crate::mind::own_mind_url());
            let c = MindClient::with_timeout(at, longest).keyed(&key).seeing(see);
            // A planned job comes this way too (jobs.rs), and then nobody sits here: it may touch nothing on the screen.
            let r = if turn { c.here() } else { c }.chat(&words, session, history);
            self.asking.lock().unwrap().take_if(|a| a.1 == key);
            r
        };
        let mut r = ask(&a);
        if matches!(r, Err(MindError::BadStatus(499))) { return Err(CreatureFailure::Unavailable); }   // called off: nobody waits for it
        // The mind went away mid-talk: look again once and ask whichever answers now. When it was this creature's own
        // mind and none answers, start it again (as finding it does) and ask once more; the talk so far is kept (#483).
        if matches!(r, Err(MindError::Unreachable(_)) | Err(MindError::BadStatus(_))) {
            *self.found.lock().unwrap() = None;
            let now = self.look().and_then(|_| self.found.lock().unwrap().clone());
            // The same mind still answering means it was slow or failed, not gone: it may have done the ask's work
            // already, so it is not asked twice.
            let mut back = now.clone().filter(|b| *b != a);
            if now.is_none() && self.is_own(&a) {
                if let Some(start) = &self.start {
                    if start() { for _ in 0..30 { std::thread::sleep(Duration::from_secs(2)); if self.look().is_some() { back = self.found.lock().unwrap().clone(); break; } } }
                }
            }
            if let Some(b) = back { a = b; r = ask(&a); }
        }
        let r = r.map(|mut reply| { reply.text = crate::layers::after_reply(&home, message, &reply.text); reply });
        if turn && r.is_ok() { if let Some(m) = crate::later::theirs(&home, message) { crate::later::answered(&home, m); } }
        late.set(matches!(&r, Err(MindError::Unreachable(w)) if w.contains("timed out")));
        // Practice: ask the offline path the same question, off to the side, changing nothing (shadow.rs).
        if let Ok(reply) = &r { let (h, m, t) = (home.clone(), message.to_string(), reply.text.clone()); std::thread::spawn(move || crate::shadow::record(&h, &m, &t)); }
        // Not signed in: answer with no model (downloaded layers first, then the saved-chat engine and the basics).
        if matches!(r, Err(MindError::Hungry(_)) | Err(MindError::NoCopilot)) { return still(false); }
        if !matches!(r, Ok(_) | Err(MindError::Hungry(_)) | Err(MindError::NoCopilot) | Err(MindError::ToolsMissing)) { return still(true); }
        r.map_err(failure)
    }
}

fn failure(e: MindError) -> CreatureFailure {
    match e {
            MindError::Hungry(_) => CreatureFailure::Hungry, MindError::NoCopilot => CreatureFailure::NoCopilot,
            MindError::ToolsMissing => CreatureFailure::ToolsMissing, _ => CreatureFailure::Unavailable,
    }
}

/// 2026-11-28 and 2026-11-28T19:02:11.000Z from the clock, with no calendar library.
fn stamp() -> (String, String) {
    let d = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let (days, rest, ms) = ((d.as_secs() / 86400) as i64, d.as_secs() % 86400, d.subsec_millis());
    let z = days + 719468; let era = z.div_euclid(146097); let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153; let day = doy - (153 * mp + 2) / 5 + 1; let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    let date = format!("{year:04}-{month:02}-{day:02}");
    (date.clone(), format!("{date}T{:02}:{:02}:{:02}.{ms:03}Z", rest / 3600, rest % 3600 / 60, rest % 60))
}

/// The day stamp `save_turn` files under, for tests.
pub fn stamp_for_tests() -> (String, String) { stamp() }

/// Add one question and its answer to today's saved chat, in the same file and shape the Mac's saved chats use.
/// One writer at a time, across threads and processes, through the shared lock beside the day's file. If the lock
/// cannot be had, the talk waits in a side file and is added by the next writer: it is never written without the lock.
pub fn save_turn(chats: &Path, session: Option<&str>, asked: &str, said: &str) { save_turn_from(chats, session, asked, said, false, "") }

/// True when this process was started by a check, not a person: a proof run or a judge (plumbing env only).
pub fn sent_by_check() -> bool {
    ["OPENRAPPTER_EVIDENCE", "OPENRAPPTER_JUDGE", "OPENRAPPTER_CHECK"].iter().any(|k| std::env::var(k).map(|v| !v.is_empty()).unwrap_or(false))
}

/// `save_turn`, and when `check` is true the ask is marked `"from": "check"` so the past-asks list can hide it.
/// `logs` are the mind's `agent_logs` for this answer: the record of which agents ran (Grail's Import shows them).
pub fn save_turn_from(chats: &Path, session: Option<&str>, asked: &str, said: &str, check: bool, logs: &str) {
    let (day, at) = stamp(); let _ = std::fs::create_dir_all(chats);
    let path = chats.join(format!("openrappter-{day}.json"));
    let waiting = path.with_extension("wait");
    let mut user = json!({"role": "user", "content": asked, "timestamp": at});
    if check { user["from"] = json!("check"); }
    let mut answer = json!({"role": "assistant", "content": said, "timestamp": at});
    // An answer from the account pool comes back as a local turn; its record of agents rides beside it.
    let pooled = if logs.trim().is_empty() { crate::builtins::take_switch_logs() } else { String::new() };
    let logs = if logs.trim().is_empty() { pooled.as_str() } else { logs };
    if !logs.trim().is_empty() { answer["agent_logs"] = json!(logs); }
    let pair = json!([user, answer]);
    let Ok(_held) = crate::file_lock::FileLock::take(&path.with_extension("lock"), Duration::from_secs(60)) else {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&waiting) { let _ = f.write_all(format!("{pair}\n").as_bytes()); }
        return;
    };
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    // Talks that waited earlier: moved aside first, so one added meanwhile starts a new side file.
    let drained = path.with_extension(format!("wait-{}-{n}", std::process::id()));
    let queued: Vec<Value> = if std::fs::rename(&waiting, &drained).is_ok() {
        std::fs::read_to_string(&drained).unwrap_or_default().lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).collect()
    } else { vec![] };
    let mut doc = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object)
        .unwrap_or_else(|| json!({"brainstem_version": "openrappter", "model": "brainstem", "session_id": session.unwrap_or(""), "turns": []}));
    if !doc["turns"].is_array() { doc["turns"] = json!([]); }
    let turns = doc["turns"].as_array_mut().unwrap();
    for p in queued.iter().chain(std::iter::once(&pair)) { if let Some(a) = p.as_array() { turns.extend(a.iter().cloned()); } }
    doc["exported_at"] = json!(at);
    let tmp = path.with_extension(format!("{}-{n}.tmp", std::process::id()));
    if std::fs::write(&tmp, serde_json::to_vec_pretty(&doc).unwrap_or_default()).is_ok() && std::fs::rename(&tmp, &path).is_ok() {
        let _ = std::fs::remove_file(&drained);
    } else if let Ok(back) = std::fs::read(&drained) {
        // Not saved: the waiting talks go back to the side file (appended, never over a newer one).
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&waiting) { if f.write_all(&back).is_ok() { let _ = std::fs::remove_file(&drained); } }
    }
}

/// The creature's own work, on a thread of its own: errands one at a time, the night shift when it
/// is on and due, and its mood (busy, proud) sent to the creature whenever it changes.
fn start_jobs(link: Arc<dyn MindLink>, needs: PathBuf, tx: Sender<CreatureEvent>) {
    let Some(home) = needs.parent().map(Path::to_path_buf) else { return };
    std::thread::spawn(move || {
        let boxed = crate::jobs::JobBox::new(&home);
        boxed.requeue_stuck();
        let born = std::time::Instant::now();
        let mut last: Option<(crate::creature::Mood, String)> = None;
        let (mut shown, mut glanced, mut checked_in) = (String::new(), 0.0_f64, 0.0_f64);
        let send = |m: Option<(crate::creature::Mood, String)>, last: &mut Option<(crate::creature::Mood, String)>| -> bool {
            if *last != m { *last = m.clone(); tx.send(CreatureEvent::Mood(m)).is_ok() } else { true }
        };
        loop {
            if born.elapsed() > Duration::from_secs(3600) { crate::nightly::offer(&home); }
            // The morning check-in, only when the owner turned it on: looked at once a minute.
            if crate::jobs::now() - checked_in >= 60.0 { checked_in = crate::jobs::now(); crate::checkin::tick(&home);
                // A shared sign-in follows the other Brainstem's renewals (estate.rs).
                crate::estate::resync_sign_in(&home);
                // Layers, if any are on: their once-a-minute moment. None on: nothing happens.
                for said in crate::layers::tick(&home, &crate::needs::home(), crate::nightly::local_now().1) { crate::needs::NeedsQueue::new(Some(home.join("needs"))).add(&crate::layers::suggestion(&said, crate::jobs::now())); }
            }
            let busy = |w: &str| { let _ = tx.send(CreatureEvent::Mood(Some((crate::creature::Mood::Busy, w.to_string())))); };
            if crate::nightly::tick(&home, &*link, &busy) { last = Some((crate::creature::Mood::Busy, String::new())); }
            if let Some(job) = boxed.next_queued() {
                let w: String = job.words.chars().take(48).collect();
                if !send(Some((crate::creature::Mood::Busy, format!("Busy on its own: {w}"))), &mut last) { return; }
                crate::jobs::run(&boxed, &needs, &*link, job);
            }
            // What the controllers are doing: a quiet note when who is working changes, looked at once a minute.
            if crate::jobs::now() - glanced >= 60.0 { glanced = crate::jobs::now();
                let l = crate::activity::look(glanced); if l.is_empty() { shown.clear(); } else { crate::activity::drop_note(&home, &l, &mut shown, glanced); } }
            // Watched pages: looked at in the background, each at most once every half hour.
            if crate::watch::list(&home).iter().any(|(_, v)| crate::jobs::now() - v["checked"].as_f64().unwrap_or(0.0) >= crate::watch::EVERY) {
                let h = home.clone(); std::thread::spawn(move || { let _ = crate::watch::check(&h, crate::jobs::now(), false, &crate::watch::fetch); });
            }
            if !send(crate::jobs::mood(&home), &mut last) { return; }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

pub struct Driver { tx: Sender<CreatureEvent>, view: Arc<Mutex<CreaturePresentation>> }

impl Driver {
    /// Start the creature. `changed` is called every time what the person should see may have changed.
    pub fn start(link: Arc<dyn MindLink>, needs_dir: PathBuf, chats_dir: PathBuf, changed: Arc<dyn Fn() + Send + Sync>) -> Self {
        Self::start_with_recheck(link, needs_dir, chats_dir, changed, crate::creature::RECHECK_EVERY)
    }
    /// The app's way: with real hands, so Open buttons and the sign-in code work on this computer.
    pub fn start_with_hands(link: Arc<dyn MindLink>, needs_dir: PathBuf, chats_dir: PathBuf, changed: Arc<dyn Fn() + Send + Sync>, hands: Arc<dyn Hands>, senses: Arc<dyn Senses>) -> Self {
        // The running app keeps your chats as they change (kept.rs); no separate job needed.
        if let Some(home) = needs_dir.parent() { crate::kept::start_keeping(home.to_path_buf()); }
        Self::start_whole(link, needs_dir, chats_dir, changed, crate::creature::RECHECK_EVERY, hands, senses)
    }
    /// The same, with how often (seconds) a signed-out mind is looked at again. Tests make it short.
    pub fn start_with_recheck(link: Arc<dyn MindLink>, needs_dir: PathBuf, chats_dir: PathBuf, changed: Arc<dyn Fn() + Send + Sync>, recheck_every: f64) -> Self {
        Self::start_full(link, needs_dir, chats_dir, changed, recheck_every, Arc::new(NoHands))
    }
    pub fn start_full(link: Arc<dyn MindLink>, needs_dir: PathBuf, chats_dir: PathBuf, changed: Arc<dyn Fn() + Send + Sync>, recheck_every: f64, hands: Arc<dyn Hands>) -> Self {
        Self::start_whole(link, needs_dir, chats_dir, changed, recheck_every, hands, Arc::new(NoSenses))
    }
    /// With senses too: it hears, types where the cursor is, and reads the front window.
    pub fn start_whole(link: Arc<dyn MindLink>, needs_dir: PathBuf, chats_dir: PathBuf, changed: Arc<dyn Fn() + Send + Sync>, recheck_every: f64, hands: Arc<dyn Hands>, senses: Arc<dyn Senses>) -> Self {
        let (tx, rx) = channel::<CreatureEvent>(); let view = Arc::new(Mutex::new(CreaturePresentation::default()));
        let (back, shown) = (tx.clone(), view.clone());
        start_jobs(link.clone(), needs_dir.clone(), tx.clone());
        std::thread::spawn(move || {
            // The hands work on their own thread, in order, so a slow clipboard or browser never stops the creature.
            let hand = hand_worker(hands);
            let ear = crate::senses::ear_worker(senses.clone(), back.clone());
            let mut creature = CreatureStateMachine::new(); creature.set_recheck_every(recheck_every); let job_home = needs_dir.parent().map(Path::to_path_buf); let mut cards = NeedsQueue::new(Some(needs_dir)); let mut seen: Vec<String> = vec![];
            let mut first = Some(CreatureEvent::FindMind);
            let (mut narrator, mut looked) = (crate::narrate::Narrator::new(), 0.0_f64);
            let speaker = Arc::new(Mutex::new(crate::narrate::Speaker::new()));
            let mut aloud = false;
            let window: Arc<Mutex<Option<(i64, String)>>> = Arc::default();   // the picture of the window in front, until its question goes out
            loop {
                let event = match first.take() { Some(e) => Some(e), None => match rx.recv_timeout(Duration::from_millis(500)) {
                    Ok(e) => Some(e), Err(RecvTimeoutError::Timeout) => None, Err(RecvTimeoutError::Disconnected) => return } };
                let mut todo: Vec<CreatureEvent> = event.into_iter().collect();
                loop {
                    for e in todo.drain(..) {
                        for effect in creature.send(e) {
                            match effect {
                                E::FindMind(id) => {
                                    let (l, b, slow) = (link.clone(), back.clone(), back.clone());
                                    std::thread::spawn(move || { let _ = b.send(CreatureEvent::Found(id, l.find())); });
                                    // Starting a Brainstem can take a minute: say so. For a look that is over, the creature ignores it.
                                    std::thread::spawn(move || { std::thread::sleep(LONG_LOOK); let _ = slow.send(CreatureEvent::FindingProgress(id)); });
                                }
                                E::Chat(id, message, session, history) => {
                                    let (l, b, dir) = (link.clone(), back.clone(), chats_dir.clone());
                                    let seen = window.lock().unwrap().take().filter(|(of, _)| *of == id).map(|(_, p)| p);
                                    std::thread::spawn(move || {
                                        let asked_at = crate::jobs::now();
                                        // Naming it and "remember that ..." are done here; every other ask carries its name and the owner's facts.
                                        let turn = match dir.parent() { Some(home) => crate::companion::before_ask(home, &message), None => crate::companion::Turn::Mind(message.clone()) };
                                        let r = match turn {
                                            crate::companion::Turn::Local(said) => {
                                                // A local step may come with its own page (onboard.rs): the words are said, the page is shown.
                                                let (words, page) = crate::onboard::split(&said);
                                                let mut senses = BTreeMap::from([("voice".to_string(), words.clone())]);
                                                if let Some(p) = page { senses.insert("ui".to_string(), p); }
                                                Ok(MindReply { text: words.clone(), senses, session_id: session.clone(), raw: words, agent_logs: String::new() })
                                            }
                                            crate::companion::Turn::Mind(m) => l.turn_seeing(&m, session.as_deref(), &history, seen.as_deref()),
                                        };
                                        // A line the mind puts in quotes after reading the Record must be in the Record.
                                        let r = r.map(|mut reply| { if let Some(home) = dir.parent() { reply.text = crate::quotes::checked(home, &reply.text, asked_at); } reply });
                                        // A page that came with the answer is checked and kept with it (ui_page.rs); a page
                                        // with no words gets a few, so the answer always says something.
                                        let r = r.map(|mut reply| {
                                            if let (Some(page), Some(home)) = (reply.senses.get("ui").cloned(), dir.parent()) {
                                                if reply.text.trim().is_empty() { reply.text = "Here it is.".into(); }
                                                if crate::ui_page::remember(home, &reply.text, &page).is_none() { reply.senses.remove("ui"); }
                                            }
                                            reply
                                        });
                                        // The saved talk keeps the person's own words, without the note to the mind about answer length.
                                        let asked = message.split(crate::creature::HOW_LONG).next().unwrap_or(&message).split(crate::creature::SCREEN_NOTE).next().unwrap_or(&message);
                                        if let Ok(reply) = &r { save_turn_from(&dir, reply.session_id.as_deref().or(session.as_deref()), asked, &reply.text, false, &reply.agent_logs); }
                                        let _ = b.send(CreatureEvent::Replied(id, r));
                                    });
                                }
                                // Said aloud by the voice on this computer. When there is no voice, the words are on
                                // screen, so speaking is over at once and the reason is kept in the log.
                                // Replies wait in line and are never said while the person is talking (see speak_next).
                                E::Speak(id, words) => {
                                    if creature.asked_by_voice(id) || job_home.as_ref().is_some_and(|h| crate::voice::is_on(h)) { aloud |= creature.asked_by_voice(id); speaker.lock().unwrap().push(&words); }
                                    let _ = back.send(CreatureEvent::Spoken(id));
                                }
                                E::Cancel(crate::creature::CreatureLane::Turn) => link.stop(),
                                E::StopVoice => crate::voice::stop(),
                                E::Wait(seconds, wake) => { let b = back.clone(); std::thread::spawn(move || { std::thread::sleep(Duration::from_secs_f64(seconds.max(0.0))); let _ = b.send(CreatureEvent::Wake(wake)); }); }
                                E::Answer(need, option) => {
                                    cards.answer(&need, &option);
                                    // Undo, Keep, Try again and steer lines on job and night cards are carried out here.
                                    // Never for a gateway card: its action is for whoever asked there.
                                    if let (Some(action), Some(home), false) = (option.action.clone(), job_home.clone(), need.is_gateway()) {
                                        if action == crate::checkin::OFF { if let Err(e) = crate::checkin::turn_off(&home) { eprintln!("openrappter: could not turn the morning check-in off: {e}"); } }
                                        if crate::clock::apply(&home, &action) {}
                                        else if crate::nightly::is_own_card(&action) {
                                            let label = option.label.clone();
                                            std::thread::spawn(move || { let _ = crate::jobs::apply(&home, &action, &label).or_else(|| crate::estate::apply(&home, &action)).or_else(|| crate::feed::apply(&home, &crate::needs::home(), &action)).or_else(|| crate::nightly::apply(&home, &action)); });
                                        }
                                    }
                                }
                                E::Later(need) => cards.later(&need),
                                // Sign-in, through the mind: the code, "done yet?", then one more look to be sure.
                                E::StartLogin(id) => { let (l, b) = (link.clone(), back.clone()); std::thread::spawn(move || { let _ = b.send(CreatureEvent::LoginStarted(id, l.start_login())); }); }
                                e @ (E::ShowCode(_) | E::RestoreClipboard | E::Open(_)) => { let _ = hand.send(e); }
                                E::PollLogin(id) => { let (l, b) = (link.clone(), back.clone()); std::thread::spawn(move || { let _ = b.send(CreatureEvent::LoginPolled(id, l.login_progress())); }); }
                                E::ConfirmLogin(id) => { let (l, b) = (link.clone(), back.clone()); std::thread::spawn(move || { let _ = b.send(CreatureEvent::LoginConfirmed(id, l.find())); }); }
                                E::Authorize(id) => { let (n, b) = (senses.clone(), back.clone()); std::thread::spawn(move || { let _ = b.send(CreatureEvent::Authorized(id, n.may_hear())); }); }
                                E::StartEars(id) => { let _ = ear.send(crate::senses::Ear::Start(id)); }
                                E::StopEars(id) => { let _ = ear.send(crate::senses::Ear::Stop(id)); }
                                E::CancelEars => { let _ = ear.send(crate::senses::Ear::Cancel); }
                                E::ReadScreen(id, _) => { let (n, b, w) = (senses.clone(), back.clone(), window.clone()); std::thread::spawn(move || {
                                    let words = n.read_window();
                                    *w.lock().unwrap() = n.window_picture().map(|p| (id, p));
                                    let _ = b.send(CreatureEvent::ScreenRead(id, words));
                                }); }
                                E::Dictate(id, words) => { let (n, b) = (senses.clone(), back.clone()); std::thread::spawn(move || { let _ = b.send(CreatureEvent::Dictated(id, n.type_words(&words))); }); }
                                _ => {}   // start-at-sign-in is not built on this runner yet
                            }
                        }
                    }
                    cards.reload();
                    let ids: Vec<String> = cards.needs.iter().map(|n| n.id.clone()).collect();
                    if ids == seen { break; }
                    // A new card that needs an OK is read aloud (voice on only); it waits in line like any reply.
                    // One counted in minutes ("in ten minutes tell me…") is said in any case: they stand in the kitchen.
                    let voice = job_home.as_ref().is_some_and(|h| crate::voice::is_on(h));
                    {
                        for n in cards.needs.iter().filter(|n| voice || n.source.as_deref() == Some(crate::clock::TIMER)).filter(|n| !seen.contains(&n.id)) { if let Some(w) = crate::narrate::card_words(n) { speaker.lock().unwrap().push(&w); } }
                    }
                    seen = ids; todo.push(CreatureEvent::NeedsChanged(cards.needs.clone()));
                }
                {   // The next waiting reply, unless the person is talking or a line is being said.
                    let mut sp = speaker.lock().unwrap();
                    sp.listening(creature.presentation.posture == crate::creature::Posture::Listening);
                    if let (Some(words), Some(home)) = (sp.next(crate::jobs::now()), job_home.clone()) {
                        let sp2 = speaker.clone();
                        // Asked aloud, answered aloud: the person can talk over it.
                        let over = std::mem::take(&mut aloud).then(|| (senses.clone(), back.clone()));
                        std::thread::spawn(move || {
                            let watch = over.map(|(s, b)| talk_over(s, b, &words, sp2.clone()));
                            let heard = crate::voice::say(&home, &words); if let Err(why) = &heard { eprintln!("{why}"); }
                            // Said to the end, or cut short: whoever cut in keeps the floor until they have finished.
                            if let Some(w) = watch { w(); }
                            sp2.lock().unwrap().done(heard.is_ok(), crate::jobs::now()); });
                    }
                }
                // Spoken progress: at most one line every twelve seconds, never over the person, never when a card
                // or an answer is open, and only when the voice was switched on. A line that misses its moment is dropped.
                let clock = crate::jobs::now();
                if clock - looked >= 3.0 { looked = clock;
                    if let Some(home) = job_home.clone().filter(|h| crate::voice::is_on(h)) {
                        let p = &creature.presentation;
                        let sp = speaker.lock().unwrap();
                        let waiting = usize::from(p.need.is_some() || p.can_dismiss_line) + sp.waiting() + usize::from(sp.speaking());   // a card, an answer, or replies in line
                        drop(sp);
                        if let Some(line) = crate::jobs::step_line(&crate::jobs::JobBox::new(&home).all()).or_else(|| crate::narrate::spoken(&crate::doing::lines(&crate::doing::read(&home, clock), clock))).and_then(|l| narrator.offer(&l, p.posture, waiting, clock)) {
                            std::thread::spawn(move || { let heard = crate::voice::say_in_time(&home, &line);
                                let _ = crate::record::log_in(&home, &crate::record::Event::new("openrappter", "voice", &crate::narrate::record_words(&line, &heard))); });
                        }
                    }
                }
                let now = creature.presentation.clone();
                let mut v = shown.lock().unwrap();
                if *v != now { *v = now; drop(v); changed(); }
            }
        });
        Self { tx, view }
    }
    pub fn send(&self, event: CreatureEvent) { let _ = self.tx.send(event); }
    pub fn view(&self) -> CreaturePresentation { self.view.lock().unwrap().clone() }
    /// Whether it is listening, or about to, from any thread (for the hold keys).
    pub fn listening_probe(&self) -> impl Fn() -> bool + Send + 'static { let v = self.view.clone(); move || v.lock().map(|p| p.posture == crate::creature::Posture::Listening).unwrap_or(false) }
    /// A way to tell it something, from any thread.
    pub fn teller(&self) -> impl Fn(CreatureEvent) + Send + 'static { let tx = self.tx.clone(); move |e| { let _ = tx.send(e); } }
    /// Whether its mind is ready, from any thread (for work that waits for that, like the first-win card).
    pub fn ready_probe(&self) -> impl Fn() -> bool + Send + 'static { let v = self.view.clone(); move || v.lock().map(|p| p.ready).unwrap_or(false) }
}

/// Listen while `line` is said (turn.rs). The moment somebody talks over it the voice stops. `theirs` gets the person's words
/// as they come, and whether these are the first. Returns what to call when the line is over: it waits only for a person
/// still talking, and gives what they said. `Some(None)`: they only wanted it quiet.
pub fn hear_over(senses: Arc<dyn Senses>, line: &str, theirs: impl Fn(Option<String>, bool) + Send + Sync + 'static) -> impl FnOnce() -> Option<Option<String>> {
    use std::time::Instant;
    // There is one pair of ears. A line that began later has them: the one before it does not switch them off as it ends.
    static LAST: Mutex<i64> = Mutex::new(0);
    let floor = Arc::new(Mutex::new(crate::turn::Floor::saying(line)));
    let f = floor.clone();
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    *last += 1;
    let id = *last;
    let on = senses.over(id, Arc::new(move |_, words| {
        let mut f = f.lock().unwrap();
        let first = f.hear(&words, Instant::now()) == crate::turn::Heard::CutIn;
        if first { crate::voice::stop(); }
        let said = f.theirs().then(|| f.asked());
        drop(f);
        if let Some(a) = said { theirs(a, first); }
    }));
    drop(last);
    move || {
        if !on { return None; }
        let end = Instant::now() + Duration::from_secs(60);
        loop {
            let f = floor.lock().unwrap();
            if !f.theirs() || f.over(Instant::now(), senses.over_quiet()) || Instant::now() > end { break; }
            drop(f);
            std::thread::sleep(Duration::from_millis(50));
        }
        { let last = LAST.lock().unwrap_or_else(|e| e.into_inner()); if *last == id { senses.over_done(); } }
        let f = floor.lock().unwrap();
        f.theirs().then(|| f.asked())
    }
}
/// The same for the creature: what they said is the next question.
fn talk_over(senses: Arc<dyn Senses>, back: std::sync::mpsc::Sender<CreatureEvent>, line: &str, speaker: Arc<Mutex<crate::narrate::Speaker>>) -> impl FnOnce() {
    let over = hear_over(senses, line, move |_, first| if first { speaker.lock().unwrap().clear(); });
    move || if let Some(asked) = over() { let _ = back.send(CreatureEvent::CutIn(asked.unwrap_or_default())); }
}

/// The creature's look on the icon by the clock (or in the menu bar): the dino of the old OpenRappterBar, one set of
/// frames per mood. Shared by every face, so each desktop shows the same creature.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Look { Asleep, Listening, Thinking, Speaking, NeedsYou, Hungry, Busy, Proud, Content }
impl Look {
    /// The one word for the look. Only "needs you" is ever written in the bar; the rest live in the tooltip.
    pub fn word(self) -> &'static str {
        match self {
            Look::Asleep => "asleep", Look::Listening => "listening", Look::Thinking => "thinking", Look::Speaking => "speaking",
            Look::NeedsYou => "needs you", Look::Hungry => "hungry", Look::Busy => "busy", Look::Proud => "proud", Look::Content => "done",
        }
    }
    /// Its frames, shown 1.5 s each (OpenRappterBar's DinoStatusIcon).
    pub fn frames(self) -> &'static [&'static str] {
        match self {
            Look::Asleep => &["\u{1F996}\u{1F4A4}"],   // asleep holds one dim frame
            Look::Listening => &["\u{1F996}\u{1F442}"],
            Look::Thinking => &["\u{1F996}\u{1F4AD}", "\u{1F996}\u{1F914}"],
            Look::Speaking => &["\u{1F996}\u{1F4AC}"],
            Look::NeedsYou => &["\u{1F996}"],   // no alarm in the bar (owner, 2026-12-23): just the dino; the tooltip and the card say it
            Look::Hungry => &["\u{1F996}\u{1F37D}"],
            Look::Busy => &["\u{1F996}\u{2699}\u{FE0F}", "\u{1F996}\u{1F528}"],
            Look::Proud => &["\u{1F996}\u{2728}", "\u{1F996}\u{1F49A}"],
            Look::Content => &["\u{1F996}\u{2728}"],
        }
    }
}
/// How long the proud look stays after a job lands.
pub const PROUD_FOR_MS: u128 = 5_000;
pub const FRAME_MS: u128 = 1_500;

/// Which look, from what the creature shows. `proud_fresh` is false once the proud look has had its 5 seconds.
/// `answer_open`: the box is open with an answer in it, so it is still speaking.
pub fn look(v: &CreaturePresentation, proud_fresh: bool, answer_open: bool) -> Look {
    use crate::creature::{Mood, Posture};
    let own = v.need.as_ref().map(|n| n.id.starts_with("creature:")).unwrap_or(true);
    match v.posture {
        Posture::Listening => Look::Listening,
        Posture::Thinking => Look::Thinking,
        Posture::Speaking => Look::Speaking,
        // Its own "I can't think" card is hunger, said in its own voice; anyone else's card is "needs you".
        _ if (v.hungry || v.no_mind) && own => Look::Hungry,
        _ if proud_fresh && matches!(v.mood, Some((Mood::Proud, _))) => Look::Proud,
        // A landed job's receipt is not a real choice: it stays quietly proud, with no word in the bar.
        _ if v.need.as_ref().map(|n| n.source.as_deref() == Some("openrappter-accounts") || n.source.as_deref() == Some("openrappter-jobs") && !n.opts.iter().any(|o| o.label == "Try again")).unwrap_or(false) => Look::Content,
        _ if v.need.is_some() => Look::NeedsYou,
        _ if matches!(v.mood, Some((Mood::Busy, _))) => Look::Busy,
        _ if answer_open => Look::Speaking,
        _ => Look::Asleep,
    }
}

/// What it does by itself when nothing is going on (little life): now and then (every 20 to 90 s, never on a beat)
/// it looks left or right for 2 s. `idle_ms` is time since it last had something to do; `seed` makes each run's
/// rhythm its own.
pub fn little_life(idle_ms: u128, seed: u64) -> Option<&'static str> {
    let mix = |i: u64| { let mut x = seed ^ i.wrapping_mul(0x9E37_79B9_7F4A_7C15); x ^= x >> 33; x = x.wrapping_mul(0xff51_afd7_ed55_8ccd); x ^= x >> 33; x };
    let (mut at, mut i) = (0u128, 0u64);
    loop {
        at += 20_000 + (mix(i) % 70_001) as u128;   // the next moment: 20 to 90 s after the last
        if idle_ms < at { return None; }
        if idle_ms < at + 2_000 { return Some(if mix(i) >> 40 & 1 == 0 { "\u{1F440}\u{1F996}" } else { "\u{1F996}\u{1F440}" }); }
        i += 1;
    }
}

/// A poke (a click on it): a happy look for 1.5 s; every fifth poke it gets excited for 3 s.
pub fn poke(count: u32, ms_since: u128) -> Option<&'static str> {
    let excited = count % 5 == 0;
    let lasts = if excited { 3_000 } else { 2_000 };
    if ms_since >= lasts { return None; }
    if excited { Some(["\u{1F996}\u{1F389}", "\u{1F996}\u{26A1}", "\u{1F996}\u{1F525}", "\u{1F996}\u{26A1}"][(ms_since / 750) as usize % 4]) }
    else { Some(["\u{1F996}\u{2728}", "\u{1F996}\u{1F49A}"][(ms_since / 1_000) as usize % 2]) }
}

/// The title the bar shows now. With Reduce Motion on: the first frame only, no little life, no poke dance.
pub fn title(l: Look, ms: u128, life: Option<&str>, pokes: (u32, Option<u128>), reduce_motion: bool) -> String {
    if !reduce_motion {
        if let (n, Some(since)) = pokes { if let Some(t) = poke(n, since) { return t.into(); } }
        if l == Look::Asleep { if let Some(t) = life { return t.into(); } }
    }
    let f = l.frames();
    let i = if reduce_motion { 0 } else { (ms / FRAME_MS) as usize % f.len() };
    f[i].to_string()   // no words in the bar: "needs you" is in the tooltip and on the card
}

/// Where the creature perches on a Mac with a notch: its own small window just under the notch, centred on it, below
/// the menu bar, so a full bar can never hide it (as the Swift app lives in the notch). Without a notch: centred under
/// the bar. All in screen points, origin bottom left, as AppKit counts. `notch` is (left edge, right edge) of the notch.
/// The creature's "ear": a black strip in the menu bar, attached to the notch's right edge so it reads as part of the
/// notch and never covers an app window (owner, 2026-12-05: the old perch under the notch sat on window title bars).
/// Returns (x, y, w, h); `overlap` points tuck under the notch so no seam shows.
pub fn ear_frame(screen: (f64, f64, f64, f64), notch_right: f64, bar_height: f64, width: f64, overlap: f64) -> (f64, f64, f64, f64) {
    let (sx, sy, sw, sh) = screen;
    let x = (notch_right - overlap).max(sx).min(sx + sw - width);
    (x, sy + sh - bar_height, width, bar_height)
}

pub fn perch_origin(screen: (f64, f64, f64, f64), notch: Option<(f64, f64)>, bar_height: f64, size: (f64, f64)) -> (f64, f64) {
    let (sx, sy, sw, sh) = screen;
    let centre = notch.map(|(l, r)| (l + r) / 2.0).unwrap_or(sx + sw / 2.0);
    let x = (centre - size.0 / 2.0).max(sx).min(sx + sw - size.0);
    let y = sy + sh - bar_height - size.1;
    (x, y)
}


/// The local time and date in plain words ("2:14 PM", "Tuesday, December 8"), with no calendar library.
/// An answer with no model at all (still.rs), for when no Brainstem can be reached.
pub fn offline_reply(message: &str, signed_in: bool) -> MindReply {
    let t = crate::still::answer_as(&crate::needs::home().join(".openrappter"), message, clock_words(), signed_in);
    MindReply { text: t.clone(), senses: Default::default(), session_id: None, raw: t, agent_logs: String::new() }
}

/// The local time and date in plain words, from this device's clock.
pub fn clock_words() -> (&'static str, &'static str) {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
    let off = crate::record::offset();
    let t = crate::record::at(secs, off);   // YYYY-MM-DDTHH:MM:SS±HH:MM
    let (h, m) = (t[11..13].parse::<u32>().unwrap_or(0), &t[14..16]);
    let time = format!("{}:{m} {}", if h % 12 == 0 { 12 } else { h % 12 }, if h < 12 { "AM" } else { "PM" });
    const MON: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const DAY: [&str; 7] = ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];
    let days = ((secs as i64 + off).div_euclid(86400)) as usize;
    let date = format!("{}, {} {}", DAY[days % 7], MON[t[5..7].parse::<usize>().unwrap_or(1) - 1], t[8..10].trim_start_matches('0'));
    (Box::leak(time.into_boxed_str()), Box::leak(date.into_boxed_str()))
}
#[cfg(test)]
mod save_turn_race {
    #[test]
    fn many_writers_keep_every_turn() {
        let dir = std::env::temp_dir().join(format!("or-save-race-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let hs: Vec<_> = (0..8).map(|t| { let d = dir.clone(); std::thread::spawn(move || {
            for i in 0..25 { super::save_turn(&d, None, &format!("q{t}-{i}"), "a"); } }) }).collect();
        for h in hs { h.join().unwrap(); }
        let f = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).find(|e| e.path().extension().map_or(false, |x| x == "json")).unwrap().path();
        let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(&f).unwrap()).expect("valid JSON");
        assert_eq!(doc["turns"].as_array().unwrap().len(), 400);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_pool_answer_keeps_its_agent_record_in_the_saved_chat_once() {
        let d = std::env::temp_dir().join(format!("orp-pool-logs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        crate::builtins::note_switch_logs("[Steward] Factory: 88 pieces built.");
        super::save_turn(&d, None, "how is the factory doing", "It is idle.");
        super::save_turn(&d, None, "thanks", "You're welcome.");
        let f = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.path()).find(|p| p.extension().map_or(false, |x| x == "json")).unwrap();
        let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(f).unwrap()).unwrap();
        let t = doc["turns"].as_array().unwrap();
        assert_eq!(t[1]["agent_logs"], serde_json::json!("[Steward] Factory: 88 pieces built."));
        assert!(t[3].get("agent_logs").is_none(), "the record is used once, never pinned to a later answer");
        let _ = std::fs::remove_dir_all(&d);
    }
}
