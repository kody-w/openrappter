//! What the creature remembers about its owner, as a notebook he can read and fix (the lesson from the leading
//! companion app's reviews: "it forgets me", so memory must be seen and fixable). It reads and writes the Brainstem's
//! own memory file in place, the same file the stock memory tools use, so a fix is what the creature reads next time.
//! A fixed line is marked owner_fixed; nothing here invents a new format. Carried over from Notebook.swift.
use crate::factbook::FactBook;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub struct Line { pub id: String, pub text: String, pub fixed: bool }

pub struct Notebook {
    pub file: PathBuf,
    /// The app's own fact book (said before every ask), shown on the same page so there is one place for memory.
    pub facts: Option<FactBook>,
}

/// The shared memory file inside a Brainstem folder.
pub fn file(brainstem_dir: &Path) -> PathBuf { brainstem_dir.join(".brainstem_data").join("shared_memories").join("memory.json") }

/// Said to the owner, not about him: "The user's favorite color" reads "Your favorite color".
pub fn to_you(s: &str) -> String {
    let mut t = s.to_string();
    for (a, b) in [("The user's ", "Your "), ("the user's ", "your "), ("The user is ", "You are "), ("the user is ", "you are "), ("The user ", "You "), ("the user ", "you ")] {
        t = t.replace(a, b);
    }
    t
}

fn stamp() -> (String, String) {
    let (day, _) = crate::nightly::local_now();
    let s = crate::jobs::now() as i64;
    (day, format!("{:02}:{:02}:{:02}", s.rem_euclid(86400) / 3600, s.rem_euclid(3600) / 60, s.rem_euclid(60)))
}

fn fresh_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{:x}-{:x}-{:x}", t, std::process::id(), N.fetch_add(1, Ordering::Relaxed))
}

impl Notebook {
    pub fn new(file: PathBuf, facts: Option<FactBook>) -> Self { Self { file, facts } }

    fn raw(&self) -> Map<String, Value> {
        std::fs::read(&self.file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default()
    }

    fn save(&self, o: Map<String, Value>) -> Result<(), String> {
        if self.file.exists() {   // one undo copy, the version before this change
            let undo = PathBuf::from(format!("{}.before-fix", self.file.display()));
            let _ = std::fs::remove_file(&undo); let _ = std::fs::copy(&self.file, &undo);
        }
        if let Some(d) = self.file.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
        let tmp = self.file.with_extension(format!("tmp-{}", std::process::id()));
        std::fs::write(&tmp, serde_json::to_vec_pretty(&Value::Object(o)).unwrap_or_default()).and_then(|_| std::fs::rename(&tmp, &self.file)).map_err(|e| e.to_string())
    }

    /// The owner's own facts first (newest first), then the Brainstem's memories, newest first.
    pub fn lines(&self) -> Vec<Line> {
        let mut out: Vec<Line> = self.facts.as_ref().map(|f| f.facts()).unwrap_or_default().into_iter().rev()
            .map(|f| Line { id: format!("fact:{f}"), text: f, fixed: true }).collect();
        let mut mem: Vec<(Line, String)> = self.raw().into_iter().filter_map(|(k, v)| {
            let m = v.get("message")?.as_str()?;
            let when = format!("{} {}", v.get("date").and_then(Value::as_str).unwrap_or(""), v.get("time").and_then(Value::as_str).unwrap_or(""));
            Some((Line { id: k, text: to_you(m), fixed: v.get("owner_fixed").and_then(Value::as_bool).unwrap_or(false) }, when))
        }).collect();
        mem.sort_by(|a, b| b.1.cmp(&a.1));
        out.extend(mem.into_iter().map(|(l, _)| l));
        out
    }

    /// Change a line. Emptying a line forgets it. The rest of that memory is kept as it was.
    pub fn fix(&self, id: &str, text: &str) -> Result<(), String> {
        let t = text.trim();
        if let (Some(old), Some(fb)) = (id.strip_prefix("fact:"), &self.facts) {
            let mut list = fb.facts();
            if let Some(i) = list.iter().position(|f| f == old) { if t.is_empty() { list.remove(i); } else { list[i] = t.to_string(); } }
            fb.write(&list); return Ok(());
        }
        let mut o = self.raw();
        let Some(Value::Object(mut e)) = o.get(id).cloned() else { return Ok(()) };
        if t.is_empty() { return self.forget(id); }
        e.insert("message".into(), json!(t)); e.insert("owner_fixed".into(), json!(true));
        o.insert(id.into(), Value::Object(e));
        self.save(o)
    }

    pub fn forget(&self, id: &str) -> Result<(), String> {
        if let (Some(old), Some(fb)) = (id.strip_prefix("fact:"), &self.facts) {
            let left: Vec<String> = fb.facts().into_iter().filter(|f| f != old).collect();
            fb.write(&left); return Ok(());
        }
        let mut o = self.raw(); o.remove(id); self.save(o)
    }

    /// A line the owner adds. With a fact book it goes there (said before every ask); otherwise into the memory file.
    pub fn add(&self, text: &str) -> Result<(), String> {
        let t = text.trim();
        if t.is_empty() { return Ok(()); }
        if let Some(fb) = &self.facts { fb.add(t); return Ok(()); }
        let mut o = self.raw(); let (date, time) = stamp();
        o.insert(fresh_id(), json!({"message": t, "theme": "fact", "importance": 3, "tags": ["told"], "owner_fixed": true,
            "date": date, "time": time, "conversation_id": "notebook", "session_id": "notebook", "mood": "neutral"}));
        self.save(o)
    }
}
