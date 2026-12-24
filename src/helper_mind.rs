//! The mind slot, filled by an AI already signed in on this computer (PRODUCT.md, principle 0b: the creature has
//! no model of its own; whichever AI is present steps in). GitHub Copilot CLI or Claude Code answers the person
//! directly: no Brainstem in between and no second sign-in. The helper runs headless with all of its own tools denied,
//! from a fresh private folder, so it never touches files or runs commands; it can use the creature's own abilities by
//! answering one line, `CALL <Ability> <json arguments>`, which the creature runs (the same way jobs do) and hands
//! back, at most three times per ask.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Copilot, Claude }
impl Kind {
    pub fn word(self) -> &'static str { match self { Kind::Copilot => "copilot", Kind::Claude => "claude" } }
    pub fn label(self) -> &'static str { match self { Kind::Copilot => "GitHub Copilot CLI", Kind::Claude => "Claude Code" } }
    pub fn from_word(w: &str) -> Option<Kind> { match w { "copilot" => Some(Kind::Copilot), "claude" => Some(Kind::Claude), _ => None } }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Helper { pub kind: Kind, pub program: PathBuf }

/// The places a helper program may be: the usual ones, and where `gh copilot` keeps its own download.
fn dirs() -> Vec<PathBuf> {
    let mut d = crate::find::search_dirs();
    d.push(crate::needs::home().join(".local").join("share").join("gh").join("copilot"));
    if let Some(npm) = std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("npm")) { d.push(npm); }
    d
}

/// The helper's program, one that can really be started here. On Windows an npm install leaves an extensionless sh
/// script beside `<name>.cmd`; only the `.exe` or `.cmd` can be started, so only those count.
pub fn program(kind: Kind) -> Option<PathBuf> {
    if cfg!(windows) {
        dirs().iter().flat_map(|d| ["exe", "cmd"].map(|e| d.join(format!("{}.{e}", kind.word())))).find(|p| p.is_file())
    } else {
        crate::find::which(kind.word(), &dirs())
    }
}

/// Copilot CLI takes the sign-in of GitHub's own command line, a token in the environment, or its own login.
fn copilot_signed_in(home: &Path) -> bool {
    if ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"].iter().any(|k| std::env::var(k).map(|v| !v.trim().is_empty()).unwrap_or(false)) { return true; }
    if std::fs::read_to_string(home.join(".copilot").join("config.json")).map(|t| crate::find::file_says_signed_in(&t, "loggedInUsers")).unwrap_or(false) { return true; }
    crate::find::which("gh", &dirs()).map(|gh| {
        let mut c = std::process::Command::new(gh); c.args(["auth", "token"]).stdin(std::process::Stdio::null());
        crate::procs::run_within(&mut c, Duration::from_secs(10)).map(|o| o.status.success() && !o.stdout.is_empty()).unwrap_or(false)
    }).unwrap_or(false)
}

fn claude_signed_in(program: &Path) -> bool {
    let mut c = std::process::Command::new(program); c.args(["auth", "status"]).stdin(std::process::Stdio::null());
    crate::procs::run_within(&mut c, Duration::from_secs(15)).map(|o| String::from_utf8_lossy(&o.stdout).contains("\"loggedIn\": true")).unwrap_or(false)
}

/// That one helper, if it is here and signed in (only it is asked).
pub fn probe(kind: Kind) -> Option<Helper> {
    let program = program(kind)?;
    let ok = match kind { Kind::Copilot => copilot_signed_in(&crate::needs::home()), Kind::Claude => claude_signed_in(&program) };
    ok.then_some(Helper { kind, program })
}

/// Every helper here that is signed in and can be the mind.
pub fn found() -> Vec<Helper> { [Kind::Copilot, Kind::Claude].into_iter().filter_map(probe).collect() }

/// The chosen helper. Where its program is, is looked up every time (cheap, and it may have moved); whether that
/// program is signed in is checked at most once a minute (so each ask does not start a sign-in check).
pub fn ready(kind: Kind) -> Option<Helper> {
    use std::sync::Mutex;
    static SEEN: Mutex<Option<(PathBuf, std::time::Instant, bool)>> = Mutex::new(None);
    let program = program(kind)?;
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((p, at, ok)) = seen.as_ref() { if *p == program && at.elapsed() < Duration::from_secs(60) { return ok.then(|| Helper { kind, program }); } }
    let ok = probe(kind).map(|h| h.program == program).unwrap_or(false);
    *seen = Some((program.clone(), std::time::Instant::now(), ok));
    ok.then_some(Helper { kind, program })
}

/// The helper the person chose as the mind (`settings.json` "mind": "helper:<kind>"), if it is here.
pub fn chosen(home: &Path) -> Option<Kind> {
    crate::settings::get(home, "mind").and_then(|v| v.as_str().and_then(|s| s.strip_prefix("helper:")).and_then(Kind::from_word))
}

/// A helper program's own option (built here so it is never taken for one of OpenRappter's own).
fn opt(word: &str) -> String { format!("{0}{0}{word}", '-') }

/// What the helper is told on its command line: answer once, headless, with every tool of its own denied. The words
/// themselves go on its standard input, never here. (Copilot CLI: an empty tool list does not turn tools off, but deny
/// rules always win, and with no -p it answers what is piped in; checked by hand on 1.0.124.)
pub fn helper_args(kind: Kind) -> Vec<String> {
    let mut a: Vec<String> = vec![];
    match kind {
        Kind::Copilot => {
            a.extend(["s", "no-color", "disable-builtin-mcps"].map(|w| if w == "s" { "-s".into() } else { opt(w) }));
            for t in ["shell", "write", "read", "url", "memory"] { a.push(format!("{}={t}", opt("deny-tool"))); }
        }
        Kind::Claude => {
            a.extend(["-p".to_string(), opt("strict-mcp-config"), opt("mcp-config"), r#"{"mcpServers":{}}"#.into(), opt("permission-mode"), "default".into(),
                opt("disallowedTools"), "Bash,Edit,Write,MultiEdit,NotebookEdit,Read,Glob,Grep,LS,WebFetch,WebSearch,Task,TodoWrite".into()]);
        }
    }
    a
}

/// A new folder only this user can open, with a name no one can guess; the helper starts in it and it is removed after.
fn private_dir() -> Result<PathBuf, String> {
    let seed = format!("{}-{}-{:?}-{:?}", std::process::id(), crate::jobs::now(), std::thread::current().id(), std::time::Instant::now());
    let d = std::env::temp_dir().join(format!("openrappter-mind-{}", &crate::premium::sha256_hex(seed.as_bytes())[..20]));
    #[cfg(unix)]
    let b = { use std::os::unix::fs::DirBuilderExt; let mut b = std::fs::DirBuilder::new(); b.mode(0o700); b };
    #[cfg(not(unix))]
    let b = std::fs::DirBuilder::new();
    b.create(&d).map_err(|e| format!("I couldn't make a private folder for it: {e}"))?;
    Ok(d)
}

/// One headless ask: the helper's own tools all denied, in a fresh private folder, within the limit.
pub fn ask(h: &Helper, prompt: &str, limit: Duration) -> Result<String, String> {
    let mut c = std::process::Command::new(&h.program);
    c.args(helper_args(h.kind));
    // It finds GitHub's command line (for its sign-in) where the person keeps it.
    let path = std::env::join_paths(dirs().into_iter().filter(|d| d.is_dir())).ok();
    if let Some(p) = path { c.env("PATH", p); }
    let empty = private_dir()?;
    c.current_dir(&empty).stdin(std::process::Stdio::null());
    if prompt.len() > MAX_PROMPT { let _ = std::fs::remove_dir_all(&empty); return Err("the ask grew too long".into()); }
    let out = crate::procs::run_within_input(&mut c, prompt.as_bytes(), limit);
    // Windows may hold the folder a moment after the program ends.
    for n in 0..10u64 { if std::fs::remove_dir_all(&empty).is_ok() || !empty.exists() { break; } std::thread::sleep(Duration::from_millis(100 * (n + 1))); }
    let out = out.ok_or("it took too long")?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() || text.is_empty() { return Err(String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("it gave no answer").to_string()); }
    Ok(text)
}

/// The most the helper is handed at once.
pub const MAX_PROMPT: usize = 60_000;

/// The words handed to the helper: who it is speaking for, the abilities it may call, the talk so far, the ask.
pub fn prompt(abilities: &[Value], history: &[std::collections::BTreeMap<String, String>], message: &str, results: &[(String, String)]) -> String {
    let mut p = String::from("You are the mind of OpenRappter, a small companion on this person's computer. Answer in plain, short words, \
        the way a helpful friend would. You have no tools of your own. You may use ONE of these abilities by answering with exactly \
        one line and nothing else: CALL <Name> <JSON arguments>. You will then get its result and can answer.\n\nAbilities:\n");
    for a in abilities {
        p.push_str(&format!("- {}: {} Arguments: {}\n", a["name"].as_str().unwrap_or("?"), a["description"].as_str().unwrap_or(""), a["parameters"]));
    }
    // Only the person's own earlier words: the creature's answers can carry text it read (a file, a page), and that
    // text must never reach a later ask as if the person had said it.
    let said: Vec<&str> = history.iter().filter(|t| t.get("role").map(String::as_str) == Some("user"))
        .filter_map(|t| t.get("content").map(String::as_str)).filter(|c| !c.trim().is_empty()).collect();
    if !said.is_empty() {
        p.push_str("\nWhat the person said earlier:\n");
        for c in said.iter().rev().take(8).collect::<Vec<_>>().into_iter().rev() { p.push_str(&format!("- {c}\n")); }
    }
    p.push_str(&format!("\nThe person asks: {message}\n"));
    for (name, said) in results { p.push_str(&format!("\nResult of {name}: {said}\n")); }
    if !results.is_empty() { p.push_str("\nNow answer the person in plain words (or CALL one more ability if you truly need it).\n"); }
    p
}

/// `CALL <Name> <json>` in a reply: the ability and its arguments.
/// Only a reply that is that one line and nothing else: a CALL shown inside an answer is never run.
pub fn parse_call(reply: &str) -> Option<(String, Value)> {
    let line = reply.trim().trim_matches('`').trim();
    if line.lines().count() != 1 || !line.starts_with("CALL ") { return None; }
    let rest = line.strip_prefix("CALL ")?.trim();
    let (name, args) = rest.split_once(char::is_whitespace).map(|(n, a)| (n, a.trim())).unwrap_or((rest, "{}"));
    let args: Value = serde_json::from_str(args).ok().filter(Value::is_object).unwrap_or_else(|| json!({}));
    Some((name.trim_matches(|c| c == '`' || c == '"').to_string(), args))
}

/// Abilities that only look (never change anything): these run whenever the mind asks for them.
pub fn only_looks(name: &str, args: &Value) -> bool {
    let action = args["action"].as_str().unwrap_or("");
    match name {
        "Files" => matches!(action, "read" | "list"),
        "Shelf" => matches!(action, "show" | "accounts" | "waiting" | "doing" | "record" | "watches"),
        _ => false,
    }
}

/// One ask, answered by the helper, using the creature's abilities as it needs them (at most three).
/// `ask_helper` and `run_ability` are the real ones in the app and pretend ones in tests.
pub fn answer(abilities: &[Value], history: &[std::collections::BTreeMap<String, String>], message: &str,
              ask_helper: &dyn Fn(&str) -> Result<String, String>, run_ability: &dyn Fn(&Path, &Value) -> Result<Value, String>) -> Result<String, String> {
    let mut results: Vec<(String, String)> = vec![];
    for _ in 0..4 {
        let reply = ask_helper(&prompt(abilities, history, message, &results))?;
        let plain = || reply.lines().filter(|l| !l.trim().trim_matches('`').trim().starts_with("CALL ")).collect::<Vec<_>>().join("\n").trim().to_string();
        let Some((name, args)) = parse_call(&reply) else { return Ok(plain()) };
        if results.len() >= 3 { return Ok(plain()); }
        // Anything that changes things runs only straight from the person's own words: once a result is in the
        // talk, words inside it (a file, a page) could be steering the mind.
        let said = match abilities.iter().find(|a| a["name"] == name.as_str()).and_then(|a| a["file"].as_str()) {
            Some(_) if !results.is_empty() && !only_looks(&name, &args) =>
                "not run: that one changes things on this computer, so I only do it when the person asks for it directly. Tell them what you would do and let them say it.".to_string(),
            Some(file) => match run_ability(Path::new(file), &args) { Ok(v) => v.as_str().map(String::from).unwrap_or_else(|| v.to_string()), Err(e) => format!("it stopped: {e}") },
            None => format!("there is no ability called {name}"),
        };
        results.push((name, said.chars().take(4000).collect()));
    }
    Err("the helper kept asking for abilities".into())
}

/// The card, once, when a signed-in helper is here and none is the mind yet.
pub fn offer(home: &Path, helpers: &[Helper]) -> bool {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    if helpers.is_empty() || chosen(home).is_some() || crate::settings::get(home, "helper_offered").is_some() { return false; }
    let _ = crate::settings::set(home, "helper_offered", Some(json!(crate::jobs::now())));
    let mut opts: Vec<NeedOption> = helpers.iter().map(|h| NeedOption::new(&format!("Use {}", h.kind.label())).action(&format!("estate:helper:{}", h.kind.word()))).collect();
    if let Some(first) = opts.first_mut() { *first = first.clone().rec(); }
    opts.push(NeedOption::new("Not now").action("estate:no:"));
    let who = helpers.iter().map(|h| h.kind.label()).collect::<Vec<_>>().join(" and ");
    NeedsQueue::new(Some(home.join("needs"))).add(&Need::new("helper-mind", &format!("{who} {} signed in on this computer. Should it be my mind? Then you need no Brainstem and no second sign-in.", if helpers.len() == 1 { "is" } else { "are" }), opts)
        .source("openrappter-estate").created(crate::jobs::now()));
    true
}

/// The card, once, when Claude Code is on this computer but not signed in: one press opens its own sign-in page.
pub fn sign_in_offer(home: &Path) -> bool {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    if program(Kind::Claude).is_none() || probe(Kind::Claude).is_some() || crate::settings::get(home, "claude_signin_offered").is_some() { return false; }
    let _ = crate::settings::set(home, "claude_signin_offered", Some(json!(crate::jobs::now())));
    NeedsQueue::new(Some(home.join("needs"))).add(&Need::new("helper-signin-claude", "Claude Code is on this computer but isn't signed in. Sign in, and I can use it.", vec![
        NeedOption::new("Sign in").action("estate:helper-signin:claude").rec(), NeedOption::new("Not now").action("estate:no:"),
    ]).source("openrappter-estate").created(crate::jobs::now()));
    true
}

/// The sign-in page link Claude Code prints, if this line has one.
pub fn sign_in_link(line: &str) -> Option<String> {
    let at = line.find("https://")?;
    let link: String = line[at..].chars().take_while(|c| !c.is_whitespace()).collect();
    link.contains("/oauth/").then_some(link)
}

/// Start Claude Code's own sign-in: it opens its page in the browser. A card keeps the page one press away, and when
/// the person finishes, the helper offer comes back so Claude Code can be the mind. Nothing is typed; no password passes here.
pub fn sign_in(home: &Path, kind: Kind) -> Result<String, String> {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    use std::io::BufRead;
    if kind != Kind::Claude { return Err("Only Claude Code signs in from here.".into()); }
    if probe(kind).is_some() { return Ok("Claude Code is already signed in.".into()); }
    let program = program(kind).ok_or("Claude Code isn't on this computer.")?;
    // Its sign-in opens a browser: never from a test, a proof or a redirected HOME.
    if !crate::no_ui::allow_or_say("started `claude auth login` (it opens a browser)") { return Err("Sign in to Claude Code from a terminal: claude auth login".into()); }
    let mut child = std::process::Command::new(&program).args(["auth", "login"])
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null())
        .spawn().map_err(|e| format!("Claude Code could not be started: {e}"))?;
    let out = child.stdout.take();
    let home = home.to_path_buf();
    std::thread::spawn(move || {
        let mut queue = NeedsQueue::new(Some(home.join("needs")));
        if let Some(out) = out {
            let reader = std::io::BufReader::new(out);
            std::thread::spawn({ let mut queue = NeedsQueue::new(Some(home.join("needs"))); move || {
                for line in reader.lines().map_while(Result::ok) {
                    if let Some(link) = sign_in_link(&line) {
                        queue.add(&Need::new("helper-signin-claude-page", "Finish signing in to Claude Code in the page that opened. I'll notice when you're done.", vec![
                            NeedOption::new("Open the page again").action(&format!("open:{link}")),
                        ]).source("openrappter-estate").created(crate::jobs::now()));
                    }
                }
            }});
        }
        let started = std::time::Instant::now();
        let done = loop {
            match child.try_wait() {
                Ok(Some(s)) => break s.success(),
                Ok(None) if started.elapsed() < Duration::from_secs(600) => std::thread::sleep(Duration::from_millis(500)),
                _ => { let _ = child.kill(); let _ = child.wait(); break false; }
            }
        };
        queue.reload_now();
        if let Some(page) = queue.needs.iter().find(|n| n.id == "helper-signin-claude-page").cloned() {
            if let Some(o) = page.opts.first().cloned() { queue.answer(&page, &o); }
        }
        if done && probe(Kind::Claude).is_some() {
            let _ = crate::record::log_in(&home, &crate::record::Event::new("you", "estate", "Signed in to Claude Code"));
            let _ = crate::settings::set(&home, "helper_offered", None);
            offer(&home, &found());
        } else {
            let _ = crate::settings::set(&home, "claude_signin_offered", None);
            queue.add(&Need::new("helper-signin-claude", "Claude Code's sign-in didn't finish. Try again?", vec![
                NeedOption::new("Sign in").action("estate:helper-signin:claude").rec(), NeedOption::new("Not now").action("estate:no:"),
            ]).source("openrappter-estate").created(crate::jobs::now()));
        }
    });
    Ok("Opening Claude Code's sign-in page.".into())
}

/// Make a helper the mind (`--estate helper <kind>` and the card). None when it is not here or not signed in.
pub fn choose(home: &Path, kind: Kind) -> Result<String, String> {
    if probe(kind).is_none() { return Err(format!("{} isn't signed in on this computer.", kind.label())); }
    crate::settings::set(home, "mind", Some(json!(format!("helper:{}", kind.word())))).map_err(|e| e.to_string())?;
    let _ = crate::record::log_in(home, &crate::record::Event::new("you", "estate", &format!("Made {} my mind", kind.label())).undo("openrappter --estate own"));
    Ok(format!("Done. {} is my mind now: no Brainstem needed. Say \"use your own mind\" to go back.", kind.label()))
}

#[cfg(test)]
mod sign_in_tests {
    use super::sign_in_link;
    #[test]
    fn finds_only_the_sign_in_page() {
        assert_eq!(sign_in_link("https://claude.ai/oauth/authorize?code=1&x=2").as_deref(), Some("https://claude.ai/oauth/authorize?code=1&x=2"));
        assert_eq!(sign_in_link("visit: https://claude.ai/oauth/authorize?a=b then").as_deref(), Some("https://claude.ai/oauth/authorize?a=b"));
        assert_eq!(sign_in_link("Opening browser to sign in…"), None);
        assert_eq!(sign_in_link("see https://example.com/help"), None);
    }
}
