//! The creature's voice. By default the computer's own built-in voice speaks: nothing to install, no key, no cost,
//! nothing leaves the computer. A voice server on this computer can be named in the settings instead.
//!
//! The idea of a spoken assistant is borrowed from a voice face built on n8n's Nod, which pays an outside service for
//! every reply. This is written from nothing and asks only a server on this computer. When that server is not
//! there, the words stay on screen and the reason is said plainly.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

/// Where the voice server is and how to ask it. Read from `<home>/voice.json`; every part has a default.
#[derive(Debug, Clone, PartialEq)]
pub struct Settings { pub base: String, pub model: String, pub voice: String,
    /// True only when the settings name a voice server. Otherwise the computer's own built-in voice speaks.
    pub server: bool }

impl Default for Settings {
    fn default() -> Self { Settings { base: "http://127.0.0.1:3901".into(), model: "voxcpm2".into(), voice: "default".into(), server: false } }
}

/// Read the settings text. A missing or unreadable part keeps its default. Only an address on this computer is
/// accepted: the creature's words are never sent anywhere else.
pub fn settings(text: &str) -> Settings {
    let v: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let d = Settings::default();
    let s = |k: &str, d: String| v.get(k).and_then(|x| x.as_str()).map(str::trim).filter(|x| !x.is_empty()).map(String::from).unwrap_or(d);
    let base = s("base", d.base.clone());
    Settings { base: if on_this_computer(&base) { base.trim_end_matches('/').to_string() } else { d.base }, model: s("model", d.model), voice: s("voice", d.voice), server: v.get("base").and_then(|x| x.as_str()).is_some_and(|x| !x.trim().is_empty()) }
}

/// True only for a plain http address on this computer.
pub fn on_this_computer(base: &str) -> bool {
    let Some(rest) = base.strip_prefix("http://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let name = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
    !host.contains('@') && matches!(name, "127.0.0.1" | "localhost" | "[::1]")
}

/// The words as they should be spoken: no emphasis marks, no code marks, links read as their words, one line.
pub fn speakable(text: &str) -> String {
    let mut out = String::new();
    let mut rest = crate::words::plain(text);
    // [words](link) is read as "words".
    while let Some(a) = rest.find('[') {
        let Some(b) = rest[a..].find("](").map(|i| a + i) else { break };
        let Some(c) = rest[b..].find(')').map(|i| b + i) else { break };
        out.push_str(&rest[..a]); out.push_str(&rest[a + 1..b]);
        rest = rest[c + 1..].to_string();
    }
    out.push_str(&rest);
    out.lines().map(|l| l.trim().trim_start_matches(['#', '-', '*', '>', '|']).trim()).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ")
}

/// What is sent to the voice server.
pub fn request(s: &Settings, text: &str) -> String {
    json!({"model": s.model, "voice": s.voice, "input": speakable(text), "response_format": "wav"}).to_string()
}

/// Is this a sound file? (A WAV starts with RIFF....WAVE.) Anything else is the server's own error words.
pub fn is_wav(bytes: &[u8]) -> bool { bytes.len() > 44 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE" }

/// Why there is no sound, in plain words, from what the server sent back.
pub fn reason(bytes: &[u8]) -> String {
    if bytes.is_empty() { return "The voice on this computer is not running, so I stayed quiet.".into(); }
    let said = String::from_utf8_lossy(bytes);
    let v: Value = serde_json::from_str(&said).unwrap_or(Value::Null);
    let why = v.get("error").map(|e| e.as_str().map(String::from).or_else(|| e.get("message").and_then(|m| m.as_str()).map(String::from)).unwrap_or_else(|| e.to_string()))
        .or_else(|| v.get("detail").map(|d| d.as_str().map(String::from).unwrap_or_else(|| d.to_string())))
        .unwrap_or_else(|| said.chars().take(160).collect());
    format!("The voice on this computer could not say that: {}", why.trim())
}

pub fn settings_file(home: &Path) -> PathBuf { home.join("voice.json") }

/// The creature speaks only when the person has switched its voice on (the settings file is there). Off by default.
pub fn is_on(home: &Path) -> bool { settings_file(home).is_file() }

/// Ask the voice server for the sound of these words and keep it in `out`. Waits up to two minutes.
pub fn make(s: &Settings, text: &str, out: &Path) -> Result<(), String> {
    if speakable(text).is_empty() { return Err("There were no words to say.".into()); }
    let got = Command::new("curl").args(["-s", "--max-time", "120", "-X", "POST", "-H", "Content-Type: application/json", "-d", "@-", &format!("{}/v1/audio/speech", s.base)])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()
        .and_then(|mut c| { use std::io::Write; if let Some(mut i) = c.stdin.take() { let _ = i.write_all(request(s, text).as_bytes()); } c.wait_with_output() })
        .map_err(|_| "I couldn't reach the voice on this computer (curl is missing).".to_string())?;
    if !is_wav(&got.stdout) { return Err(reason(&got.stdout)); }
    std::fs::write(out, &got.stdout).map_err(|e| format!("I made the sound but couldn't keep it: {e}"))
}

static NOW: Mutex<Option<Child>> = Mutex::new(None);
/// The twin: a second voice saying the same words a little lower and softer, a few milliseconds behind, so the
/// creature is heard as one thicker voice and not the plain system voice. On unless turned off in the settings
/// (`"voiceDouble": false`). Only the Mac's own voice has a twin.
static TWIN: Mutex<Option<Child>> = Mutex::new(None);

pub fn doubled(home: &Path) -> bool { crate::settings::get(home, "voiceDouble").and_then(|v| v.as_bool()).unwrap_or(true) }

/// What the twin is given: the same words, with the Mac voice's own marks for a lower pitch and a softer volume.
pub fn twin_words(words: &str) -> String { format!("[[pbas -6]] [[volm 0.55]] {words}") }

/// Start playing a sound file. Anything already playing is stopped first, so the creature never talks over itself.
pub fn play(file: &Path) -> Result<(), String> {
    stop();
    let child = if cfg!(target_os = "macos") { Command::new("/usr/bin/afplay").arg(file).stdin(Stdio::null()).spawn() }
        else if cfg!(windows) { Command::new("powershell").args(["-NoProfile", "-Command", "(New-Object Media.SoundPlayer $args[0]).PlaySync()"]).arg(file).stdin(Stdio::null()).spawn() }
        else { Command::new("aplay").arg("-q").arg(file).stdin(Stdio::null()).spawn() };
    *NOW.lock().unwrap_or_else(|e| e.into_inner()) = Some(child.map_err(|_| "I made the sound but this computer has nothing to play it with.".to_string())?);
    begins(std::fs::read(file).ok().and_then(|b| wav_seconds(&b)).unwrap_or(60.0));
    Ok(())
}

/// When the sound under way began and how many seconds it takes; and, once it was cut off, how much of it was heard (0 to 1).
static BEGAN: Mutex<Option<(std::time::Instant, f64)>> = Mutex::new(None);
static HEARD: Mutex<Option<f64>> = Mutex::new(None);
fn begins(seconds: f64) { *BEGAN.lock().unwrap_or_else(|e| e.into_inner()) = Some((std::time::Instant::now(), seconds.max(0.1))); }
/// How long a WAV sounds: its bytes, by the bytes for each second that its head names.
pub fn wav_seconds(bytes: &[u8]) -> Option<f64> {
    let each = u32::from_le_bytes(bytes.get(28..32)?.try_into().ok()?);
    (is_wav(bytes) && each > 0).then(|| (bytes.len() - 44) as f64 / f64::from(each))
}
/// The words a person has heard when it was cut off there: whole words only. None when it was as good as over.
pub fn heard_of(words: &str, share: f64) -> Option<String> {
    let all: Vec<&str> = words.split_whitespace().collect();
    let n = (all.len() as f64 * share.clamp(0.0, 1.0)).floor() as usize;
    (n + 1 < all.len()).then(|| all[..n].join(" "))
}
/// Say it. When it is cut off: the words that were heard until then.
pub fn say_until(home: &Path, text: &str) -> Result<Option<String>, String> {
    *HEARD.lock().unwrap_or_else(|e| e.into_inner()) = None;
    say(home, text)?;
    Ok(HEARD.lock().unwrap_or_else(|e| e.into_inner()).take().and_then(|s| heard_of(text, s)))
}

/// Stop talking now (the person started to speak, or pressed stop).
pub fn stop() {
    if let Some(mut c) = NOW.lock().unwrap_or_else(|e| e.into_inner()).take() {
        if let (Ok(None), Some((at, all))) = (c.try_wait(), *BEGAN.lock().unwrap_or_else(|e| e.into_inner())) {
            *HEARD.lock().unwrap_or_else(|e| e.into_inner()) = Some(at.elapsed().as_secs_f64() / all);
        }
        let _ = c.kill(); let _ = c.wait(); }
    if let Some(mut c) = TWIN.lock().unwrap_or_else(|e| e.into_inner()).take() { let _ = c.kill(); let _ = c.wait(); }
}

/// Wait until the sound has finished (or was stopped).
pub fn wait() {
    loop {
        { let mut g = NOW.lock().unwrap_or_else(|e| e.into_inner());
          match g.as_mut().map(|c| c.try_wait()) { Some(Ok(None)) => {}, _ => { *g = None; return; } } }
        std::thread::sleep(std::time::Duration::from_millis(80));
    }
}

/// Say the words with the voice the computer already has (the Mac's own voice, Windows' own, or espeak). No model,
/// no server, nothing to install on a Mac or Windows. The words go in on standard input, never on a command line.
pub fn say_built_in(text: &str) -> Result<(), String> { say_built_in_with(text, false) }

fn say_built_in_with(text: &str, twin: bool) -> Result<(), String> {
    let words = speakable(text);
    if words.is_empty() { return Err("There were no words to say.".into()); }
    stop();
    // A test or a proof makes no sound: it takes as long as the words would.
    if !crate::no_ui::allowed() {
        let takes = words.split_whitespace().count() as f64 / 2.8;
        // Windows has no `sleep`: one ping a second, to itself.
        let mut quiet = if cfg!(windows) { let mut c = Command::new("ping"); c.args(["-n", &format!("{}", takes.ceil() as u64 + 1), "127.0.0.1"]); c } else { let mut c = Command::new("sleep"); c.arg(format!("{takes:.1}")); c };
        *NOW.lock().unwrap_or_else(|e| e.into_inner()) = quiet.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok();
        begins(takes);
        wait();
        return Ok(());
    }
    let mut c = if cfg!(target_os = "macos") { Command::new("/usr/bin/say") }
        else if cfg!(windows) { let mut c = Command::new("powershell"); c.args(["-NoProfile", "-Command", "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak([Console]::In.ReadToEnd())"]); c }
        else { let mut c = Command::new("espeak"); c.args(["-f", "/dev/stdin"]); c };
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|_| "This computer has no built-in voice, so I stayed quiet.".to_string())?;
    if let Some(mut i) = child.stdin.take() { use std::io::Write; let _ = i.write_all(words.as_bytes()); }
    *NOW.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
    begins(words.split_whitespace().count() as f64 / 2.8);
    if twin && cfg!(target_os = "macos") {
        std::thread::sleep(std::time::Duration::from_millis(12));
        if let Ok(mut t) = Command::new("/usr/bin/say").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() {
            if let Some(mut i) = t.stdin.take() { use std::io::Write; let _ = i.write_all(twin_words(&words).as_bytes()); }
            *TWIN.lock().unwrap_or_else(|e| e.into_inner()) = Some(t);
        }
    }
    wait();
    if let Some(mut t) = TWIN.lock().unwrap_or_else(|e| e.into_inner()).take() { let _ = t.wait(); }
    Ok(())
}

/// Say these words aloud and wait until they are said. Err is the plain reason nothing was heard.
pub fn say(home: &Path, text: &str) -> Result<(), String> {
    let s = settings(&std::fs::read_to_string(settings_file(home)).unwrap_or_default());
    if !s.server { return say_built_in_with(text, doubled(home)); }
    let out = std::env::temp_dir().join(format!("openrappter-voice-{}.wav", std::process::id()));
    let r = make(&s, text, &out).and_then(|_| play(&out));
    if r.is_ok() { wait(); }
    let _ = std::fs::remove_file(&out);
    r
}

/// `--speak '<words>'`: say the words aloud with the voice on this computer. `--speak-to <file>` keeps the sound
/// in a file and plays nothing.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1));
    let words = after("--speak")?;
    let r = match after("--speak-to") {
        Some(_) if !settings(&std::fs::read_to_string(settings_file(home)).unwrap_or_default()).server => Err("The built-in voice only speaks aloud. Keeping the sound in a file needs a voice server named in the settings.".to_string()),
        Some(f) => make(&settings(&std::fs::read_to_string(settings_file(home)).unwrap_or_default()), words, Path::new(f)).map(|_| println!("Kept the sound in {f}.")),
        None => say(home, words).map(|_| println!("Said it.")),
    };
    Some(match r { Ok(()) => 0, Err(e) => { eprintln!("{e}"); 1 } })
}

/// How long a progress line may take to become sound before it is out of date, in seconds.
pub const LATE: f64 = 20.0;

/// What is said when the sound came too late to be true any more.
pub fn late_words(took: f64) -> String { format!("The voice took {} seconds, so the line was out of date and I dropped it.", took.round() as i64) }

/// Say a progress line, unless making the sound took so long that the line is no longer true. A late line is
/// dropped, never played.
pub fn say_in_time(home: &Path, text: &str) -> Result<(), String> {
    let s = settings(&std::fs::read_to_string(settings_file(home)).unwrap_or_default());
    if !s.server { return say_built_in_with(text, doubled(home)); }   // the built-in voice starts at once, so it is never late
    let out = std::env::temp_dir().join(format!("openrappter-voice-p{}.wav", std::process::id()));
    let began = std::time::Instant::now();
    let r = make(&s, text, &out).and_then(|_| { let took = began.elapsed().as_secs_f64(); if took > LATE { Err(late_words(took)) } else { play(&out) } });
    if r.is_ok() { wait(); }
    let _ = std::fs::remove_file(&out);
    r
}
