//! Synapse swarm: many homes on one question, and copies of a home you can try things in.
//!
//!   POST /team   {homes, ask}                 every home answers the same question at once
//!   POST /jury   {homes, ask, rule, judge?}   the same, plus one verdict ("majority" or a "judge" home)
//!   POST /spawn  {from, ask}                  a throwaway copy of a home answers, then is deleted
//!   POST /branch {home, tries}                one copy per try; each answers; copies are kept for /keep
//!   POST /keep   {home, branch}               the home takes that copy's memory; other copies are deleted; /undo puts it back
//!   POST /replay {run}                        run a recorded team or jury again and report what changed
//! A home can be named `machine/home`; Synapse sends that chat to the other computer (settings `machines`).
//!
//! Guards: at most `max_wakes` homes awake at once; the rest wait in line for `wait_ms` (default 2 s), then are refused.
//! Homes asking homes stop at MAX_HOPS deep. The pure pieces are at the top and have tests.
use crate::synapse::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const MAX_HOPS: u32 = 3;
pub const WAKE_WAIT_MS: u64 = 2000;
pub const MAX_TEAM: usize = 64;

// ── wake cap ──────────────────────────────────────────────────────────────────

/// Counts homes awake right now, and keeps the line for a free place: a person's chat goes before background work, and
/// within the same rank whoever came first goes first. `take` waits at most `wait`, then refuses.
pub struct WakeGate {
    cap: usize,
    line: Mutex<Line>,
    cv: Condvar,
}

#[derive(Default)]
struct Line { running: usize, next: u64, waiting: std::collections::BTreeSet<(u8, u64)> }

/// Ranks in the line, first to last.
pub const PERSON: u8 = 0;
pub const BACKGROUND: u8 = 1;

pub struct WakeTicket<'a>(&'a WakeGate);

impl Drop for WakeTicket<'_> {
    fn drop(&mut self) {
        self.0.line.lock().unwrap().running -= 1;
        self.0.cv.notify_all();
    }
}

impl WakeGate {
    pub fn new(cap: usize) -> Self { WakeGate { cap: cap.max(1), line: Mutex::default(), cv: Condvar::new() } }
    pub fn running(&self) -> usize { self.line.lock().unwrap().running }
    pub fn waiting(&self) -> usize { self.line.lock().unwrap().waiting.len() }
    pub fn take(&self, wait: Duration) -> Result<WakeTicket<'_>, String> { self.take_as(PERSON, wait) }
    pub fn take_as(&self, rank: u8, wait: Duration) -> Result<WakeTicket<'_>, String> {
        let end = Instant::now() + wait;
        let mut g = self.line.lock().unwrap();
        let me = (rank, g.next);
        g.next += 1;
        g.waiting.insert(me);
        loop {
            // Background work leaves one place free, so a person never waits for a seat because of it.
            let most = if rank == PERSON { self.cap } else { (self.cap - 1).max(1) };
            if g.running < most && g.waiting.first() == Some(&me) {
                g.waiting.remove(&me);
                g.running += 1;
                self.cv.notify_all(); // there may be room for the next one too
                return Ok(WakeTicket(self));
            }
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                g.waiting.remove(&me);
                self.cv.notify_all();
                return Err(format!("busy: {} homes already awake (most {}); try again in a moment", g.running, self.cap));
            }
            g = self.cv.wait_timeout(g, left).unwrap().0;
        }
    }
}

// ── pure pieces ───────────────────────────────────────────────────────────────

/// `machine/home` -> (Some(machine), home); `home` -> (None, home).
pub fn split_address(a: &str) -> (Option<&str>, &str) {
    match a.split_once('/') { Some((m, h)) => (Some(m), h), None => (None, a) }
}

fn text(v: &Value, k: &str) -> Result<String, String> {
    v.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
        .ok_or(format!("say {k}"))
}

/// `{homes: [...], ask}`: 1 to MAX_TEAM different homes and a question.
pub fn parse_team(v: &Value) -> Result<(Vec<String>, String), String> {
    let homes: Vec<String> = v.get("homes").and_then(Value::as_array).ok_or("say homes: [..]")?
        .iter().map(|h| h.as_str().map(str::to_string).ok_or("each home is a name")).collect::<Result<_, _>>()?;
    if homes.is_empty() || homes.len() > MAX_TEAM { return Err(format!("homes: 1 to {MAX_TEAM}, not {}", homes.len())); }
    let mut seen = std::collections::BTreeSet::new();
    if let Some(d) = homes.iter().find(|h| !seen.insert(*h)) { return Err(format!("{d} is named twice")); }
    Ok((homes, text(v, "ask")?))
}

/// A home's vote: the first word of its answer, lower case, letters and digits only ("Yes, because" -> "yes").
pub fn vote_of(answer: &str) -> String {
    answer.split_whitespace().map(|w| w.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase())
        .find(|w| !w.is_empty()).unwrap_or_default()
}

/// The vote more than half of all `n` answers gave (failed answers count against). None = no majority.
pub fn majority(votes: &[String], n: usize) -> Option<String> {
    let mut count = std::collections::BTreeMap::<&str, usize>::new();
    for v in votes.iter().filter(|v| !v.is_empty()) { *count.entry(v).or_default() += 1; }
    count.into_iter().find(|(_, c)| c * 2 > n).map(|(v, _)| v.to_string())
}

/// What the judge home is asked.
pub fn judge_prompt(ask: &str, answers: &[(String, String)]) -> String {
    let mut p = format!("You are the judge. The question was:\n{ask}\n\nThese answers came in:\n");
    for (i, (h, a)) in answers.iter().enumerate() { p += &format!("{}. ({h}) {a}\n", i + 1); }
    p + "\nGive the best answer to the question in one or two sentences. Start with the answer itself."
}

/// How alike two answers are: shared words / all words (0 to 1, two decimals). Two empty answers are alike (1).
pub fn similarity(a: &str, b: &str) -> f64 {
    let words = |s: &str| s.split_whitespace()
        .map(|w| w.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase())
        .filter(|w| !w.is_empty()).collect::<std::collections::BTreeSet<_>>();
    let (x, y) = (words(a), words(b));
    let all = x.union(&y).count();
    if all == 0 { return 1.0; }
    (x.intersection(&y).count() as f64 / all as f64 * 100.0).round() / 100.0
}

/// Below this, a replayed answer counts as changed.
pub const ALIKE: f64 = 0.5;

/// Old vs new answers, home by home. Each row: home, alike (0 to 1), changed (alike below ALIKE or one failed).
pub fn drift_rows(old: &[Value], new: &[Value]) -> Vec<Value> {
    old.iter().map(|o| {
        let h = o["home"].as_str().unwrap_or("");
        let n = new.iter().find(|n| n["home"] == o["home"]).cloned().unwrap_or(json!({}));
        let (a, b) = (o["answer"].as_str(), n["answer"].as_str());
        let alike = match (a, b) { (Some(a), Some(b)) => similarity(a, b), (None, None) => 1.0, _ => 0.0 };
        json!({"home": h, "alike": alike, "changed": alike < ALIKE, "old": a, "new": b})
    }).collect()
}

/// "<id>/<n>" -> (id, n). The id is digits only, so it can never leave the branches folder.
pub fn parse_branch_ref(s: &str) -> Option<(String, usize)> {
    let (id, n) = s.split_once('/')?;
    (!id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())).then_some(())?;
    Some((id.to_string(), n.parse().ok()?))
}

pub fn plain_name(s: &str) -> bool { !s.is_empty() && !s.starts_with('.') && !s.contains(['/', '\\']) }

fn stamp() -> String {
    format!("{:020}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())
}

// ── runtime ───────────────────────────────────────────────────────────────────

/// One chat to `home` or `machine/home`.
pub fn chat_any(sy: &Arc<Synapse>, addr: &str, body: Value, hops: u32) -> Result<Value, String> {
    match split_address(addr) {
        (Some(m), h) => remote(sy, m, h, &body),
        (None, h) => sy.chat_hops(h, body, hops),
    }
}

/// Send one chat to another computer with that machine's command (`... --home <home> <text>`); 300 s at most.
fn remote(sy: &Arc<Synapse>, machine: &str, home: &str, body: &Value) -> Result<Value, String> {
    let cmd = sy.cfg.machines.get(machine).ok_or(format!("no machine {machine:?} in synapse.json"))?;
    if !plain_name(home) { return Err(format!("bad home {home:?}")); }
    let ask = body["user_input"].as_str().unwrap_or("");
    let out = std::env::temp_dir().join(format!("synapse-remote-{}.out", stamp()));
    let mut child = std::process::Command::new(&cmd[0]).args(&cmd[1..]).arg("--home").arg(home).arg(ask)
        .stdin(std::process::Stdio::null()).stdout(std::fs::File::create(&out).map_err(|e| e.to_string())?)
        .stderr(std::process::Stdio::null()).spawn().map_err(|e| format!("{machine}: {e}"))?;
    let t0 = Instant::now();
    let status = loop {
        if let Ok(Some(st)) = child.try_wait() { break st; }
        if t0.elapsed() > Duration::from_secs(300) {
            let _ = child.kill(); let _ = child.wait(); let _ = std::fs::remove_file(&out);
            return Err(format!("{machine} did not answer in 300 s"));
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let text = std::fs::read_to_string(&out).unwrap_or_default();
    let _ = std::fs::remove_file(&out);
    let start = text.find('{').ok_or(format!("{machine} gave no answer (exit {:?})", status.code()))?;
    let mut v: Value = serde_json::from_str(&text[start..]).map_err(|e| format!("{machine} answer: {e}"))?;
    if let Some(e) = v.get("error").and_then(Value::as_str) { return Err(format!("{machine}: {e}")); }
    v["synapse"]["machine"] = machine.into();
    v["synapse"]["seconds_with_trip"] = ((t0.elapsed().as_secs_f64() * 100.0).round() / 100.0).into();
    Ok(v)
}

/// One row per home: home, ok, answer, seconds, error.
fn row(home: &str, r: Result<Value, String>, secs: f64) -> Value {
    match r {
        Ok(v) => json!({"home": home, "ok": true, "answer": v["response"], "seconds": secs,
                        "agents_called": v["synapse"]["agents_called"], "worker_pid": v["synapse"]["worker_pid"],
                        "rand": v["synapse"]["rand"], "machine": v["synapse"]["machine"]}),
        Err(e) => json!({"home": home, "ok": false, "answer": null, "seconds": secs, "error": e}),
    }
}

/// Every home answers `ask` at the same moment. Returns the rows and the seconds for the whole team.
pub fn team(sy: &Arc<Synapse>, homes: &[String], ask: &str) -> (Vec<Value>, f64) {
    let t0 = Instant::now();
    let rows = std::thread::scope(|s| {
        let hs: Vec<_> = homes.iter().map(|h| s.spawn(move || {
            let t = Instant::now();
            let r = chat_any(sy, h, json!({"user_input": ask}), 0);
            row(h, r, (t.elapsed().as_secs_f64() * 100.0).round() / 100.0)
        })).collect();
        hs.into_iter().map(|h| h.join().unwrap_or(json!({"ok": false, "error": "crashed"}))).collect()
    });
    (rows, (t0.elapsed().as_secs_f64() * 100.0).round() / 100.0)
}

fn runs_dir(sy: &Synapse) -> PathBuf { sy.state().join("runs") }

/// Save a team or jury run to synapse/runs/<id>.json so it can be replayed.
fn record(sy: &Synapse, mut run: Value) -> Value {
    let id = stamp();
    run["run"] = id.clone().into();
    let _ = std::fs::create_dir_all(runs_dir(sy));
    let _ = std::fs::write(runs_dir(sy).join(format!("{id}.json")), serde_json::to_vec_pretty(&run).unwrap());
    sy.log("run.recorded", json!({"run": id, "kind": run["kind"]}));
    run
}

pub fn jury(sy: &Arc<Synapse>, homes: &[String], ask: &str, rule: &str, judge: Option<&str>) -> Result<Value, String> {
    let (rows, secs) = team(sy, homes, ask);
    let votes: Vec<String> = rows.iter().map(|r| r["answer"].as_str().map(vote_of).unwrap_or_default()).collect();
    let (verdict, judge_reply) = match rule {
        "majority" => (majority(&votes, rows.len()), None),
        "judge" => {
            let j = judge.ok_or("rule judge needs judge: <home>")?;
            let pairs: Vec<(String, String)> = rows.iter().filter_map(|r| Some((r["home"].as_str()?.into(), r["answer"].as_str()?.into()))).collect();
            let r = chat_any(sy, j, json!({"user_input": judge_prompt(ask, &pairs)}), 0)?;
            (r["response"].as_str().map(str::to_string), Some(j))
        }
        _ => return Err("rule is \"majority\" or \"judge\"".into()),
    };
    Ok(record(sy, json!({"kind": "jury", "rule": rule, "judge": judge_reply, "homes": homes, "ask": ask,
        "verdict": verdict, "votes": votes, "answers": rows, "seconds": secs})))
}

fn home_card(sy: &Synapse, home: &str) -> Result<Card, String> {
    if !plain_name(home) { return Err(format!("bad home {home:?}")); }
    sy.cards().into_iter().find(|c| c.name == home).ok_or(format!("no home {home:?}"))
}

/// A copy of a card for a copy of a home: no old port, quick lane, its own chat log.
fn copy_card(c: &Card) -> Card { Card { old_port: None, lane: Lane::Quick, book: None, ..c.clone() } }

/// A throwaway copy of `from` answers `ask`, then the copy is deleted. The original is checked unchanged.
pub fn spawn(sy: &Arc<Synapse>, from: &str, ask: &str) -> Result<Value, String> {
    let card = home_card(sy, from)?;
    let orig = sy.homes_dir().join(from);
    let before = file_set(&orig);
    let key = format!("{from}-{}", stamp());
    let base = sy.state().join("spawn").join(&key);
    copy_dir(&orig, &base.join("home")).map_err(|e| e.to_string())?;
    let r = sy.call_in(&copy_card(&card), &base.join("home"), &format!("spawn/{key}"), &base.join("book.json"),
        json!({"user_input": ask}), None, 0);
    let _ = std::fs::remove_dir_all(&base);
    let _ = std::fs::remove_dir_all(sy.state().join("undo").join("spawn").join(&key));
    let unchanged = before == file_set(&orig);
    sy.log("spawn", json!({"from": from, "copy": key, "deleted": !base.exists(), "original_unchanged": unchanged}));
    let mut r = r?;
    r["synapse"]["throwaway"] = json!({"copied_from": from, "deleted": !base.exists(), "original_unchanged": unchanged});
    Ok(r)
}

fn branches_dir(sy: &Synapse, home: &str) -> PathBuf { sy.state().join("branches").join(home) }

/// One copy of `home` per try; each answers its try at the same moment. The copies stay until /keep.
pub fn branch(sy: &Arc<Synapse>, home: &str, tries: &[String]) -> Result<Value, String> {
    let card = copy_card(&home_card(sy, home)?);
    if tries.is_empty() || tries.len() > MAX_TEAM { return Err(format!("tries: 1 to {MAX_TEAM}")); }
    let id = stamp();
    let base = branches_dir(sy, home).join(&id);
    for i in 0..tries.len() {
        copy_dir(&sy.homes_dir().join(home), &base.join(i.to_string()).join("home")).map_err(|e| e.to_string())?;
    }
    let rows: Vec<Value> = std::thread::scope(|s| {
        let hs: Vec<_> = tries.iter().enumerate().map(|(i, ask)| {
            let (card, dir) = (&card, base.join(i.to_string()));
            let id = &id;
            s.spawn(move || {
                let t = Instant::now();
                let r = sy.call_in(card, &dir.join("home"), &format!("branch/{home}/{id}/{i}"), &dir.join("book.json"),
                    json!({"user_input": ask}), None, 0);
                let writes = r.as_ref().ok().map(|v| v["synapse"]["unload"]["memory_writes"].clone());
                let mut row = row(home, r, (t.elapsed().as_secs_f64() * 100.0).round() / 100.0);
                row["branch"] = format!("{id}/{i}").into();
                row["ask"] = ask.as_str().into();
                row["memory_writes"] = writes.unwrap_or(Value::Null);
                row
            })
        }).collect();
        hs.into_iter().map(|h| h.join().unwrap_or(json!({"ok": false, "error": "crashed"}))).collect()
    });
    let out = json!({"home": home, "branches": rows});
    let _ = std::fs::write(base.join("tries.json"), serde_json::to_vec_pretty(&out).unwrap());
    sy.log("branch", json!({"home": home, "id": id, "tries": tries.len()}));
    Ok(out)
}

/// The home takes the memory of one copy. Every copy from that branch run is deleted. /undo puts the old memory back.
pub fn keep(sy: &Arc<Synapse>, home: &str, branch: &str) -> Result<Value, String> {
    home_card(sy, home)?;
    let (id, n) = parse_branch_ref(branch).ok_or(format!("branch looks like <id>/<n>, not {branch:?}"))?;
    let base = branches_dir(sy, home).join(&id);
    let src = base.join(n.to_string()).join("home").join("memory");
    if !src.is_dir() { return Err(format!("no branch {branch} for {home}")); }
    let hdir = sy.homes_dir().join(home);
    let snap = sy.snapshot(home, &hdir)?;
    let mem = hdir.join("memory");
    let _ = std::fs::remove_dir_all(&mem);
    copy_dir(&src, &mem).map_err(|e| e.to_string())?;
    let copies = std::fs::read_dir(&base).map(|r| r.flatten().filter(|e| e.path().is_dir()).count()).unwrap_or(0);
    std::fs::remove_dir_all(&base).map_err(|e| e.to_string())?;
    sy.log("keep", json!({"home": home, "branch": branch, "undo_snapshot": snap}));
    Ok(json!({"home": home, "kept": branch, "deleted_copies": copies, "undo_snapshot": snap,
              "memory_files": file_set(&mem).len()}))
}

/// Run a recorded team or jury again with the same homes and question, and say what changed.
pub fn replay(sy: &Arc<Synapse>, run: &str) -> Result<Value, String> {
    if run.is_empty() || !run.bytes().all(|b| b.is_ascii_digit()) { return Err(format!("bad run {run:?}")); }
    let old: Value = serde_json::from_slice(&std::fs::read(runs_dir(sy).join(format!("{run}.json")))
        .map_err(|_| format!("no run {run}"))?).map_err(|e| e.to_string())?;
    let homes: Vec<String> = serde_json::from_value(old["homes"].clone()).map_err(|e| e.to_string())?;
    let ask = old["ask"].as_str().unwrap_or("");
    let mut new = match old["kind"].as_str() {
        Some("jury") => jury(sy, &homes, ask, old["rule"].as_str().unwrap_or("majority"), old["judge"].as_str())?,
        _ => { let (rows, secs) = team(sy, &homes, ask); json!({"kind": "team", "homes": homes, "ask": ask, "answers": rows, "seconds": secs}) }
    };
    let rows = drift_rows(old["answers"].as_array().map(Vec::as_slice).unwrap_or(&[]), new["answers"].as_array().map(Vec::as_slice).unwrap_or(&[]));
    let changed = rows.iter().filter(|r| r["changed"] == true).count();
    let verdict_same = old["verdict"] == new["verdict"];
    new["replay_of"] = run.into();
    if new["kind"] == "team" { new = record(sy, new); }
    let new_id = new["run"].clone();
    // keep the drift next to the new run
    let report = json!({"replay_of": run, "run": new_id, "answers_changed": changed, "answers": rows.len(),
        "verdict_old": old["verdict"], "verdict_new": new["verdict"], "verdict_same": verdict_same, "rows": rows});
    if let Some(id) = new_id.as_str() {
        let _ = std::fs::write(runs_dir(sy).join(format!("{id}.drift.json")), serde_json::to_vec_pretty(&report).unwrap());
    }
    Ok(report)
}

/// The swarm paths. None = not a swarm path (the caller handles it). `ok` = may this caller reach this home.
pub fn route(sy: &Arc<Synapse>, path: &str, v: &Value, ok: &dyn Fn(&str) -> bool) -> Option<(u16, Value)> {
    let deny = |h: &str| (403, json!({"error": format!("not on the access list for {h}")}));
    let done = |r: Result<Value, String>| match r { Ok(v) => (200, v), Err(e) => (400, json!({"error": e})) };
    let home_of = |k: &str| text(v, k);
    Some(match path {
        "/team" | "/jury" => match parse_team(v) {
            Err(e) => (400, json!({"error": e})),
            Ok((homes, ask)) => {
                let judge = v.get("judge").and_then(Value::as_str);
                if let Some(h) = homes.iter().map(String::as_str).chain(judge).find(|h| !ok(h)) { return Some(deny(h)); }
                if path == "/team" {
                    let (rows, secs) = team(sy, &homes, &ask);
                    (200, record(sy, json!({"kind": "team", "homes": homes, "ask": ask, "answers": rows, "seconds": secs})))
                } else {
                    done(jury(sy, &homes, &ask, v.get("rule").and_then(Value::as_str).unwrap_or("majority"), judge))
                }
            }
        },
        "/spawn" => match (home_of("from"), text(v, "ask")) {
            (Ok(h), _) if !ok(&h) => deny(&h),
            (Ok(h), Ok(a)) => done(spawn(sy, &h, &a)),
            (Err(e), _) | (_, Err(e)) => (400, json!({"error": e})),
        },
        "/branch" => match home_of("home") {
            Ok(h) if !ok(&h) => deny(&h),
            Ok(h) => {
                let tries: Vec<String> = v.get("tries").and_then(Value::as_array).map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect()).unwrap_or_default();
                done(branch(sy, &h, &tries))
            }
            Err(e) => (400, json!({"error": e})),
        },
        "/keep" => match (home_of("home"), text(v, "branch")) {
            (Ok(h), _) if !ok(&h) => deny(&h),
            (Ok(h), Ok(b)) => done(keep(sy, &h, &b)),
            (Err(e), _) | (_, Err(e)) => (400, json!({"error": e})),
        },
        "/replay" => match text(v, "run") {
            Ok(r) => {
                // the caller must reach every home the run used
                let homes: Vec<String> = std::fs::read(runs_dir(sy).join(format!("{r}.json"))).ok()
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    .and_then(|o| serde_json::from_value(o["homes"].clone()).ok()).unwrap_or_default();
                if let Some(h) = homes.iter().find(|h| !ok(h)) { return Some(deny(h)); }
                done(replay(sy, &r))
            }
            Err(e) => (400, json!({"error": e})),
        },
        _ => return None,
    })
}

/// For tests and tools: is this a folder Synapse made for a copy (never a real home)?
pub fn is_copy_dir(state: &Path, p: &Path) -> bool { p.starts_with(state.join("spawn")) || p.starts_with(state.join("branches")) }
