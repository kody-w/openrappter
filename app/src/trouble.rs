//! "Something's wrong": one plain report of what the app knows about itself, ready to send as a GitHub issue,
//! with nothing private in it. It holds the build, the system, which mind answers and how, the AI helpers Find
//! sees (names and states only), when things happened (kinds and times only, never their words) and the app's
//! own recent log lines. Home paths become `~`; tokens, keys and email addresses are hidden. It is saved as a
//! file the person can read first, and nothing is sent: GitHub's own page opens with it filled in, and the
//! person decides whether to submit it.
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const ISSUES: &str = "https://github.com/kody-w/openrappter/issues/new";
/// GitHub's page takes the report in its address: the whole address stays under what it accepts.
const MAX_URL: usize = 7000;

/// Hide what must never leave this computer: whose computer it is (the home folder and any other person's
/// folder, disk names, system temp folders), tokens and keys (wherever they sit in a word or address, JWTs and
/// base64 keys included) and email addresses. When in doubt it hides: a report with less in it still helps.
pub fn redact(text: &str, home: &Path) -> String {
    let mut t = text.to_string();
    let h = home.display().to_string();
    if h.len() > 1 {
        // The home folder only where it ends a path part: /Users/me is hidden, and of a longer name that begins the same nothing is left over.
        let mut out = String::new(); let mut rest = t.as_str();
        while let Some(i) = rest.find(&h) {
            let after = &rest[i + h.len()..];
            out.push_str(&rest[..i]);
            out.push_str(if after.is_empty() || after.starts_with('/') || !after.starts_with(|c: char| c.is_alphanumeric() || c == '_' || c == '-' || c == '.') { "~" } else { &h });
            rest = after;
        }
        out.push_str(rest); t = out;
    }
    // Anyone's folder, disk names and system temp folders, wherever they still appear.
    // Until: 'p' = the next path part, 'l' = the end of the line (disk names have spaces), 'w' = the end of the path.
    for (lead, put, until) in [("/Users/", "/Users/[someone]", 'p'), ("/home/", "/home/[someone]", 'p'), ("C:\\Users\\", "C:\\Users\\[someone]", 'p'),
                               ("/Volumes/", "/Volumes/[disk]", 'l'), ("/var/folders/", "/var/folders/[hidden]", 'w')] {
        let mut out = String::new(); let mut rest = t.as_str();
        while let Some(i) = rest.find(lead) {
            out.push_str(&rest[..i]); out.push_str(put);
            let after = &rest[i + lead.len()..];
            let end = match until {
                'p' => after.find(|c: char| c == '/' || c == '\\' || c.is_whitespace() || "\"'`)]>".contains(c)),
                'l' => after.find(|c: char| c == '/' || c == '\n' || "\"'`".contains(c)),
                _ => after.find(|c: char| c.is_whitespace() || "\"'`".contains(c)),
            }.unwrap_or(after.len());
            rest = &after[end..];
        }
        out.push_str(rest); t = out;
    }
    const PREFIXES: [&str; 11] = ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "sk-", "xoxb-", "xoxp-", "AKIA", "eyJ"];
    let key_char = |c: char| c.is_ascii_alphanumeric() || "_-+/=.".contains(c);
    let secret_run = |r: &str| {
        PREFIXES.iter().any(|p| r.find(p).map(|i| r.len() - i >= p.len() + 8).unwrap_or(false))
            || (r.len() >= 24 && r.chars().any(|c| c.is_ascii_digit()) && r.chars().any(|c| c.is_ascii_alphabetic()) && r.chars().filter(|c| c.is_ascii_alphanumeric()).count() * 10 >= r.len() * 8)
    };
    let mut out = String::with_capacity(t.len());
    let mut word = String::new();
    let flush = |w: &mut String, out: &mut String| {
        if w.contains('@') && w.rsplit('@').next().map(|d| d.contains('.')).unwrap_or(false) && !w.starts_with('@') { out.push_str("[hidden]"); w.clear(); return; }
        // Within a word (an address, key=value, token:...), every run of key letters is judged on its own.
        let mut run = String::new();
        for c in w.chars() {
            if key_char(c) { run.push(c); continue; }
            out.push_str(if secret_run(&run) { "[hidden]" } else { &run }); run.clear(); out.push(c);
        }
        out.push_str(if secret_run(&run) { "[hidden]" } else { &run });
        w.clear();
    };
    for c in t.chars() {
        if c.is_whitespace() || "\"'(),;<>[]{}`".contains(c) { flush(&mut word, &mut out); out.push(c); } else { word.push(c); }
    }
    flush(&mut word, &mut out);
    out
}

fn last_lines(p: &Path, n: usize) -> Vec<String> {
    let t = std::fs::read_to_string(p).unwrap_or_default();
    let all: Vec<&str> = t.lines().collect();
    all[all.len().saturating_sub(n)..].iter().map(|l| l.to_string()).collect()
}

/// When things happened: the kind and time of the newest events, never what they said.
fn record_kinds(home: &Path, n: usize) -> Vec<String> {
    let dir = crate::record::dir(home);
    let mut days: Vec<PathBuf> = std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().map(|x| x == "jsonl").unwrap_or(false)).collect();
    days.sort();
    let mut rows = vec![];
    for d in days.iter().rev() {
        for l in last_lines(d, 400).into_iter().rev() {
            if let Ok(v) = serde_json::from_str::<Value>(&l) { rows.push(format!("{} {} ({})", v["time"].as_str().unwrap_or("?"), v["kind"].as_str().unwrap_or("?"), v["who"].as_str().map(|w| if w == "you" || w == "openrappter" { w } else { "a helper" }).unwrap_or("?"))); }
            if rows.len() >= n { break; }
        }
        if rows.len() >= n { break; }
    }
    rows.reverse();
    rows
}

fn mind_line(url: &str) -> String {
    let port: u16 = url.trim_end_matches('/').rsplit(':').next().and_then(|p| p.parse().ok()).unwrap_or(0);
    let url = format!("local port {port}");
    match crate::find::get_local(port, "/health", Duration::from_secs(2)) {
        Some(h) => format!("{url}: answering, version {}, model {}, {} abilities, sign-in {}{}", h["version"].as_str().unwrap_or("?"), h["model"].as_str().unwrap_or("?"),
            h["agents"].as_array().map(|a| a.len()).unwrap_or(0), if h["copilot"].as_str().map(|c| !c.is_empty()).unwrap_or(false) { "yes" } else { "no" },
            h["quarantined"].as_array().filter(|q| !q.is_empty()).map(|q| format!(", {} set aside", q.len())).unwrap_or_default()),
        None => format!("{url}: not answering"),
    }
}

/// The report, as (title, body in Markdown). `found` is what Find sees (passed in so tests choose it).
pub fn build(home: &Path, user_home: &Path, found: &[crate::find::Found]) -> (String, String) {
    let mut b = String::new();
    b.push_str("<!-- Say in a line or two what you were doing and what went wrong. Everything below was filled in by OpenRappter, with nothing private in it. -->\n\n");
    b.push_str("**What happened:** \n\n");
    b.push_str(&format!("**Build:** {}\n**System:** {} {}\n\n", crate::version::line(), std::env::consts::OS, std::env::consts::ARCH));
    b.push_str("**Minds:**\n");
    b.push_str(&format!("- own: {}\n", mind_line(&crate::mind::own_mind_url())));
    if let Some(chosen) = crate::settings::get(home, "mind").and_then(|v| v.as_str().map(String::from)) {
        // Only a Brainstem on this computer is ever named, and only by its port.
        let local = chosen.starts_with("http://127.0.0.1:") || chosen.starts_with("http://localhost:");
        b.push_str(&format!("- chosen: {}\n", if local { mind_line(&chosen) } else { "a mind on another computer".into() }));
    }
    let kernel = crate::brainstem::retired_kernel(home);
    let unfinished = std::fs::read_dir(&kernel).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().contains("-incomplete-")).count();
    if unfinished > 0 { b.push_str(&format!("- {unfinished} unfinished setup folder(s) in the kernel home\n")); }
    b.push_str("\n**Helpers Find sees:**\n");
    if found.is_empty() { b.push_str("- none\n"); }
    for f in found { b.push_str(&format!("- {}: {}\n", f.name, f.state.word())); }
    b.push_str("\n**When things happened (kinds only):**\n```\n");
    for r in record_kinds(home, 25) { b.push_str(&r); b.push('\n'); }
    b.push_str("```\n\n**Its own log (last lines):**\n```\n");
    for l in last_lines(&home.join("logs").join("openrappter.log"), 40) { b.push_str(&l); b.push('\n'); }
    b.push_str("```\n");
    let body = redact(&b, user_home);
    ("Something went wrong: ".to_string() + &crate::version::line(), body)
}

/// Letters that may stand in a web address as they are; everything else is written %XX.
pub(crate) fn encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// GitHub's new-issue page with the report filled in. A long report is cut (the whole report stays in the file).
pub fn issue_url(title: &str, body: &str) -> String {
    let head = format!("{ISSUES}?title={}&body=", encode(title));
    let whole = encode(body);
    if head.len() + whole.len() <= MAX_URL { return head + &whole; }
    // Cut by the length it will have in the address (spaces and new lines take three letters each), at a letter.
    let note = "\n```\n\n(The rest is in the report file OpenRappter saved.)";
    let room = MAX_URL - head.len() - encode(note).len();
    let (mut used, mut cut) = (0, 0);
    for (i, c) in body.char_indices() {
        let n = encode(c.encode_utf8(&mut [0u8; 4])).len();
        if used + n > room { break; }
        used += n; cut = i + c.len_utf8();
    }
    head + &encode(&format!("{}{note}", &body[..cut]))
}

/// Save the report and put up one card: Open GitHub (filled in), Show the file, Not now. Returns (file, address).
pub fn make(home: &Path, user_home: &Path, found: &[crate::find::Found]) -> std::io::Result<(PathBuf, String)> {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    let (title, body) = build(home, user_home, found);
    let dir = home.join("reports");
    std::fs::create_dir_all(&dir)?;
    let file = dir.join(format!("report-{}.md", crate::jobs::now() as u64));
    std::fs::write(&file, format!("# {title}\n\n{body}"))?;
    let url = issue_url(&title, &body);
    NeedsQueue::new(Some(home.join("needs"))).add(&Need::new(&format!("report-{}", crate::jobs::now() as u64),
        "I wrote down what went wrong, with nothing private in it. Open GitHub to send it to the people who make me; you can read and change it there first.",
        vec![NeedOption::new("Open GitHub").action(&format!("open:{url}")).rec(), NeedOption::new("Show the file").action(&format!("open:{}", file.display())), NeedOption::new("Not now").action("report:no:")])
        .source("openrappter-report").created(crate::jobs::now()));
    let _ = crate::record::log_in(home, &crate::record::Event::new("you", "report", "Wrote a problem report").refs(&[file.display().to_string()]));
    Ok((file, url))
}

/// Asks that mean "something is wrong with you", and only those: short, aimed at the app, nothing after them
/// but "with you", "here" or "again" ("something went wrong with my build" goes to the mind as usual).
pub fn is_report_ask(asked: &str) -> bool {
    let l: String = asked.to_lowercase().replace('\u{2019}', "'").chars().filter(|c| c.is_alphanumeric() || c.is_whitespace() || *c == '\'').collect();
    let l = l.split_whitespace().collect::<Vec<_>>().join(" ");
    let cores = ["something's wrong", "something is wrong", "something went wrong", "something's broken", "report a problem", "report a bug", "you're broken", "you are broken", "it's broken"];
    let leads = ["", "i think ", "oh no ", "hey ", "help ", "please "];
    let tails = ["", " with you", " here", " again", " please"];
    leads.iter().any(|a| cores.iter().any(|c| tails.iter().any(|t| l == format!("{a}{c}{t}"))))
}

/// The chat answer: make the report and say where it is.
pub fn answer(home: &Path) -> String {
    let user_home = crate::needs::home();
    let found = crate::find::find_all(&crate::find::load(&home.join("plugs")).0);
    match make(home, &user_home, &found) {
        Ok(_) => "I'm sorry. I wrote down what went wrong, with nothing private in it, and put up a card: Open GitHub sends it to the people who make me, after you read it.".into(),
        Err(_) => "I couldn't write the report down. Choose Restart OpenRappter, then say something's wrong again.".into(),
    }
}

/// `--report`: write the report, print where it is and the GitHub address to send it.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--report") { return None; }
    let found = crate::find::find_all(&crate::find::load(&home.join("plugs")).0);
    match make(home, &crate::needs::home(), &found) {
        Ok((file, url)) => { println!("Report saved (nothing private in it): {}\nSend it on GitHub, after reading it:\n{url}", file.display()); Some(0) }
        Err(e) => { eprintln!("I couldn't write the report: {e}"); Some(1) }
    }
}
