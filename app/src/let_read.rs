//! "Let me read it": the AI found a file or a folder that it was not given, and needs it. The person sees which, and one button
//! gives it, instead of having to look for it and drop it on the window. An AI only asks: what is read before that press is
//! nothing but the name it already had. Only in the person's own folders, nothing hidden, never a whole home or everything
//! that lands in Downloads. The question waits as `<home>/mind/lets/let-<n>.json`.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// A question nobody answered in this time is about a talk of long ago.
const WAITS: f64 = 600.0;
const MOST: usize = 12;

fn dir(home: &Path) -> PathBuf { home.join("mind").join("lets") }
fn is_id(id: &str) -> bool { id.strip_prefix("let-").is_some_and(|n| !n.is_empty() && n.len() < 40 && n.bytes().all(|b| b.is_ascii_digit() || b == b'-')) }
fn get(home: &Path, id: &str) -> Option<Value> { if !is_id(id) { return None; } serde_json::from_slice(&std::fs::read(dir(home).join(format!("{id}.json"))).ok()?).ok() }
fn gone(home: &Path, id: &str) { if is_id(id) { let _ = std::fs::remove_file(dir(home).join(format!("{id}.json"))); } }
fn save(home: &Path, v: &Value) -> bool {
    let Some(id) = v["id"].as_str().filter(|i| is_id(i)) else { return false };
    std::fs::create_dir_all(dir(home)).is_ok() && crate::kept::write_private(&dir(home).join(format!("{id}.json")), v.to_string().as_bytes()).is_ok()
}

/// What `name` is among the person's own files: a place from their home on, or a whole path in it.
fn place(mine: &Path, name: &str) -> Option<PathBuf> {
    let name = name.trim().trim_end_matches(['/', '\\']);
    if name.is_empty() { return None; }
    let p = match name.strip_prefix("~/") { Some(r) => mine.join(r), None => mine.join(name) };
    crate::given::may_be_given(mine, &p).then_some(p)
}

/// The AI asks. Several asks of one answer become one question (`fresh`), so each only writes its own down.
fn ask(mine: &Path, home: &Path, to: &str, names: &[String]) -> Option<usize> {
    let mut found: Vec<String> = vec![];
    for n in names.iter().take(MOST) {
        let p = place(mine, n)?;   // one of them is nowhere: then the person has to say where it is
        let p = p.to_string_lossy().into_owned();
        if !found.contains(&p) { found.push(p); }
    }
    if found.is_empty() { return None; }
    let now = crate::jobs::now();
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);   // two in one moment are two
    let v = json!({"id": format!("let-{}-{}-{}", (now * 1000.0) as u64, std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)), "at": now, "to": to, "paths": found, "shown": false});
    save(home, &v).then_some(found.len())
}

fn open(home: &Path) -> Vec<Value> {
    let mut v: Vec<Value> = std::fs::read_dir(dir(home)).into_iter().flatten().flatten().filter_map(|e| {
        let v = get(home, e.file_name().to_str()?.strip_suffix(".json")?)?;
        if crate::jobs::now() - v["at"].as_f64().unwrap_or(0.0) < WAITS { return Some(v); }
        gone(home, v["id"].as_str()?); None
    }).collect();
    v.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    v
}
fn card(mine: &Path, v: &Value) -> Value {
    let what: Vec<Value> = v["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|p| {
        let p = Path::new(p); let n = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let files = p.is_dir().then(|| crate::given::in_folder(p).map_or_else(|| "over 100 files".to_string(), |f| format!("{} file{}", f.len(), if f.len() == 1 { "" } else { "s" })));
        json!({"name": n(p), "in": p.parent().map(|d| if d.canonicalize().ok() == mine.canonicalize().ok() { "your home folder".into() } else { n(d) }).unwrap_or_default(), "files": files})
    }).collect();
    json!({"key": v["id"], "what": what})
}
/// What was asked for in this answer, for under it: once, and as one question.
pub fn fresh(home: &Path, to: &str) -> Option<Value> { fresh_in(&crate::needs::home(), home, to) }
fn fresh_in(mine: &Path, home: &Path, to: &str) -> Option<Value> {
    let mut all: Vec<Value> = open(home).into_iter().filter(|v| v["to"] == to).collect();
    if !all.iter().any(|v| v["shown"] == false) { return None; }
    // One that stood under an earlier answer and got no word is about that answer, not this one.
    all.retain(|v| if v["shown"] == true { gone(home, v["id"].as_str().unwrap_or("")); false } else { true });
    let mut paths: Vec<Value> = vec![];
    for v in &all { for p in v["paths"].as_array().into_iter().flatten() { if !paths.contains(p) { paths.push(p.clone()); } } gone(home, v["id"].as_str().unwrap_or("")); }
    // A file in a folder that is asked for too needs no line of its own.
    let dirs: Vec<PathBuf> = paths.iter().filter_map(Value::as_str).map(PathBuf::from).filter(|p| p.is_dir()).collect();
    paths.retain(|p| p.as_str().is_some_and(|p| !dirs.iter().any(|d| Path::new(p) != d && Path::new(p).starts_with(d))));
    paths.truncate(MOST);
    let mut one = all.pop()?;
    one["paths"] = json!(paths); one["shown"] = json!(true);
    save(home, &one).then(|| card(mine, &one))
}

/// The window's words, `let-yes` and `let-no`. They come from there and from nowhere else.
pub fn handle(home: &Path, m: &Value) -> Value { handled(&crate::needs::home(), home, m) }
fn handled(mine: &Path, home: &Path, m: &Value) -> Value {
    let id = m["key"].as_str().unwrap_or("");
    let Some(v) = get(home, id).filter(|v| crate::jobs::now() - v["at"].as_f64().unwrap_or(0.0) < WAITS) else { return json!({"ok": true, "sentence": "That is some time ago. Ask me again."}) };
    gone(home, id);
    if m["t"] != "let-yes" { return json!({"ok": true, "sentence": "I leave it closed."}); }
    // Looked at again: what lies there now may be a link to somewhere else.
    let paths: Vec<String> = v["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|p| crate::given::may_be_given(mine, Path::new(p))).map(String::from).collect();
    let names = crate::given::hand(home, v["to"].as_str().unwrap_or(""), &paths);
    if names.is_empty() { return json!({"ok": true, "sentence": "It isn't there any more."}); }
    let short: Vec<String> = paths.iter().map(|p| Path::new(p).file_name().unwrap_or_default().to_string_lossy().into_owned()).collect();
    json!({"ok": true, "sentence": format!("I can read {}.", short.join(", ")), "go": format!("You may read {} now. Go on with what I asked.", short.join(", "))})
}

/// `openrappter --let-read '["proj", "inbox/a.txt"]'`: for the abilities, which only ask.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--let-read")?;
    let names: Vec<String> = args.get(i + 1).and_then(|a| serde_json::from_str(a).ok()).unwrap_or_default();
    let (to, job) = crate::play::who_here(home);
    // At night nobody sits there to press it.
    Some(match job.is_empty().then(|| ask(&crate::needs::home(), home, &to, &names)).flatten() {
        Some(n) => { println!("{}", json!({"asked": n, "note": "The window asks the person with one button whether you may read it. Say in one line what you need it for; never ask them to drop it or to paste it, and do not guess what is in it. When they press it you go on by yourself."})); 0 }
        None => { println!("{}", json!({"error": "It can't be asked for by that name."})); 1 }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_reads_what_it_found_only_after_the_press() {
        let h = std::env::temp_dir().join(format!("let-read-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let mine = h.join("me"); let home = h.join("app");
        for d in ["proj", ".ssh", "Library/Mail", "Downloads"] { std::fs::create_dir_all(mine.join(d)).unwrap(); }
        for f in ["proj/calc.py", "proj/test_calc.py", ".ssh/key", "Library/Mail/a.txt", "Downloads/bill.txt", "note.txt"] { std::fs::write(mine.join(f), "x").unwrap(); }
        std::fs::create_dir_all(&home).unwrap(); let mine = mine.canonicalize().unwrap();
        let ask = |n: &[&str]| ask(&mine, &home, "a", &n.iter().map(|n| n.to_string()).collect::<Vec<_>>());
        for bad in [".ssh/key", ".ssh", "Library/Mail/a.txt", "Library", "Downloads", "", "~/", "none.txt", "../x", "/etc/hosts", "proj/../.ssh/key"] { assert!(ask(&[bad]).is_none(), "{bad}"); }
        assert!(fresh_in(&mine, &home, "a").is_none());
        // Three asks of one answer are one question, a file in a folder is no line of its own, and another raptr's is not shown here.
        assert_eq!((ask(&["proj/calc.py"]), ask(&["proj"]), ask(&["~/note.txt", "Downloads/bill.txt"])), (Some(1), Some(1), Some(2)));
        assert!(fresh_in(&mine, &home, "b").is_none());
        let c = fresh_in(&mine, &home, "a").unwrap();
        assert_eq!(c["what"], json!([{"name": "proj", "in": "your home folder", "files": "2 files"}, {"name": "note.txt", "in": "your home folder", "files": null}, {"name": "bill.txt", "in": "Downloads", "files": null}]));
        assert!(fresh_in(&mine, &home, "a").is_none(), "once"); assert!(crate::given::file(&home, "a", "calc.py").is_none(), "nothing is given yet");
        let say = |t: &str, c: &Value| handled(&mine, &home, &json!({"t": t, "key": c["key"]}));
        let r = say("let-yes", &c); assert!(r["go"].as_str().unwrap().contains("proj, note.txt, bill.txt"), "{r}");
        assert!(crate::given::file(&home, "a", "calc.py").is_some() && crate::given::file(&home, "a", "bill.txt").is_some() && crate::given::file(&home, "b", "calc.py").is_none());
        assert!(say("let-yes", &c)["go"].is_null(), "a word counts once");
        // No is no.
        std::fs::write(mine.join("two.txt"), "x").unwrap(); ask(&["two.txt"]).unwrap(); let c = fresh_in(&mine, &home, "a").unwrap();
        assert!(say("let-no", &c)["go"].is_null() && crate::given::file(&home, "a", "two.txt").is_none());
        // What became a link to a hidden place in the meantime is not opened.
        #[cfg(unix)] { ask(&["two.txt"]).unwrap(); let c = fresh_in(&mine, &home, "a").unwrap(); std::fs::remove_file(mine.join("two.txt")).unwrap(); std::os::unix::fs::symlink(mine.join(".ssh/key"), mine.join("two.txt")).unwrap(); assert!(say("let-yes", &c)["go"].is_null()); }
        let _ = std::fs::remove_dir_all(&h);
    }
}
