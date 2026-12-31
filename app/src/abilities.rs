//! What it learned, one step at a time, each of which can be taken back. After a chat the ability files are compared with
//! how they were before it; what is new or changed is written down with the way back (`<mind>/learned.json`, the old
//! files in `<mind>/before/<n>`). An ability that cannot be read at all is taken back at once, and so is a new one when
//! the next chat fails. Nothing taken back is deleted: it waits in `<mind>/taken-back/<n>`.
//! (From Brainstem Frontier's lineage store: every generation keeps the one before it.)
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const MOST: usize = 50;
pub struct Abilities { root: PathBuf, dirs: Vec<PathBuf>, one: std::sync::Mutex<()> }
/// How a step begins that OpenRappter took by itself (grow.rs).
pub const MENDED: &str = "mended by itself";
pub type Look = BTreeMap<PathBuf, Vec<u8>>;

impl Abilities {
    /// `root`: the mind's folder. `dirs`: where abilities live (the shared shelf, the person's own home's).
    pub fn new(root: &Path, dirs: Vec<PathBuf>) -> Self { Self { root: root.into(), dirs, one: Default::default() } }
    pub fn dirs(&self) -> &[PathBuf] { &self.dirs }
    fn file(&self) -> PathBuf { self.root.join("learned.json") }
    fn read(&self) -> Vec<Value> { std::fs::read(self.file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
    fn write(&self, v: &[Value]) -> bool { crate::kept::write_private(&self.file(), serde_json::to_string_pretty(v).unwrap_or_default().as_bytes()).is_ok() }
    /// The steps that are in use, the oldest first: its number, the names, and when (did.rs).
    pub fn steps(&self) -> Vec<(u64, Vec<String>, f64)> {
        self.read().iter().filter(|v| v["state"] != "taken back").filter_map(|v| Some((v["n"].as_u64()?, v["files"].as_array()?.iter().filter_map(|f| f["name"].as_str().map(String::from)).collect(), v["at"].as_f64().unwrap_or(0.0)))).collect()
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, ()> { self.one.lock().unwrap_or_else(|e| e.into_inner()) }

    /// The ability files as they are now, also those on a shelf (a folder down).
    pub fn look(&self) -> Look {
        let of = |d: &Path| std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
        self.dirs.iter().flat_map(|d| { let top = of(d); let down: Vec<_> = top.iter().filter(|p| p.is_dir()).flat_map(|p| of(p)).collect(); top.into_iter().chain(down) })
            .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().ends_with("_agent.py")))
            .filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file()))
            .filter_map(|p| std::fs::read(&p).ok().map(|b| (p, b))).collect()
    }

    /// Write down what changed since `before`. Returns the names of what is new or changed; none when it could not be written down.
    pub fn learned(&self, before: &Look, why: &str) -> Vec<String> {
        let _one = self.lock();
        let now = self.look();
        let mut all = self.read();
        // Written down already by somebody else at work beside this chat (a mend, another chat): not twice.
        let known = |p: &Path, b: &[u8]| all.iter().rev().filter(|v| v["state"] != "taken back").flat_map(|v| v["files"].as_array().into_iter().flatten())
            .find(|f| f["file"].as_str().map(Path::new) == Some(p)).is_some_and(|f| f["is"] == crate::premium::sha256_hex(b).as_str());
        let changed: Vec<(&PathBuf, Option<&Vec<u8>>)> = now.iter()
            .filter(|(p, _)| self.dirs.iter().any(|d| p.parent() == Some(d)))   // in use, not on a shelf
            .filter(|(p, b)| before.get(*p) != Some(b))
            .filter(|(p, b)| !before.iter().any(|(q, c)| q != *p && q.file_name() == p.file_name() && c == *b))   // only brought down from its shelf
            .filter(|(p, b)| !known(p, b))
            .map(|(p, _)| (p, before.get(p))).collect();
        if changed.is_empty() { return vec![]; }
        let n = all.iter().filter_map(|v| v["n"].as_u64()).max().unwrap_or(0) + 1;
        let keep = self.root.join("before").join(n.to_string());
        let mut files = vec![];
        for (i, (p, old)) in changed.iter().enumerate() {
            let at = old.map(|b| { let f = keep.join(format!("{i}.py")); let _ = std::fs::create_dir_all(&keep); let _ = std::fs::write(&f, b); f });
            files.push(json!({"file": p, "before": at, "name": crate::shelves::agent_name(p), "is": now.get(*p).map(|b| crate::premium::sha256_hex(b))}));
        }
        let names = files.iter().filter_map(|f| f["name"].as_str().map(String::from)).collect();
        all.push(json!({"n": n, "at": crate::jobs::now(), "why": why.chars().take(160).collect::<String>(), "files": files, "state": "new"}));
        while all.len() > MOST { let gone = all.remove(0); if let Some(n) = gone["n"].as_u64() { let _ = std::fs::remove_dir_all(self.root.join("before").join(n.to_string())); } }
        if self.write(&all) { names } else { vec![] }
    }

    /// Whether the newest step has not been through a good chat yet.
    pub fn unproven(&self) -> bool { self.read().iter().rev().find(|v| v["state"] != "taken back").is_some_and(|v| v["state"] == "new") }
    /// A chat went well with everything there is. What it mended by itself has only shown something when it was used:
    /// it works when its own call went well, and it is taken back when that broke. Returns the names of what was.
    pub fn proven(&self, calls: &Value) -> Vec<String> {
        let broke = {
            let _one = self.lock();
            let mut all = self.read();
            let (mut any, mut broke) = (false, false);
            let newest = all.iter().rev().find(|v| v["state"] != "taken back").and_then(|v| v["n"].as_u64());
            for v in all.iter_mut().filter(|v| v["state"] == "new") {
                if v["why"].as_str().is_some_and(|w| w.starts_with(MENDED)) {
                    let used: Vec<&Value> = calls.as_array().into_iter().flatten().filter(|c| v["files"].as_array().into_iter().flatten().any(|f| f["file"] == c["file"])).collect();
                    if used.is_empty() { continue; }
                    if used.iter().any(|c| c["error"].is_string()) { broke |= v["n"].as_u64() == newest; continue; }
                }
                v["state"] = "works".into(); any = true;
            }
            if any { self.write(&all); }
            broke
        };
        if broke { self.take_back("it broke again after it was mended") } else { vec![] }
    }

    /// Take the newest step back. Returns the names of what is gone or as it was before.
    pub fn take_back(&self, why: &str) -> Vec<String> {
        let _one = self.lock();
        let mut all = self.read();
        let Some(step) = all.iter_mut().rev().find(|v| v["state"] != "taken back") else { return vec![] };
        let aside = self.root.join("taken-back").join(step["n"].to_string());
        let _ = std::fs::create_dir_all(&aside);
        let mut names = vec![];
        for f in step["files"].as_array().into_iter().flatten() {
            let Some(p) = f["file"].as_str().map(PathBuf::from) else { continue };
            // Since put on a shelf, or gone: nothing to do for this one.
            if !p.is_file() { continue; }
            let to = aside.join(p.file_name().unwrap_or_default());
            if std::fs::rename(&p, &to).is_err() { continue; }
            if let Some(b) = f["before"].as_str() { if std::fs::copy(b, &p).is_err() { let _ = std::fs::rename(&to, &p); continue; } }
            names.push(f["name"].as_str().unwrap_or("").to_string());
        }
        (step["state"], step["because"]) = ("taken back".into(), why.into());
        self.write(&all);
        names
    }

    /// Whether it learned this ability by itself (and still has it).
    pub fn by_itself(&self, file: &str) -> bool {
        self.read().iter().filter(|v| v["state"] != "taken back").flat_map(|v| v["files"].as_array().cloned().unwrap_or_default())
            .any(|f| f["file"].as_str().is_some_and(|p| Path::new(p).file_name().is_some_and(|n| n == file)))
    }
    /// The person takes one ability away: it is kept aside, not deleted. Returns the word to put it back with.
    pub fn put_away(&self, p: &Path) -> Result<String, String> {
        let _one = self.lock();
        let name = p.file_name().ok_or("That is no card.")?;
        let when = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0).to_string();
        let aside = self.root.join("taken-back").join(format!("by-hand-{when}"));
        std::fs::create_dir_all(&aside).and_then(|_| std::fs::write(aside.join("from.txt"), p.display().to_string())).and_then(|_| std::fs::rename(p, aside.join(name))).map_err(|e| format!("I couldn't put it away: {e}."))?;
        Ok(when)
    }
    /// Back to where it was, unless something else is there by now.
    pub fn put_back(&self, when: &str) -> Result<PathBuf, String> {
        let _one = self.lock();
        let gone = "That card is not here any more.";
        if when.is_empty() || !when.bytes().all(|b| b.is_ascii_digit()) { return Err(gone.into()); }
        let aside = self.root.join("taken-back").join(format!("by-hand-{when}"));
        let to = PathBuf::from(std::fs::read_to_string(aside.join("from.txt")).map_err(|_| gone)?);
        if to.exists() { return Err("Another card of that name is there now.".into()); }
        if let Some(d) = to.parent() { let _ = std::fs::create_dir_all(d); }
        std::fs::rename(aside.join(to.file_name().ok_or(gone)?), &to).map_err(|_| gone)?;
        Ok(to)
    }

    /// The newest step's files that no Python can read as an ability: a slip that would only be found much later.
    pub fn unreadable(&self, python: &Path) -> bool {
        let all = self.read();
        let Some(step) = all.iter().rev().find(|v| v["state"] == "new") else { return false };
        let files: Vec<&str> = step["files"].as_array().into_iter().flatten().filter_map(|f| f["file"].as_str()).filter(|f| Path::new(f).is_file()).collect();
        if files.is_empty() { return false; }
        std::process::Command::new(python).args(["-I", "-c", "import ast,sys\nfor f in sys.argv[1:]: ast.parse(open(f,encoding='utf-8').read())"]).args(files)
            .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok_and(|s| !s.success())
    }
}
