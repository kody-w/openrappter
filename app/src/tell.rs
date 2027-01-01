//! The one way a command answers a person: plain sentences, then `Saved to: ~/short/path`, then `Next: <command>`.
//! JSON only when asked (`--json`). Paths are shortened to `~/...` and never show a room's long id: a room folder is
//! named through a readable link (`~/.openrappter/rooms/<pack>-<role>`) that points at the real one.
//! No tables, no emoji, one idea per line, so a screen reader reads it top to bottom.
//!
//!   let r = Tell::new("2 pack runs today.").saved(&path).next("openrappter inbox");
//!   r.print(json_wanted(&args));
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Tell {
    pub lines: Vec<String>,
    pub saved: Vec<String>,
    pub next: Option<String>,
    /// What `--json` prints. Empty: the lines, saved and next as JSON.
    pub data: Option<Value>,
}

impl Tell {
    pub fn new(first: &str) -> Self { Tell { lines: vec![first.into()], ..Default::default() } }
    pub fn line(mut self, l: &str) -> Self { self.lines.push(l.into()); self }
    pub fn lines<I: IntoIterator<Item = String>>(mut self, ls: I) -> Self { self.lines.extend(ls); self }
    pub fn saved(mut self, p: &Path) -> Self { self.saved.push(short_path(p)); self }
    pub fn next(mut self, cmd: &str) -> Self { self.next = Some(cmd.into()); self }
    pub fn data(mut self, v: Value) -> Self { self.data = Some(v); self }

    pub fn plain(&self) -> String {
        let mut out: Vec<String> = self.lines.iter().filter(|l| !l.is_empty()).cloned().collect();
        if !self.saved.is_empty() { out.push(format!("Saved to: {}", self.saved.join(", "))); }
        if let Some(n) = &self.next { out.push(format!("Next: {n}")); }
        out.join("\n")
    }

    pub fn json(&self) -> Value {
        self.data.clone().unwrap_or_else(|| json!({"said": self.lines, "saved": self.saved, "next": self.next}))
    }

    pub fn render(&self, as_json: bool) -> String { if as_json { self.json().to_string() } else { self.plain() } }
    pub fn print(&self, as_json: bool) { println!("{}", self.render(as_json)); }
}

/// `--json` was given.
pub fn json_wanted(args: &[String]) -> bool { args.iter().any(|a| a == "--json") }

/// A UUID-shaped piece of a path (`8-4-4-4-12` hex).
pub fn is_uuid(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    parts.len() == 5 && parts.iter().zip([8, 4, 4, 4, 12]).all(|(p, n)| p.len() == n && p.chars().all(|c| c.is_ascii_hexdigit()))
}

/// The person's home folder.
fn user_home() -> PathBuf { crate::needs::home() }

/// A room's readable name from the pack indexes (`<synapse>/packs/<pack>.json`: `{"rooms": {role: guid}}`).
fn room_name(synapse: &Path, guid: &str) -> Option<String> {
    for e in std::fs::read_dir(synapse.join("packs")).ok()?.flatten() {
        let p = e.path();
        let n = p.file_name()?.to_string_lossy().to_string();
        if !n.ends_with(".json") || n.matches('.').count() > 1 { continue; }
        let v: Value = std::fs::read(&p).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        if let Some(rooms) = v["rooms"].as_object() {
            for (role, g) in rooms { if g.as_str() == Some(guid) { return Some(format!("{}-{role}", n.trim_end_matches(".json"))); } }
        }
    }
    None
}

/// A path as a person reads it: `~/...`, and a room folder by its readable link instead of its long id.
pub fn short_path(p: &Path) -> String {
    let mut path = p.to_path_buf();
    let parts: Vec<String> = p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect();
    if let Some(i) = parts.iter().position(|s| is_uuid(s)) {
        let base: PathBuf = parts[..i].iter().collect();
        // `<home>/.openrappter/synapse/homes/<guid>`: the synapse root is two up from the room.
        let synapse = base.parent().map(Path::to_path_buf).unwrap_or_default();
        let name = room_name(&synapse, &parts[i]).unwrap_or_else(|| format!("room-{}", &parts[i][..8]));
        let rooms = synapse.parent().map(|o| o.join("rooms")).unwrap_or_else(|| synapse.join("rooms"));
        let link = rooms.join(&name);
        let target: PathBuf = parts[..=i].iter().collect();
        if std::fs::create_dir_all(&rooms).is_ok() && (link.exists() || make_link(&target, &link)) {
            path = parts[i + 1..].iter().fold(link, |acc, s| acc.join(s));
        }
    }
    let s = path.to_string_lossy().to_string();
    let h = user_home().to_string_lossy().to_string();
    if h.is_empty() || h == "/" || !s.starts_with(&h) { return s; }
    let s = format!("~{}", &s[h.len()..]);
    if cfg!(windows) { s.replace('\\', "/") } else { s }
}

fn make_link(target: &Path, link: &Path) -> bool {
    #[cfg(unix)] { std::os::unix::fs::symlink(target, link).is_ok() }
    // A junction, the folder link that Windows lets everyone make.
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).creation_flags(0x0800_0000)
            .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success())
    }
    #[cfg(not(any(unix, windows)))] { let _ = (target, link); false }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_order_is_words_saved_next() {
        let t = Tell::new("Done.").line("2 drafts.").next("openrappter inbox");
        assert_eq!(t.plain(), "Done.\n2 drafts.\nNext: openrappter inbox");
        assert_eq!(t.render(true), r#"{"next":"openrappter inbox","said":["Done.","2 drafts."],"saved":[]}"#);
    }

    #[test]
    fn uuids_are_spotted() {
        assert!(is_uuid("cceb6877-c2ef-4f31-9c9f-0495e74a847b"));
        assert!(!is_uuid("daily-ops"));
    }
}
