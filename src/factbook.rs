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
    if let Some(said) = notebook_words(book, words) { return Some(said); }
    if let Some(said) = recall(book, words) { return Some(said); }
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

/// The notebook in plain words: "what do you remember about me" reads the book back; "that's wrong, it's green"
/// fixes the newest fact (or the fact about the same thing: "that's wrong, my favorite color is green").
fn notebook_words(book: &FactBook, words: &str) -> Option<String> {
    let low = words.trim().to_lowercase();
    let bare = low.trim_end_matches(['.', '!', '?', ' ']);
    const ASKS: [&str; 6] = ["what do you remember about me", "what do you remember", "what do you know about me",
        "what have you remembered", "what did i tell you to remember", "show me what you remember"];
    if ASKS.contains(&bare) {
        let f = book.facts();
        if f.is_empty() { return Some("Nothing yet. Tell me, like \"remember that my favorite color is green\".".into()); }
        return Some(format!("Here's what I remember:\n{}\nTo fix one, say \"that's wrong, it's ...\".",
            f.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")));
    }
    let fix = ["that's wrong, ", "that's wrong ", "that is wrong, ", "that's not right, "].iter()
        .find(|p| low.starts_with(*p)).map(|p| words.trim()[p.len()..].trim().trim_end_matches(['.', '!']).trim().to_string())?;
    if fix.is_empty() { return None; }
    let mut list = book.facts();
    let subject = |f: &str| f.to_lowercase().rsplit_once(" is ").map(|(a, _)| a.trim().to_string());
    let fl = fix.to_lowercase();
    let value = ["it's ", "it is ", "its "].iter().find(|p| fl.starts_with(*p)).map(|p| fix[p.len()..].trim().to_string());
    let at = match &value {
        Some(_) => list.iter().rposition(|f| f.to_lowercase().contains(" is ")),
        None => { let s = subject(&fix)?; list.iter().rposition(|f| subject(f).as_deref() == Some(s.as_str())) }
    };
    let Some(i) = at else {
        return Some(if list.is_empty() { "I don't have anything written down to fix yet.".into() } else { "I couldn't tell which thing to fix. Say it whole, like \"that's wrong, my favorite color is green\".".into() });
    };
    list[i] = match value { Some(v) => { let (a, _) = list[i].rsplit_once(" is ").unwrap_or((&list[i], "")); format!("{a} is {v}") } None => fix };
    let new = list[i].clone();
    Some(if book.write(&list) { format!("Fixed. Now I remember: {new}.") } else { "I couldn't write that down.".into() })
}

#[cfg(test)]
mod notebook_words_tests {
    use super::*;
    #[test]
    fn read_back_and_fix() {
        let dir = std::env::temp_dir().join(format!("fb-nb-{}", std::process::id()));
        let book = FactBook::new("m", &dir);
        assert!(from_words(&book, "What do you remember about me?").unwrap().starts_with("Nothing yet"));
        book.add("my favorite color is blue"); book.add("my dog is named Rex");
        let all = from_words(&book, "what do you remember about me?").unwrap();
        assert!(all.contains("- my favorite color is blue") && all.contains("- my dog is named Rex"));
        assert_eq!(from_words(&book, "That's wrong, my favorite color is green.").as_deref(), Some("Fixed. Now I remember: my favorite color is green."));
        assert_eq!(from_words(&book, "that's wrong, it's Max").as_deref(), Some("Fixed. Now I remember: my dog is Max."));
        assert_eq!(book.facts(), vec!["my favorite color is green".to_string(), "my dog is Max".to_string()]);
        assert_eq!(from_words(&book, "no, thanks"), None);
        let _ = std::fs::remove_dir_all(dir);
    }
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

/// "What is my favorite color?" answered from the facts the person asked me to keep, word for word, no model needed.
/// Only an exact kept fact answers; anything else goes on (never a guess).
pub fn recall(book: &FactBook, words: &str) -> Option<String> {
    let low = words.trim().trim_end_matches(['?', '.', '!']).to_lowercase();
    let subject = ["what is my ", "what's my ", "whats my ", "who is my ", "where is my "].iter().find_map(|p| low.strip_prefix(p))?.trim().to_string();
    if subject.is_empty() { return None; }
    let key = format!("my {subject} is ");
    let fact = book.facts().into_iter().rev().find(|f| f.to_lowercase().contains(&key))?;
    let value = fact[fact.to_lowercase().find(&key)? + key.len()..].trim().trim_end_matches('.');
    Some(format!("Your {subject} is {value}."))
}
