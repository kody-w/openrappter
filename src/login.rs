//! `openrappter login`: the GitHub Copilot sign-in from a terminal, with no app window or menu.
//! A Brainstem answering here (the one chosen with `--estate use`, else the creature's own) signs itself in through its
//! own `/login`. With none answering, GitHub's device flow runs here and the sign-in is saved where the creature's own
//! Brainstem reads it (`.copilot_token`, private to its owner). Only a short code is typed, on github.com.
use crate::premium::{parse_device_code, token_ok, DeviceCode, Net};
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;

/// GitHub's public client id for Copilot sign-ins, the same one the Brainstem uses.
pub const CLIENT_ID: &str = "Iv1.b507a08c87ecfe98";
pub const COMMAND: &str = "openrappter login";
const USAGE: &str = "openrappter login: sign in to GitHub Copilot from here. It prints a short code; type it on github.com/login/device and come back.\nWith another Brainstem already signed in, `openrappter --estate use <port>` uses it instead (`openrappter --estate` lists them).";

/// Words a signed-out person never needs to learn (panel-1 d1-maria: "a 'port', whatever that means").
pub const JARGON: &[&str] = &["brainstem", "port", "estate", "--estate", "kernel", "token"];

/// No account yet: the one line for people without GitHub.
const NO_ACCOUNT: &str = "No GitHub account? Making one is free at github.com/signup, or just keep working offline.";

/// A plan or task file in this folder the offline helpers can work on now, if there is one.
fn file_here() -> Option<String> {
    let names: Vec<String> = std::fs::read_dir(".").ok()?.flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
    let pick = |want: &dyn Fn(&str) -> bool| names.iter().find(|n| want(&n.to_lowercase())).cloned();
    pick(&|n| n.ends_with(".md") && n.contains("plan")).or_else(|| pick(&|n| (n.ends_with(".txt") || n.ends_with(".md")) && (n.contains("todo") || n.contains("task"))))
}

/// What a signed-out ask gets in a terminal: what still works offline, the one next step, and a line for people
/// with no GitHub account. Plain words only (no JARGON). `signed_in_other`: another signed-in assistant answers here.
/// The signed-out line for this ask: a code fix ("Fix billing_retry/retry.py … pytest") names the offline check of
/// that folder instead of the notes example.
pub fn signed_out_for(ask: &str, signed_in_other: Option<u16>) -> String {
    let Some(folder) = code_folder(ask) else { return signed_out_line(signed_in_other) };
    let line = signed_out_line(signed_in_other);
    let first = line.split(". Meanwhile").next().unwrap_or(&line);
    format!("{first}. Meanwhile I can check your code on this computer with no sign-in: run pack try dev {folder} (it runs the tests and shows what fails). {NO_ACCOUNT}")
}

/// The project folder a code ask names: the first part of a source path ("billing_retry/retry.py" -> "billing_retry"),
/// or "." for a bare file or a test ask with no path.
pub fn code_folder(ask: &str) -> Option<String> {
    const EXT: &[&str] = &[".py", ".rs", ".js", ".ts", ".go", ".rb", ".java", ".c", ".cpp", ".swift", ".kt"];
    let word = ask.split_whitespace().map(|w| w.trim_matches(|c: char| !(c.is_alphanumeric() || "/._-".contains(c))))
        .find(|w| EXT.iter().any(|e| w.ends_with(e)));
    if let Some(w) = word { return Some(w.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_else(|| ".".into())); }
    let l = ask.to_lowercase();
    ["pytest", "cargo test", "npm test", "unit test", "failing test", "tests pass"].iter().any(|t| l.contains(t)).then(|| ".".into())
}

pub fn signed_out_line(signed_in_other: Option<u16>) -> String {
    // The same words as the app's locked sign-in line (UI-SPEC), with the command to type.
    let first = if signed_in_other.is_some() { "Sign in to let me think with AI: you already have a signed-in assistant on this Mac, so run openrappter connect".to_string() }
        else { "Sign in to let me think with AI: run openrappter login".to_string() };
    let meanwhile = match file_here() {
        Some(f) => format!("Meanwhile I'll keep your notes and work on files on this computer, like your {f}: run pack try daily-ops --import {f}"),
        None => "Meanwhile I'll keep your notes and work on files on this computer: run pack try daily-ops --import <your file>".into(),
    };
    format!("{first}. {meanwhile}. {NO_ACCOUNT}")
}

/// "sign me in", "how do I sign in?", "log in": a short ask about signing in, answered in a terminal with commands.
pub fn is_sign_in_ask(words: &str) -> bool {
    let w: String = words.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    let w = w.split_whitespace().collect::<Vec<_>>().join(" ");
    w.split(' ').count() <= 6 && ["sign me in", "sign in", "signin", "log in", "log me in", "login"].iter().any(|p| format!(" {w} ").contains(&format!(" {p} ")))
}

/// The terminal answer to a sign-in ask: commands to type, with no mind needed.
pub fn how_to_sign_in(signed_in_other: Option<u16>) -> String {
    let other = if signed_in_other.is_some() { " You already have a signed-in assistant on this Mac: run openrappter connect to use it instead." } else { "" };
    format!("To sign in from here, run: openrappter login (or openrappter --login; it shows a short code to type on github.com/login/device).{other} {NO_ACCOUNT}")
}

/// With side effects off, a test may still sign in against its own fake Brainstem: only when it says so
/// (`OPENRAPPTER_LOGIN_FAKE_MIND`) and the Brainstem is on this computer (loopback). Never GitHub itself.
pub fn fake_mind_ok(mind: Option<&str>) -> bool {
    std::env::var_os("OPENRAPPTER_LOGIN_FAKE_MIND").is_some() && mind.map(is_loopback).unwrap_or(false)
}

pub fn is_loopback(url: &str) -> bool {
    // The whole authority, not a prefix: "http://127.0.0.1:@evil.example/" names evil.example.
    let Some(rest) = url.strip_prefix("http://") else { return false };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') { return false; }
    let (host, port) = match authority.strip_prefix('[') {
        Some(v6) => match v6.split_once("]:") { Some((h, p)) => (h, p), None => return false },
        None => match authority.rsplit_once(':') { Some((h, p)) => (h, p), None => (authority, "80") },
    };
    port.parse::<u16>().is_ok() && matches!(host, "127.0.0.1" | "localhost" | "::1")
}

/// The port of a signed-in Brainstem of this person's, other than the creature's own, if one answers now.
pub fn signed_in_stem(home: &Path) -> Option<u16> { crate::estate::look(home).into_iter().find(|s| s.signed_in).map(|s| s.port) }

/// Device flow against GitHub: Ok((access token, refresh token)). `say` shows the code; `sleep` waits (fake in tests).
pub fn device_login(net: &dyn Net, client: &str, say: &dyn Fn(&DeviceCode), sleep: &dyn Fn(u64)) -> Result<(String, Option<String>), String> {
    let (code, body) = net.post_form("https://github.com/login/device/code", &[("client_id", client)])?;
    if code != 200 { return Err(format!("GitHub didn't give a sign-in code ({code})")); }
    let d = parse_device_code(&body)?;
    say(&d);
    let (mut interval, mut waited) = (d.interval.max(1), 0);
    while waited <= d.expires_in {
        sleep(interval); waited += interval;
        let (_, body) = net.post_form("https://github.com/login/oauth/access_token",
            &[("client_id", client), ("device_code", &d.device_code), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")])?;
        let v: Value = serde_json::from_slice(&body).map_err(|_| "GitHub's answer couldn't be read".to_string())?;
        if let Some(t) = v["access_token"].as_str() {
            if !token_ok(t) { return Err("the sign-in looks wrong".into()); }
            return Ok((t.to_string(), v["refresh_token"].as_str().filter(|r| token_ok(r)).map(String::from)));
        }
        match v["error"].as_str().unwrap_or("") {
            "authorization_pending" => {}
            "slow_down" => interval += 5,
            "expired_token" => return Err("the code ran out of time. Run openrappter login again.".into()),
            "access_denied" => return Err("you cancelled on GitHub.".into()),
            e => return Err(if e.is_empty() { "GitHub's answer couldn't be read".into() } else { format!("GitHub said {e}") }),
        }
    }
    Err("the code ran out of time. Run openrappter login again.".into())
}

/// Save a sign-in where the creature's own Brainstem reads it: whole or not at all, readable only by its owner.
pub fn save_sign_in(own: &Path, access: &str, refresh: Option<&str>) -> Result<(), String> {
    use std::io::Write;
    std::fs::create_dir_all(own).map_err(|e| e.to_string())?;
    let tmp = own.join(format!(".copilot_token.{}.tmp", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; o.mode(0o600); }
    let mut body = json!({"access_token": access});
    if let Some(r) = refresh { body["refresh_token"] = json!(r); }
    let wrote = o.open(&tmp).and_then(|mut f| f.write_all(body.to_string().as_bytes()));
    if let Err(e) = wrote.and_then(|_| std::fs::rename(&tmp, own.join(".copilot_token"))) { let _ = std::fs::remove_file(&tmp); return Err(e.to_string()); }
    Ok(())
}

/// A sign-in made here that GitHub lets run out after hours (it came with a part that renews it) is renewed before then.
/// Only OpenRappter uses this one, so nobody else's renewal is spent. Returns whether it was.
pub fn renew(net: &dyn Net, own: &Path) -> bool {
    let file = own.join(".copilot_token");
    let due = std::fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > Duration::from_secs(7 * 3600));
    if !due { return false; }
    let v: Value = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let Some(part) = v["refresh_token"].as_str().filter(|r| token_ok(r)) else { return false };
    let Ok((_, body)) = net.post_form("https://github.com/login/oauth/access_token", &[("client_id", CLIENT_ID), ("grant_type", "refresh_token"), ("refresh_token", part)]) else { return false };
    let new: Value = serde_json::from_slice(&body).unwrap_or_default();
    let Some(t) = new["access_token"].as_str().filter(|t| token_ok(t)) else { return false };
    save_sign_in(own, t, new["refresh_token"].as_str().filter(|r| token_ok(r)).or(Some(part))).is_ok()
}

/// Sign a running Brainstem in through its own `/login`, printing the code and waiting for the person.
fn through_brainstem(url: &str, poll: Duration) -> Result<String, String> {
    let c = crate::mind::MindClient::with_timeout(url, Duration::from_secs(30));
    let code = c.start_login().map_err(|e| match e {
        crate::mind::MindError::NoCopilot => "this GitHub account has no Copilot. Enable Copilot for it, then run openrappter login again.".to_string(),
        e => format!("the Brainstem couldn't start the sign-in ({e:?})."),
    })?;
    println!("Open {} and type this code: {}", code.url, code.code);
    println!("Waiting for you to finish on GitHub...");
    for _ in 0..(900 / poll.as_secs().max(1)).max(1) {
        std::thread::sleep(poll);
        let p = c.login_progress().map_err(|e| format!("I couldn't check the sign-in ({e:?})."))?;
        if p.no_copilot() { return Err("this GitHub account has no Copilot. Enable Copilot for it, then run openrappter login again.".into()); }
        if p.denied() { return Err("you cancelled on GitHub.".into()); }
        match p.status.to_lowercase().as_str() {
            "ok" | "success" => return Ok(url.to_string()),
            "pending" => {}
            "expired" => return Err("the code ran out of time. Run openrappter login again.".into()),
            _ => return Err(format!("GitHub couldn't finish signing you in{}.", p.error.map(|e| format!(" ({e})")).unwrap_or_default())),
        }
    }
    Err("the code ran out of time. Run openrappter login again.".into())
}

/// `openrappter login [--help]`. None when the first word isn't `login`.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if matches!(args.get(1).map(String::as_str), Some("connect" | "--connect")) {
        // The plain-words way to `--estate use <port>`: use the signed-in assistant already on this Mac.
        return Some(match signed_in_stem(home) {
            Some(p) => match crate::estate::apply(home, &format!("estate:use:{p}")) {
                Some(l) if l.starts_with("Done.") => { println!("Done. I'm using your signed-in assistant now. Ask me anything: openrappter --say \"hello\""); 0 }
                l => { println!("{}", l.unwrap_or_default()); 1 }
            },
            None => { println!("I didn't find a signed-in assistant on this Mac. To sign in, run: openrappter login"); 1 }
        });
    }
    if !matches!(args.get(1).map(String::as_str), Some("login" | "--login" | "--sign-in" | "--signin" | "sign-in" | "signin")) { return None; }
    if args.iter().skip(2).any(|a| a.trim_start_matches('-') == "help" || a == "-h") { println!("{USAGE}"); return Some(0); }
    let poll = Duration::from_secs(std::env::var("OPENRAPPTER_LOGIN_POLL_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(3));
    // A Brainstem answering signs itself in: the one chosen with --estate use first, then the creature's own.
    let urls: Vec<String> = std::env::var("OPENRAPPTER_MIND").ok().filter(|s| !s.is_empty()).into_iter()
        .chain(crate::estate::chosen_checked(home)).chain([crate::mind::own_mind_url()]).collect();
    for url in urls {
        let Ok(h) = crate::mind::MindClient::with_timeout(&url, Duration::from_secs(2)).health() else { continue };
        if h.status == "ok" && (h.copilot == "\u{2713}" || h.copilot == "ok") { println!("Already signed in: the Brainstem at {url} can think. Try: openrappter --say \"hello\""); return Some(0); }
        // Its /login asks GitHub for a code and then waits: never from a test, a proof or a redirected HOME, unless a
        // test talking to its own fake Brainstem says so explicitly (OPENRAPPTER_LOGIN_FAKE_MIND=1).
        if !crate::no_ui::allowed() && !fake_mind_ok(Some(&url)) {
            println!("{}", crate::no_ui::would_line(&format!("asked the assistant at {url} for a sign-in code, shown it here to type at https://github.com/login/device, then waited for you")));
            return Some(0);
        }
        return Some(match through_brainstem(&url, poll) {
            Ok(_) => { println!("Signed in. Try: openrappter --say \"hello\""); let _ = crate::record::log_in(home, &crate::record::Event::new("you", "sign-in", "Signed in from the terminal")); 0 }
            Err(e) => { eprintln!("Not signed in: {e}"); 1 }
        });
    }
    let own = crate::own_brainstem::folder(home);   // never into the person's own Brainstem
    // One made here may have run out, and nothing is open to tell: signing in again replaces it.
    if crate::estate::access_of(&crate::estate::own_folder(home)).is_some() { println!("Already signed in. Try: openrappter --say \"hello\""); return Some(0); }
    // Tests, proofs and redirected homes never ask GitHub or save a sign-in: say what would happen and stop.
    if !crate::no_ui::allowed() {
        println!("{}", crate::no_ui::would_line("asked GitHub for a sign-in code, shown it here to type at https://github.com/login/device, then waited for you and saved the sign-in"));
        return Some(0);
    }
    println!("Asking GitHub for a sign-in code...");
    let shown = |d: &DeviceCode| { println!("Open {} and type this code: {}", d.verification_uri, d.user_code); println!("Waiting for you to finish on GitHub..."); };
    match device_login(&crate::premium::Curl, CLIENT_ID, &shown, &|s| std::thread::sleep(Duration::from_secs(s))) {
        Ok((access, refresh)) => match save_sign_in(&own, &access, refresh.as_deref()) {
            Ok(()) => {
                let _ = crate::record::log_in(home, &crate::record::Event::new("you", "sign-in", "Signed in from the terminal"));
                println!("Signed in. Try: openrappter --say \"hello\""); Some(0)
            }
            Err(e) => { eprintln!("Signed in on GitHub, but I couldn't save it: {e}"); Some(1) }
        },
        Err(e) => { eprintln!("Not signed in: {e}"); Some(1) }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The same sign-in for the chat thread (ui/chat.html): [Sign in] posts `creature:sign-in`; the host calls `start`,
// pushes `card_event` for the code, then calls `poll` every `interval` seconds and pushes each new card in place.

/// The signed-out line in the thread; the thread adds its own [Sign in] button after it.
pub const THREAD_SIGNED_OUT: &str = "I can't think until you sign in. Until then I keep your notes and run offline packs.";

/// Where a started sign-in is finished: a running Brainstem's own `/login`, or GitHub's device flow here.
#[derive(Debug, Clone, PartialEq)]
pub enum Via { Brainstem(String), GitHub(DeviceCode) }

/// One sign-in in progress.
#[derive(Debug, Clone, PartialEq)]
pub struct Started { pub via: Via, pub code: String, pub url: String, pub interval: u64 }

/// What a look at a started sign-in found.
#[derive(Debug, Clone, PartialEq)]
pub enum Step { Waiting, Slower, Done, Failed(String) }

/// Start the device-code sign-in: through the Brainstem answering at `mind` (if any), else with GitHub directly.
pub fn start(net: &dyn Net, mind: Option<&str>) -> Result<Started, String> {
    if let Some(url) = mind {
        let c = crate::mind::MindClient::with_timeout(url, Duration::from_secs(30));
        return match c.start_login() {
            Ok(l) => Ok(Started { via: Via::Brainstem(url.to_string()), code: l.code, url: l.url, interval: 3 }),
            Err(crate::mind::MindError::NoCopilot) => Err("This GitHub account has no Copilot. Enable Copilot for it, then sign in again.".into()),
            Err(_) => Err("I couldn't start the sign-in. Try again.".into()),
        };
    }
    let (code, body) = net.post_form("https://github.com/login/device/code", &[("client_id", CLIENT_ID)])?;
    if code != 200 { return Err("GitHub didn't give a sign-in code. Try again.".into()); }
    let d = parse_device_code(&body)?;
    Ok(Started { code: d.user_code.clone(), url: d.verification_uri.clone(), interval: d.interval.max(1), via: Via::GitHub(d) })
}

/// Look once. A GitHub sign-in that finishes is saved for the creature's own Brainstem (`own`).
pub fn poll(net: &dyn Net, s: &Started, own: &Path) -> Step {
    match &s.via {
        Via::Brainstem(url) => match crate::mind::MindClient::with_timeout(url, Duration::from_secs(30)).login_progress() {
            Err(_) => Step::Failed("I couldn't check the sign-in. Try again.".into()),
            Ok(p) if p.no_copilot() => Step::Failed("This GitHub account has no Copilot. Enable Copilot for it, then sign in again.".into()),
            Ok(p) if p.denied() => Step::Failed("You cancelled on GitHub.".into()),
            Ok(p) => match p.status.to_lowercase().as_str() {
                "ok" | "success" => Step::Done,
                "pending" => Step::Waiting,
                "expired" => Step::Failed("That code expired. Sign in again for a fresh one.".into()),
                _ => Step::Failed("GitHub couldn't finish signing you in. Try again.".into()),
            },
        },
        Via::GitHub(d) => {
            let Ok((_, body)) = net.post_form("https://github.com/login/oauth/access_token",
                &[("client_id", CLIENT_ID), ("device_code", &d.device_code), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")]) else { return Step::Waiting };   // the network was away for a moment
            let v: Value = serde_json::from_slice(&body).unwrap_or_default();
            if let Some(t) = v["access_token"].as_str().filter(|t| token_ok(t)) {
                return match save_sign_in(own, t, v["refresh_token"].as_str().filter(|r| token_ok(r))) { Ok(()) => Step::Done, Err(_) => Step::Failed("Signed in on GitHub, but I couldn't save it.".into()) };
            }
            match v["error"].as_str().unwrap_or("") {
                "authorization_pending" => Step::Waiting,
                "slow_down" => Step::Slower,
                "expired_token" => Step::Failed("That code expired. Sign in again for a fresh one.".into()),
                "access_denied" => Step::Failed("You cancelled on GitHub.".into()),
                _ => Step::Failed("GitHub couldn't finish signing you in. Try again.".into()),
            }
        }
    }
}

/// The thread event for fix-ui's chat.html: `{type:"sign-in", card:{kind, line, code?, url?, done?}}`.
/// Waiting shows the code and the page; done says "Signed in." and clears the signed-out line; a failure is one line.
pub fn card_event(s: Option<&Started>, step: &Step) -> Value {
    let card = match (step, s) {
        (Step::Done, _) => json!({"kind": "sign-in", "line": "Signed in.", "done": true}),
        (Step::Failed(why), _) => json!({"kind": "sign-in", "line": why}),
        (Step::Waiting | Step::Slower, Some(s)) => json!({"kind": "sign-in", "line": format!("Type {} at {}", s.code, s.url.trim_start_matches("https://")), "code": s.code, "url": s.url}),
        (Step::Waiting | Step::Slower, None) => json!({"kind": "sign-in", "line": "Starting the sign-in..."}),
    };
    json!({"type": "sign-in", "card": card})
}
