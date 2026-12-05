//! The needs box: things that need the person. A need is open while `<id>.json` exists and `<id>.answer.json` does not.
//! Same files and same rules as the Mac app's Needs.swift, so both read and write one folder the same way.
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct NeedOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rec: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

impl NeedOption {
    pub fn new(label: &str) -> Self { Self { label: label.into(), rec: None, action: None } }
    pub fn rec(mut self) -> Self { self.rec = Some(true); self }
    pub fn action(mut self, a: &str) -> Self { self.action = Some(a.into()); self }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Need {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ctx: Option<String>,
    pub opts: Vec<NeedOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// Seconds since 1970. Some writers put it in quotes; that is read too (the Mac app drops those cards).
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "number_or_text")]
    pub created: Option<f64>,
    /// When set, the card also takes a typed line to steer it; the typed words come back as an answer whose label
    /// is the words and whose action is this value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steer: Option<String>,
}

fn number_or_text<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(match Option::<serde_json::Value>::deserialize(d)? {
        Some(serde_json::Value::Number(n)) => n.as_f64(),
        Some(serde_json::Value::String(t)) => t.trim().parse().ok(),
        _ => None,
    })
}

impl Need {
    pub fn new(id: &str, title: &str, opts: Vec<NeedOption>) -> Self {
        Self { id: id.into(), title: title.into(), ctx: None, opts, source: None, created: None, steer: None }
    }
    pub fn source(mut self, s: &str) -> Self { self.source = Some(s.into()); self }
    pub fn steer(mut self, action: &str) -> Self { self.steer = Some(action.into()); self }
    pub fn created(mut self, t: f64) -> Self { self.created = Some(t); self }
    pub fn is_optional_permission(&self) -> bool {
        self.source.as_deref() == Some("openrappter") && (self.id == "permission-texts" || self.id.starts_with("creature:permission-"))
    }
    fn is_door(&self) -> bool { self.source.as_deref() == Some("doors") }
    fn default_option(&self) -> Option<&NeedOption> {
        self.opts.iter().find(|o| o.rec == Some(true)).or(if self.opts.len() == 1 { self.opts.first() } else { None })
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct NeedAnswer {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    pub answered: f64,
    /// Who answered, when a writer says so (the Mac app leaves it out for the person's own press).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
}

fn now() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) }

/// Write whole or not at all: a reader never sees half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)
}

pub struct NeedsQueue {
    pub dir: PathBuf,
    /// Cards that need the person, door requests first, then oldest first.
    pub needs: Vec<Need>,
    /// Notes with nothing to decide: they never pop a card; newest first, 15 at most.
    pub stream: Vec<Need>,
    snoozed: HashSet<String>,
    first_seen: HashMap<String, f64>,
    /// The box can hold thousands of old files. A reload looks again only when the folder changed (or every 30 s,
    /// for cards that wait on the clock), and a card file is read once, not on every look.
    seen_stamp: Option<SystemTime>,
    looked: Option<std::time::Instant>,
    read: HashMap<String, Option<Need>>,
}

impl NeedsQueue {
    /// `dir` = None means the person's own box, `~/.openrappter/needs`.
    pub fn new(dir: Option<PathBuf>) -> Self {
        let dir = dir.unwrap_or_else(|| home().join(".openrappter").join("needs"));
        let _ = fs::create_dir_all(&dir);
        let snoozed = fs::read(dir.join(".deferred-permissions.json")).ok()
            .and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()).map(|v| v.into_iter().collect()).unwrap_or_default();
        let mut q = Self { dir, needs: vec![], stream: vec![], snoozed, first_seen: HashMap::new(), seen_stamp: None, looked: None, read: HashMap::new() };
        q.reload();
        q
    }

    pub fn top(&self) -> Option<&Need> { self.needs.first() }

    pub fn reload(&mut self) {
        let stamp = fs::metadata(&self.dir).and_then(|m| m.modified()).ok();
        let fresh = self.looked.map(|t| t.elapsed() < Duration::from_secs(30)).unwrap_or(false);
        if stamp.is_some() && stamp == self.seen_stamp && fresh { return; }
        self.seen_stamp = stamp; self.looked = Some(std::time::Instant::now());
        let files: Vec<PathBuf> = fs::read_dir(&self.dir).map(|r| r.filter_map(|e| e.ok().map(|e| e.path())).collect()).unwrap_or_default();
        let name = |p: &PathBuf| p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let answered: HashSet<String> = files.iter().map(name).filter(|n| n.ends_with(".answer.json")).map(|n| n.trim_end_matches(".answer.json").to_string()).collect();
        // Keep the folder small: answered cards and old notices move to needs/archive (never deleted).
        let archive = self.dir.join("archive");
        let shelve = |f: &Path| {
            let _ = fs::create_dir_all(&archive);
            if let Some(n) = f.file_name() { let to = archive.join(n); let _ = fs::remove_file(&to); let _ = fs::rename(f, to); }
        };
        let older = |f: &Path, secs: u64| fs::metadata(f).and_then(|m| m.modified()).ok()
            .and_then(|t| SystemTime::now().duration_since(t).ok()).map(|d| d > Duration::from_secs(secs)).unwrap_or(false);
        let mut found: Vec<Need> = vec![];
        for f in files.iter().filter(|f| { let n = name(f); n.ends_with(".json") && !n.ends_with(".answer.json") && !n.starts_with('.') }) {
            // A card whose answer sits beside it (named the same way) is closed: no need to open it at all.
            let stem = name(f).trim_end_matches(".json").to_string();
            if answered.contains(&stem) {
                if older(f, 600) { shelve(f); shelve(&self.dir.join(format!("{stem}.answer.json"))); }
                continue;
            }
            let n: Need = match self.read.entry(name(f)).or_insert_with(|| fs::read(f).ok().and_then(|b| serde_json::from_slice(&b).ok())) { Some(n) => n.clone(), None => continue };
            if answered.contains(&n.id) {
                if older(f, 600) { shelve(f); shelve(&self.dir.join(format!("{}.answer.json", n.id))); }
                continue;
            }
            if !n.is_door() && !n.is_optional_permission() && older(f, 2 * 86400) { shelve(f); continue; }
            if self.snoozed.contains(&n.id) { continue; }
            found.push(n);
        }
        let here: HashSet<String> = files.iter().map(name).collect();
        self.read.retain(|k, _| here.contains(k));
        // Only when the person is needed does a card pop: a note settles at once and joins the quiet stream.
        let (fyi, mut found): (Vec<Need>, Vec<Need>) = found.into_iter().partition(|n| !n.is_door() && n.opts.len() == 1 && n.opts[0].action.is_none());
        if !fyi.is_empty() {
            for n in &fyi { self.auto_answer(n); }
            let ids: HashSet<&String> = fyi.iter().map(|n| &n.id).collect();
            let mut s: Vec<Need> = fyi.iter().cloned().chain(self.stream.iter().filter(|n| !ids.contains(&n.id)).cloned()).collect();
            s.sort_by(|a, b| b.created.unwrap_or(0.0).total_cmp(&a.created.unwrap_or(0.0)));
            s.truncate(15);
            self.stream = s;
        }
        // Object, don't confirm: a card left alone takes its recommended option by itself (a note after 30 seconds,
        // a real choice after 10 minutes). Door requests are never touched here. One "finished" note per session stays.
        let t = now();
        for n in &found {
            self.first_seen.entry(n.id.clone()).or_insert_with(|| { let c = n.created.unwrap_or(t); if c > t - 86400.0 { c } else { t } });
        }
        let mut newest: HashMap<String, Need> = HashMap::new();
        let mut kept: Vec<Need> = vec![];
        for n in found.drain(..) {
            if n.source.as_deref() == Some("claude-code") {
                if let Some(sess) = n.id.split('-').nth(1).map(str::to_string) {
                    if let Some(cur) = newest.get(&sess) {
                        if cur.created.unwrap_or(0.0) >= n.created.unwrap_or(0.0) { self.auto_answer(&n); continue; }
                        let old = cur.clone(); self.auto_answer(&old); kept.retain(|k| k.id != old.id);
                    }
                    newest.insert(sess, n.clone());
                }
            }
            kept.push(n);
        }
        let mut open: Vec<Need> = vec![];
        for n in kept {
            let pick = if n.is_door() || n.is_optional_permission() { None } else { n.default_option().cloned() };
            if let Some(opt) = pick {
                let c = self.first_seen.get(&n.id).copied().unwrap_or(t);
                let wait = if n.opts.len() == 1 { 30.0 } else { 600.0 };
                if t - c > wait { self.write(&n, &opt, Some("default")); continue; }
            }
            open.push(n);
        }
        // A door request has a caller waiting: it goes before older notices, then oldest first.
        open.sort_by(|a, b| b.is_door().cmp(&a.is_door()).then(a.created.unwrap_or(0.0).total_cmp(&b.created.unwrap_or(0.0))));
        self.needs = open;
    }

    /// The person's own press.
    pub fn answer(&mut self, need: &Need, opt: &NeedOption) { self.seen_stamp = None; self.write(need, opt, None); self.reload(); }

    pub fn later(&mut self, need: &Need) {
self.seen_stamp = None;         self.snoozed.insert(need.id.clone());
        if need.is_optional_permission() {
            let mut saved: Vec<&String> = self.snoozed.iter().filter(|s| *s == "permission-texts" || s.starts_with("creature:permission-")).collect();
            saved.sort();
            if let Ok(b) = serde_json::to_vec(&saved) { let _ = write_atomic(&self.dir.join(".deferred-permissions.json"), &b); }
        }
        self.reload();
    }

    /// Drop a need into the box (the app itself, a tool, a test).
    pub fn add(&mut self, need: &Need) -> PathBuf {
self.seen_stamp = None;         let p = self.dir.join(format!("{}.json", need.id));
        if let Ok(b) = serde_json::to_vec(need) { let _ = write_atomic(&p, &b); }
        self.reload();
        p
    }

    fn auto_answer(&self, n: &Need) {
        if let Some(o) = n.opts.iter().find(|o| o.rec == Some(true)).or(n.opts.first()) { self.write(n, o, Some("default")); }
    }

    fn write(&self, need: &Need, opt: &NeedOption, by: Option<&str>) {
        let a = NeedAnswer { id: need.id.clone(), label: opt.label.clone(), action: opt.action.clone(), answered: now(), by: by.map(str::to_string) };
        if let Ok(b) = serde_json::to_vec(&a) { let _ = write_atomic(&self.dir.join(format!("{}.answer.json", need.id)), &b); }
    }
}

/// The person's home folder on any desktop.
pub fn home() -> PathBuf {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}
