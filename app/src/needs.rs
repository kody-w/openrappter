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
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "words_only")]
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
    /// An HTML page the card shows in place of `ctx` (the buttons stay the card's own). Text cards look as before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    /// 1 on the gateway's cards (docs/needs.md in the main repository). Its rules are its own: see `is_gateway`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v: Option<u32>,
    /// When the gateway stops waiting, in seconds since 1970.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires: Option<f64>,
}

/// The gateway's `action` may be any value. Only words mean something here; the answer copies the rest from the file.
fn words_only<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(match Option::<serde_json::Value>::deserialize(d)? { Some(serde_json::Value::String(t)) => Some(t), _ => None })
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
        Self { id: id.into(), title: title.into(), ctx: None, opts, source: None, created: None, steer: None, page: None, v: None, expires: None }
    }
    pub fn source(mut self, s: &str) -> Self { self.source = Some(s.into()); self }
    pub fn steer(mut self, action: &str) -> Self { self.steer = Some(action.into()); self }
    pub fn created(mut self, t: f64) -> Self { self.created = Some(t); self }
    pub fn is_optional_permission(&self) -> bool {
        self.source.as_deref() == Some("openrappter") && (self.id == "permission-texts" || self.id.starts_with("creature:permission-"))
    }
    /// A card of the gateway: an approval somebody's program waits for. Only the person's own press answers it. It is
    /// never answered by default, never moved or taken for a mere note, and it is over when the gateway says so.
    pub fn is_gateway(&self) -> bool { self.v == Some(1) }
    fn is_door(&self) -> bool { self.source.as_deref() == Some("doors") }
    /// A suggestion nobody is waiting on (a follow-up, a sense, a habit, the morning check-in). It never pops open or speaks
    /// by itself, it goes stale after an hour, and "Later" puts it away for good.
    pub fn is_quiet(&self) -> bool { QUIET_SOURCES.contains(&self.source.as_deref().unwrap_or("")) }
    /// A decision for the person (ui-contract Decide mode): it waits for their click, is never answered by default, and
    /// never goes stale; only the person's press (or "Later") moves it.
    /// The keeper's questions (keeper.rs) are decisions too: only the person, or an AI answering for them, settles one.
    pub fn is_decision(&self) -> bool { matches!(self.source.as_deref(), Some("decide") | Some(crate::keeper::CARD_SOURCE)) }
    /// Something they asked to be reminded of (clock.rs): it stays until they have seen it, however long they are away.
    pub fn reminds(&self) -> bool { [crate::clock::TIMER, crate::clock::REMINDS].contains(&self.source.as_deref().unwrap_or("")) }
    /// Whose turn it is, lowest first. Only one card shows at a time, so an old one must not hide one that runs out:
    /// ten notices and a request from two days ago once stood before three questions that had an hour.
    fn turn(&self) -> u8 {
        if self.is_quiet() { return 4; }
        // Soon over: an approval, a sign-in code, a pairing code. One with a day left can stand in line like the others.
        if self.is_gateway() && self.expires.is_some_and(|e| e - self.created.unwrap_or(0.0) <= SOON) { return 0; }
        if self.is_gateway() && self.expires.is_none() && self.opts.len() == 1 { return 3; } // News: nothing waits for its "Got it".
        if self.is_door() { 1 } else { 2 }
    }
    /// Shows only when the person opens the box (quiet suggestions and decisions).
    /// One of the app's own cards with nothing to decide: all it can be is read.
    pub fn only_tells(&self) -> bool {
        self.source.as_deref() == Some("openrappter") && self.id.starts_with("creature:")
            && !self.opts.is_empty() && self.opts.iter().all(|o| o.action.as_deref() == Some("creature:dismiss"))
    }
    pub fn waits_for_click(&self) -> bool { self.is_quiet() || self.is_decision() }
    pub fn is_stale(&self, now: f64) -> bool { self.is_quiet() && now - self.created.unwrap_or(0.0) > QUIET_LIFE }
    /// A choice of the app's own that does something when it is pressed (give the skills, try again). Silence presses nothing,
    /// so it waits: written down as answered, it would say that something was done that nobody did.
    fn needs_a_press(&self) -> bool { self.opts.len() > 1 && self.default_option().is_some_and(|o| o.action.is_some()) }
    fn default_option(&self) -> Option<&NeedOption> {
        self.opts.iter().find(|o| o.rec == Some(true)).or(if self.opts.len() == 1 { self.opts.first() } else { None })
    }
}

/// Where suggestions come from, and how long one lasts (seconds).
pub const QUIET_SOURCES: [&str; 4] = ["follow-up", "sense", "checkin", "habit"];
pub const QUIET_LIFE: f64 = 3600.0;
/// A gateway's card that lives no longer than this (seconds) goes before the others.
const SOON: f64 = 7200.0;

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
    /// Each card read once per version: keyed by name, re-read when its modified time or size changes.
    read: HashMap<String, ((Option<SystemTime>, u64), Option<Need>)>,
    /// How many times the whole folder was read (a look that found nothing changed does not count).
    pub scans: u64,
    /// On Windows, the folder's modified time is not a safe sign of change (a virus scanner or the indexer can move
    /// it without any card changing), so the system's own change notice for the folder is used instead.
    #[cfg(windows)]
    watch: Option<win_watch::Watch>,
}

#[cfg(windows)]
mod win_watch {
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    const FILE_NAME: u32 = 0x1; const SIZE: u32 = 0x8; const LAST_WRITE: u32 = 0x10;
    const WAIT_TIMEOUT: u32 = 0x102; const INVALID: isize = -1;
    #[link(name = "kernel32")]
    extern "system" {
        fn FindFirstChangeNotificationW(path: *const u16, subtree: i32, filter: u32) -> isize;
        fn FindNextChangeNotification(h: isize) -> i32;
        fn FindCloseChangeNotification(h: isize) -> i32;
        fn WaitForSingleObject(h: isize, ms: u32) -> u32;
    }
    /// A change notice on one folder: files added, renamed, removed, resized or rewritten (not just looked at).
    pub struct Watch(isize);
    // The handle is only used through these calls, which are safe from any one thread at a time.
    unsafe impl Send for Watch {}
    impl Watch {
        pub fn new(dir: &Path) -> Option<Self> {
            let w: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
            let h = unsafe { FindFirstChangeNotificationW(w.as_ptr(), 0, FILE_NAME | SIZE | LAST_WRITE) };
            if h == INVALID || h == 0 { None } else { Some(Self(h)) }
        }
        /// Did anything change since the last call? Re-arms the notice when it did. Unsure counts as changed.
        pub fn changed(&self) -> bool {
            match unsafe { WaitForSingleObject(self.0, 0) } {
                WAIT_TIMEOUT => false,
                0 => { unsafe { FindNextChangeNotification(self.0) }; true }
                _ => true,
            }
        }
    }
    impl Drop for Watch { fn drop(&mut self) { unsafe { FindCloseChangeNotification(self.0) }; } }
}

impl NeedsQueue {
    /// `dir` = None means the person's own box, `~/.openrappter/needs`.
    pub fn new(dir: Option<PathBuf>) -> Self {
        let dir = dir.unwrap_or_else(|| home().join(".openrappter").join("needs"));
        let _ = fs::create_dir_all(&dir);
        let snoozed = fs::read(dir.join(".deferred-permissions.json")).ok()
            .and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()).map(|v| v.into_iter().collect()).unwrap_or_default();
        let mut q = Self { dir, needs: vec![], stream: vec![], snoozed, first_seen: HashMap::new(), seen_stamp: None, looked: None, read: HashMap::new(), scans: 0,
            #[cfg(windows)] watch: None };
        q.reload();
        q
    }

    pub fn top(&self) -> Option<&Need> { self.needs.first() }

    /// Look at the folder now, even if it looked unchanged a moment ago.
    pub fn reload_now(&mut self) { self.seen_stamp = None; self.reload(); }

    pub fn reload(&mut self) {
        let fresh = self.looked.map(|t| t.elapsed() < Duration::from_secs(30)).unwrap_or(false);
        #[cfg(not(windows))]
        {
            let stamp = fs::metadata(&self.dir).and_then(|m| m.modified()).ok();
            if stamp.is_some() && stamp == self.seen_stamp && fresh { return; }
            self.seen_stamp = stamp;
        }
        #[cfg(windows)]
        {
            // Armed before the folder is read, so a change made during the read shows on the next look.
            if self.watch.is_none() { self.watch = win_watch::Watch::new(&self.dir); }
            let changed = self.watch.as_ref().map(|w| w.changed()).unwrap_or(true);
            if !changed && self.seen_stamp.is_some() && fresh { return; }
            self.seen_stamp = Some(SystemTime::now());
        }
        self.looked = Some(std::time::Instant::now());
        self.scans += 1;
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
            if answered.contains(&stem) && !self.only_note(&stem) {
                if older(f, 600) { shelve(f); shelve(&self.dir.join(format!("{stem}.answer.json"))); }
                continue;
            }
            let ver = fs::metadata(f).map(|m| (m.modified().ok(), m.len())).unwrap_or((None, 0));
            let parse = || fs::read(f).ok().and_then(|b| serde_json::from_slice::<Need>(&b).ok());
            let slot = self.read.entry(name(f)).or_insert_with(|| (ver, parse()));
            if slot.0 != ver { *slot = (ver, parse()); }
            let n: Need = match &slot.1 {
                // No page on a gateway card: a page has a script, and a script must not press for the person.
                Some(n) if n.is_gateway() => Need { page: None, ..n.clone() },
                Some(n) => n.clone(),
                // Unreadable: maybe still being written. Left alone over a minute, it moves to needs/broken.
                None => {
                    if older(f, 60) {
                        let broken = self.dir.join("broken");
                        let _ = fs::create_dir_all(&broken);
                        if let Some(n) = f.file_name() { let to = broken.join(n); let _ = fs::remove_file(&to); let _ = fs::rename(f, to); }
                    }
                    continue;
                }
            };
            // The one door (glance.rs): a card's page shows only once it passed the glance check.
            if let Some(page) = &n.page {
                if let Some(home) = self.dir.parent() {
                    if crate::glance::soon(home, page, &format!("card {}", n.id)) != crate::glance::Verdict::Pass { continue; }
                }
            }
            if answered.contains(&n.id) && !n.is_gateway() {
                if older(f, 600) { shelve(f); shelve(&self.dir.join(format!("{}.answer.json", n.id))); }
                continue;
            }
            if n.is_gateway() && n.expires.map(|e| e <= now()).unwrap_or(false) { continue; }
            if !n.is_gateway() && !n.is_door() && !n.is_optional_permission() && !n.is_decision() && !n.reminds() && older(f, 2 * 86400) { shelve(f); continue; }
            if self.snoozed.contains(&n.id) || n.is_stale(now()) { continue; }
            found.push(n);
        }
        let here: HashSet<String> = files.iter().map(name).collect();
        self.read.retain(|k, _| here.contains(k));
        // Only when the person is needed does a card pop: a note settles at once and joins the quiet stream.
        let (fyi, mut found): (Vec<Need>, Vec<Need>) = found.into_iter().partition(|n| !n.is_gateway() && !n.is_door() && n.opts.len() == 1 && n.opts[0].action.is_none());
        if !fyi.is_empty() {
            for n in &fyi { self.auto_answer(n); }
            let ids: HashSet<&String> = fyi.iter().map(|n| &n.id).collect();
            let mut s: Vec<Need> = fyi.iter().cloned().chain(self.stream.iter().filter(|n| !ids.contains(&n.id)).cloned()).collect();
            s.sort_by(|a, b| b.created.unwrap_or(0.0).total_cmp(&a.created.unwrap_or(0.0)));
            s.truncate(15);
            self.stream = s;
        }
        // Object, don't confirm: a card left alone takes its recommended option by itself (a note after 30 seconds,
        // another AI's question after 10 minutes). Door requests and what needs a press are never touched here. One "finished" note per session stays.
        let t = now();
        for n in &found {
            self.first_seen.entry(n.id.clone()).or_insert_with(|| { let c = n.created.unwrap_or(t); if c > t - 86400.0 { c } else { t } });
        }
        let mut newest: HashMap<String, Need> = HashMap::new();
        let mut kept: Vec<Need> = vec![];
        for n in found.drain(..) {
            if !n.is_gateway() && n.source.as_deref() == Some("claude-code") {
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
            // A suggestion is never answered for the person: it goes stale instead.
            let pick = if n.is_gateway() || n.is_door() || n.is_optional_permission() || n.waits_for_click() || n.reminds() || n.needs_a_press() { None } else { n.default_option().cloned() };
            if let Some(opt) = pick {
                let c = self.first_seen.get(&n.id).copied().unwrap_or(t);
                let wait = if n.opts.len() == 1 { 30.0 } else { 600.0 };
                if t - c > wait { self.write(&n, &opt, Some("default")); continue; }
            }
            open.push(n);
        }
        // Who waits comes first (see `turn`); of those that are soon over the one with the least time, else oldest first.
        let over = |n: &Need| if n.turn() == 0 { n.expires.unwrap_or(0.0) } else { 0.0 };
        open.sort_by(|a, b| a.turn().cmp(&b.turn()).then(over(a).total_cmp(&over(b))).then(a.created.unwrap_or(0.0).total_cmp(&b.created.unwrap_or(0.0))));
        self.needs = open;
    }

    /// The person's own press.
    pub fn answer(&mut self, need: &Need, opt: &NeedOption) { self.seen_stamp = None; self.write(need, opt, None); self.reload(); }

    pub fn later(&mut self, need: &Need) {
        // A suggestion: gone for good, so a restart does not bring it back.
        if need.is_quiet() { self.answer(need, &NeedOption::new("Later")); return; }
        self.seen_stamp = None; self.snoozed.insert(need.id.clone());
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

    /// Beside a gateway card: a file that is no answer (no numbered choice). It closes nothing.
    fn only_note(&self, id: &str) -> bool {
        let read = |n: String| fs::read(self.dir.join(n)).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
        let Some(a) = read(format!("{id}.answer.json")) else { return false };
        if a["v"] == 1 && a["choice"].is_u64() { return false; }
        read(format!("{id}.json")).map(|c| c["v"] == 1).unwrap_or(false)
    }

    /// The person's press on a gateway card, in the form the gateway reads: the number of the option, published whole
    /// and only if nobody answered before. False when it could not be (typed words, answered or gone meanwhile).
    fn write_choice(&self, need: &Need, opt: &NeedOption) -> bool {
        let Some(i) = need.opts.iter().position(|o| o == opt) else { return false };
        let Some(card) = fs::read(self.dir.join(format!("{}.json", need.id))).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) else { return false };
        // What was pressed must be what the file still asks.
        if card["v"] != 1 || card["title"] != need.title.as_str() || card["opts"][i]["label"] != opt.label.as_str()
            || card["expires"].as_f64().map(|e| e <= now()).unwrap_or(false) { return false; }
        let mut a = serde_json::json!({"v": 1, "id": need.id, "choice": i + 1, "label": opt.label, "by": "app", "answered": now()});
        if let Some(x) = card["opts"][i].get("action") { a["action"] = x.clone(); }
        let path = self.dir.join(format!("{}.answer.json", need.id));
        if self.only_note(&need.id) {
            let _ = fs::rename(&path, self.dir.join(format!("{}.note-{}.txt", need.id, now() as u64)));
        }
        let tmp = self.dir.join(format!("{}.answer.{}.tmp", need.id, std::process::id()));
        let done = fs::write(&tmp, a.to_string()).and_then(|_| private(&tmp)).and_then(|_| fs::hard_link(&tmp, &path)).is_ok();
        let _ = fs::remove_file(&tmp);
        done
    }

    fn write(&self, need: &Need, opt: &NeedOption, by: Option<&str>) {
        if need.is_gateway() { if by.is_none() { self.write_choice(need, opt); } return; }
        let a = NeedAnswer { id: need.id.clone(), label: opt.label.clone(), action: opt.action.clone(), answered: now(), by: by.map(str::to_string) };
        if let Ok(b) = serde_json::to_vec(&a) { let _ = write_atomic(&self.dir.join(format!("{}.answer.json", need.id)), &b); }
    }
}

#[cfg(unix)]
fn private(p: &Path) -> std::io::Result<()> { use std::os::unix::fs::PermissionsExt; fs::set_permissions(p, fs::Permissions::from_mode(0o600)) }
#[cfg(not(unix))]
fn private(_: &Path) -> std::io::Result<()> { Ok(()) }

/// What a card says under its title, on this screen only. The gateway's "Done" card can go to a phone or another computer, so it does not carry what came
/// of it: that waits in a file here (typescript/src/gateway/later.ts, `noteOnce`).
pub fn told_here(home: &Path, n: &Need) -> Option<String> {
    let kept = || {
        let id = n.id.strip_prefix("done-").filter(|i| n.source.as_deref() == Some("done") && i.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))?;
        fs::read_to_string(home.join("done").join(format!("{id}.txt"))).ok().map(|t| t.trim().to_string())
    };
    kept().or_else(|| n.ctx.clone()).filter(|t| !t.is_empty())
}

/// The person's home folder on any desktop.
pub fn home() -> PathBuf {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}

#[cfg(test)]
mod page_tests {
    use super::*;
    #[test]
    fn what_came_of_it_is_shown_here_and_is_not_on_the_card() {
        let h = std::env::temp_dir().join(format!("told-here-{}", std::process::id())); fs::create_dir_all(h.join("done")).unwrap();
        fs::write(h.join("done/abc.txt"), "3 rappters are ready.\n").unwrap(); fs::write(h.join("other.txt"), "x").unwrap();
        let card = |id: &str, from: &str| { let mut n = Need::new(id, "Done: Make these rappters", vec![NeedOption::new("Got it")]).source(from); n.ctx = Some("as it was".into()); n };
        assert_eq!(told_here(&h, &card("done-abc", "done")).as_deref(), Some("3 rappters are ready."));
        for (id, from) in [("done-abc", "twin"), ("done-none", "done"), ("done-../other", "done"), ("abc", "done")] { assert_eq!(told_here(&h, &card(id, from)).as_deref(), Some("as it was"), "{id}"); }
        fs::remove_dir_all(&h).unwrap();
    }

    #[test]
    fn a_card_carries_its_page_and_old_cards_still_read() {
        let with: Need = serde_json::from_str(r#"{"id":"p","title":"T","ctx":"plain","opts":[{"label":"Ok"}],"page":"<h1>Hi</h1>"}"#).unwrap();
        assert_eq!(with.page.as_deref(), Some("<h1>Hi</h1>"));
        assert!(serde_json::to_string(&with).unwrap().contains("\"page\""));
        let old: Need = serde_json::from_str(r#"{"id":"o","title":"T","ctx":"plain","opts":[{"label":"Ok"}]}"#).unwrap();
        assert!(old.page.is_none());
        assert!(!serde_json::to_string(&old).unwrap().contains("\"page\""));
    }

    #[test]
    fn a_decision_waits_for_the_person_and_never_goes_stale() {
        let d: Need = serde_json::from_str(r#"{"id":"decide-x","title":"Q?","opts":[{"label":"Approve"}],"source":"decide","created":1}"#).unwrap();
        assert!(d.is_decision() && d.waits_for_click());
        assert!(!d.is_quiet(), "a quiet card goes stale and Later drops it for good; a decision does neither");
        assert!(!d.is_stale(1e12));
    }
}
