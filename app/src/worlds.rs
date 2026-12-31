//! The worlds door: a page shows in the tray only when it carries nothing from another of the person's worlds.
//!
//! Follows TwoWorlds (rar-starter-packs/stacks/two-worlds): the person's own map in `TWO_WORLDS_HOME` (default
//! `~/.two-worlds/map.json`) says which words mark which world. The tray is one world, the map's `"screen"` key
//! (default `personal`). A page with marks of any other world is refused: the refusal names worlds and counts, never
//! the words. No map, or no screen world in it, means nothing to govern: every page passes. Reads only; never writes
//! the map. Runs behind the glance door, so the record of what the tray showed only ever holds pages that passed.
use serde_json::Value;
use std::path::PathBuf;

fn map_path() -> PathBuf {
    std::env::var("TWO_WORLDS_HOME").ok().filter(|s| !s.is_empty()).map(PathBuf::from)
        .unwrap_or_else(|| crate::needs::home().join(".two-worlds")).join("map.json")
}

/// Which world the tray is, and the marks of every other world: None when there is nothing to govern.
fn rules() -> Option<(String, Vec<(String, String)>)> {
    let m: Value = serde_json::from_slice(&std::fs::read(map_path()).ok()?).ok()?;
    let screen = m["screen"].as_str().unwrap_or("personal").trim().to_lowercase();
    if !m["worlds"].as_object().map(|w| w.contains_key(&screen)).unwrap_or(false) { return None; }
    let marks = m["marks"].as_object()?.iter()
        .filter_map(|(word, w)| w.as_str().map(|w| (word.to_lowercase(), w.to_lowercase())))
        .filter(|(word, w)| word.len() >= 3 && *w != screen).collect();
    Some((screen, marks))
}

fn plain_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c { '<' => { in_tag = true; out.push(' ') } '>' => in_tag = false, _ if !in_tag => out.push(c), _ => {} }
    }
    out.to_lowercase()
}

fn has_word(text: &str, word: &str) -> bool {
    let is_w = |c: char| c.is_ascii_alphanumeric();
    text.match_indices(word).any(|(i, _)| {
        let before = text[..i].chars().next_back().map_or(true, |c| !is_w(c));
        let after = text[i + word.len()..].chars().next().map_or(true, |c| !is_w(c));
        before && after
    })
}

/// `Ok(())` when the page may show in the tray; `Err(plain reason)` naming the other worlds it carries.
pub fn check_page(html: &str) -> Result<(), String> { check_with(rules(), html) }

fn check_with(rules: Option<(String, Vec<(String, String)>)>, html: &str) -> Result<(), String> {
    let Some((screen, marks)) = rules else { return Ok(()) };
    let text = plain_text(html);
    let mut found: std::collections::BTreeMap<String, usize> = Default::default();
    for (word, world) in &marks { if has_word(&text, word) { *found.entry(world.clone()).or_default() += 1; } }
    if found.is_empty() { return Ok(()); }
    let what: Vec<String> = found.iter().map(|(w, n)| format!("{n} mark{} of {w}", if *n == 1 { "" } else { "s" })).collect();
    Err(format!("it carries {} and this screen is {screen}", what.join(", ")))
}

#[cfg(test)]
mod tests {
    use super::check_with;

    fn rules() -> Option<(String, Vec<(String, String)>)> {
        Some(("personal".into(), vec![("acme".into(), "work".into()), ("project falcon".into(), "work".into())]))
    }

    #[test]
    fn a_page_with_another_worlds_marks_never_shows() {
        let e = check_with(rules(), "<h1>Today</h1><p>Call the ACME team about Project Falcon</p>").unwrap_err();
        assert!(e.contains("2 marks of work") && !e.to_lowercase().contains("acme"), "names the world and count, never the words: {e}");
    }

    #[test]
    fn clean_pages_and_whole_words_only() {
        assert!(check_with(rules(), "<p>Buy milk. Call Mom.</p>").is_ok());
        assert!(check_with(rules(), "<p>acmeville bakery</p>").is_ok(), "part of a longer word is not a mark");
        assert!(check_with(None, "<p>ACME</p>").is_ok(), "no map, nothing to govern");
    }
}
