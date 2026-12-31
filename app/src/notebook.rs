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
pub fn file(brainstem_dir: &Path) -> PathBuf { crate::brainstem::shared_memory_file(brainstem_dir) }

/// The memory of one home of the mind: the person's own raptr, or another one.
pub fn of_home(dir: &Path) -> PathBuf { dir.join("memory").join("shared_memories").join("memory.json") }

/// A line the person wrote about themselves in their own words. The AI reads this before it: else its "you" would be the AI.
const THEIRS: &str = "Written by the person about themselves (\"you\" is the person): ";

/// Said to the owner, not about him: "The user's favorite color" reads "Your favorite color", "The person lives in Denver" reads
/// "You live in Denver".
pub fn to_you(s: &str) -> String {
    let mut t = s.strip_prefix(THEIRS).unwrap_or(s).to_string();
    for who in ["user", "person"] {
        for (the, you) in [("The", "You"), ("the", "you")] {
            t = t.replace(&format!("{the} {who}'s "), &format!("{you}r ")).replace(&format!("{the} {who}\u{2019}s "), &format!("{you}r "));
            let start = format!("{the} {who} ");
            while let Some(at) = t.find(&start) {
                let rest = t.split_off(at);
                t.push_str(you); t.push(' '); t.push_str(&you_do(&rest[start.len()..]));
            }
        }
    }
    if t.starts_with("You") { t = t.replace(" their ", " your "); }
    t
}
/// "never drinks coffee and likes tea" → "never drink coffee and like tea". After "and" only a word that is surely one for doing.
fn you_do(rest: &str) -> String {
    const HOW: [&str; 10] = ["never", "always", "usually", "often", "also", "really", "still", "now", "only", "sometimes"];
    const DOING: [&str; 39] = ["lives", "likes", "drinks", "eats", "works", "has", "is", "was", "wants", "needs", "prefers", "owns", "uses", "plays", "speaks", "hates", "loves", "goes", "does", "takes",
        "drives", "teaches", "studies", "runs", "keeps", "plans", "pays", "sleeps", "gets", "travels", "enjoys", "wears", "knows", "makes", "writes", "reads", "buys", "sells", "avoids"];
    let one = |w: &str| match w {
        "is" => "are".to_string(), "was" => "were".into(), "has" => "have".into(), "does" => "do".into(), "goes" => "go".into(), "isn't" => "aren't".into(), "doesn't" => "don't".into(),
        _ if !w.ends_with('s') || w.ends_with("ss") || w.len() < 4 => w.into(),
        _ if w.ends_with("ies") => format!("{}y", &w[..w.len() - 3]),
        _ if ["sses", "shes", "ches", "xes"].iter().any(|e| w.ends_with(e)) => w[..w.len() - 2].into(),
        _ => w[..w.len() - 1].into(),
    };
    let (mut doing, mut after_and, mut out) = (true, false, vec![]);
    for w in rest.split(' ') {
        let bare = w.trim_end_matches([',', '.', ';']);
        if HOW.contains(&bare) { out.push(w.to_string()); continue; }
        out.push(if doing || (after_and && DOING.contains(&bare)) { format!("{}{}", one(bare), &w[bare.len()..]) } else { w.to_string() });
        doing = false;
        after_and = ["and", "but", "or"].contains(&bare);
    }
    out.join(" ")
}

/// The words of something forgotten, as synapse/gate.py marks them: so the older talks don't bring it back, and it stands nowhere.
pub fn marks(text: &str) -> Vec<String> {
    let common: std::collections::HashSet<&str> = include_str!("../synapse/gate.py").split("COMMON = set(\"\"\"").nth(1).and_then(|r| r.split("\"\"\"").next()).unwrap_or("").split_whitespace().collect();
    let low = text.to_lowercase();
    let all: std::collections::BTreeSet<String> = low.split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() > 2 && !common.contains(w)).map(|w| {
        let end = ["ings", "ing", "ers", "er", "ed", "es", "s"].iter().find(|e| w.ends_with(*e) && w.chars().count() - e.len() >= 3).map_or(0, |e| e.len());
        let root: String = w[..w.len() - end].chars().take(5).collect();
        crate::premium::sha256_hex(root.as_bytes())[..16].to_string()
    }).collect();
    all.into_iter().collect()
}

/// As it is kept: with a word on whose "you" it is, when there is one.
pub(crate) fn theirs(t: &str) -> String {
    if !t.starts_with(THEIRS) && t.to_lowercase().split(|c: char| !c.is_alphanumeric()).any(|w| ["you", "your", "yours", "i", "my"].contains(&w)) { format!("{THEIRS}{t}") } else { t.to_string() }
}
pub(crate) fn same(a: &str, b: &str) -> bool { let p = |s: &str| s.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" "); p(a) == p(b) }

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
        self.write(o)
    }
    fn write(&self, o: Map<String, Value>) -> Result<(), String> {
        if let Some(d) = self.file.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
        crate::kept::write_private(&self.file, &serde_json::to_vec_pretty(&Value::Object(o)).unwrap_or_default()).map_err(|e| e.to_string())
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

    /// What it kept from this day on: the line's id, its words said to the person, and the day (did.rs).
    pub fn since(&self, day: &str) -> Vec<(String, String, String)> {
        self.raw().into_iter().filter_map(|(k, v)| { let d = v["date"].as_str().filter(|d| *d >= day)?.to_string(); Some((k, to_you(v["message"].as_str()?), d)) }).collect()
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
        e.insert("message".into(), json!(theirs(t))); e.insert("owner_fixed".into(), json!(true));
        o.insert(id.into(), Value::Object(e));
        self.save(o)
    }

    pub fn forget(&self, id: &str) -> Result<(), String> {
        if let (Some(old), Some(fb)) = (id.strip_prefix("fact:"), &self.facts) {
            let left: Vec<String> = fb.facts().into_iter().filter(|f| f != old).collect();
            fb.write(&left); return Ok(());
        }
        let mut o = self.raw();
        let Some(gone) = o.remove(id) else { return Ok(()) };
        self.save(o)?;
        // Whoever asks for that means gone: also the copy from before, and what an older line said in the same words.
        let _ = std::fs::remove_file(format!("{}.before-fix", self.file.display()));
        let words = gone["message"].as_str().unwrap_or("");
        let words = words.strip_prefix(THEIRS).unwrap_or(words);
        self.beside("replaced.json", |o| o.retain(|k, v| k != id && !same(v["message"].as_str().unwrap_or(""), words)));
        let now = crate::hold::now_iso();
        self.beside("forgotten.json", |o| { o.insert(now.clone(), json!({"when": now, "marks": marks(words)})); });
        Ok(())
    }

    /// The line as it stands in the file, to put back what was just forgotten.
    pub fn whole(&self, id: &str) -> Value { self.raw().get(id).cloned().unwrap_or(Value::Null) }
    pub fn put_back(&self, id: &str, line: Value) -> Result<(), String> {
        let Some(words) = line["message"].as_str().map(|m| m.strip_prefix(THEIRS).unwrap_or(m).to_string()) else { return Err("There is nothing to put back.".into()) };
        let mut o = self.raw(); o.insert(id.into(), line); self.save(o)?;
        let was = json!(marks(&words));
        self.beside("forgotten.json", |o| if let Some(k) = o.iter().filter(|(_, v)| v["marks"] == was).map(|(k, _)| k.clone()).max() { o.remove(&k); });
        Ok(())
    }

    /// Change a file beside the memory. It is made only when something is to stand in it.
    fn beside(&self, name: &str, change: impl FnOnce(&mut Map<String, Value>)) {
        let one = Self { file: self.file.with_file_name(name), facts: None };
        let had = one.raw(); let mut o = had.clone(); change(&mut o);
        if o != had { let _ = one.write(o); }
    }

    /// A line the owner adds. With a fact book it goes there (said before every ask); otherwise into the memory file.
    pub fn add(&self, text: &str) -> Result<(), String> {
        let t = text.trim();
        if t.is_empty() { return Ok(()); }
        if let Some(fb) = &self.facts { fb.add(t); return Ok(()); }
        let mut o = self.raw(); let (date, time) = stamp();
        o.insert(fresh_id(), json!({"message": theirs(t), "theme": "fact", "importance": 3, "tags": ["told"], "owner_fixed": true,
            "date": date, "time": time, "conversation_id": "notebook", "session_id": "notebook", "mood": "neutral"}));
        self.save(o)
    }
}
