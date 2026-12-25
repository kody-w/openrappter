//! Ears on Windows: Windows' own speech recognizer, on this computer, without internet or an account. (The Mac's are in
//! native/Senses.swift.) One quiet helper stays ready, as it needs a second or two to start and the first words would be
//! lost; the microphone is open only between `listen` and `heard`. Said both ways, one line each:
//! in: `start [sound file]`, `stop`, `drop`. Out: `up`, `ready`, `part <words so far>`, `said <words>`, `end`,
//! `deaf mic` (no microphone), `deaf words` (no recognizer).
use crate::creature::{CreatureFailure, HearingPermission};
use crate::senses::{Deaf, Senses, Words};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const HELPER: &str = r#"
using System; using System.Globalization; using System.Text; using System.Threading; using System.Speech.Recognition;
public static class Ears {
  static SpeechRecognitionEngine e; static ManualResetEvent over; static readonly object one = new object();
  static void Say(string t) { lock (one) { Console.Out.WriteLine(t.Replace("\r", " ").Replace("\n", " ")); Console.Out.Flush(); } }
  static void Drop() { if (e != null) { try { e.RecognizeAsyncCancel(); } catch (Exception) { } try { e.Dispose(); } catch (Exception) { } e = null; } }
  static int Fits(CultureInfo c, CultureInfo mine) { return c.Name == mine.Name ? 2 : c.TwoLetterISOLanguageName == mine.TwoLetterISOLanguageName ? 1 : 0; }
  static void Start(string file) {
    Drop();
    try {
      RecognizerInfo best = null; CultureInfo mine = CultureInfo.CurrentUICulture;
      foreach (RecognizerInfo r in SpeechRecognitionEngine.InstalledRecognizers()) if (best == null || Fits(r.Culture, mine) > Fits(best.Culture, mine)) best = r;
      if (best == null) { Say("deaf words"); return; }
      e = new SpeechRecognitionEngine(best); e.LoadGrammar(new DictationGrammar());
      string known = Environment.GetEnvironmentVariable("OPENRAPPTER_EARS_KNOWN");
      if (!String.IsNullOrEmpty(known) && best.Culture.TwoLetterISOLanguageName == "en") {
        GrammarBuilder b = new GrammarBuilder(new Choices(known.Split('|'))); b.Culture = best.Culture; e.LoadGrammar(new Grammar(b));
        GrammarBuilder s = new GrammarBuilder(new Choices(Environment.GetEnvironmentVariable("OPENRAPPTER_EARS_STARTS").Split('|'))); s.Culture = best.Culture; s.AppendDictation(); e.LoadGrammar(new Grammar(s));
      }
    } catch (Exception) { Drop(); Say("deaf words"); return; }
    ManualResetEvent mineOver = new ManualResetEvent(false); over = mineOver;
    e.SpeechHypothesized += delegate(object s, SpeechHypothesizedEventArgs a) { Say("part " + a.Result.Text); };
    e.SpeechRecognized += delegate(object s, SpeechRecognizedEventArgs a) { Say("said " + a.Result.Text); };
    e.RecognizeCompleted += delegate(object s, RecognizeCompletedEventArgs a) { mineOver.Set(); };
    try { if (file == "") e.SetInputToDefaultAudioDevice(); else e.SetInputToWaveFile(file); } catch (Exception) { Drop(); Say("deaf mic"); return; }
    e.RecognizeAsync(RecognizeMode.Multiple); Say("ready");
  }
  static void Stop() { if (e != null) { try { e.RecognizeAsyncStop(); over.WaitOne(4000); } catch (Exception) { } Drop(); } Say("end"); }
  public static void Run() {
    Console.OutputEncoding = new UTF8Encoding(false); Say("up"); string l;
    while ((l = Console.In.ReadLine()) != null) { if (l.StartsWith("start")) Start(l.Substring(5).Trim()); else if (l == "stop") Stop(); else if (l == "drop") Drop(); }
    Drop();
  }
}
"#;

/// Short things people ask for, word for word. Windows' free dictation is weak at so few words ("what I was it" for "what
/// time is it"); beside a list of them it hears them. Everything else still goes through the free dictation.
const KNOWN: &str = "what time is it|what's the time|what day is it|what's the date|what's today|what's the weather|what's the weather today|what's the weather tomorrow|\
what's on my calendar|what's on my calendar today|what's on my calendar tomorrow|what's next today|what do I have today|what do I have tomorrow|\
open my downloads|open my documents|open my desktop|open the last PDF|what can you do|who are you|help|stop|cancel|never mind|yes|no|thank you|thanks|good morning|hello|\
read that again|say that again|remind me tomorrow|what did I ask yesterday|what did you do today";
/// How a longer ask often begins; the rest is free. The first words are where the dictation goes wrong most.
const STARTS: &str = "remind me to|remind me on|remind me at|remind me tomorrow|remind me every|open the|open my|write a|write an|write to|make a|make me a|find the|find my|show me|tell me|tell|ask|\
how many|how much|how do I|how long|what is|what are|what's|what time is|what time does|when is|when does|where is|where do I|who is|why is|can you|could you|please|look at|read the|read my|add|put|move the|change the|every day at|every Monday at";

fn helper() -> Command {
    let mut c = Command::new("powershell");
    c.args(["-NoProfile", "-NonInteractive", "-Command", "Add-Type -ReferencedAssemblies System.Speech -TypeDefinition $env:OPENRAPPTER_EARS; [Ears]::Run()"]).env("OPENRAPPTER_EARS", HELPER).env("OPENRAPPTER_EARS_KNOWN", KNOWN).env("OPENRAPPTER_EARS_STARTS", STARTS);
    #[cfg(windows)] { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }   // no window
    c
}

struct Ready { child: Child, tell: ChildStdin, says: Receiver<String> }
impl Drop for Ready { fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); } }

/// The words of one turn: what was understood for certain, and the best guess of what is being said now.
#[derive(Default, Debug)]
struct Heard { sure: Vec<String>, guess: String }
impl Heard {
    fn take(&mut self, line: &str) -> bool {
        if let Some(w) = line.strip_prefix("part ") { self.guess = w.trim().into(); true }
        else if let Some(w) = line.strip_prefix("said ") { if !w.trim().is_empty() { self.sure.push(w.trim().into()); } self.guess.clear(); true }
        else { false }
    }
    fn words(&self) -> String { self.sure.iter().map(String::as_str).chain((!self.guess.is_empty()).then_some(self.guess.as_str())).collect::<Vec<_>>().join(" ") }
}

pub struct WinSenses { make: fn() -> Command, ready: Arc<Mutex<Option<Ready>>>, heard: Arc<Mutex<Heard>>, turn: Arc<Mutex<i64>> }
impl Default for WinSenses { fn default() -> Self { Self::with(helper) } }
impl WinSenses {
    fn with(make: fn() -> Command) -> Self {
        let s = WinSenses { make, ready: Arc::default(), heard: Arc::default(), turn: Arc::default() };
        // Ready before the first press.
        let (r, m) = (s.ready.clone(), make);
        std::thread::spawn(move || { let mut r = r.lock().unwrap_or_else(|e| e.into_inner()); if r.is_none() { *r = begin(m); } });
        s
    }
}
/// The helper, once it says that it is up. None: this computer lets no such helper run, or has none.
fn begin(make: fn() -> Command) -> Option<Ready> {
    let mut child = make().stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let (tell, out) = (child.stdin.take()?, child.stdout.take()?);
    let (tx, says) = channel();
    std::thread::spawn(move || for l in BufReader::new(out).split(b'\n') { let Ok(l) = l else { break }; if tx.send(String::from_utf8_lossy(&l).trim_end().to_string()).is_err() { break } });
    let r = Ready { child, tell, says };
    (until(&r, Duration::from_secs(20), |l| l == "up")).is_some().then_some(r)
}
/// Lines until one that fits. None: too late, or it went away.
fn until(r: &Ready, most: Duration, mut fits: impl FnMut(&str) -> bool) -> Option<String> {
    let end = std::time::Instant::now() + most;
    loop {
        match r.says.recv_timeout(end.saturating_duration_since(std::time::Instant::now())) { Ok(l) => if fits(&l) { return Some(l); }, Err(_) => return None }
    }
}

/// Windows' own switches for the microphone, for the person and for the whole computer: `Deny` in one of them.
fn turned_off() -> bool {
    if !cfg!(windows) { return false; }
    const AT: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
    [format!(r"HKCU\{AT}"), format!(r"HKCU\{AT}\NonPackaged"), format!(r"HKLM\{AT}")].iter().any(|k| {
        let mut c = Command::new("reg"); c.args(["query", k, "/v", "Value"]).stderr(Stdio::null()).stdin(Stdio::null());
        #[cfg(windows)] { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
        c.output().is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("Deny"))
    })
}

impl Senses for WinSenses {
    fn may_hear(&self) -> HearingPermission { if turned_off() { HearingPermission::Microphone } else { HearingPermission::Allowed } }
    fn listen(&self, id: i64, partial: Words) -> Result<(), Deaf> {
        let mut g = self.ready.lock().unwrap_or_else(|e| e.into_inner());
        // It went away since: once more from the start.
        if g.as_mut().is_none_or(|r| r.child.try_wait().ok().flatten().is_some()) { *g = begin(self.make); }
        let Some(r) = g.as_mut() else { return Err(Deaf::NoRecognizer) };
        while r.says.try_recv().is_ok() {}   // what is left of the last time
        *self.heard.lock().unwrap_or_else(|e| e.into_inner()) = Heard::default();
        // Proof only: `OPENRAPPTER_HEAR_FILE` is a recording in place of the microphone.
        let file = std::env::var("OPENRAPPTER_HEAR_FILE").unwrap_or_default().replace(['\r', '\n'], "");
        if writeln!(r.tell, "start {file}").and_then(|_| r.tell.flush()).is_err() { *g = None; return Err(Deaf::NoRecognizer); }
        match until(r, Duration::from_secs(6), |l| l == "ready" || l.starts_with("deaf")).as_deref() {
            Some("ready") => {} Some("deaf mic") => return Err(Deaf::NoMicrophone), _ => { *g = None; return Err(Deaf::NoRecognizer); }
        }
        drop(g);
        *self.turn.lock().unwrap_or_else(|e| e.into_inner()) = id;
        // The words as they come, until `heard` or `cancel` ends the turn.
        let (ready, heard, turn) = (self.ready.clone(), self.heard.clone(), self.turn.clone());
        std::thread::spawn(move || loop {
            {
                let g = ready.lock().unwrap_or_else(|e| e.into_inner());
                if *turn.lock().unwrap_or_else(|e| e.into_inner()) != id { return; }
                let Some(r) = g.as_ref() else { return };
                loop {
                    match r.says.recv_timeout(Duration::from_millis(20)) {
                        Ok(l) => { let mut h = heard.lock().unwrap_or_else(|e| e.into_inner()); if h.take(&l) { let w = h.words(); drop(h); partial(id, w); } }
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(40));   // lets `heard` have its turn
        });
        Ok(())
    }
    fn heard(&self, id: i64) -> String {
        { let mut t = self.turn.lock().unwrap_or_else(|e| e.into_inner()); if *t != id { return String::new(); } *t = 0; }
        let mut g = self.ready.lock().unwrap_or_else(|e| e.into_inner());
        let mut h = self.heard.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(r) = g.as_mut() {
            let told = writeln!(r.tell, "stop").and_then(|_| r.tell.flush()).is_ok();
            // Nothing for so long: that helper is stuck, and a new one starts the next time.
            if !told || until(r, Duration::from_secs(6), |l| { h.take(l); l == "end" }).is_none() { *g = None; }
        }
        h.words()
    }
    fn cancel(&self) {
        *self.turn.lock().unwrap_or_else(|e| e.into_inner()) = 0;
        if let Some(r) = self.ready.lock().unwrap_or_else(|e| e.into_inner()).as_mut() { let _ = writeln!(r.tell, "drop").and_then(|_| r.tell.flush()); }
    }
    fn type_words(&self, _: &str) -> bool { false }
    fn read_window(&self) -> Result<String, CreatureFailure> { Err(CreatureFailure::NothingToRead) }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    /// The helper as a few lines of shell: the same words both ways.
    fn pretend() -> Command {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", "echo up; while read -r w f; do case $w in start) echo ready; echo 'part what'; echo 'part what time is'; echo 'said what time is it';; stop) echo 'said in Rome'; echo end;; esac; done"]); c
    }
    fn no_mic() -> Command { let mut c = Command::new("/bin/sh"); c.args(["-c", "echo up; while read -r w f; do echo deaf mic; done"]); c }
    fn none() -> Command { Command::new("/there/is/no/such/helper") }
    #[test]
    fn it_hears_a_turn_and_the_next_one() {
        let s = WinSenses::with(pretend);
        let (tx, rx) = channel(); let tx = Mutex::new(tx);
        let each: Words = Arc::new(move |id, w| { let _ = tx.lock().unwrap().send((id, w)); });
        for id in [4, 5] {
            s.listen(id, each.clone()).unwrap();
            let mut last = String::new(); while last != "what time is it" { let (i, w) = rx.recv_timeout(Duration::from_secs(5)).expect("words come while it listens"); assert_eq!(i, id); last = w; }
            assert_eq!(s.heard(9), "", "another turn's");
            assert_eq!(s.heard(id), "what time is it in Rome");
        }
        s.listen(6, each).unwrap(); s.cancel(); assert_eq!(s.heard(6), "", "dropped: nothing is made of it");
    }
    #[test]
    fn it_says_why_it_cannot_hear() {
        let no: Words = Arc::new(|_, _| {});
        assert_eq!(WinSenses::with(no_mic).listen(1, no.clone()), Err(Deaf::NoMicrophone));
        assert_eq!(WinSenses::with(none).listen(1, no), Err(Deaf::NoRecognizer));
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    fn bare() -> Command { let mut c = helper(); c.env_remove("OPENRAPPTER_EARS_KNOWN"); c }
    fn plain(t: &str) -> Vec<String> { t.to_lowercase().split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty()).map(String::from).collect() }
    /// How many words would have to be put right, for each word that was said.
    fn wrong(said: &str, heard: &str) -> f64 {
        let (a, b) = (plain(said), plain(heard)); let mut row: Vec<usize> = (0..=b.len()).collect();
        for (i, x) in a.iter().enumerate() { let mut last = row[0]; row[0] = i + 1; for (j, y) in b.iter().enumerate() { let up = row[j + 1]; row[j + 1] = (last + usize::from(x != y)).min(up + 1).min(row[j] + 1); last = up; } }
        row[b.len()] as f64 / a.len() as f64
    }
    /// Windows' own voices say it into files, and Windows' own ears hear it: no microphone and no sound.
    #[test]
    fn windows_hears_what_windows_said() {
        const LISTED: [&str; 4] = ["What time is it?", "What's on my calendar tomorrow?", "Open my downloads.", "What's the weather today?"];
        const FREE: [&str; 5] = ["Remind me to call the dentist on Friday at nine.", "What time is the meeting with the new customer?", "Write a short letter to my landlord about the broken heater.",
            "Open the letter that I wrote yesterday.", "How many days are there until the end of March?"];
        let dir = std::env::temp_dir().join(format!("openrappter-hear-{}", std::process::id())); std::fs::create_dir_all(&dir).unwrap();
        let all: Vec<&str> = LISTED.into_iter().chain(FREE).collect();
        let made = Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Speech; $v = 0; foreach ($n in 'Microsoft David Desktop', 'Microsoft Zira Desktop') { $i = 0; foreach ($t in $env:HEAR_ALL.Split('|')) { $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice($n); $s.SetOutputToWaveFile(\"$env:HEAR_TO\\$v-$i.wav\"); $s.Speak($t); $s.Dispose(); $i++ }; $v++ }"])
            .env("HEAR_TO", &dir).env("HEAR_ALL", all.join("|")).output().unwrap();
        assert!(dir.join("1-8.wav").is_file(), "{}", String::from_utf8_lossy(&made.stderr));
        let mut sums = vec![];
        // `OPENRAPPTER_HEAR_BOTH`: the free dictation alone too, to see what the lists are worth.
        let ways = [("with the lists", helper as fn() -> Command), ("dictation alone", bare)];
        for (name, make) in ways.into_iter().take(if std::env::var("OPENRAPPTER_HEAR_BOTH").is_ok() { 2 } else { 1 }) {
            let s = WinSenses::with(make); let (mut listed, mut free) = (0.0, 0.0);
            for v in 0..2 { for (i, said) in all.iter().enumerate() {
                std::env::set_var("OPENRAPPTER_HEAR_FILE", dir.join(format!("{v}-{i}.wav")));
                let id = (v * 100 + i + 1) as i64;
                s.listen(id, Arc::new(|_, _| {})).expect("it listens"); std::thread::sleep(Duration::from_millis(3500));
                let heard = s.heard(id); let w = wrong(said, &heard); println!("{name}: {w:.2} {said} -> {heard}");
                if i < LISTED.len() { listed += w / (2 * LISTED.len()) as f64 } else { free += w / (2 * FREE.len()) as f64 }
            } }
            println!("SUM {name}: wrong words, listed {listed:.2}, free {free:.2}"); sums.push((listed, free));
        }
        let _ = std::fs::remove_dir_all(&dir);
        assert!(sums[0].0 <= 0.1, "the short asks are heard: {sums:?}");
        assert!(sums[0].1 <= 0.2, "and longer ones well enough: {sums:?}");
    }
}
