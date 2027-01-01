//! Watch a page and say only when it changed, and what changed.
//!
//! The idea (a change-only page watch) is borrowed from n8n's Nod, and written here from nothing. Lessons paid for
//! by page watchers before us (changedetection.io, RSS readers, Visualping): the first look is a baseline and never
//! a change; a page that could not be read is never "changed"; say what changed, not only that it did; and look
//! politely, at most once every half hour.

use crate::needs::{Need, NeedOption, NeedsQueue};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

/// The shortest time between two looks at the same page, in seconds.
pub const EVERY: f64 = 30.0 * 60.0;

/// What one look found.
#[derive(Debug, Clone, PartialEq)]
pub enum Look { First, Same, Changed { new: Vec<String>, gone: usize }, Failed(String) }

/// The readable text of a page, one line per block, without scripts, styles or tags.
pub fn text_of(html: &str) -> String {
    let mut s = html.to_string();
    for tag in ["script", "style", "noscript", "svg"] {
        loop {
            let low = s.to_lowercase();
            let Some(a) = low.find(&format!("<{tag}")) else { break };
            let end = format!("</{tag}>");
            let b = low[a..].find(&end).map(|i| a + i + end.len()).unwrap_or(s.len());
            s.replace_range(a..b, "\n");
        }
    }
    let mut out = String::new(); let mut in_tag = false; let mut tag = String::new();
    for c in s.chars() {
        match (in_tag, c) {
            (false, '<') => { in_tag = true; tag.clear(); }
            (true, '>') => { in_tag = false;
                let t = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("").to_lowercase();
                if matches!(t.as_str(), "p" | "div" | "br" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "section" | "article" | "header" | "footer" | "title" | "td" | "th" | "ul" | "ol" | "table") { out.push('\n'); } else { out.push(' '); } }
            (true, c) => tag.push(c),
            (false, c) => out.push(c),
        }
    }
    let out = out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'");
    out.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n")
}

/// Compare what was kept last time with what was read now.
pub fn compare(before: Option<&str>, now: &Result<String, String>) -> Look {
    let now = match now { Ok(t) => t, Err(why) => return Look::Failed(why.clone()) };
    let Some(before) = before else { return Look::First };
    if before == now { return Look::Same; }
    let old: std::collections::HashSet<&str> = before.lines().collect();
    let fresh: std::collections::HashSet<&str> = now.lines().collect();
    let new: Vec<String> = now.lines().filter(|l| !old.contains(l)).map(String::from).collect();
    let gone = before.lines().filter(|l| !fresh.contains(l)).count();
    if new.is_empty() && gone == 0 { Look::Same } else { Look::Changed { new, gone } }
}

/// The site's name for people: `https://www.example.com/a?b` is "example.com".
pub fn site(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or(rest).trim_start_matches("www.").to_string()
}

/// The one line said about a look. None when there is nothing to say (first look, or nothing changed).
pub fn words(url: &str, look: &Look) -> Option<String> {
    let s = site(url);
    match look {
        Look::First | Look::Same => None,
        Look::Failed(why) => Some(format!("I couldn't check {s} ({why}), so I can't say if it changed.")),
        Look::Changed { new, gone } => {
            let first: String = new.first().map(|l| l.chars().take(100).collect()).unwrap_or_default();
            Some(match (new.len(), *gone) {
                (0, g) => format!("{s} changed: {g} line{} gone.", if g == 1 { " is" } else { "s are" }),
                (1, _) => format!("{s} changed: \"{first}\""),
                (n, _) => format!("{s} changed: \"{first}\" and {} more new line{}.", n - 1, if n == 2 { "" } else { "s" }),
            })
        }
    }
}

/// Only web pages are watched.
pub fn watchable(url: &str) -> bool { url.starts_with("https://") || url.starts_with("http://") }

fn dir(home: &Path) -> PathBuf { home.join("watch") }
fn file(home: &Path, url: &str) -> PathBuf {
    let n: u64 = url.bytes().fold(1469598103934665603u64, |h, b| (h ^ b as u64).wrapping_mul(1099511628211));
    dir(home).join(format!("{n:016x}.json"))
}

/// Read a page with curl. A page that does not answer with 2xx is a failure with its reason.
pub fn fetch(url: &str) -> Result<String, String> {
    let out = Command::new("curl").args(["-s", "-L", "--max-time", "20", "-A", "OpenRappter page watch", "-w", "\n%{http_code}", url]).output()
        .map_err(|_| "curl is not on this computer".to_string())?;
    let body = String::from_utf8_lossy(&out.stdout).to_string();
    let (page, code) = body.rsplit_once('\n').unwrap_or(("", body.as_str()));
    match code.trim().parse::<u16>() {
        Ok(c) if (200..300).contains(&c) => Ok(text_of(page)),
        Ok(0) | Err(_) => Err("it did not answer".into()),
        Ok(c) => Err(format!("it answered {c}")),
    }
}

/// Start watching. Says what happened in one line.
pub fn add(home: &Path, url: &str) -> String {
    if !watchable(url) { return format!("I can only watch web pages (https://...), so I did not watch \"{url}\"."); }
    let p = file(home, url);
    if p.exists() { return format!("I am already watching {}.", site(url)); }
    let _ = std::fs::create_dir_all(dir(home));
    let _ = std::fs::write(&p, serde_json::to_vec_pretty(&json!({"url": url, "text": Value::Null, "checked": 0.0})).unwrap_or_default());
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "watch", &format!("Started watching {url}")).undo(&format!("openrappter --unwatch {url}")));
    format!("Watching {}. I'll tell you only when it changes, and what changed.", site(url))
}

/// Stop watching.
pub fn remove(home: &Path, url: &str) -> String {
    match std::fs::remove_file(file(home, url)) {
        Ok(()) => { let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "watch", &format!("Stopped watching {url}"))); format!("Stopped watching {}.", site(url)) }
        Err(_) => format!("I was not watching {}.", site(url)),
    }
}

/// Every page being watched.
pub fn list(home: &Path) -> Vec<(PathBuf, Value)> {
    let mut v: Vec<(PathBuf, Value)> = std::fs::read_dir(dir(home)).into_iter().flatten().flatten().map(|e| e.path())
        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("json"))
        .filter_map(|p| std::fs::read(&p).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).map(|v| (p, v))).collect();
    v.sort_by(|a, b| a.1["url"].as_str().cmp(&b.1["url"].as_str()));
    v
}

/// Look at every page that is due (or all, when `force`). A change becomes one card and one Record line; a page
/// that could not be read becomes a Record line only. Returns the lines said.
pub fn check(home: &Path, now: f64, force: bool, read: &dyn Fn(&str) -> Result<String, String>) -> Vec<String> {
    let mut said = vec![];
    for (p, mut v) in list(home) {
        let Some(url) = v["url"].as_str().map(String::from) else { continue };
        if !force && now - v["checked"].as_f64().unwrap_or(0.0) < EVERY { continue; }
        let got = read(&url);
        let look = compare(v["text"].as_str(), &got);
        v["checked"] = json!(now);
        if let Ok(t) = &got { v["text"] = json!(t); }
        let _ = std::fs::write(&p, serde_json::to_vec_pretty(&v).unwrap_or_default());
        let Some(line) = words(&url, &look) else { continue };
        if matches!(look, Look::Changed { .. }) {
            let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "watch", &line));
            NeedsQueue::new(Some(home.join("needs"))).add(&Need::new(&format!("watch-{}-{}", site(&url).replace(|c: char| !c.is_ascii_alphanumeric() && c != '.', "-"), now as u64), &line, vec![NeedOption::new("Thanks")]).source("openrappter-watch"));
        } else {
            let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "watch", &line));
        }
        said.push(line);
    }
    said
}

/// `--watch <url>`, `--unwatch <url>`, `--watches`, `--watch-now`.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).filter(|v| !v.starts_with("--"));
    if let Some(u) = after("--watch") { println!("{}", add(home, u)); return Some(0); }
    if let Some(u) = after("--unwatch") { println!("{}", remove(home, u)); return Some(0); }
    if args.iter().any(|a| a == "--watches") {
        let l = list(home);
        if l.is_empty() { println!("I'm not watching any pages."); }
        for (_, v) in l { println!("{}", v["url"].as_str().unwrap_or("")); }
        return Some(0);
    }
    if args.iter().any(|a| a == "--watch-now") {
        let said = check(home, crate::jobs::now(), true, &fetch);
        if said.is_empty() { println!("Nothing changed on the {} page{} I watch.", list(home).len(), if list(home).len() == 1 { "" } else { "s" }); }
        for s in said { println!("{s}"); }
        return Some(0);
    }
    None
}
