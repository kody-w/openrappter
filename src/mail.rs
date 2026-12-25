//! A mail that was written for the person (`agents/draft_mail_agent.py`) opens in their own mail program, filled in. They look
//! at it and send it; nothing here can send. Without files it is a `mailto:` link, which any mail program takes; with files
//! macOS hands it to the mail program (native/Mail.swift). Elsewhere the .eml itself opens as a draft.
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Draft { pub to: Vec<String>, pub cc: Vec<String>, pub subject: String, pub text: String, pub files: Vec<PathBuf> }

/// The draft in a file, only one that was made here. Files go along only when the person handed them over or they were made for them.
pub fn read(home: &Path, at: &Path) -> Option<Draft> {
    if !at.extension().is_some_and(|e| e == "eml") || !crate::filing::made_here(home, at) { return None; }
    let all = std::fs::read(at).ok()?;
    let rest = all.strip_prefix(b"X-OpenRappter-Mail: ")?;
    let mut whole = String::new();
    for l in rest.split(|b| *b == b'\n') {
        if !whole.is_empty() && !l.starts_with(b" ") { break; }
        whole.push_str(std::str::from_utf8(l).ok()?.trim());
    }
    let v: Value = serde_json::from_slice(&crate::ui_page::b64_decode(&whole)?).ok()?;
    let list = |k: &str| v[k].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect::<Vec<_>>();
    let files = list("files").into_iter().map(PathBuf::from).filter(|p| p.is_file() && (crate::given::was_given(home, p) || crate::filing::made_here(home, p))).collect();
    Some(Draft { to: list("to"), cc: list("cc"), subject: v["subject"].as_str()?.into(), text: v["text"].as_str()?.into(), files })
}

impl Draft {
    pub fn link(&self) -> String {
        let part = crate::trouble::encode;
        let who = |l: &[String]| l.iter().map(|a| part(a).replace("%40", "@")).collect::<Vec<_>>().join(",");
        let mut out = format!("mailto:{}?subject={}&body={}", who(&self.to), part(&self.subject), part(&self.text.replace('\n', "\r\n")));
        if !self.cc.is_empty() { out += &format!("&cc={}", who(&self.cc)); }
        out
    }
    /// For the window: what it says, and the names of what goes along.
    pub fn shown(&self) -> Value {
        let names: Vec<String> = self.files.iter().filter_map(|f| Some(f.file_name()?.to_string_lossy().into_owned())).collect();
        serde_json::json!({"to": self.to, "cc": self.cc, "subject": self.subject, "text": self.text.chars().take(20_000).collect::<String>(), "files": names})
    }
    pub fn json(&self) -> String { serde_json::json!({"to": self.to, "cc": self.cc, "subject": self.subject, "text": self.text, "files": self.files}).to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_link_holds_the_whole_mail() {
        let d = Draft { to: vec!["sam.o@example.com".into()], subject: "Re: heat & rent?".into(), text: "Hi Sam,\n\nFriday: 9 am é".into(), ..Default::default() };
        assert_eq!(d.link(), "mailto:sam.o@example.com?subject=Re%3A%20heat%20%26%20rent%3F&body=Hi%20Sam%2C%0D%0A%0D%0AFriday%3A%209%20am%20%C3%A9");
        let d = Draft { to: vec!["ann@example.com?bcc=max@example.com".into()], cc: vec!["cy@example.com".into(), "eve@example.com".into()], ..Default::default() };
        assert_eq!(d.link(), "mailto:ann@example.com%3Fbcc%3Dmax@example.com?subject=&body=&cc=cy@example.com,eve@example.com");
    }
    #[test]
    fn only_a_mail_made_here_opens_and_only_with_files_that_were_handed_over() {
        let h = std::env::temp_dir().join(format!("or-mail-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let made = h.join("given/filled"); std::fs::create_dir_all(&made).unwrap();
        for f in [made.join("Letter.docx"), h.join("key")] { std::fs::write(f, "x").unwrap(); }
        let v = serde_json::json!({"to": ["ann@example.com"], "cc": [], "subject": "S \u{e9}", "text": "T\nU", "files": [made.join("Letter.docx"), h.join("key"), made.join("gone")]});
        let whole = crate::ui_page::b64_encode(v.to_string().as_bytes());
        let lines: Vec<&str> = (0..whole.len()).step_by(70).map(|i| &whole[i..whole.len().min(i + 70)]).collect();
        let b = format!("X-OpenRappter-Mail: {}\r\nX-Unsent: 1\r\n\r\nHi", lines.join("\r\n "));
        std::fs::write(made.join("Mail.eml"), &b).unwrap(); std::fs::write(h.join("Mail.eml"), &b).unwrap();
        let d = read(&h, &made.join("Mail.eml")).unwrap();
        assert_eq!((d.subject.as_str(), d.text.as_str(), d.files.len()), ("S \u{e9}", "T\nU", 1)); assert!(d.files[0].ends_with("Letter.docx"));
        // Pressed in the window: the mail program with it filled in; one from elsewhere never opens by itself.
        std::fs::create_dir_all(h.join("mind")).unwrap(); 
        let under = crate::filing::read_for(&h, "a", "[DraftMail] {\"status\":\"success\",\"made\":\"Mail.eml\"}"); assert_eq!(under.len(), 1);
        assert_eq!(under[0]["mail"], serde_json::json!({"to": ["ann@example.com"], "cc": [], "subject": "S \u{e9}", "text": "T\nU", "files": ["Letter.docx"]}), "it is read in the window first");
        let press = |p: PathBuf| format!("{:?}", crate::thread_bridge::handle(&h, &serde_json::json!({"t": "open-read", "id": 1, "path": p}).to_string()));
        let on = press(PathBuf::from(under[0]["path"].as_str().unwrap())); eprintln!("{on}"); assert!(on.starts_with("[Mail(") || on.starts_with("[OpenPath(") && !cfg!(target_os = "macos"), "{on}");
        assert!(!press(h.join("Mail.eml")).contains("Mail("));
        assert!(read(&h, &h.join("Mail.eml")).is_none(), "one from elsewhere is no draft of ours"); assert!(read(&h, &made.join("Letter.docx")).is_none());
        let _ = std::fs::remove_dir_all(&h);
    }
}
