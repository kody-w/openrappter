//! doors/1: the one way any script, agent or job on this device reaches what the device guards.
//! A door is an action behind an approval: the first call from a new caller asks the person with a card.
//! Same files as the Mac app's Doors.swift: doors-allow.json, decisions.jsonl, objections.jsonl, and cards in needs/.
use crate::needs::{home, Need, NeedAnswer, NeedOption};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const VERSION: &str = "doors/1";
/// Doors that never touch private data and never ask.
pub const OPEN: [&str; 6] = ["doors.hello", "doors.log", "doors.trust", "doors.report", "twin.object", "stream.post"];

fn now() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) }

/// A short code nobody else is using right now.
fn code(n: usize) -> String {
    static C: AtomicU64 = AtomicU64::new(0);
    let t = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    let x = (t ^ (std::process::id() as u64).rotate_left(32)).wrapping_mul(0x9E3779B97F4A7C15) ^ C.fetch_add(1, Ordering::Relaxed).wrapping_mul(0xD1B54A32D192ED03);
    format!("{:016X}", x)[..n].to_string()
}

fn write_private(path: &Path, bytes: &[u8]) {
    if let Some(d) = path.parent() { let _ = fs::create_dir_all(d); }
    let tmp = path.with_extension(format!("tmp-{}", code(6)));
    if fs::write(&tmp, bytes).is_ok() {
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)); }
        let _ = fs::rename(&tmp, path);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DoorDecision { Once, Always, No }
impl DoorDecision { pub fn word(self) -> &'static str { match self { Self::Once => "once", Self::Always => "always", Self::No => "no" } } }

/// "Always" answers, kept as {"allow": {"<caller>": ["door", ...]}}.
pub struct DoorAllowList { pub path: PathBuf }
/// One lock for the whole program, not one for each list: whoever opens the same file again must wait too.
static ALLOW: Mutex<()> = Mutex::new(());
fn alone() -> std::sync::MutexGuard<'static, ()> { ALLOW.lock().unwrap_or_else(|e| e.into_inner()) }
impl DoorAllowList {
    pub fn new(path: PathBuf) -> Self { Self { path } }
    fn read(&self) -> BTreeMap<String, Vec<String>> {
        fs::read(&self.path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| serde_json::from_value(v.get("allow").cloned().unwrap_or(Value::Null)).ok()).unwrap_or_default()
    }
    fn save(&self, allow: &BTreeMap<String, Vec<String>>) {
        if let Ok(b) = serde_json::to_vec_pretty(&json!({"allow": allow, "version": VERSION})) { write_private(&self.path, &b); }
    }
    pub fn allows(&self, caller: &str, door: &str) -> bool {
        let _g = alone();
        self.read().get(caller).map(|l| l.iter().any(|d| d == door || d == "*")).unwrap_or(false)
    }
    pub fn remember(&self, caller: &str, door: &str) {
        let _g = alone();
        let mut a = self.read(); let l = a.entry(caller.to_string()).or_default();
        if !l.iter().any(|d| d == door) { l.push(door.to_string()); }
        l.sort(); self.save(&a);
    }
    pub fn forget(&self, caller: &str, door: &str) {
        let _g = alone();
        let mut a = self.read();
        match a.get_mut(caller) { Some(l) if l.iter().any(|d| d == door) => l.retain(|d| d != door), _ => return }
        self.save(&a);
    }
}

/// Who is knocking: the name the caller gives, else the program behind the connection.
#[derive(Clone, Debug, PartialEq)]
pub struct DoorCaller { pub name: String, pub pid: u32, pub program: String, pub why: String }
impl DoorCaller {
    pub fn new(name: &str, pid: u32, program: &str) -> Self { Self { name: name.into(), pid, program: program.into(), why: String::new() } }
    pub fn why(mut self, w: &str) -> Self { self.why = w.into(); self }
}

/// The record of every door decision and every objection. One per device; tests use their own.
#[derive(Clone, Debug)]
pub struct Record { pub decisions: PathBuf, pub objections: PathBuf }
impl Record {
    pub fn of_this_device() -> Self { let d = home().join(".openrappter"); Self { decisions: d.join("decisions.jsonl"), objections: d.join("objections.jsonl") } }
    pub fn in_dir(d: &Path) -> Self { Self { decisions: d.join("decisions.jsonl"), objections: d.join("objections.jsonl") } }
    fn append(path: &Path, mut row: Map<String, Value>) {
        row.insert("ts".into(), json!(now()));
        if let Some(d) = path.parent() { let _ = fs::create_dir_all(d); }
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
            let mut line = serde_json::to_vec(&Value::Object(row)).unwrap_or_default(); line.push(b'\n'); let _ = f.write_all(&line);
        }
    }
    fn rows(path: &Path, last: usize) -> Vec<Map<String, Value>> {
        let t = fs::read_to_string(path).unwrap_or_default();
        let all: Vec<&str> = t.lines().filter(|l| !l.trim().is_empty()).collect();
        all[all.len().saturating_sub(last)..].iter().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter_map(|v| v.as_object().cloned()).collect()
    }
    pub fn add(&self, row: Value) { Self::append(&self.decisions, row.as_object().cloned().unwrap_or_default()); }
    pub fn recent(&self, n: usize) -> Vec<Map<String, Value>> { Self::rows(&self.decisions, n) }
    pub fn objections(&self) -> Vec<Map<String, Value>> { Self::rows(&self.objections, usize::MAX) }
    pub fn objected(&self, caller: &str, door: &str) -> bool { self.objections().iter().any(|r| s(r, "caller") == caller && s(r, "door") == door) }

    /// Object to a twin or trust decision by its short code (the note's id, or its last letters). The lesson sticks:
    /// that caller and door are never decided for the person again.
    pub fn object(&self, code: &str, allow: Option<&DoorAllowList>) -> Option<Map<String, Value>> {
        let c = code.to_lowercase();
        let row = self.recent(2000).into_iter().rev().find(|r| { let f = s(r, "fyi").to_lowercase(); !f.is_empty() && (f.ends_with(&c) || f == c) })?;
        let (caller, door) = (s(&row, "caller"), s(&row, "door"));
        if caller.is_empty() || door.is_empty() { return None; }
        let mut o = json!({"caller": caller, "door": door, "fyi": s(&row, "fyi"), "was": s(&row, "by")}).as_object().cloned().unwrap();
        Self::append(&self.objections, o.clone());
        if let Some(a) = allow { a.forget(&caller, &door); }
        self.add(json!({"caller": caller, "door": door, "by": "owner", "decision": "objected"}));
        o.insert("ok".into(), json!(true));
        Some(o)
    }

    // Trust per program, earned from the record: let through a door five times with no objection, it goes through
    // without a card. Doors that speak for the person or read private text never earn it.
    pub fn approvals(caller: &str, door: &str, rows: &[Map<String, Value>]) -> usize {
        rows.iter().filter(|r| s(r, "caller") == caller && s(r, "door") == door && ["owner", "Kody", "twin"].contains(&s(r, "by").as_str()) && ["once", "always"].contains(&s(r, "decision").as_str())).count()
    }
    pub fn trusted(&self, caller: &str, door: &str) -> bool {
        if NEVER_AUTO.contains(&door) || self.objected(caller, door) { return false; }
        Self::approvals(caller, door, &self.recent(5000)) >= EARNED_AT
    }
    /// Every caller and door seen, with its level in plain words.
    pub fn levels(&self, allow: Option<&DoorAllowList>) -> Vec<Value> {
        let rows = self.recent(5000); let mut seen: BTreeMap<(String, String), ()> = BTreeMap::new();
        for r in &rows { let (c, d) = (s(r, "caller"), s(r, "door")); if !c.is_empty() && !d.is_empty() && !OPEN.contains(&d.as_str()) { seen.insert((c, d), ()); } }
        seen.keys().map(|(c, d)| {
            let n = Self::approvals(c, d, &rows);
            let level = if self.objected(c, d) { "watched: you objected".to_string() } else if allow.map(|a| a.allows(c, d)).unwrap_or(false) { "trusted: always allowed".into() }
                else if NEVER_AUTO.contains(&d.as_str()) { "always asks: private door".into() } else if n >= EARNED_AT { "trusted".into() } else { format!("learning ({n} of {EARNED_AT})") };
            json!({"caller": c, "door": d, "level": level, "uses": rows.iter().filter(|r| s(r, "caller") == *c && s(r, "door") == *d && s(r, "by") == "use").count()})
        }).collect()
    }
    /// The weekly report card, in plain words.
    pub fn week(&self) -> Value {
        let since = now() - 7.0 * 86400.0; let ts = |r: &Map<String, Value>| r.get("ts").and_then(Value::as_f64).unwrap_or(0.0);
        let rows: Vec<_> = self.recent(20000).into_iter().filter(|r| ts(r) >= since).collect();
        let by = |w: &str| rows.iter().filter(|r| s(r, "by") == w).count();
        let kody = rows.iter().filter(|r| ["owner", "Kody"].contains(&s(r, "by").as_str()) && s(r, "decision") != "objected").count();
        let objected: Vec<_> = self.objections().into_iter().filter(|r| ts(r) >= since).collect();
        let learned: Vec<String> = objected.iter().map(|r| format!("Now asks you before {} can {}.", words::name(&s(r, "caller")), words::verb(&s(r, "door")))).collect();
        let n = objected.len();
        json!({"twin": by("twin"), "trust": by("trust"), "kody": kody, "objected": n, "learned": learned,
               "summary": format!("This week your twin decided {}, trust let {} through, you decided {}, and you objected {} time{}.", by("twin"), by("trust"), kody, n, if n == 1 { "" } else { "s" })})
    }
}
pub const NEVER_AUTO: [&str; 4] = ["messages.send", "messages.recent", "clipboard.read", "notes.read"];
pub const EARNED_AT: usize = 5;
fn s(r: &Map<String, Value>, k: &str) -> String { r.get(k).and_then(Value::as_str).unwrap_or("").to_string() }

pub type Handler = Arc<dyn Fn(&Map<String, Value>) -> Result<Value, String> + Send + Sync>;
pub type Approve = Arc<dyn Fn(&DoorCaller, &str) -> DoorDecision + Send + Sync>;

/// The door keeper. Handlers do the work; `approve` asks the person (it may wait).
pub struct DoorServer {
    pub allow: Arc<DoorAllowList>,
    pub handlers: Mutex<HashMap<String, Handler>>,
    pub approve: Mutex<Approve>,
    pub record: Record,
    /// One stuck call never holds up the others: each call has this long.
    pub call_timeout: Mutex<Duration>,
}

impl DoorServer {
    pub fn new(allow: DoorAllowList, record: Record) -> Arc<Self> {
        Arc::new(Self { allow: Arc::new(allow), handlers: Mutex::new(HashMap::new()), approve: Mutex::new(Arc::new(|_, _| DoorDecision::No)), record, call_timeout: Mutex::new(Duration::from_secs(30)) })
    }
    pub fn door(&self, name: &str, h: impl Fn(&Map<String, Value>) -> Result<Value, String> + Send + Sync + 'static) { self.handlers.lock().unwrap().insert(name.into(), Arc::new(h)); }
    pub fn set_approve(&self, f: impl Fn(&DoorCaller, &str) -> DoorDecision + Send + Sync + 'static) { *self.approve.lock().unwrap() = Arc::new(f); }

    /// One request line in, one reply line out. The connection (socket, pipe) is a thin layer over this.
    pub fn handle(&self, line: &[u8], pid: u32, program: &str) -> Vec<u8> {
        let reply = |v: Value| serde_json::to_vec(&v).unwrap_or_else(|_| br#"{"ok":false,"error":"could not encode the result"}"#.to_vec());
        let obj = serde_json::from_slice::<Value>(line).ok().and_then(|v| v.as_object().cloned());
        let (obj, door) = match obj.and_then(|o| { let d = o.get("door").and_then(Value::as_str).map(str::to_string); d.map(|d| (o, d)) }) {
            Some(x) => x, None => return reply(json!({"ok": false, "error": "send one JSON object per line with a \"door\" name"})),
        };
        let args = obj.get("args").and_then(Value::as_object).cloned().unwrap_or_default();
        let base = Path::new(program).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| program.to_string());
        let name = obj.get("caller").and_then(Value::as_str).filter(|c| !c.is_empty()).map(|c| c.chars().take(80).collect()).unwrap_or(base);
        let why: String = obj.get("why").and_then(Value::as_str).map(|w| w.chars().take(200).collect()).unwrap_or_default();
        let caller = DoorCaller { name: name.clone(), pid, program: program.to_string(), why: why.clone() };
        let h = if door == "doors.hello" && !self.handlers.lock().unwrap().contains_key("doors.hello") {
            let mut names: Vec<String> = self.handlers.lock().unwrap().keys().cloned().collect(); names.push("doors.hello".into()); names.sort();
            Some(Arc::new(move |_: &Map<String, Value>| Ok(json!({"contract": VERSION, "doors": names}))) as Handler)
        } else { self.handlers.lock().unwrap().get(&door).cloned() };
        let Some(h) = h else { return reply(json!({"ok": false, "error": format!("there is no door called {door}"), "contract": VERSION})) };
        if !OPEN.contains(&door.as_str()) && !self.allow.allows(&name, &door) {
            let ask = self.approve.lock().unwrap().clone();
            match ask(&caller, &door) {
                DoorDecision::Always => self.allow.remember(&name, &door),
                DoorDecision::Once => {}
                DoorDecision::No => return reply(json!({"ok": false, "error": format!("The owner said no (or did not answer) to {name} using {door}")})),
            }
        }
        let (tx, rx) = mpsc::channel(); let limit = *self.call_timeout.lock().unwrap();
        std::thread::spawn(move || { let _ = tx.send(h(&args)); });
        match rx.recv_timeout(limit) {
            Err(_) => reply(json!({"ok": false, "error": format!("{door} is taking too long (over {} seconds); try again in a minute", limit.as_secs())})),
            Ok(Err(e)) => reply(json!({"ok": false, "error": e})),
            Ok(Ok(r)) => {
                if door != "doors.hello" && door != "doors.log" { self.record.add(json!({"caller": name, "door": door, "by": "use", "why": why})); }
                reply(json!({"ok": true, "result": r}))
            }
        }
    }
}

/// The person's twin answers when the person does not. Returns (pick, how sure) or nothing.
pub type TwinAsk = Arc<dyn Fn(&str, &[&str]) -> Option<(String, f64)> + Send + Sync>;

pub struct Approval { pub needs_dir: PathBuf, pub timeout: Duration, pub twin: Option<TwinAsk>, pub sure_enough: f64, pub phone: Option<Arc<dyn Fn(&str) + Send + Sync>>, pub record: Record }

impl Approval {
    pub fn new(needs_dir: PathBuf, timeout: Duration, record: Record) -> Self { Self { needs_dir, timeout, twin: None, sure_enough: 0.8, phone: None, record } }
    pub fn twin(mut self, f: impl Fn(&str, &[&str]) -> Option<(String, f64)> + Send + Sync + 'static) -> Self { self.twin = Some(Arc::new(f)); self }
    pub fn phone(mut self, f: impl Fn(&str) + Send + Sync + 'static) -> Self { self.phone = Some(Arc::new(f)); self }

    /// Ask through the needs box (a card), wait for the answer file. Object, don't confirm: if the person stays quiet,
    /// their twin decides when it is sure enough (once, never always); otherwise the answer is no. Everything is recorded.
    pub fn ask(&self, caller: &DoorCaller, door: &str) -> DoorDecision {
        let rec = &self.record;
        if rec.trusted(&caller.name, door) { rec.add(json!({"caller": caller.name, "door": door, "by": "trust", "decision": "once"})); return DoorDecision::Once; }
        let id = format!("door-{}", code(8)); let need = words::approval(caller, door, &id, now());
        let _ = fs::create_dir_all(&self.needs_dir);
        let card = self.needs_dir.join(format!("{id}.json")); let ans = self.needs_dir.join(format!("{id}.answer.json"));
        if let Ok(b) = serde_json::to_vec(&need) { write_private(&card, &b); }
        let end = Instant::now() + self.timeout;
        while Instant::now() < end {
            if let Some(a) = fs::read(&ans).ok().and_then(|b| serde_json::from_slice::<NeedAnswer>(&b).ok()) {
                let _ = fs::remove_file(&card); let _ = fs::remove_file(&ans);
                let dec = match a.action.as_deref() { Some("door:always") => DoorDecision::Always, Some("door:once") => DoorDecision::Once, _ => DoorDecision::No };
                rec.add(json!({"caller": caller.name, "door": door, "by": "owner", "decision": dec.word()}));
                return dec;
            }
            std::thread::sleep(Duration::from_millis(250).min(self.timeout / 4 + Duration::from_millis(1)));
        }
        let _ = fs::remove_file(&card);   // unanswered: take the card down
        if rec.objected(&caller.name, door) {
            rec.add(json!({"caller": caller.name, "door": door, "by": "default", "decision": "no", "why": "you objected before; it waits for you"}));
            return DoorDecision::No;
        }
        let q = format!("{} wants to use {} on this device.{} Program: {}.", caller.name, door, if caller.why.is_empty() { String::new() } else { format!(" Why: {}.", caller.why) }, caller.program);
        if let Some((pick, c)) = self.twin.as_ref().and_then(|t| t(&q, &["Allow once", "No"])).filter(|(_, c)| *c >= self.sure_enough) {
            let dec = if pick == "Allow once" { DoorDecision::Once } else { DoorDecision::No };
            let fid = format!("twin-{}", code(4));
            rec.add(json!({"caller": caller.name, "door": door, "by": "twin", "decision": dec.word(), "confidence": c, "fyi": fid}));
            let line = words::twin_line(&caller.name, door, dec == DoorDecision::Once, c);
            if dec == DoorDecision::Once { if let Some(p) = &self.phone { p(&format!("{line} {}", words::OBJECTION_STEP)); } }
            let mut note = Need::new(&fid, &line, vec![NeedOption::new("OK")]).source("twin").created(now()); note.ctx = Some("Tap Object if that was wrong.".into());
            if let Ok(b) = serde_json::to_vec(&note) { write_private(&self.needs_dir.join(format!("{fid}.json")), &b); }
            return dec;
        }
        rec.add(json!({"caller": caller.name, "door": door, "by": "default", "decision": "no"}));
        DoorDecision::No
    }
}

/// The plain words a card and a note use.
pub mod words {
    use super::DoorCaller;
    use crate::needs::{Need, NeedOption};
    pub const OBJECTION_STEP: &str = "To object to this, tap Object in OpenRappter on your computer.";
    pub fn verb(door: &str) -> &'static str {
        match door {
            "reminders.open" => "read your reminders", "reminders.add" => "add a reminder", "reminders.done" => "finish a reminder",
            "messages.send" => "send a text for you", "messages.recent" => "read your recent texts", "clipboard.read" => "read what you copied",
            "clipboard.write" => "copy something for you", "browser.open" => "open a page", "calendar.today" => "read today's plans",
            "notes.read" => "read a note", "notes.publish" => "write a note", "doors.hello" => "see what I can do", "doors.log" => "read recent choices",
            "doors.trust" => "see who you trust", "doors.report" => "read your weekly report", "twin.object" => "object to a choice",
            "stream.post" => "leave you an update", "device.about" => "take stock of this computer", _ => "do that task",
        }
    }
    pub fn name(name: &str) -> String {
        let last = name.rsplit(['/', '\\']).next().unwrap_or("").replace(['_', '-'], " ");
        if last.is_empty() { "Your helper".into() } else { last }
    }
    pub fn approval(caller: &DoorCaller, door: &str, id: &str, now: f64) -> Need {
        let why = if caller.why.is_empty() { String::new() } else { format!("{}\n", caller.why) };
        let mut n = Need::new(id, &format!("{} wants to {}.", name(&caller.name), verb(door)),
            vec![NeedOption::new("Allow once").rec().action("door:once"), NeedOption::new("Always").action("door:always"), NeedOption::new("No").action("door:no")]).source("doors").created(now);
        n.ctx = Some(format!("{why}Choose Allow once to let it, or No to stop it."));
        n
    }
    pub fn twin_line(caller: &str, door: &str, allowed: bool, confidence: f64) -> String {
        let action = if allowed { format!("let {}", name(caller)) } else { format!("stopped {} from trying to", name(caller)) };
        format!("Your twin {action} {} ({}% sure).", verb(door), (confidence * 100.0) as i64)
    }
}
