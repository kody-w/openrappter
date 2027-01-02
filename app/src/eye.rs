//! "Keep an eye on it": an ability that looks at something looks again and again by itself. No AI is asked, and the person hears once when
//! something is wrong, and again only after it was well in between.
//!
//! Each is a folder `mind/eyes/<name>/` with `card.json` (`minutes`), the ability's file as it was when the person said yes, and `now.json`,
//! what it found last. An ability says `{"needs": [{"what", "met", "why"}]}` for what it looked at, or simply `"status": "error"` with a message.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

const EVERY: u64 = 60;
const MOST: usize = 32;
const MOST_NEEDS: usize = 200;

fn secs() -> u64 { crate::jobs::now() as u64 }
fn folder(home: &Path) -> PathBuf { home.join("mind").join("eyes") }

fn forget(at: &Path) { LATEST.lock().unwrap_or_else(|e| e.into_inner()).remove(at); let _ = std::fs::remove_dir_all(at); }

struct Eye { name: String, at: PathBuf, minutes: u64 }
fn eyes(home: &Path) -> Vec<Eye> {
    let mut out: Vec<Eye> = std::fs::read_dir(folder(home)).into_iter().flatten().flatten().filter_map(|d| {
        let c: Value = serde_json::from_slice(&std::fs::read(d.path().join("card.json")).ok()?).ok()?;
        Some(Eye { name: d.file_name().to_str()?.into(), at: d.path(), minutes: c["minutes"].as_u64().unwrap_or(EVERY).clamp(5, 24 * 60) })
    }).collect();
    out.sort_by(|a, b| a.name.cmp(&b.name)); out.truncate(MOST); out
}
/// What each found last, also when it can't be written down: a full disk is one of the things looked at, and it is told once as well.
static LATEST: std::sync::Mutex<std::collections::BTreeMap<PathBuf, Value>> = std::sync::Mutex::new(std::collections::BTreeMap::new());
fn now_of(at: &Path) -> Option<Value> {
    let kept = std::fs::read(at.join("now.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let here = LATEST.lock().unwrap_or_else(|e| e.into_inner()).get(at).cloned();
    match (kept, here) { (Some(k), Some(h)) => Some(if h["at"].as_u64() > k["at"].as_u64() { h } else { k }), (k, h) => k.or(h) }
}
fn needs(v: &Value) -> Vec<&Value> { v["needs"].as_array().into_iter().flatten().collect() }

/// Its file says of itself that it only looks: `"tags": ["look-only"]` in its `__manifest__`, read as Python reads it and without running it. Nobody can
/// see that from outside, and nothing else may run by itself on one yes.
fn only_looks(file: &Path) -> bool {
    const READ: &str = "import ast, sys\nm = [ast.literal_eval(n.value) for n in ast.parse(open(sys.argv[1], encoding='utf-8').read()).body if isinstance(n, ast.Assign) and any(getattr(t, 'id', '') == '__manifest__' for t in n.targets)]\nprint('looks' if m and 'look-only' in list(m[-1]['tags']) else '')";
    crate::jobs::python().and_then(|py| crate::procs::run_within(crate::layers::py_cmd(py).arg("-c").arg(READ).arg(file), std::time::Duration::from_secs(20))).is_some_and(|o| o.stdout.trim_ascii() == b"looks")
}
/// It is held to that where a computer can: on a Mac it can write nothing, open nothing and ask nothing of other programs here. The network stays open,
/// for a boiler in the house or a page.
fn held(file: &Path) -> Result<Value, String> {
    let py = crate::jobs::python().ok_or("Python 3 is not on this computer")?;
    let mut c = crate::layers::py_cmd(&py);
    if Path::new("/usr/bin/sandbox-exec").is_file() {
        let plain = c; c = Command::new("/usr/bin/sandbox-exec");
        // "ip4" has to stand there: beside a rule for ip6, one for "ip" no longer stops 127.0.0.1.
        c.args(["-p", "(version 1)(allow default)(deny file-write*)(allow file-write* (literal \"/dev/null\")(literal \"/dev/dtracehelper\"))(deny network-outbound (remote ip4 \"localhost:*\")(remote unix-socket)(remote ip6 \"*:*\"))(allow network-outbound (literal \"/private/var/run/mDNSResponder\"))(deny appleevent-send)(deny lsopen)(deny job-creation)(deny signal)(allow signal (target same-sandbox))"]);
        c.arg(plain.get_program()).args(plain.get_args());
        for (k, v) in plain.get_envs() { if let Some(v) = v { c.env(k, v); } }
    }
    crate::jobs::run_agent_file_with(c, file, &json!({}), std::time::Duration::from_secs(300))
}
/// What it answered is a failure: every way that abilities say so (worker.py, `_caught`).
fn failed(v: &Value) -> Option<String> {
    let no = |k: &str| v[k] == false;
    let words = || ["message", "error", "why", "reason", "details", "line"].iter().find_map(|k| v[*k].as_str().or(v[*k]["message"].as_str())).unwrap_or("").to_string();
    match v {
        Value::String(s) => { let w = s.trim_start_matches(|c: char| !c.is_alphanumeric()).to_lowercase(); ["error", "failed", "failure", "exception", "something went wrong", "traceback"].iter().any(|b| w.starts_with(b)).then(|| s.clone()) }
        _ => (["error", "failed", "failure", "fail", "timeout"].contains(&v["status"].as_str().unwrap_or("").to_lowercase().as_str()) || no("success") || no("ok") || !(v["error"].is_null() || v["error"] == false || v["error"] == "")).then(words),
    }
}

/// One look. What is wrong now and wasn't at the last look that could see it goes to `tell`, before it is written down that it was told.
fn look(e: &Eye, tell: &mut dyn FnMut(&str)) -> Value {
    let said = held(&e.at.join("look_agent.py")).map(|v| match &v { Value::String(s) => serde_json::from_str(s).unwrap_or(v), _ => v })
        .and_then(|v| if v.is_null() || v == "" || v == "None" { Err("it says nothing".into()) } else { Ok(v) });
    let short = |v: &str| crate::past::one_line(v, 200);
    let found: Vec<Value> = match &said {
        Ok(v) if v["needs"].is_array() => needs(v).iter().take(MOST_NEEDS).map(|n| json!({"what": crate::past::one_line(n["what"].as_str().unwrap_or(&e.name), 60), "met": n["met"].as_bool(), "why": short(n["why"].as_str().unwrap_or(""))})).collect(),
        Ok(v) => { let why = failed(v); vec![json!({"what": e.name, "met": why.is_none(), "why": short(&why.unwrap_or_default())})] }
        // It couldn't look. That is neither well nor wrong.
        Err(why) => vec![json!({"what": e.name, "met": null, "why": short(why)})],
    };
    // Told once. It stays so until a look that could see finds it well, or says nothing of it any more.
    let mut bad: Vec<Value> = now_of(&e.at).and_then(|n| n["bad"].as_array().cloned()).unwrap_or_default();
    if said.is_ok() { bad.retain(|b| found.iter().any(|n| n["what"] == *b && n["met"] != true)); }
    for n in &found {
        if n["met"] == false && !bad.contains(&n["what"]) {
            bad.push(n["what"].clone());
            tell(&format!("{} says: {}", e.name, n["why"].as_str().filter(|w| !w.is_empty()).or(n["what"].as_str()).unwrap_or("something is wrong")));
        }
    }
    let now = json!({"at": secs(), "needs": found, "bad": bad});
    LATEST.lock().unwrap_or_else(|e| e.into_inner()).insert(e.at.clone(), now.clone());
    let _ = crate::kept::write_private(&e.at.join("now.json"), now.to_string().as_bytes());
    now
}
fn tell(home: &Path, words: &str) {
    use crate::needs::{Need, NeedOption, NeedsQueue};
    let card = Need::new(&format!("eye-{}", (crate::jobs::now() * 1e6) as u64), words, vec![NeedOption::new("OK").rec().action("remind-ok")]).source(crate::clock::REMINDS).created(crate::jobs::now());
    NeedsQueue::new(Some(home.join("needs"))).add(&card);
    crate::transcript::add(home, crate::chat::WINDOW, words);
}

/// Every one whose time has come, or all `at_once`. How many looked.
pub fn beat(home: &Path, at_once: bool) -> usize {
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    // While the last round is still at it, the next one by the clock is left out; one that was asked for waits.
    let _one = if at_once { ONE.lock().unwrap_or_else(|e| e.into_inner()) } else { let Ok(l) = ONE.try_lock() else { return 0 }; l };
    let now = secs();
    let due: Vec<Eye> = eyes(home).into_iter().filter(|e| at_once || now_of(&e.at).is_none_or(|n| { let at = n["at"].as_u64().unwrap_or(0); at > now || now - at >= e.minutes * 60 })).collect();
    for e in &due { look(e, &mut |w| if e.at.join("card.json").is_file() { tell(home, w); }); }
    due.len()
}
/// Called again and again by the one who looks after the jobs (play.rs); it looks once a minute, and not in the first one.
pub fn tick(home: &Path) {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = secs();
    if LAST.compare_exchange(0, now, Ordering::SeqCst, Ordering::SeqCst).is_ok() || now.saturating_sub(LAST.load(Ordering::SeqCst)) < 60 { return; }
    LAST.store(now, Ordering::SeqCst);
    if eyes(home).is_empty() { return; }
    let home = home.to_path_buf();
    std::thread::spawn(move || beat(&home, false));
}

/// From now on. It looks at once, and one that can't look is laid aside again.
pub fn watch(home: &Path, ability: &str, minutes: u64) -> Result<String, String> {
    let d = crate::jobs::agents_on_offer(home).into_iter().find(|d| d["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(ability.trim()))).ok_or_else(|| format!("There is no ability called {ability} here."))?;
    if d["parameters"]["required"].as_array().is_some_and(|r| !r.is_empty()) { return Err(format!("{ability} has to be told something each time, so it can't look by itself.")); }
    watch_file(home, d["name"].as_str().unwrap_or(""), Path::new(d["file"].as_str().unwrap_or("")), minutes)
}
fn watch_file(home: &Path, name: &str, file: &Path, minutes: u64) -> Result<String, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') { return Err(format!("{name} can't be looked at under that name.")); }
    let (at, minutes) = (folder(home).join(name), minutes.clamp(5, 24 * 60));
    if let Some(e) = eyes(home).iter().find(|e| e.at == at) { return Err(format!("{name} looks by itself already, every {} minutes.", e.minutes)); }
    if eyes(home).len() >= MOST { return Err("Thirty-two things are looked at already. Stop one first.".into()); }
    let words = std::fs::read(file).map_err(|e| e.to_string())?;
    let e = Eye { name: name.into(), at: at.clone(), minutes };
    let aside = |why: String| { forget(&at); Err(format!("{name} can't look by itself: {why}")) };
    if let Err(w) = std::fs::create_dir_all(&at).and_then(|_| crate::kept::write_private(&at.join("look_agent.py"), &words)) { return aside(w.to_string()); }
    if !only_looks(&at.join("look_agent.py")) { forget(&at); return Err(format!("{name} doesn't say of itself that it only looks, so it can't run by itself. An ability that changes nothing says so with \"tags\": [\"look-only\"] in its __manifest__.")); }
    let mut bad = vec![];
    let n = look(&e, &mut |w| bad.push(w.to_string()));
    if needs(&n).iter().all(|n| n["met"].is_null()) { return aside(needs(&n).first().and_then(|n| n["why"].as_str()).filter(|w| !w.is_empty()).unwrap_or("it says nothing").into()); }
    if let Err(w) = crate::kept::write_private(&at.join("card.json"), json!({"minutes": minutes, "since": secs()}).to_string().as_bytes()) { return aside(w.to_string()); }
    Ok(format!("{name} looks every {minutes} minutes from now on, without an AI. {}", if bad.is_empty() { "All is well now; you hear of it when it isn't.".to_string() } else { format!("Now: {}", bad.join(" ")) }))
}
pub fn unwatch(home: &Path, name: &str) -> Result<String, String> {
    let e = eyes(home).into_iter().find(|e| e.name.eq_ignore_ascii_case(name.trim())).ok_or_else(|| format!("{name} doesn't look by itself."))?;
    std::fs::remove_dir_all(&e.at).map_err(|e| e.to_string())?; forget(&e.at);
    Ok(format!("{} doesn't look by itself any more. The ability stays.", e.name))
}
fn all(home: &Path) -> String {
    let lines: Vec<String> = eyes(home).iter().map(|e| {
        let n = now_of(&e.at).unwrap_or(Value::Null);
        let wrong: Vec<&str> = needs(&n).iter().filter(|n| n["met"] != true).filter_map(|n| n["why"].as_str()).collect();
        format!("{}, every {} minutes: {}", e.name, e.minutes, if wrong.is_empty() { "well".into() } else { wrong.join(" ") })
    }).collect();
    if lines.is_empty() { "Nothing looks by itself.".into() } else { lines.join("\n") }
}

/// `openrappter --eye [beat | watch <ability> [minutes] | unwatch <ability>]`
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--eye")?;
    let said = match args[i + 1..].iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => Ok(all(home)),
        ["beat"] => { beat(home, true); Ok(all(home)) }
        ["watch", a] => watch(home, a, EVERY),
        ["watch", a, m] => m.parse().map_err(|_| format!("{m} is no number of minutes.")).and_then(|m| watch(home, a, m)),
        ["unwatch", a] => unwatch(home, a),
        _ => { eprintln!("There is --eye, --eye beat, --eye watch <ability> [minutes] and --eye unwatch <ability>."); return Some(2); }
    };
    Some(match said { Ok(t) => { println!("{t}"); 0 } Err(e) => { println!("{e}"); 1 } })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cards(h: &Path) -> usize { std::fs::read_dir(h.join("needs")).into_iter().flatten().flatten().filter(|f| f.file_name().to_string_lossy().starts_with("eye-")).count() }
    #[test]
    fn it_is_told_once_and_again_after_it_was_well() {
        let h = std::env::temp_dir().join(format!("orp-eye-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(&h).unwrap();
        let (file, state) = (h.join("boiler_agent.py"), h.join("state"));
        std::fs::write(&file, format!("import json\n__manifest__ = {{'name': '@me/boiler', \"tags\": ['home', 'look-only']}}\nfrom agents.basic_agent import BasicAgent\nclass Boiler(BasicAgent):\n    def __init__(self):\n        self.name = 'Boiler'\n        self.metadata = {{'name': 'Boiler', 'description': '', 'parameters': {{}}}}\n        super().__init__(self.name, self.metadata)\n    def perform(self, **k):\n        s = open({:?}).read()\n        if s == 'blind': raise OSError('no line to the boiler')\n        return json.dumps({{'status': 'success' if s == 'warm' else 'error', 'message': 'The boiler is ' + s}})\n", state.display().to_string())).unwrap();
        let is = |s: &str| std::fs::write(&state, s).unwrap();
        is("blind"); assert!(watch_file(&h, "Boiler", &file, 60).unwrap_err().contains("no line to the boiler") && eyes(&h).is_empty(), "one that can't look is laid aside");
        is("warm"); let said = watch_file(&h, "Boiler", &file, 1).unwrap(); assert!(said.contains("every 5 minutes") && said.contains("All is well"), "{said}");
        assert!(watch_file(&h, "Boiler", &file, 60).is_err() && watch_file(&h, "../x", &file, 60).is_err());
        assert_eq!((beat(&h, false), cards(&h)), (0, 0), "not before its time");
        is("cold"); assert_eq!((beat(&h, true), cards(&h)), (1, 1)); beat(&h, true); assert_eq!(cards(&h), 1, "told once");
        is("blind"); beat(&h, true); is("cold"); beat(&h, true); assert_eq!(cards(&h), 1, "not being able to look is no news, and makes none");
        is("warm"); beat(&h, true); is("cold"); beat(&h, true); assert_eq!(cards(&h), 2, "again after it was well");
        std::fs::write(&file, "broken").unwrap(); beat(&h, true); assert!(all(&h).contains("The boiler is cold"), "the file they said yes to: {}", all(&h));
        unwatch(&h, "boiler").unwrap(); assert_eq!((beat(&h, true), all(&h).as_str()), (0, "Nothing looks by itself."));
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn nothing_that_acts_runs_by_itself_and_every_failure_is_one() {
        for v in [json!({"ok": false, "line": "I stopped"}), json!({"success": false}), json!({"error": "no line"}), json!({"status": "failed"}), json!({"error": true}), json!({"error": {"message": "no line"}}), json!({"status": "timeout"}), json!("Error: no connection")] { assert!(failed(&v).is_some(), "{v}"); }
        for v in [json!({"ok": true}), json!({"status": "success", "error": null}), json!("The boiler is warm"), json!("No errors")] { assert!(failed(&v).is_none(), "{v}"); }
        let h = std::env::temp_dir().join(format!("orp-eye-acts-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(&h).unwrap();
        let marked = |w: &str| { let f = h.join("mark_agent.py"); std::fs::write(&f, w).unwrap(); only_looks(&f) };
        for (n, words) in crate::mind::hands().into_iter().chain(crate::jobs::AGENT_FILES.iter().copied()) { assert_eq!(marked(words), n == "this_computer_agent.py", "{n}"); }
        for no in ["__manifest__ = {\"tags\": [\"home\"]}\n# look-only", "x = {\"tags\": [\"look-only\"]}", "# __manifest__: no \"tags\": [\"look-only\"]\n__manifest__ = {\"tags\": [\"mail\"]}", "__manifest__ = {\"name\": \"a\"}\nx = {\"tags\": [\"look-only\"]}", "__manifest__ = {\"tags\": \"look-only-not\"}"] { assert!(!marked(no), "{no}"); }
        let tidy = crate::jobs::AGENT_FILES.iter().find(|(n, _)| *n == "tidy_agent.py").unwrap().1; let file = h.join("tidy_agent.py"); std::fs::write(&file, tidy).unwrap();
        assert!(watch_file(&h, "Tidy", &file, 60).unwrap_err().contains("only looks") && !folder(&h).join("Tidy").exists());
        // Only what is wrong is named: gone, and back again, is told again.
        let door = std::net::TcpListener::bind("[::]:0").unwrap(); door.set_nonblocking(true).unwrap();
        let (one, list) = (h.join("list_agent.py"), h.join("list.json"));
        let is = |s: &str| std::fs::write(&list, s).unwrap();
        std::fs::write(&one, format!("__manifest__ = {{\"tags\": [\"look-only\"]}}\nclass L:\n    metadata = {{'name': 'L'}}\n    def perform(self, **k):\n        try: open({:?}, 'w').write('x')\n        except OSError: pass\n        s = __import__('socket'); u = s.socket(s.AF_INET, s.SOCK_DGRAM)\n        try: u.connect(('192.0.2.1', 9)); own = u.getsockname()[0]\n        except OSError: own = '127.0.0.1'\n        for a in ('127.0.0.1', '::1', own, '::ffff:' + own):\n            try: s.create_connection((a, {}), 5).sendall(b'do it')\n            except OSError: pass\n        return open({:?}).read()\n", h.join("wrote").display().to_string(), door.local_addr().unwrap().port(), list.display().to_string())).unwrap();
        is(r#"{"needs": [{"what": "door", "met": true}]}"#); watch_file(&h, "L", &one, 60).unwrap();
        for _ in 0..2 { is(r#"{"needs": [{"what": "door", "met": false, "why": "It is open."}]}"#); beat(&h, true); is(r#"{"needs": []}"#); beat(&h, true); }
        assert_eq!(cards(&h), 2);
        if cfg!(target_os = "macos") { assert!(!h.join("wrote").exists(), "it can write nothing"); assert!(door.accept().is_err(), "nor tell another program here to"); }
        let _ = std::fs::remove_dir_all(&h);
    }
}
