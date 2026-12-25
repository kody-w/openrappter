//! The AI accounts a chat can use, and which one it gets.
//!
//! The Brainstem thinks through one call: messages in, one message out. That call goes to the account at the head of a
//! line made fresh for each chat; when an account does not answer, the same call goes to the next one, so a chat that has
//! already used an agent is never started over (synapse/worker.py, `answer_from`). Each account is one the person signed
//! in to themselves, once per service: the Brainstem's own sign-in first, then Claude Code. An account is used through its
//! maker's own program, never by taking its sign-in out of it.
//!
//! The line: open accounts before resting ones, then the least busy, then the order they were found in. An account that
//! said it is used up or signed out rests for a while. Nothing here asks an AI anything.
use crate::helper_mind::Kind;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// One account. `argv` None is the Brainstem's own sign-in; else a program that reads the ask and prints the answer.
#[derive(Clone, Debug, PartialEq)]
pub struct Mind {
    pub name: String,
    /// What the reply says answered.
    pub label: String,
    pub argv: Option<Vec<String>>,
    pub env: BTreeMap<String, String>,
    /// Runs on this computer: nothing asked of it leaves.
    pub here: bool,
    /// The address its program talks to: looked for first, so that without a network the next one answers at once.
    pub reach: Option<String>,
}

impl Mind {
    /// Whether it can be handed a picture. Claude Code can; of other programs nobody knows. (The Brainstem's own sign-in just gets it.)
    fn looks(&self) -> bool { self.argv.as_ref().is_some_and(|a| a.iter().any(|w| w.ends_with("no-session-persistence"))) }
    pub fn own_sign_in() -> Mind { Mind { name: "brainstem".into(), label: String::new(), argv: None, env: BTreeMap::new(), here: false, reach: None } }
}

/// Find the accounts again after this long.
const LOOK_AGAIN: Duration = Duration::from_secs(300);

#[derive(Default)]
struct State { busy: usize, rests_until: Option<Instant>, why: String, answered: u64 }

pub struct Minds {
    found: Mutex<(Vec<Mind>, Option<Instant>)>,
    fixed: bool,
    state: Mutex<BTreeMap<String, State>>,
    looking: std::sync::atomic::AtomicBool,
    home: PathBuf,
}

/// A chat's line of accounts. While it is held, the first one counts as busy.
pub struct Line<'a> { minds: &'a Minds, pub order: Vec<Mind> }
impl Drop for Line<'_> {
    fn drop(&mut self) {
        let Some(first) = self.order.first() else { return };
        if let Some(s) = self.minds.states().get_mut(&first.name) { s.busy = s.busy.saturating_sub(1); }
    }
}
impl Line<'_> {
    /// As the worker reads it.
    pub fn job(&self, gate: &str) -> Value {
        json!({"gate": gate, "line": self.order.iter().map(|m| json!({"name": m.name, "label": m.label, "argv": m.argv, "env": m.env, "here": m.here, "reach": m.reach, "looks": m.looks()})).collect::<Vec<_>>()})
    }
}

impl Minds {
    /// These accounts and no others (tests, proofs).
    pub fn only(home: &Path, minds: Vec<Mind>) -> Minds { Minds { found: Mutex::new((minds, None)), fixed: true, state: Default::default(), looking: Default::default(), home: home.into() } }

    /// The accounts of this computer. The Brainstem's own sign-in is known at once; the others are looked for beside the work.
    pub fn here(home: &Path) -> Arc<Minds> {
        let m = Arc::new(Minds { found: Mutex::new((vec![Mind::own_sign_in()], None)), fixed: false, state: Default::default(), looking: Default::default(), home: home.into() });
        m.look_again();
        m
    }

    fn states(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, State>> { self.state.lock().unwrap_or_else(|e| e.into_inner()) }

    /// Look for accounts again when the last look is old. Never waits: a chat uses what is known now.
    pub fn look_again(self: &Arc<Self>) {
        use std::sync::atomic::Ordering::SeqCst;
        if self.fixed || self.found.lock().unwrap().1.is_some_and(|t| t.elapsed() < LOOK_AGAIN) || self.looking.swap(true, SeqCst) { return; }
        let me = Arc::clone(self);
        std::thread::spawn(move || { let v = discover(&me.home); *me.found.lock().unwrap() = (v, Some(Instant::now())); me.looking.store(false, SeqCst); });
    }

    pub fn known(&self) -> Vec<Mind> { self.found.lock().unwrap().0.clone() }

    /// The line for one chat. `signed_in`: whether the Brainstem's own sign-in is there. The AI on this computer stands last:
    /// it answers when nobody else can. What is private goes to it alone (synapse/gate.py decides, with the words in hand).
    pub fn line(&self, signed_in: bool) -> Line<'_> { self.line_without(signed_in, &[]) }
    /// The same without these accounts.
    pub fn line_without(&self, signed_in: bool, not: &[String]) -> Line<'_> {
        let now = Instant::now();
        let mut all: Vec<Mind> = self.known().into_iter().filter(|m| (signed_in || m.argv.is_some()) && !not.contains(&m.name)).collect();
        let mut st = self.states();
        // A resting account stays in the line, at its end: it is asked only when nobody else answered.
        all.sort_by_key(|m| st.get(&m.name).map(|s| (m.here, s.rests_until.is_some_and(|t| t > now), s.busy)).unwrap_or((m.here, false, 0)));
        if let Some(m) = all.first() { st.entry(m.name.clone()).or_default().busy += 1; }
        Line { minds: self, order: all }
    }

    /// What the worker says happened: who answered, and who did not and why.
    pub fn learn(&self, told: &Value) {
        let mut st = self.states();
        for f in told["failed"].as_array().into_iter().flatten() {
            let (Some(name), why) = (f["name"].as_str(), f["why"].as_str().unwrap_or("")) else { continue };
            let s = st.entry(name.into()).or_default();
            s.rests_until = Some(Instant::now() + rest_for(why));
            s.why = plain(why).into();
        }
        if let Some(n) = told["answered"].as_str() { let s = st.entry(n.into()).or_default(); s.rests_until = None; s.why.clear(); s.answered += 1; }
        // Written down while the lock is held: one writer at a time.
        count(&self.home, &crate::nightly::local_now().0, told);
    }

    /// For the person and for /health: each account, in plain words.
    pub fn report(&self) -> Value {
        let (st, now) = (self.states(), Instant::now());
        Value::Array(self.known().iter().map(|m| {
            let s = st.get(&m.name);
            let rest = s.and_then(|s| s.rests_until).filter(|t| *t > now);
            json!({"name": m.name, "here": m.here, "answered": s.map_or(0, |s| s.answered), "busy": s.map_or(0, |s| s.busy),
                "rests_for_s": rest.map(|t| (t - now).as_secs()), "why": rest.and(s.map(|s| s.why.clone()))})
        }).collect())
    }
}

fn day_number(day: &str) -> Option<i64> {
    let mut p = day.splitn(3, '-').map(|x| x.parse::<i64>().ok());
    Some(crate::accounts::days(p.next()??, p.next()??, p.next()??))
}
fn counts(home: &Path) -> PathBuf { home.join("mind").join("asked.json") }
/// How long the days are kept.
const DAYS_KEPT: usize = 62;

/// Of each day and account: the chats it answered, how often it was asked for them, and how often it was used up. No words of any chat.
fn count(home: &Path, day: &str, told: &Value) {
    let full: std::collections::BTreeSet<&str> = told["failed"].as_array().into_iter().flatten().filter(|f| used_up(f["why"].as_str().unwrap_or(""))).filter_map(|f| f["name"].as_str()).collect();
    let answered = told["answered"].as_str();
    if answered.is_none() && full.is_empty() { return; }
    let mut all: BTreeMap<String, BTreeMap<String, BTreeMap<String, u64>>> = std::fs::read(counts(home)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let today = all.entry(day.into()).or_default();
    let mut add = |name: &str, what: &str, n: u64| if n > 0 { *today.entry(name.into()).or_default().entry(what.into()).or_default() += n };
    if let Some(n) = answered { add(n, "chats", 1); }
    for (n, k) in told["asks"].as_object().into_iter().flatten() { add(n, "asks", k.as_u64().unwrap_or(0)); }
    for n in full { add(n, "full", 1); }
    while all.len() > DAYS_KEPT { all.pop_first(); }
    let _ = crate::kept::write_private(&counts(home), json!(all).to_string().as_bytes());
}

/// The last seven days in words, the busiest account first. None when nothing was asked.
pub fn week(home: &Path, today: &str) -> Option<String> {
    let all: BTreeMap<String, BTreeMap<String, BTreeMap<String, u64>>> = serde_json::from_slice(&std::fs::read(counts(home)).ok()?).ok()?;
    let last = day_number(today)?;
    let mut sum: BTreeMap<&str, [u64; 3]> = BTreeMap::new();
    for (_, day) in all.iter().filter(|(d, _)| day_number(d).is_some_and(|d| d <= last && last - d < 7)) {
        for (name, n) in day { let s = sum.entry(name).or_default(); for (i, k) in ["chats", "asks", "full"].iter().enumerate() { s[i] += n.get(*k).copied().unwrap_or(0); } }
    }
    let mut rows: Vec<_> = sum.into_iter().collect();
    if rows.is_empty() { return None; }
    rows.sort_by_key(|(_, n)| std::cmp::Reverse((n[0], n[1])));
    let many = |n: u64, one: &str| if n == 1 { format!("1 {one}") } else { format!("{n} {one}s") };
    Some(rows.iter().map(|(name, [chats, asks, full])| {
        let mut l = if *chats == 0 { format!("{}: did not answer", called(name)) } else { format!("{}: answered {}", called(name), many(*chats, "time")) };
        if asks > chats { l.push_str(&format!(", for which it was asked {asks} times")); }
        if *full > 0 { l.push_str(&format!("; used up {}", many(*full, "time"))); }
        l
    }).collect::<Vec<_>>().join("\n"))
}
/// An account as the person knows it.
fn called(name: &str) -> String {
    match name { "brainstem" => "GitHub Copilot".into(), "claude-main" => "Claude Code".into(), "this-computer" => "the AI on this computer".into(), n => n.strip_prefix("claude-").map_or_else(|| n.to_string(), |n| format!("Claude Code ({n})")) }
}

fn used_up(why: &str) -> bool { let w = why.to_lowercase(); ["429", "limit", "quota", "rate"].iter().any(|k| w.contains(k)) }
fn signed_out(why: &str) -> bool { let w = why.to_lowercase(); ["401", "403", "not authenticated", "sign in", "log in", "login", "logged out", "no_copilot"].iter().any(|k| w.contains(k)) }

/// How long an account rests after it did not answer.
pub fn rest_for(why: &str) -> Duration { Duration::from_secs(if used_up(why) { 600 } else if signed_out(why) { 300 } else { 60 }) }
fn plain(why: &str) -> &'static str { if used_up(why) { "used up for now" } else if signed_out(why) { "not signed in" } else { "did not answer" } }

/// Claude Code for one answer: none of its own tools, none of the person's settings, hooks or servers, nothing saved.
/// The ask goes on its standard input.
pub fn claude_argv(program: &Path) -> Vec<String> {
    let opt = |w: &str| format!("{0}{0}{w}", '-');
    vec![program.display().to_string(), "-p".into(), opt("setting-sources"), String::new(), opt("strict-mcp-config"), opt("mcp-config"), r#"{"mcpServers":{}}"#.into(),
        opt("tools"), String::new(), opt("no-session-persistence"), opt("system-prompt"),
        "You are the language model inside a Brainstem, a small AI server on this person's own computer. Follow the rules in the message and reply with exactly one JSON object.".into()]
}

/// The accounts signed in on this computer. Asks each program's own `auth status`; can take some seconds.
/// Whether an account other than the Brainstem's own sign-in can answer here.
pub fn outside(home: &Path) -> bool { crate::no_ui::allowed() && discover(home).iter().any(|m| m.argv.is_some() && !m.here) }

/// Who can think here without anything being set up, by the names people know. Takes as long as `outside`.
pub fn signed_in(home: &Path) -> Vec<String> {
    if !crate::no_ui::allowed() { return vec![]; }
    let mut names: Vec<String> = helpers(home).into_iter().map(|m| m.label).collect();
    if crate::estate::own_signed_in(home) || crate::brainstem::signed_in() || crate::estate::chosen(home).is_some() { names.insert(0, "GitHub Copilot".into()); }
    if let Some(k) = crate::helper_mind::chosen(home) { names.insert(0, k.label().into()); }
    let mut seen = std::collections::BTreeSet::new();
    names.retain(|n| seen.insert(n.clone()));
    names
}
/// The accounts here that are a program of their own, like Claude Code (look_up.rs).
pub fn helpers(home: &Path) -> Vec<Mind> { if crate::no_ui::allowed() { discover(home).into_iter().filter(|m| m.argv.is_some() && !m.here).collect() } else { vec![] } }

fn discover(home: &Path) -> Vec<Mind> {
    let mut out = vec![Mind::own_sign_in()];
    out.extend(crate::here_mind::mind());
    if let Some(p) = crate::helper_mind::program(Kind::Claude) {
        let now = crate::jobs::now();
        let user = crate::needs::home();
        let all: Vec<_> = crate::accounts::look(&user, home).into_iter()
            .filter(|a| a.signed_in && a.same_as.is_none() && crate::accounts::out_of_room(a, now).is_none()).collect();
        // The person's own working account comes after any extra ones (accounts.rs, `choose`).
        let folders: BTreeMap<String, Option<PathBuf>> = crate::accounts::folders(&user).into_iter().collect();
        let (main, extra): (Vec<_>, Vec<_>) = all.into_iter().partition(|a| a.name == "main");
        for a in extra.into_iter().chain(main) {
            let mut env = BTreeMap::new();
            if let Some(Some(f)) = folders.get(&a.name) { env.insert("CLAUDE_CONFIG_DIR".to_string(), f.display().to_string()); }
            out.push(Mind { name: format!("claude-{}", a.name), label: "Claude Code".into(), argv: Some(claude_argv(&p)), env, here: false, reach: Some("api.anthropic.com".into()) });
        }
    }
    out
}
