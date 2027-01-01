//! Several accounts of one AI on one computer (Claude Code first): one settings folder per account, each with its
//! own sign-in. Find lists them, the Record names the account, and limits come only from the tool's own
//! sanctioned feed (Claude Code's status line), never a private address. Lessons: browser profiles, AWS named
//! profiles (one folder per account, picked by one setting; never swap one shared login back and forth).
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// One account: its name (the folder's name, or "main"), and what its own `auth status` said.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub folder: Option<String>,
    pub signed_in: bool,
    /// The tool gave no answer (it could not start, or ran out of time). Then `signed_in` is false but means
    /// "I couldn't tell", and nothing may say "not signed in".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")] pub unknown: bool,
    #[serde(default)] pub plan: String,
    /// When the sign-in ends, as the tool gave it (`2026-12-14T00:54:41.676Z`), if it said.
    #[serde(default)] pub ends: String,
    /// Another folder signed in to the very same account (so this one adds no room, and two jobs could knock out each other's sign-in).
    #[serde(default, skip_serializing_if = "Option::is_none")] pub same_as: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub limits: Option<Limits>,
}

/// How much of each window is used (0 to 100) and when it starts over (seconds since 1970).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Limits {
    #[serde(default)] pub five_hour: Option<f64>,
    #[serde(default)] pub five_hour_resets: Option<f64>,
    #[serde(default)] pub week: Option<f64>,
    #[serde(default)] pub week_resets: Option<f64>,
    /// When this was written, so a stale reading can be told from a fresh one.
    #[serde(default)] pub seen: f64,
}

/// The account folders: "main" (the tool's usual folder), then each folder in `~/.claude-accounts` that has been
/// signed in at least once (its `.claude.json` names an account). Sorted by name.
pub fn folders(home: &Path) -> Vec<(String, Option<PathBuf>)> {
    let mut v = vec![("main".to_string(), None)];
    let mut more: Vec<(String, Option<PathBuf>)> = std::fs::read_dir(home.join(".claude-accounts")).into_iter().flatten().flatten()
        .filter(|e| std::fs::read_to_string(e.path().join(".claude.json")).map(|t| t.contains("\"oauthAccount\"")).unwrap_or(false))
        .map(|e| (e.file_name().to_string_lossy().into_owned(), Some(e.path()))).collect();
    more.sort();
    v.extend(more);
    v
}

/// Read what `claude auth status` printed.
pub fn parse_status(name: &str, folder: Option<&Path>, text: &str) -> Account {
    let v: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    Account { name: name.into(), folder: folder.map(|f| crate::find::short_home(&f.to_string_lossy())),
        signed_in: v.get("loggedIn").and_then(|x| x.as_bool()).unwrap_or(false), unknown: v.get("loggedIn").and_then(|x| x.as_bool()).is_none(), plan: s("subscriptionType"), ends: s("loginExpiresAt"), same_as: None, limits: None }
}

/// The limits from one status-line message (Claude Code sends `rate_limits` to its status line; either window
/// may be missing, and `resets_at` has been seen as a number and as text).
pub fn parse_limits(text: &str, now: f64) -> Option<Limits> {
    let v: Value = serde_json::from_str(text).ok()?;
    let r = v.get("rate_limits")?;
    let num = |w: &str, k: &str| r.get(w).and_then(|x| x.get(k)).and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|s| s.parse().ok())));
    let l = Limits { five_hour: num("five_hour", "used_percentage"), five_hour_resets: num("five_hour", "resets_at"),
        week: num("seven_day", "used_percentage"), week_resets: num("seven_day", "resets_at"), seen: now };
    if l.five_hour.is_none() && l.week.is_none() { None } else { Some(l) }
}

/// Days since 1970 for a calendar date (Howard Hinnant's civil-days rule).
pub(crate) fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

/// Whole days until the sign-in ends (0 = today, negative = already over). None when no date was given.
pub fn days_left(ends: &str, now: f64) -> Option<i64> {
    let p: Vec<i64> = ends.get(..10)?.split('-').filter_map(|x| x.parse().ok()).collect();
    if p.len() != 3 { return None; }
    Some(days(p[0], p[1], p[2]) - (now / 86400.0).floor() as i64)
}

fn plan_words(p: &str) -> String { if p.is_empty() { String::new() } else { format!(", {} plan", p[..1].to_uppercase() + &p[1..]) } }

/// One plain line per account: "work: signed in, Max plan, sign-in ends in 7 days, 40% of this 5 hours used".
pub fn line(a: &Account, now: f64) -> String {
    if a.unknown { return format!("{}: I couldn't tell if it is signed in (its own check gave no answer)", a.name); }
    if !a.signed_in { return format!("{}: not signed in", a.name); }
    if let Some(x) = &a.same_as { return format!("{}: signed in to the same account as {x}, so it adds no room. Sign it in to a different account.", a.name); }
    let mut s = format!("{}: signed in{}", a.name, plan_words(&a.plan));
    match days_left(&a.ends, now) {
        Some(d) if d < 0 => s.push_str(", sign-in has ended"),
        Some(0) => s.push_str(", sign-in ends today"),
        Some(1) => s.push_str(", sign-in ends tomorrow"),
        Some(d) if d <= 7 => s.push_str(&format!(", sign-in ends in {d} days")),
        _ => {}
    }
    if let Some(l) = &a.limits {
        let (five, week) = fresh(l, now);
        let over = |p: f64, at: Option<f64>| match at { Some(t) if p >= FULL => format!(" (starts over {})", in_words(t - now)), _ => String::new() };
        if let Some(p) = five { s.push_str(&format!(", {}% of this 5 hours used{}", p.round(), over(p, l.five_hour_resets))); }
        if let Some(p) = week { s.push_str(&format!(", {}% of this week used{}", p.round(), over(p, l.week_resets))); }
    }
    s
}

/// At or past this much used, an account is treated as out of room: no job is sent to it unless it is named.
pub const FULL: f64 = 95.0;

/// What a reading still says now. A window's number counts until that window starts over; when the tool gave no
/// start-over time, it counts for the window's own length after it was seen.
pub fn fresh(l: &Limits, now: f64) -> (Option<f64>, Option<f64>) {
    let live = |p: Option<f64>, resets: Option<f64>, len: f64| p.filter(|_| match resets { Some(r) => now < r, None => now - l.seen < len });
    (live(l.five_hour, l.five_hour_resets, 5.0 * 3600.0), live(l.week, l.week_resets, 7.0 * 86400.0))
}

/// "in 20 minutes", "in 5 hours", "in 3 days": no clock or time zone needed.
pub fn in_words(secs: f64) -> String {
    let n = |x: f64, w: &str| { let x = x.ceil().max(1.0) as i64; format!("in {x} {w}{}", if x == 1 { "" } else { "s" }) };
    if secs < 3600.0 { n(secs / 60.0, "minute") } else if secs < 48.0 * 3600.0 { n(secs / 3600.0, "hour") } else { n(secs / 86400.0, "day") }
}

/// Why no job should go to this account right now, in plain words. None when it has room (or nothing is known).
pub fn out_of_room(a: &Account, now: f64) -> Option<String> {
    let l = a.limits.as_ref()?;
    let (five, week) = fresh(l, now);
    let say = |what: &str, at: Option<f64>| format!("{} is almost out for {what}{}", a.name, at.map(|t| format!(" (starts over {})", in_words(t - now))).unwrap_or_default());
    if week.is_some_and(|p| p >= FULL) { return Some(say("this week", l.week_resets)); }
    if five.is_some_and(|p| p >= FULL) { return Some(say("these 5 hours", l.five_hour_resets)); }
    None
}

/// The lines for the Find card's details: one per account. Nothing when there is only the usual account.
pub fn card_lines(all: &[Account], now: f64) -> Vec<String> { if all.len() < 2 { vec![] } else { all.iter().map(|a| line(a, now)).collect() } }

/// The one line for the Find card. Nothing when there is only the usual account.
pub fn summary(all: &[Account]) -> Option<String> {
    if all.len() < 2 { return None; }
    let on = all.iter().filter(|a| a.signed_in).count();
    let twins = all.iter().filter(|a| a.signed_in && a.same_as.is_some()).count();
    let unknown = all.iter().filter(|a| a.unknown).count();
    let off = all.len() - on - unknown;
    let base = if on == all.len() { format!("Claude Code: {} accounts, all signed in", all.len()) } else {
        let mut parts = vec![format!("{on} signed in")];
        if off > 0 { parts.push(format!("{off} not signed in")); }
        if unknown > 0 { parts.push(format!("{unknown} I couldn't check")); }
        format!("Claude Code: {} accounts, {}", all.len(), parts.join(", "))
    };
    Some(match twins { 0 => base, 1 => format!("{base}, 1 is a repeat of another"), n => format!("{base}, {n} are repeats of others") })
}

/// Which account has the most room for a new job: signed in, and the least used (unknown counts as half used,
/// so a measured free account wins over an unmeasured one). None when nobody is signed in.
pub fn most_room(all: &[Account], now: f64) -> Option<&Account> {
    let used = |a: &Account| a.limits.as_ref().map(|l| fresh(l, now)).filter(|(f, w)| f.is_some() || w.is_some())
        .map(|(f, w)| f.unwrap_or(50.0).max(w.unwrap_or(0.0))).unwrap_or(50.0);
    all.iter().filter(|a| a.signed_in && days_left(&a.ends, now).map(|d| d >= 0).unwrap_or(true))
        .min_by(|a, b| used(a).partial_cmp(&used(b)).unwrap_or(std::cmp::Ordering::Equal))
}

fn limits_file(root: &Path, name: &str) -> PathBuf { root.join("accounts").join(format!("{name}.json")) }

/// Keep one account's limits (called from that account's status line). Only `name`s made of letters, digits, - and _.
pub fn keep_limits(root: &Path, name: &str, l: &Limits) -> std::io::Result<()> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return Err(std::io::Error::other("bad account name")); }
    let f = limits_file(root, name);
    std::fs::create_dir_all(f.parent().unwrap())?;
    let tmp = f.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string(l).unwrap_or_default())?;
    // Only the owner reads how much of each account is used.
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(f.parent().unwrap(), std::fs::Permissions::from_mode(0o700));
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600)); }
    std::fs::rename(tmp, f)
}

pub fn read_limits(root: &Path, name: &str) -> Option<Limits> { serde_json::from_str(&std::fs::read_to_string(limits_file(root, name)).ok()?).ok() }

/// Which account a settings folder is signed in to (the tool's own id for it, from the folder's `.claude.json`).
pub fn account_id(text: &str) -> Option<String> {
    serde_json::from_str::<Value>(text).ok()?.get("oauthAccount")?.get("accountUuid")?.as_str().filter(|s| !s.is_empty()).map(String::from)
}

/// Mark each signed-in folder that is signed in to the same account as an earlier one (main comes first).
pub fn mark_same(all: &mut [Account], ids: &[Option<String>]) {
    for i in 0..all.len() {
        if !all[i].signed_in { continue; }
        let Some(id) = ids.get(i).and_then(|x| x.as_ref()) else { continue };
        if let Some(j) = (0..i).find(|&j| all[j].signed_in && ids[j].as_ref() == Some(id)) { all[i].same_as = Some(all[j].name.clone()); }
    }
}

/// Ask each account's own tool whether it is signed in (its sanctioned `auth status`), at the same time.
pub fn look(home: &Path, root: &Path) -> Vec<Account> {
    let hs: Vec<_> = folders(home).into_iter().map(|(name, folder)| std::thread::spawn(move || {
        let mut c = std::process::Command::new(crate::helper_mind::program(crate::helper_mind::Kind::Claude).unwrap_or_else(|| "claude".into()));
        c.args(["auth", "status"]).stdin(std::process::Stdio::null());
        if let Some(f) = &folder { c.env("CLAUDE_CONFIG_DIR", f); } else { c.env_remove("CLAUDE_CONFIG_DIR"); }
        // Twenty seconds, then "couldn't tell". With no limit one stuck check held up every look.
        let text = output_within(c, std::time::Duration::from_secs(20)).unwrap_or_default();
        parse_status(&name, folder.as_deref(), &text)
    })).collect();
    let mut all: Vec<Account> = hs.into_iter().filter_map(|h| h.join().ok()).map(|mut a| { a.limits = read_limits(root, &a.name); a }).collect();
    let ids: Vec<Option<String>> = all.iter().map(|a| { let f = if a.name == "main" { home.join(".claude.json") } else { home.join(".claude-accounts").join(&a.name).join(".claude.json") };
        std::fs::read_to_string(f).ok().and_then(|t| account_id(&t)) }).collect();
    mark_same(&mut all, &ids);
    all
}

/// The Record line for a look: only what changed matters to a reader, so say the whole state in one line.
pub fn record_words(all: &[Account], now: f64) -> String { format!("Claude Code accounts: {}", all.iter().map(|a| line(a, now)).collect::<Vec<_>>().join("; ")) }

/// One job to send: the words, and (if asked) which account and which model.
#[derive(Debug, Clone, PartialEq)]
pub struct Job { pub prompt: String, pub to: Option<String>, pub model: Option<String> }

/// Read `--send "<words>" [--to <name>] [--model <m>]`. None when nothing is being sent; Err says what is missing.
pub fn parse_send(args: &[String]) -> Option<Result<Job, String>> {
    let i = args.iter().position(|a| a == "--send")?;
    let after = |flag: &str| args.iter().position(|a| a == flag).map(|j| args.get(j + 1).filter(|v| !v.starts_with("--") && !v.trim().is_empty()).cloned());
    let prompt = match args.get(i + 1).filter(|p| !p.trim().is_empty() && !p.starts_with("--")) { Some(p) => p.clone(), None => return Some(Err("Say what to send, in quotes, after --send.".into())) };
    let to = match after("--to") { Some(None) => return Some(Err("Name the account after --to.".into())), x => x.flatten() };
    let model = match after("--model") { Some(None) => return Some(Err("Name the model after --model.".into())), x => x.flatten() };
    Some(Ok(Job { prompt, to, model }))
}

fn ready(a: &Account, now: f64) -> bool { a.signed_in && days_left(&a.ends, now).map(|d| d >= 0).unwrap_or(true) }

/// The account a job goes to, and the busy account it was moved away from (if it was).
#[derive(Debug, Clone, PartialEq)]
pub struct Pick { pub name: String, pub instead_of: Option<String> }

/// Choose the account for a job. First choice is the one asked for (`to`), or else the one with the most room.
/// One job per account at a time, so if the first choice is in `busy` the job goes to the free signed-in account
/// with the most room. Err is the plain reason nothing was chosen; a job is never left waiting without a word.
///
/// "main" is the owner's own working account and carries their standing instructions, so when extra accounts
/// exist a job goes to main only when the owner names it (`--to main`), never by itself.
pub fn choose(all: &[Account], busy: &[String], to: Option<&str>, now: f64) -> Result<Pick, String> {
    // A folder on the same account as another is not an extra: it has no room of its own.
    let own: Vec<Account> = all.iter().filter(|a| a.same_as.is_none()).cloned().collect();
    let extras: Vec<Account> = own.iter().filter(|a| a.name != "main").cloned().collect();
    let pool: Vec<Account> = if extras.is_empty() { own } else { extras };
    let open: Vec<Account> = pool.iter().filter(|a| out_of_room(a, now).is_none()).cloned().collect();
    let first = match to {
        Some(n) => match all.iter().find(|a| a.name == n) {
            None => return Err(format!("There is no account named {n}. See them with: openrappter --accounts")),
            Some(a) if a.unknown => return Err(format!("I couldn't tell if {n} is signed in, so I sent nothing. Try again in a moment.")),
            Some(a) if !a.signed_in => return Err(format!("{n} is not signed in. Sign in to it, then send again.")),
            Some(Account { same_as: Some(x), .. }) => return Err(format!("{n} is signed in to the same account as {x}. Send to {x} instead, or sign {n} in to a different account.")),
            Some(a) if !ready(a, now) => return Err(format!("The sign-in for {n} has ended. Sign in to it again, then send again.")),
            Some(a) => a,
        },
        None => match most_room(&open, now).and_then(|p| all.iter().find(|a| a.name == p.name)) {
            Some(a) => a,
            // Signed in, but out of room: say when it starts over, never spend the last of it without being told.
            None => return Err(match pool.iter().filter(|a| ready(a, now)).find_map(|a| out_of_room(a, now)) {
                // "No account is signed in" would be a guess when some gave no answer.
                None if pool.iter().any(|a| a.unknown) => { let n = pool.iter().filter(|a| a.unknown).count();
                    format!("I couldn't check {}, so I sent nothing. Try again in a moment.", if n == 1 { "1 account".to_string() } else { format!("{n} accounts") }) }
                Some(w) => format!("{w}. Send again then{}", if pool.len() < all.len() { ", or use your own with: --to main." } else { "." }),
                None if pool.len() < all.len() => "No extra Claude Code account is signed in. Sign in to one, or send to your own with: --to main".into(),
                None => "No Claude Code account is signed in. Sign in to one, then send again.".into(),
            }),
        },
    };
    let is_busy = |a: &Account| busy.iter().any(|b| *b == a.name);
    if !is_busy(first) { return Ok(Pick { name: first.name.clone(), instead_of: None }); }
    let free: Vec<Account> = open.iter().filter(|a| !is_busy(a)).cloned().collect();
    match most_room(&free, now) {
        Some(a) => Ok(Pick { name: a.name.clone(), instead_of: Some(first.name.clone()) }),
        None if pool.iter().filter(|a| ready(a, now)).count() <= 1 => Err(format!("{} is busy with another job, and no other extra account is signed in. Send again when it finishes{}", first.name, if pool.len() < all.len() { ", or use your own with: --to main." } else { "." })),
        None => Err("Every signed-in account is busy with another job. Send again when one finishes.".into()),
    }
}

/// Who did a job, for the Record: always names the account.
pub fn job_who(account: &str) -> String { format!("Claude Code ({account})") }

/// What a job was, for the Record: the first 80 characters of the words (on one line), then how it ended.
pub fn job_words(prompt: &str, ok: bool) -> String {
    let one_line = prompt.split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{}: {}", one_line.chars().take(80).collect::<String>(), if ok { "done" } else { "failed" })
}

/// What to tell the person before the job starts.
pub fn sending_words(p: &Pick) -> String {
    match &p.instead_of { Some(b) => format!("{b} is busy with another job, so this goes to {}.", p.name), None => format!("Sending to {}.", p.name) }
}

fn lock_file(root: &Path, name: &str) -> PathBuf { root.join("accounts").join(format!("{name}.lock")) }

/// Hold an account for one job (two jobs on one account can knock out each other's sign-in). None when another
/// job holds it. The hold ends when the returned file is dropped, or when this program ends for any reason.
pub fn hold(root: &Path, name: &str) -> Option<std::fs::File> {
    let f = lock_file(root, name);
    std::fs::create_dir_all(f.parent()?).ok()?;
    let file = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(f).ok()?;
    file.try_lock().ok().map(|_| file)
}

/// Send one job: choose an account, hold it for the job's life, run the job, write one Record line that names
/// the account. `run` does the real work (given the choice and the job) and returns its exit code, so tests
/// never start the real tool. Ok is (the choice, the exit code); Err is the plain reason it was not sent.
pub fn send(all: &[Account], root: &Path, job: &Job, now: f64, run: &mut dyn FnMut(&Pick, &Job) -> i32) -> Result<(Pick, i32), String> {
    let mut busy: Vec<String> = vec![];
    let (pick, held) = loop {
        let pick = choose(all, &busy, job.to.as_deref(), now)?;
        match hold(root, &pick.name) { Some(f) => break (pick, f), None => busy.push(pick.name) }
    };
    let code = run(&pick, job);
    // Let go out loud. Dropping the file is not enough: a program started at the same moment by another part of the
    // app briefly carries a copy of the hold, and the account stayed "busy" for an instant after its job had ended
    // (seen as 1 failed run in 12 on a busy computer).
    let _ = held.unlock();
    drop(held);
    let _ = crate::record::log_in(root, &crate::record::Event::new(&job_who(&pick.name), "job", &job_words(&job.prompt, code == 0)));
    Ok((pick, code))
}

/// A job that is waiting for room: kept on this computer until an account can take it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Waiting {
    pub id: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub to: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub model: Option<String>,
    /// When it was asked, and the earliest moment worth trying (seconds since 1970).
    pub asked: f64,
    pub not_before: f64,
}

/// When the first signed-in account that is out of room starts over. None when none is out of room (or none says when).
pub fn next_room(all: &[Account], now: f64) -> Option<f64> {
    let extras = all.iter().filter(|a| a.name != "main" && a.same_as.is_none()).count();
    all.iter().filter(|a| a.same_as.is_none() && (extras == 0 || a.name != "main") && ready(a, now) && out_of_room(a, now).is_some())
        .filter_map(|a| { let l = a.limits.as_ref()?; let (f, w) = fresh(l, now);
            [w.filter(|p| *p >= FULL).and(l.week_resets), f.filter(|p| *p >= FULL).and(l.five_hour_resets)].into_iter().flatten().reduce(f64::max) })
        .reduce(f64::min)
}

fn waiting_file(root: &Path) -> PathBuf { root.join("accounts").join("waiting.jsonl") }

/// The jobs that are waiting, oldest first.
pub fn read_waiting(root: &Path) -> Vec<Waiting> {
    std::fs::read_to_string(waiting_file(root)).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

fn write_waiting(root: &Path, list: &[Waiting]) -> std::io::Result<()> {
    let f = waiting_file(root);
    std::fs::create_dir_all(f.parent().unwrap())?;
    let tmp = f.with_extension("tmp");
    std::fs::write(&tmp, list.iter().map(|w| serde_json::to_string(w).unwrap_or_default() + "\n").collect::<String>())?;
    // The words of a waiting job are the owner's own: only the owner reads them.
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(f.parent().unwrap(), std::fs::Permissions::from_mode(0o700));
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600)); }
    std::fs::rename(tmp, f)
}

/// Keep a job that could not go now. `not_before` is when to try again. Returns what was kept.
pub fn keep_waiting(root: &Path, job: &Job, now: f64, not_before: f64) -> std::io::Result<Waiting> {
    let mut list = read_waiting(root);
    let w = Waiting { id: format!("{}-{}", (now * 1000.0) as u64, list.len() + 1), prompt: job.prompt.clone(), to: job.to.clone(), model: job.model.clone(), asked: now, not_before };
    list.push(w.clone());
    write_waiting(root, &list)?;
    Ok(w)
}

/// Waiting helps only when an account is out of room or busy. Not signed in, or no such account, needs the owner.
pub fn worth_waiting(why: &str) -> bool { why.contains("is almost out for") || why.contains("busy with another job") }

/// One line per waiting job, for the screen.
pub fn waiting_words(list: &[Waiting], now: f64) -> Vec<String> {
    list.iter().map(|w| { let one: String = w.prompt.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
        format!("{one}: {}", if w.not_before <= now { "ready to go".to_string() } else { format!("goes {}", in_words(w.not_before - now)) }) }).collect()
}

/// Take a job off the waiting list (the owner changed their mind). True when it was there.
pub fn drop_waiting(root: &Path, id: &str) -> bool {
    let list = read_waiting(root);
    let rest: Vec<Waiting> = list.iter().filter(|w| w.id != id).cloned().collect();
    rest.len() < list.len() && write_waiting(root, &rest).is_ok()
}

/// Send every waiting job whose time has come, oldest first, one at a time. A job that still cannot go stays,
/// with a new time to try. Returns (sent, still waiting). `run` does the real work, as in `send`.
pub fn go(all: &[Account], root: &Path, now: f64, run: &mut dyn FnMut(&Waiting, &Pick, &Job) -> i32) -> (usize, usize) {
    let mut sent = 0;
    for w in read_waiting(root) {
        if w.not_before > now { continue; }
        let job = Job { prompt: w.prompt.clone(), to: w.to.clone(), model: w.model.clone() };
        let done = send(all, root, &job, now, &mut |p, j| run(&w, p, j)).is_ok();
        // Read the list again each time: another job may have been kept while this one ran.
        let mut list = read_waiting(root);
        if done { list.retain(|x| x.id != w.id); sent += 1; }
        else if let Some(x) = list.iter_mut().find(|x| x.id == w.id) { x.not_before = next_room(all, now).unwrap_or(now + 600.0); }
        let _ = write_waiting(root, &list);
    }
    (sent, read_waiting(root).len())
}

/// True when a waiting job's time has come (cheap: one small file read).
pub fn anything_due(root: &Path, now: f64) -> bool { read_waiting(root).iter().any(|w| w.not_before <= now) }

/// The card's words after waiting jobs went out.
pub fn went_words(sent: usize) -> String { if sent == 1 { "1 waiting job went out. Its answer is ready.".into() } else { format!("{sent} waiting jobs went out. Their answers are ready.") } }

/// Send what is ready, for real, and leave one card (Open the answers, Thanks) when anything went. This is what
/// the menu-bar creature calls by itself, and what `--go` runs.
pub fn go_now(home: &Path, root: &Path) -> (usize, usize) {
    let now = crate::jobs::now();
    let all = look(home, root);
    let (sent, left) = go(&all, root, now, &mut |w, p, j| run_claude_kept(home, root, w, p, j));
    if sent > 0 {
        use crate::needs::{Need, NeedOption, NeedsQueue};
        let answers = answer_file(root, "x"); let folder = answers.parent().unwrap();
        NeedsQueue::new(Some(root.join("needs"))).add(&Need::new(&format!("accounts-went-{}", now as u64), &went_words(sent), vec![
            NeedOption::new("Open").action(&format!("open:{}", folder.display())),
            NeedOption::new("Thanks").action("accounts:thanks:"),
        ]).source("openrappter-accounts").created(now));
    }
    (sent, left)
}

/// Where a waiting job's answer is kept, since nobody may be watching when it goes.
pub fn answer_file(root: &Path, id: &str) -> PathBuf { root.join("accounts").join("answers").join(format!("{id}.txt")) }

/// The real job, when nobody is watching: the answer goes to a file only the owner reads.
fn run_claude_kept(home: &Path, root: &Path, w: &Waiting, pick: &Pick, job: &Job) -> i32 {
    let f = answer_file(root, &w.id);
    let _ = std::fs::create_dir_all(f.parent().unwrap());
    let mut o = std::fs::OpenOptions::new(); o.create(true).write(true).truncate(true);
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; o.mode(0o600); }
    let Ok(out) = o.open(&f) else { return 1 };
    let mut c = std::process::Command::new(crate::helper_mind::program(crate::helper_mind::Kind::Claude).unwrap_or_else(|| "claude".into()));
    c.arg("-p").arg(&job.prompt).stdin(std::process::Stdio::null()).stdout(out);
    if let Some(m) = &job.model { c.arg("--model").arg(m); }
    if pick.name == "main" { c.env_remove("CLAUDE_CONFIG_DIR"); } else { c.env("CLAUDE_CONFIG_DIR", home.join(".claude-accounts").join(&pick.name)); }
    let code = c.status().map(|s| s.code().unwrap_or(1)).unwrap_or(127);
    println!("Sent to {}: {}. The answer is in {}", pick.name, job_words(&job.prompt, code == 0), crate::find::short_home(&f.to_string_lossy()));
    code
}

/// The real job: the account's own tool, once, with its own settings folder. The answer goes straight to the screen.
fn run_claude(home: &Path, pick: &Pick, job: &Job) -> i32 {
    eprintln!("{}", sending_words(pick));
    let mut c = std::process::Command::new(crate::helper_mind::program(crate::helper_mind::Kind::Claude).unwrap_or_else(|| "claude".into()));
    c.arg("-p").arg(&job.prompt).stdin(std::process::Stdio::null());
    if let Some(m) = &job.model { c.arg("--model").arg(m); }
    if pick.name == "main" { c.env_remove("CLAUDE_CONFIG_DIR"); } else { c.env("CLAUDE_CONFIG_DIR", home.join(".claude-accounts").join(&pick.name)); }
    match c.status() {
        Ok(s) => s.code().unwrap_or(1),
        Err(_) => { eprintln!("Claude Code could not be started on this computer."); 127 }
    }
}

/// `--accounts [--json]`, `--accounts --statusline <name>` (reads Claude Code's status-line message on stdin,
/// keeps that account's limits, prints one short line for the status bar), and
/// `--accounts --send "<words>" [--to <name>] [--model <m>]` (sends one job to the account with the most room).
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--accounts") { return None; }
    let root = crate::record::default_home();
    let now = crate::jobs::now();
    if let Some(name) = args.iter().position(|a| a == "--statusline").and_then(|i| args.get(i + 1)) {
        let mut text = String::new();
        let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut text);
        match parse_limits(&text, now) {
            Some(l) => { let _ = keep_limits(&root, name, &l);
                println!("{name}: {}", [l.five_hour.map(|p| format!("5h {}%", p.round())), l.week.map(|p| format!("week {}%", p.round()))].into_iter().flatten().collect::<Vec<_>>().join(", ")); }
            None => println!("{name}"),
        }
        return Some(0);
    }
    let all = look(home, &root);
    if let Some(job) = parse_send(args) {
        let wait = args.iter().any(|a| a == "--wait");
        let sent = job.clone().and_then(|j| send(&all, &root, &j, now, &mut |p, j| run_claude(home, p, j)));
        return Some(match (sent, job) {
            (Ok((_, code)), _) => code,
            // Asked to wait: keep the job only when waiting will help (an account starts over, or is just busy).
            (Err(why), Ok(j)) if wait && worth_waiting(&why) => {
                let at = next_room(&all, now).unwrap_or(now);
                match keep_waiting(&root, &j, now, at) {
                    Ok(_) => { println!("{}\nKept. It can go {}. OpenRappter sends it by itself while it is open, or send what is ready with: openrappter --accounts --go", why.split(". Send again").next().unwrap_or(&why), if at > now { in_words(at - now) } else { "as soon as an account is free".into() }); 0 }
                    Err(_) => { eprintln!("{why}\nIt could not be kept."); 2 }
                }
            }
            (Err(why), _) => { eprintln!("{why}"); 2 }
        });
    }
    if args.iter().any(|a| a == "--waiting") {
        let list = read_waiting(&root);
        if let Some(id) = args.iter().position(|a| a == "--drop").and_then(|i| args.get(i + 1)) {
            return Some(if drop_waiting(&root, id) { println!("Dropped."); 0 } else { eprintln!("No waiting job has that name."); 2 });
        }
        if list.is_empty() { println!("No jobs are waiting."); }
        for (w, l) in list.iter().zip(waiting_words(&list, now)) { println!("{}  {l}", w.id); }
        return Some(0);
    }
    if args.iter().any(|a| a == "--go") {
        let (sent, left) = go_now(home, &root);
        println!("{sent} sent, {left} still waiting.");
        return Some(0);
    }
    if args.iter().any(|a| a == "--json") { println!("{}", serde_json::to_string_pretty(&serde_json::json!({"accounts": all, "most_room": most_room(&all, now).map(|a| &a.name)})).unwrap_or_default()); return Some(0); }
    println!("{}", summary(&all).unwrap_or_else(|| "Claude Code: 1 account".into()));
    for a in &all { println!("  {}", line(a, now)); }
    if all.len() > 1 { match choose(&all, &[], None, now) { Ok(p) => println!("A job sent now goes to: {}", p.name), Err(e) => println!("{e}") } }
    if let Some(w) = crate::minds::week(&root, &crate::nightly::local_now().0) {
        println!("In the last 7 days, for OpenRappter's own chats and jobs:");
        for l in w.lines() { println!("  {l}"); }
    }
    crate::record::log(crate::record::Event::new("openrappter", "accounts", &record_words(&all, now)));
    Some(0)
}

/// What a command printed, or None when it could not start, failed to finish in time or was stopped.
fn output_within(mut c: std::process::Command, wait: std::time::Duration) -> Option<String> {
    use std::io::Read;
    let mut child = c.stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn().ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || { let mut t = String::new(); let _ = out.read_to_string(&mut t); let _ = tx.send(t); });
    match rx.recv_timeout(wait) {
        Ok(t) => { let _ = child.wait(); Some(t) }
        Err(_) => { let _ = child.kill(); let _ = child.wait(); None }
    }
}
