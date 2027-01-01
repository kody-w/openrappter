//! The one window: a chat thread (ui/chat.html, UI-SPEC locked 2026-12-11). This is the app's side of its bridge.
//! Words go to the same front desk as the command line (`packs/front_desk.py --json`); the inbox is fix-voice's
//! (`inbox.rs`, read from the Record, the one event log), and approve, edit and discard are written there too.
//! Pack names never reach the page.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const PAGE: &str = include_str!("../ui/chat.html");

/// Words the person never sees: pack ids map to what the result is.
fn title_for(pack: &str) -> &'static str {
    match pack { "daily-ops" => "Plan", "research" => "Fact-check", "personal-twin" => "Draft", "data" => "Answer",
                 "dev" => "Check", "launch" => "Launch plan", "company" => "Company plan", _ => "Result" }
}

/// Turns the front desk's printed answer (lines, a blank line, then "Receipt <id>: ... Proof: <path>") into the
/// thread's answer: one sentence, a card, the receipt, and one next step.
pub fn answer_from_text(words: &str, ok: bool, text: &str, receipt: Option<Value>) -> Value {
    let mut lines: Vec<&str> = text.lines().collect();
    let rline = lines.iter().rposition(|l| l.starts_with("Receipt "));
    let proof = rline.and_then(|i| lines[i].rsplit_once("Proof: ").map(|(_, p)| p.trim().to_string()));
    if let Some(i) = rline { lines.truncate(i); }
    while lines.last().map(|l| l.trim().is_empty()).unwrap_or(false) { lines.pop(); }
    let sentence = lines.first().map(|s| s.trim().to_string()).unwrap_or_default();
    if !ok || rline.is_none() { return json!({"ok": false, "sentence": if sentence.is_empty() { "I couldn't do that one.".into() } else { lines.join("\n") }}); }
    let rec = receipt.unwrap_or(Value::Null);
    let pack = rec["pack"].as_str().unwrap_or("");
    let preview: Vec<&str> = lines.iter().skip(1).map(|l| l.trim_end()).filter(|l| !l.trim().is_empty()).take(5).collect();
    let files: Vec<Value> = rec["files"].as_array().cloned().unwrap_or_default().iter().map(|f| {
        let p = f["path"].as_str().unwrap_or("");
        json!({"name": Path::new(p.trim_end_matches('/')).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), "sha256": f["sha256"]})
    }).collect();
    let steps: Vec<Value> = rec["steps"].as_array().cloned().unwrap_or_default().iter()
        .filter_map(|s| s["say"].as_str().or(s["what"].as_str()).map(|w| json!({"what": w}))).collect();
    let open = rec["saved"].as_str().or(rec["out"].as_str()).map(String::from).or_else(|| proof.clone());
    let mut a = json!({"ok": true, "sentence": sentence,
        "card": {"title": title_for(pack), "preview": preview.join("\n"), "open": open},
        "receipt": {"id": rec["id"], "path": proof, "steps": steps, "files": files}});
    if !words.starts_with("later ") {
        a["next"] = json!({"ask": "Want me to do this again tomorrow, in the background?", "yes": "Yes, later", "no": "No", "words": format!("later {words}")});
    }
    a
}

fn front_desk() -> Option<PathBuf> {
    crate::pack::packs_dir().or_else(|| Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("packs")))
        .map(|d| d.join("front_desk.py")).filter(|f| f.is_file())
}

/// Runs the words through the front desk (blocking; call off the main thread).
pub fn desk(words: &str, files: &[String], cwd: &Path) -> Value {
    let Some(fd) = front_desk() else { return json!({"ok": false, "sentence": "I can't find my helpers on this Mac, so I did nothing."}) };
    let mut w = words.trim().to_string();
    for f in files { if !w.contains(f.as_str()) { w.push(' '); w.push_str(f); } }
    let later = w.starts_with("later ");
    let mut cmd = std::process::Command::new(crate::pack::python_for(fd.parent().unwrap_or(Path::new("."))));
    cmd.arg(&fd).arg("--json");
    if later { cmd.arg("later").arg(w["later ".len()..].trim()); } else { cmd.arg(&w); }
    let out = match cmd.current_dir(cwd).stdin(std::process::Stdio::null()).output() {
        Ok(o) => o, Err(_) => return json!({"ok": false, "sentence": "I couldn't start Python to do that."}) };
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    if let Ok(v) = serde_json::from_str::<Value>(text.trim()) { if v.is_object() { return from_json(&w, v); } }
    if later {
        let job = text.split("(job ").nth(1).and_then(|s| s.split(')').next()).unwrap_or("").to_string();
        return json!({"ok": out.status.success(), "later": {"job": job}, "sentence": "Working on it, I'll put it in your inbox."});
    }
    let rec = text.lines().rev().find_map(|l| l.rsplit_once("Proof: ")).and_then(|(_, p)| std::fs::read(p.trim()).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    answer_from_text(&w, out.status.success(), &text, rec)
}

/// The conversation of the window's own box, kept as a brainstem.json (transcript.rs).
pub const WINDOW: &str = "openrappter-app";

/// One message from the window's box. The mind answers it, as through any other door, also what comes with files. Only
/// "later ..." is work for a helper.
pub fn answer(words: &str, files: &[String], cwd: &Path, mind: &str, home: &Path) -> Value { answer_after(None, words, files, cwd, mind, home) }
/// `heard`: the last answer was read aloud and cut off, and this is as much of it as the person heard.
pub fn answer_after(heard: Option<&str>, words: &str, files: &[String], cwd: &Path, mind: &str, home: &Path) -> Value {
    // Private words go to the mind, which keeps them here; a helper might ask an AI outside.
    if crate::one_mind::private(words, &crate::pack::python_for(&front_desk().and_then(|f| f.parent().map(Path::to_path_buf)).unwrap_or(".".into()))) {
        return ask_mind_as(words, mind, home, None, note(home, words, files, heard).as_deref());
    }
    if words.trim_start().starts_with("later ") {
        let done = desk(words, files, cwd);
        if !done["receipt"].is_null() || done["later"].is_object() || done["card"].is_object() { return done; }
    }
    ask_mind_as(words, mind, home, None, note(home, words, files, heard).as_deref())
}
/// The texts in a list the page sent.
pub fn list(v: &Value) -> Vec<String> { v.as_array().map(|f| f.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default() }
fn note(home: &Path, words: &str, files: &[String], heard: Option<&str>) -> Option<String> {
    crate::given::name_folders(home, &crate::herd::me(home), words);
    let given = crate::given::hand(home, &crate::herd::me(home), &[files.to_vec(), crate::given::named(words)].concat());
    let v: Vec<String> = [(!given.is_empty()).then(|| crate::given::note(&given)), heard.map(cut_off)].into_iter().flatten().collect();
    (!v.is_empty()).then(|| v.join("; and "))
}
/// What it is told when the person cut its voice off. Only the end of what they heard: the whole answer is in the talk.
pub fn cut_off(heard: &str) -> String {
    let w: Vec<&str> = heard.split_whitespace().collect();
    if w.is_empty() { return "the person cut you off before you had said a word of your last answer, so they heard none of it".into(); }
    let end = w[w.len().saturating_sub(12)..].join(" ").replace(['"', '(', ')'], "");
    format!("your last answer was read aloud and the person cut you off. They heard it as far as \"{end}\" and nothing after that. Do not begin it again; what they did not hear, they do not know")
}

/// What was said in the window before, also before a restart.
pub fn past(home: &Path) -> Value {
    json!({"turns": crate::transcript::shown_before(home, home, WINDOW, &crate::herd::me(home), 20).into_iter().map(|t| {
        let mut one = json!({"me": t["role"] == "user", "text": t["content"]});
        for k in ["page", "read", "by", "note"] { if !t[k].is_null() { one[k] = t[k].clone(); } }
        one
    }).collect::<Vec<_>>()})
}

/// `to`: another raptr's home (herd.rs), whose talk is its own. `note`: goes along for this turn only.
/// The pages it read go to the window with the answer; only those can be opened from there (thread_bridge.rs).
static SHOWN: std::sync::Mutex<std::collections::BTreeSet<String>> = std::sync::Mutex::new(std::collections::BTreeSet::new());
pub fn show_pages(p: Vec<Value>) -> Vec<Value> {
    let mut all = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
    if all.len() > 2000 { all.clear(); }
    all.extend(p.iter().filter_map(|x| x["url"].as_str().map(String::from)));
    p
}
pub fn was_shown(url: &str) -> bool { SHOWN.lock().unwrap_or_else(|e| e.into_inner()).contains(url) }

/// What the person hears when no sign-in here is good any more.
const TURNED_DOWN: &str = "GitHub no longer accepts my sign-in, so I need you to sign in again.";

pub fn ask_mind_as(words: &str, mind: &str, home: &Path, to: Option<&str>, note: Option<&str>) -> Value {
    // The first start on a new computer: the question waits until there is something to think with.
    let late = crate::own_brainstem::wait(std::time::Duration::from_secs(600)).then(crate::mind::own_mind_url);   // where it opened
    let mind = late.as_deref().unwrap_or(mind);
    let talks = to.map(|g| crate::herd::talks(home, g));
    // The mind keeps nothing between two asks, like any Brainstem: the talk so far goes along.
    let before = crate::transcript::turns_before(talks.as_deref().unwrap_or(home), WINDOW, 20);
    let client = crate::mind::MindClient::with_timeout(mind, crate::synapse::LONGEST + std::time::Duration::from_secs(150)).here();
    // Without what came with it (a file, the end of an answer read aloud) it could not be answered later.
    let keep = || to.is_none() && note.is_none() && crate::later::keep(home, words);
    match client.chat_to(to, words.trim(), Some(WINDOW), &before, note) {
        Ok(r) => {
            if to.is_none() { crate::later::answered(home, words); }
            let p = show_pages(crate::mind::pages(&r.agent_logs));
            let mut v = json!({"ok": true, "sentence": r.text});
            if !p.is_empty() { v["pages"] = p.into(); }
            // What it drew stands under its words (ui_page.rs).
            if let (words, Some(page)) = crate::ui_page::in_talk(home, &r.raw, &r.agent_logs) { v["sentence"] = json!(words); v["page"] = page; }
            let read = crate::filing::read_for(home, &to.map_or_else(|| crate::herd::me(home), String::from), &r.agent_logs);
            if !read.is_empty() { v["read"] = read.into(); }
            // What it proposes to move, with the button that does it.
            let f = crate::filing::all_fresh(home, to);
            if !f.is_empty() { v["filing"] = f.into(); }
            // What it did, with the way back of each.
            if let Some((first, did)) = crate::did::under(home, to, words, &r.agent_logs) { v["did"] = did.into(); if let Some(f) = first { v["sentence"] = f.into(); } }
            if let Some(k) = crate::did::kept_under(home, to, &r.agent_logs) { v["kept"] = k.into(); }
            // What it found and would like to read, with the button that gives it.
            if let Some(l) = crate::let_read::fresh(home, &to.map_or_else(|| crate::herd::me(home), String::from)) { v["let"] = l; }
            // The button it would press, and the yes that is needed for it.
            if let Some(p) = crate::press::fresh(home) { v["press"] = p; }
            // The small AI here answered because GitHub no longer accepts the sign-in: that is said, with the button.
            if crate::brainstem::turned_down(home) { v["again"] = json!(TURNED_DOWN); }
            v
        }
        Err(crate::mind::MindError::Hungry(_) | crate::mind::MindError::NoCopilot) =>
            json!({"ok": false, "fix": "signin", "sentence": if crate::brainstem::turned_down(home) { format!("{TURNED_DOWN} Nothing was done.") } else { "I'm not signed in yet, so I can't think. Nothing was done.".into() }}),
        // It has the question, but its answer did not come: some of the work may be done.
        Err(crate::mind::MindError::Unreachable(w)) if w.contains("timed out") => json!({"ok": false, "sentence": "This is taking very long, and I may still be working on it. Look before you ask for it again."}),
        Err(crate::mind::MindError::BadStatus(503)) if keep() => json!({"ok": false, "sentence": crate::later::KEPT}),
        Err(crate::mind::MindError::BadStatus(500..)) if keep() => json!({"ok": false, "sentence": format!("Something went wrong while I worked on it. {}", crate::later::TOO)}),
        Err(crate::mind::MindError::BadStatus(500..)) => json!({"ok": false, "sentence": "Something went wrong while I worked on it. Look what is done before you ask again."}),
        Err(crate::mind::MindError::Unreachable(_)) if crate::own_brainstem::words().is_some() => json!({"ok": false, "sentence": crate::own_brainstem::words()}),
        // It waits for the next AI that can (later.rs), and nobody has to ask again.
        Err(_) if keep() => json!({"ok": false, "sentence": crate::later::KEPT}),
        Err(_) => json!({"ok": false, "fix": "again", "sentence": "I couldn't think just now, so nothing was done."}),
    }
}

/// The front desk's JSON (`front_desk.py --json`), made to end with exactly one next step.
pub fn from_json(words: &str, mut v: Value) -> Value {
    if v.get("later").map(|l| l.is_object()).unwrap_or(false) {
        if v["sentence"].as_str().unwrap_or("").is_empty() { v["sentence"] = json!("Working on it, I'll put it in your inbox."); }
        return v;
    }
    if v["ok"] != true { v["next"] = Value::Null; return v; }
    let ask = v["next"]["ask"].as_str().unwrap_or("").to_string();
    v["next"] = if ask.to_lowercase().contains("approve") { json!({"ask": ask, "yes": "Open inbox", "no": "Not now", "inbox": true}) }
        else if !ask.is_empty() && v["next"]["words"].is_string() { json!({"ask": ask, "yes": v["next"]["yes"].as_str().unwrap_or("Yes, later"), "no": "No", "words": format!("later {}", v["next"]["words"].as_str().unwrap_or(""))}) }
        else if words.starts_with("later ") { Value::Null }
        else { json!({"ask": "Want me to do this again tomorrow, in the background?", "yes": "Yes, later", "no": "No", "words": format!("later {words}")}) };
    v
}

/// One waiting item as the page shows it. The title is what was made, never which pack made it.
fn item_json(home: &Path, e: &crate::record::Event) -> Value {
    let draft = e.refs.iter().find(|r| Path::new(r).is_file()).and_then(|r| std::fs::read_to_string(r).ok());
    let title = e.what.split(" (receipt ").next().unwrap_or(&e.what).trim().to_string();
    let preview: String = draft.as_deref().unwrap_or("").lines().filter(|l| !l.trim().is_empty()).take(8).collect::<Vec<_>>().join("\n");
    let preview = match preview.char_indices().nth(500) { Some((i, _)) => format!("{}\u{2026}", preview[..i].rsplit_once(char::is_whitespace).map_or(&preview[..i], |x| x.0)), None => preview };
    let mut v = json!({"id": e.time, "title": title, "preview": preview, "draft": draft, "time": e.time, "files": e.refs, "job": e.refs.first().and_then(|r| crate::play::of_result(home, r)), "page": e.refs.first().and_then(|r| crate::play::drew(home, r)), "filing": e.refs.first().and_then(|r| crate::play::of_result(home, r)).and_then(|j| crate::filing::of_job(home, &j)), "read": e.refs.first().map_or(vec![], |r| crate::play::read_of(home, r)), "pages": show_pages(e.refs.first().map_or(vec![], |r| crate::play::pages_of(home, r)))});
    // What it made in a talk and left for later: the files as under an answer. Only one plain text can be changed here.
    let made: Vec<Value> = e.refs.iter().filter_map(|r| crate::filing::waits(home, r)).collect();
    if !made.is_empty() {
        v["lies"] = json!(true); v["read"] = made.into();
        if e.refs.len() > 1 || !["txt", "md"].iter().any(|x| e.refs[0].to_lowercase().ends_with(&format!(".{x}"))) { v["draft"] = Value::Null; v["fixed"] = json!(true); }
    }
    v
}

const SIZES: [f64; 7] = [0.85, 1.0, 1.15, 1.3, 1.45, 1.6, 1.8];
/// How large the person wants the window's words.
pub fn text_size(home: &Path) -> f64 { std::fs::read_to_string(home.join("mind").join("text-size")).ok().and_then(|t| t.trim().parse().ok()).filter(|s| SIZES.contains(s)).unwrap_or(1.0) }
/// One step larger (1), smaller (-1), or as it comes (0).
pub fn text_size_by(home: &Path, by: i64) -> f64 {
    let at = SIZES.iter().position(|s| *s == text_size(home)).unwrap_or(1);
    let s = match by.signum() { 0 => 1.0, 1 => SIZES[(at + 1).min(SIZES.len() - 1)], _ => SIZES[at.saturating_sub(1)] };
    let _ = std::fs::create_dir_all(home.join("mind")); let _ = std::fs::write(home.join("mind").join("text-size"), s.to_string());
    s
}
/// Finished work waiting for a yes, newest first (fix-voice's inbox, read from the Record).
pub fn inbox(home: &Path) -> Vec<Value> {
    let mut w: Vec<Value> = crate::inbox::waiting(home).iter().map(|e| item_json(home, e)).collect();
    w.reverse();
    // Files that somebody was asked about and gave no word on. For the first minutes the question stands in the talk.
    w.extend(crate::filing::waiting(home, 600.0).into_iter().map(|f| json!({"id": f["key"], "only": true, "filing": f})));
    w.extend(crate::press::waiting(home).map(|p| json!({"id": p["key"], "only": true, "press": p})));
    w
}

/// Items that finished after `last` (an item id), each as a `{type:"done", item}` push for the page.
pub fn done_since(home: &Path, last: &str) -> Vec<Value> {
    crate::inbox::since(home, last).iter().map(|e| json!({"type": "done", "item": item_json(home, e)})).collect()
}

/// Approve, edit (new words written to the item's file, then approved) or discard one item, by its id.
/// Through fix-voice's inbox, so the Record says what happened; nothing is deleted.
pub fn act(home: &Path, item: &str, what: &str, text: Option<&str>) -> bool {
    if item.is_empty() || item.len() > 64 { return false; }
    let id = item.to_string();
    match what {
        "approve" => crate::inbox::approve(home, Some(&id)).is_ok(),
        "discard" => crate::inbox::discard(home, Some(&id)).is_ok(),
        "edit" => {
            let Some(e) = crate::inbox::waiting(home).into_iter().find(|e| e.time == id) else { return false };
            let Some(f) = e.refs.iter().find(|r| Path::new(r).is_file()).or(e.refs.first()) else { return false };
            if let Some(t) = text { if std::fs::write(f, t).is_err() { return false; } }
            let _ = crate::record::log_in(home, &crate::record::Event::new("you", "edited", &format!("Edited: {}", e.what)).refs(&e.refs));
            crate::inbox::approve(home, Some(&id)).is_ok()
        }
        _ => false,
    }
}

/// The answer to `{t:"hello"}`.
pub fn hello(home: &Path) -> Value { json!({"name": crate::name::get(home).unwrap_or_else(|| "Rappter".into()), "signed_in": crate::thread_bridge::signed_in(home), "inbox": inbox(home)}) }

/// The script that hands a reply to the page.
pub fn reply_script(id: &str, mut r: Value) -> String { r["id"] = json!(id); format!("window.rappter&&rappter.reply({r})") }
pub fn event_script(ev: &Value) -> String { format!("window.rappter&&rappter.event({ev})") }
/// The event in such a script, for another page of ours (the opening's).
pub fn event_in(js: &str) -> Option<Value> { serde_json::from_str(js.strip_prefix("window.rappter&&rappter.event(")?.strip_suffix(')')?).ok() }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_words_get_larger_step_by_step_and_stay_so() {
        let h = std::env::temp_dir().join(format!("text-size-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        assert_eq!(text_size(&h), 1.0); assert_eq!((text_size_by(&h, 1), text_size_by(&h, 1), text_size(&h)), (1.15, 1.3, 1.3));
        assert_eq!(text_size_by(&h, -1), 1.15); for _ in 0..9 { text_size_by(&h, 1); } assert_eq!((text_size(&h), text_size_by(&h, 0), text_size(&h)), (1.8, 1.0, 1.0));
        std::fs::write(h.join("mind/text-size"), "900").unwrap(); assert_eq!(text_size(&h), 1.0); let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn desk_text_becomes_sentence_card_receipt_next_without_pack_names() {
        let text = "Here's your week. 4 things are due Tue.\nMon  call landlord\nTue  pay rent\n\nReceipt ab12: daily ops ran on todo.md (sha256 9f2c1e0a); picked by rules. Proof: /h/receipts/ab12.json\n";
        let rec = json!({"id": "ab12", "pack": "daily-ops", "files": [{"path": "/u/todo.md", "sha256": "9f2c"}], "steps": [{"say": "sorted"}]});
        let a = answer_from_text("plan my week from todo.md", true, text, Some(rec));
        assert_eq!(a["sentence"], "Here's your week. 4 things are due Tue.");
        assert_eq!(a["card"]["title"], "Plan");
        assert_eq!(a["card"]["preview"], "Mon  call landlord\nTue  pay rent");
        assert_eq!(a["receipt"]["path"], "/h/receipts/ab12.json");
        assert_eq!(a["receipt"]["files"][0]["name"], "todo.md");
        assert_eq!(a["next"]["words"], "later plan my week from todo.md");
        assert!(!a.to_string().contains("daily"));
    }
    #[test]
    fn json_answers_end_with_one_next_step() {
        let v = from_json("draft a reply to message.txt", json!({"ok": true, "sentence": "Drafted.", "card": {"title": "Reply draft"}, "next": {"ask": "Approve the draft?", "yes": null, "words": "It's waiting in your inbox."}}));
        assert_eq!(v["next"]["inbox"], true);
        let v = from_json("plan my week from todo.md", json!({"ok": true, "sentence": "Here.", "next": {"ask": null}}));
        assert_eq!(v["next"]["words"], "later plan my week from todo.md");
        let v = from_json("hm", json!({"ok": false, "sentence": "Which file?", "next": {"ask": "Which file?", "words": "plan my week from todo.md"}}));
        assert!(v["next"].is_null());
    }
    /// A mind that answers one question, and hands back what it was asked.
    fn mind(status: &'static str, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        (url, std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let (mut got, mut b) = (Vec::new(), [0u8; 4096]);
            loop {
                let n = s.read(&mut b).unwrap(); got.extend_from_slice(&b[..n]);
                let t = String::from_utf8_lossy(&got).to_string();
                let want = t.to_lowercase().split("content-length:").nth(1).and_then(|x| x.lines().next().and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                if n == 0 || t.split_once("\r\n\r\n").map(|(_, x)| x.len() >= want).unwrap_or(false) { break; }
            }
            s.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).unwrap();
            String::from_utf8_lossy(&got).to_string()
        }))
    }
    #[test]
    fn words_no_helper_knows_go_to_the_mind_in_one_kept_conversation() {
        let (url, asked) = mind("200 OK", r#"{"response":"391","session_id":"openrappter-app"}"#);
        let a = answer("what is 17 times 23", &[], Path::new("/"), &url, Path::new("/nowhere"));
        assert_eq!((a["ok"].as_bool(), a["sentence"].as_str()), (Some(true), Some("391")));
        let asked = asked.join().unwrap();
        assert!(asked.contains("17 times 23") && asked.contains("openrappter-app"), "{asked}");
    }
    #[test]
    fn the_window_goes_on_where_it_was_and_the_mind_is_told_what_was_said() {
        let h = std::env::temp_dir().join(format!("orp-chat-past-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&h);
        assert_eq!(past(&h), json!({"turns": []}));
        crate::transcript::keep(&h, WINDOW, false, "hi", &json!({"response": " Hello. ", "model": "m"}), &serde_json::Value::Null);
        assert_eq!(past(&h), json!({"turns": [{"me": true, "text": "hi"}, {"me": false, "text": "Hello."}]}));
        let (url, asked) = mind("200 OK", r#"{"response":"ok","session_id":"openrappter-app"}"#);
        answer("asdfadsf", &[], Path::new("/"), &url, &h);
        let asked = asked.join().unwrap();
        assert!(asked.contains("Hello.") && asked.contains("asdfadsf"), "{asked}");
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn a_mind_that_fails_is_said_plainly() {
        let (url, asked) = mind("502 Bad Gateway", r#"{"error":"Copilot token expired"}"#);
        let a = answer("asdfadsf", &[], Path::new("/"), &url, Path::new("/nowhere"));
        assert!(a["fix"] == "signin" && a["sentence"].as_str().unwrap().contains("not signed in"), "one press mends it, no command to type: {a}");
        asked.join().unwrap();
        assert!(answer("asdfadsf", &[], Path::new("/"), "http://127.0.0.1:0", Path::new("/nowhere"))["sentence"].as_str().unwrap().contains("couldn't think"));
    }
    #[test]
    fn whatever_is_asked_also_about_a_file_goes_to_the_mind() {
        let d = std::env::temp_dir().join(format!("orp-chat-file-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("todo.md"), "- [ ] call the bank").unwrap();
        // Words that a helper once took for its own: "Here is the plan for today", "Which file has your numbers?".
        let todo = d.join("todo.md").to_string_lossy().into_owned();
        for w in ["What does this say, and what do I have to do today?", "plan my week from todo.md", "Learn to count the days until a date", "How many days from 24 December 2026 until 21 June 2027?", "who are you", "what is in ./"] {
            let (url, asked) = mind("200 OK", r#"{"response":"the mind","session_id":"openrappter-app"}"#);
            assert_eq!(answer(w, std::slice::from_ref(&todo), &d, &url, Path::new("/nowhere"))["sentence"], "the mind", "{w}");
            asked.join().unwrap();
        }
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn no_receipt_is_a_plain_failure() {
        let a = answer_from_text("hm", false, "I'm not sure what you'd like me to do with that.\n", None);
        assert_eq!(a["ok"], false);
        assert!(a.get("card").is_none());
    }
    #[test]
    fn inbox_is_the_records_waiting_items_and_acts_go_back_to_it() {
        let h = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("orp-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(&h).unwrap();
        let (a, b) = (h.join("reply.md"), h.join("plan.md"));
        std::fs::write(&a, "Hi Sam,\nrent is on its way.").unwrap();
        std::fs::write(&b, "Mon: call").unwrap();
        crate::record::log_in(&h, &crate::record::Event::new("Personal Twin", "pack", "Drafted a reply (receipt x)").refs(&[a.to_string_lossy().to_string()])).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        crate::record::log_in(&h, &crate::record::Event::new("Daily Ops", "pack", "Planned your week").refs(&[b.to_string_lossy().to_string()])).unwrap();
        let i = inbox(&h);
        assert_eq!(i.len(), 2);
        assert_eq!(i[1]["title"], "Drafted a reply");
        assert!(!i.iter().any(|x| x.to_string().contains("Personal Twin") || x.to_string().contains("Daily Ops")));
        let (draft, plan) = (i[1]["id"].as_str().unwrap().to_string(), i[0]["id"].as_str().unwrap().to_string());
        assert_eq!(done_since(&h, &draft)[0]["item"]["id"], plan);
        assert!(act(&h, &draft, "edit", Some("Hi Sam, sorry it's late.")));
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "Hi Sam, sorry it's late.");
        assert!(act(&h, &plan, "discard", None));
        assert!(!act(&h, &plan, "rm -rf", None));
        assert!(inbox(&h).is_empty());
        let _ = std::fs::remove_dir_all(&h);
    }
}
