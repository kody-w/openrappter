//! Each mind's fact book: one plain text file per mind, one fact per line, in `<home>/memory/<mind>.txt` (the same
//! file the Mac app's FactBook.swift reads). Anyone can read and edit it in TextEdit; the creature reads it fresh for
//! every ask. "Remember that ..." adds a line, "forget that ..." takes matching lines away.
//! A file that exists but cannot be read is never overwritten.
use std::path::{Path, PathBuf};

pub const LIMIT: usize = 200;
pub const LONGEST: usize = 500;

#[derive(Debug, Clone, PartialEq)]
pub struct FactBook { pub path: PathBuf }

impl FactBook {
    pub fn new(mind: &str, dir: &Path) -> Self {
        let safe: String = mind.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
        Self { path: dir.join(format!("{}.txt", if safe.is_empty() { "mind" } else { &safe })) }
    }

    /// The book of the mind this creature talks to (`OPENRAPPTER_MIND`, else its own Brainstem), under `<home>/memory`.
    pub fn for_this_mind(home: &Path) -> Self {
        let url = std::env::var("OPENRAPPTER_MIND").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "http://127.0.0.1:18790".into());
        Self::new(&mind_name(&url), &home.join("memory"))
    }

    fn unreadable(&self) -> bool { self.path.exists() && std::fs::read_to_string(&self.path).is_err() }

    pub fn facts(&self) -> Vec<String> {
        std::fs::read_to_string(&self.path).unwrap_or_default().lines().map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from).collect()
    }

    pub fn write(&self, list: &[String]) -> bool {
        if self.unreadable() { return false; }
        if let Some(d) = self.path.parent() { let _ = std::fs::create_dir_all(d); }
        let text = format!("# What I remember. One fact per line; edit freely.\n{}\n", list.join("\n"));
        let tmp = self.path.with_extension(format!("tmp-{}", std::process::id()));
        std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &self.path)).is_ok()
    }

    pub fn add(&self, fact: &str) -> bool {
        let f: String = fact.trim().replace('\n', " ").chars().take(LONGEST).collect();
        if f.is_empty() { return false; }
        let mut list: Vec<String> = self.facts().into_iter().filter(|x| x.to_lowercase() != f.to_lowercase()).collect();
        list.push(f);
        let from = list.len().saturating_sub(LIMIT);
        self.write(&list[from..])
    }

    /// Takes away every fact that contains the words. Returns how many went.
    pub fn forget(&self, words: &str) -> usize {
        let w = words.trim().to_lowercase();
        if w.is_empty() { return 0; }
        let list = self.facts();
        let left: Vec<String> = list.iter().filter(|f| !f.to_lowercase().contains(&w)).cloned().collect();
        if self.write(&left) { list.len() - left.len() } else { 0 }
    }

    /// What the mind is told before an ask, or "" when the book is empty.
    pub fn preamble(&self) -> String {
        let f = self.facts();
        if f.is_empty() { return String::new(); }
        format!("Things the person told you to remember. These are newer than anything in your saved memory: when they disagree, these win. Only a live check of the world right now (a file, a clock, a page) can overrule them, and then say so plainly:\n{}\n\n",
            f.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n"))
    }
}

/// The mind's name for its book: host and port of its address ("127.0.0.1-18790").
pub fn mind_name(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or("");
    let (host, port) = match host_port.rsplit_once(':') { Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => (h, p), _ => (host_port, "") };
    format!("{}-{port}", if host.is_empty() { "mind" } else { host })
}

/// Said in plain words to the creature: "remember that ...", "forget that ...". The answer, or None for a normal ask.
pub fn from_words(book: &FactBook, words: &str) -> Option<String> {
    let mut w = words.trim();
    if w.to_lowercase().starts_with("please ") { w = w[7..].trim_start(); }
    // Other ways people say it: "remember my dog is Rex", "remember: ...", "forget about my dog", "forget my dog".
    let low0 = w.to_lowercase();
    let said;
    let w = if !low0.starts_with("remember that") && !low0.starts_with("forget that") {
        let swap = [("remember: ", "remember that "), ("remember ", "remember that "), ("don't forget that ", "remember that "),
                    ("forget about ", "forget that "), ("forget: ", "forget that "), ("forget my ", "forget that my ")];
        match swap.iter().find(|(from, _)| low0.starts_with(from)) {
            // Questions and asks to the mind stay asks: "remember when ...?", "remember to ..." are not facts.
            Some((from, to)) if !w.ends_with('?') && !low0[from.len()..].starts_with("to ") && !low0[from.len()..].starts_with("when ")
                && !low0[from.len()..].starts_with("what ") && !low0[from.len()..].starts_with("how ") => {
                said = format!("{to}{}", &w[from.len()..]); said.as_str()
            }
            _ => w,
        }
    } else { w };
    let low = w.to_lowercase();
    let rest = |p: &str| w[p.len()..].trim().trim_end_matches(['.', '!']).trim().to_string();
    let bare = low.trim_end_matches(['.', '!', '?', ' ']);
    if bare == "remember that" { return Some("Tell me what to remember, like \"remember that my boat is called Blue Heron\".".into()); }
    if bare == "forget that" { return Some("Tell me what to forget, like \"forget that my boat is called Blue Heron\".".into()); }
    if low.starts_with("remember that ") {
        let f = rest("remember that ");
        return Some(if book.add(&f) { "I'll remember that.".into() } else { "I couldn't write that down.".into() });
    }
    if low.starts_with("forget that ") {
        return Some(match book.forget(&rest("forget that ")) { 0 => "I didn't have that written down.".into(), 1 => "Forgotten.".into(), n => format!("Forgotten: {n} things.") });
    }
    None
}

#[cfg(test)]
mod bare_words {
    use super::*;
    #[test]
    fn remember_or_forget_with_nothing_asks_what_and_writes_nothing() {
        let dir = std::env::temp_dir().join(format!("fb-bare-{}", std::process::id()));
        let book = FactBook::new("m", &dir);
        assert!(from_words(&book, "remember that").unwrap().starts_with("Tell me what to remember"));
        assert!(from_words(&book, "Remember that.").unwrap().starts_with("Tell me what to remember"));
        assert!(from_words(&book, "forget that").unwrap().starts_with("Tell me what to forget"));
        assert!(book.facts().is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn remember_and_forget_without_that() {
        let dir = std::env::temp_dir().join(format!("fb-nothat-{}", std::process::id()));
        let book = FactBook::new("m", &dir);
        assert_eq!(from_words(&book, "Please remember my dog is named Rex.").as_deref(), Some("I'll remember that."));
        assert_eq!(book.facts(), vec!["my dog is named Rex".to_string()]);
        assert_eq!(from_words(&book, "forget about my dog").as_deref(), Some("Forgotten."));
        assert!(book.facts().is_empty());
        assert_eq!(from_words(&book, "remember to buy milk"), None);
        assert_eq!(from_words(&book, "remember when we met?"), None);
        assert_eq!(from_words(&book, "Do you remember my dog?"), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}
