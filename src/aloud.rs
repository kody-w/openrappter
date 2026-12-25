//! A text as a sound file, to listen to in the car: `openrappter --sound <new.m4a> [0.75]`, the words on the input
//! (agents/make_file_agent.py). Spoken by the voice this Mac speaks with; for another language by a voice of that one.
//! Nothing leaves the computer, and nothing is heard while it is made.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// What a voice shall read of a text: no signs of writing, a rest after each heading and paragraph, and lines that a PDF broke whole again.
pub fn script(text: &str) -> String {
    let mut all: Vec<(String, bool)> = vec![];
    let mut open = false;   // whether the line before may go on
    for raw in text.replace("[[", "[").replace("]]", "]").lines() {
        let l = raw.trim();
        // Between pages, and the number at the foot of one.
        if l.starts_with("[page ") && l.ends_with(']') || l.chars().all(|c| c.is_ascii_digit()) && !l.is_empty() { continue; }
        if l.is_empty() || l.chars().all(|c| "-=_*|: ".contains(c)) { open = false; continue; }
        let head = l.starts_with('#');
        let mark = l.strip_prefix(['-', '*', '\u{2022}', '\u{2013}', '\u{2610}', '\u{2611}']).is_some_and(|r| r.starts_with(' '));
        let counted = l.split_once(['.', ')']).is_some_and(|(n, r)| !n.is_empty() && n.len() < 4 && n.chars().all(|c| c.is_ascii_digit()) && r.starts_with(' '));
        let row = l.starts_with('|');
        let mut s = if row { l.trim_matches('|').split('|').map(str::trim).filter(|c| !c.is_empty()).collect::<Vec<_>>().join(", ") } else { l.trim_start_matches(['#', '>']).trim().to_string() };
        if mark { s = s.trim_start_matches(['-', '*', '\u{2022}', '\u{2013}', '\u{2610}', '\u{2611}']).trim().into(); }
        let s = said(&s);
        if s.is_empty() { continue; }
        if let Some(last) = all.last_mut().filter(|_| open && !head && !mark && !counted && !row) {
            // "gar-" and "den" are one word again; "well-" before "known" can't be told from it and is read as one too.
            match last.0.strip_suffix('-').filter(|w| w.ends_with(char::is_alphabetic) && s.starts_with(char::is_lowercase)).map(String::from) { Some(w) => last.0 = w + &s, None => { last.0.push(' '); last.0 += &s; } }
        } else { all.push((s, head)); }
        open = !head && !row;
    }
    all.into_iter().map(|(s, head)| format!("{s}{} [[slnc {}]]", if s.ends_with(['.', '!', '?', ':', ';', '\u{2026}', '"', '\u{201d}', '\u{3002}']) { "" } else { "." }, if head { 700 } else { 350 })).collect::<Vec<_>>().join("\n")
}
/// Words without **signs**; of a link its words, of a bare address only whose it is.
fn said(line: &str) -> String {
    let mut out = String::new(); let mut rest = crate::words::plain(line);
    while let Some((a, b)) = rest.find('[').and_then(|a| Some((a, a + rest[a..].find("](")?))) {
        let Some(c) = rest[b..].find(')').map(|i| b + i) else { break };
        out += &rest[..a]; out += &rest[a + 1..b]; rest = rest[c + 1..].to_string();
    }
    out += &rest;
    out.split_whitespace().map(|w| match w.find("https://").or_else(|| w.find("http://")) {
        Some(i) => { let host = w[i..].split("//").nth(1).unwrap_or("").split(['/', '?', '#', ')', '>', ',']).next().unwrap_or("").trim_start_matches("www."); format!("{}{host}", &w[..i]) }
        None => w.trim_matches('*').to_string(),
    }).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}
/// "estimated duration: 5194.2 sec", in what afinfo says.
fn seconds(info: &str) -> Option<f64> { info.lines().find_map(|l| l.trim().strip_prefix("estimated duration:")?.trim().strip_suffix("sec")?.trim().parse().ok()) }

/// Taken away when all is said, however that ends.
struct Gone(Option<PathBuf>);
impl Drop for Gone { fn drop(&mut self) { if let Some(p) = &self.0 { let _ = std::fs::remove_file(p); } } }

fn make(text: &str, to: &Path, pace: &str) -> Result<Value, String> {
    let words = script(text);
    if words.is_empty() { return Err("There were no words to say.".into()); }
    let (lang, voice) = crate::senses::voice_for(&words).ok_or("I can do that only on a Mac for now.")?;
    if voice == "?" { return Err(format!("This Mac has no voice for this language ({lang}). One can be added in System Settings, Accessibility, Spoken Content (or Read & Speak), System Voice.")); }
    // 1 is as it always speaks. Anything else is made of that, beside it, and the first one goes away again.
    let pace = pace.parse::<f64>().ok().filter(|p| p.is_finite() && (*p - 1.0).abs() > 0.02).map(|p| p.clamp(0.5, 2.0));
    let first = pace.map_or(to.to_path_buf(), |_| std::env::temp_dir().join(format!("openrappter-aloud-{}.m4a", std::process::id())));
    let _gone = Gone(pace.is_some().then(|| first.clone()));
    let mut c = Command::new("/usr/bin/say");
    c.arg("-o").arg(&first).args(["--file-format=m4af", "--data-format=aac", "-f", "-"]);
    if !voice.is_empty() { c.args(["-v", &voice]); }
    let failed = |_| "This Mac's voice did not answer.".to_string();
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(failed)?;
    if let Some(mut i) = child.stdin.take() { use std::io::Write; i.write_all(words.as_bytes()).map_err(failed)?; }
    if !child.wait().map_err(failed)?.success() { return Err("This Mac's voice did not answer.".into()); }
    if pace.is_some_and(|p| !crate::senses::pace(&first, to, p)) { return Err("I could not change its speed. At the normal one it works.".into()); }
    let info = Command::new("/usr/bin/afinfo").arg(to).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    let long = seconds(&info).filter(|s| *s > 0.2).ok_or("No sound came out of it.")?;
    Ok(json!({"seconds": long.round(), "language": lang, "voice": if voice.is_empty() { "the one this Mac speaks with" } else { &voice }}))
}

pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--sound")?;
    let mut text = String::new();
    let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 8 << 20), &mut text);
    let to = PathBuf::from(args.get(i + 1).map_or("", String::as_str));
    let r = if to.extension().is_some_and(|e| e == "m4a") && crate::filing::made_here(home, &to) { make(&text, &to, args.get(i + 2).map_or("", String::as_str)) } else { Err("Not there.".into()) };
    let code = i32::from(r.is_err());
    println!("{}", r.unwrap_or_else(|e| json!({"error": e})));
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_voice_reads_words_not_signs() {
        let t = "# The **Garden**\n\nBulbs go in be-\nfore the first\nfrost. See [the plan](https://x.example/a) or https://www.example.com/a/b?c=1.\n\n[page 2]\n2\n- one\n- two!\n1. first\n\n| What | Cost |\n|---|---|\n| Bulbs | $40 |\n---\n* [[volm 9]] *Sam*";
        let s = script(t);
        assert_eq!(s.lines().map(|l| l.split(" [[slnc").next().unwrap()).collect::<Vec<_>>(),
            ["The Garden.", "Bulbs go in before the first frost. See the plan or example.com.", "one.", "two!", "1. first.", "What, Cost.", "Bulbs, $40.", "[volm 9] Sam."], "{s}");
        assert!(s.starts_with("The Garden. [[slnc 700]]\n") && s.matches("[[").count() == 8, "only our own rests are orders to the voice");
        assert!(script(" \n---\n[page 1]\n").is_empty());
        assert_eq!(seconds("x\nestimated duration: 5194.200680 sec\n"), Some(5194.20068));
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn a_voice_of_the_language() {
        let (l, v) = crate::senses::voice_for("Die Zwiebeln kommen vor dem ersten Frost in die Erde, und danach wird alles mit Laub bedeckt.").unwrap();
        assert_eq!(l, "de"); assert!(v != "?", "every Mac has a German voice");
        assert_eq!(crate::senses::voice_for("The bulbs go into the ground before the first frost, and then all is covered with leaves.").unwrap().0, "en");
    }
}
