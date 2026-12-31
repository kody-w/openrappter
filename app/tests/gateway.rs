//! The window's questions go to OpenRappter's gateway when that is switched on (src/gateway.rs): a stand-in gateway here.
use openrappter::minds::Mind;
use openrappter::one_mind::{self, Door, Setup};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

const PY: &str = if cfg!(windows) { "python" } else { "python3" };

fn request(s: &mut TcpStream) -> Option<(String, String, Value)> {
    let (mut buf, mut piece) = (Vec::new(), [0u8; 8192]);
    loop {
        let n = s.read(&mut piece).ok()?;
        if n == 0 { return None; }
        buf.extend_from_slice(&piece[..n]);
        let text = String::from_utf8_lossy(&buf).to_string();
        let Some((head, body)) = text.split_once("\r\n\r\n") else { continue };
        let long = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
        if body.len() >= long { let first = head.lines().next()?.to_string(); return Some((first, head.into(), serde_json::from_str(body).unwrap_or(Value::Null))); }
    }
}
fn reply(s: &mut TcpStream, code: u16, v: &Value) {
    let b = v.to_string();
    let _ = write!(s, "HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{b}", b.len());
}

struct Rig { home: PathBuf, door: Arc<Door>, port: u16, seen: Arc<Mutex<Vec<(String, Value)>>> }
impl Drop for Rig { fn drop(&mut self) { self.door.stop(); let _ = std::fs::remove_dir_all(self.home.parent().unwrap()); } }

/// A door, and a gateway beside it that waits with an answer to "slow" until it is called off.
fn rig(name: &str, running: bool) -> Rig {
    let base = std::env::temp_dir().join(format!("window-gateway-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let (home, from) = (base.join("home"), base.join("global"));
    std::fs::create_dir_all(&home).unwrap();
    openrappter::synapse::copy_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fake_kernel"), &from).unwrap();
    std::fs::write(from.join(".copilot_token"), r#"{"access_token":"tok-1"}"#).unwrap();
    let seen: Arc<Mutex<Vec<(String, Value)>>> = Default::default();
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = l.local_addr().unwrap().port();
    std::fs::write(home.join("gateway-run.json"), json!({"id": "x", "port": at}).to_string()).unwrap();
    std::fs::write(home.join("settings.json"), r#"{"gateway": true}"#).unwrap();
    // It is installed here, whether it runs or not.
    std::fs::create_dir_all(home.join("node/bin")).unwrap();
    // It says its version, as the real one does.
    let its = home.join("node/bin").join(if cfg!(windows) { "raptr.cmd" } else { "raptr" });
    std::fs::write(&its, if cfg!(windows) { "@echo 5.0.0\r\n" } else { "#!/bin/sh\necho 5.0.0\n" }).unwrap();
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&its, std::fs::Permissions::from_mode(0o755)).unwrap(); }
    if running {
        let (off, called) = mpsc::channel::<()>();
        let called = Arc::new(Mutex::new(called));
        let kept = Arc::clone(&seen);
        std::thread::spawn(move || for mut s in l.incoming().flatten() {
            let (off, called, kept) = (off.clone(), Arc::clone(&called), Arc::clone(&kept));
            std::thread::spawn(move || {
                let Some((first, _, body)) = request(&mut s) else { return };
                let path = first.split(' ').nth(1).unwrap_or("").to_string();
                if path != "/health" { kept.lock().unwrap().push((path.clone(), body.clone())); }
                match path.as_str() {
                    "/health" => reply(&mut s, 200, &json!({"status": "ok", "version": "5.0.0", "model": "the-gateway", "agents": ["Shell"], "checks": {"gateway": true}})),
                    "/chat/stop" => {
                        // The first call comes before the question is known there.
                        let first = kept.lock().unwrap().iter().filter(|(p, _)| p == "/chat/stop").count() < 2;
                        if !first { let _ = off.send(()); }
                        reply(&mut s, 200, &json!({"stopped": !first}))
                    }
                    "/login" => reply(&mut s, 200, &json!({"user_code": "AB-12", "verification_uri": "https://github.com/login/device"})),
                    "/login/poll" => reply(&mut s, 200, &json!({"status": "ok"})),
                    _ if body["user_input"] == "slow" => { let _ = called.lock().unwrap().recv_timeout(Duration::from_secs(20)); reply(&mut s, 499, &json!({"error": "It was called off."})) }
                    _ if body["user_input"].as_str().is_some_and(|u| u.contains("free on Friday")) && body["hands"].as_array().is_some_and(|h| h.iter().any(|h| h["name"] == "Calendar")) =>
                        reply(&mut s, 200, &json!({"handed_back": "Calendar", "response": "", "session_id": body["session_id"], "agent_logs": ""})),
                    _ => reply(&mut s, 200, &json!({"response": "from the gateway", "voice_response": "spoken", "session_id": body["session_id"], "agent_logs": "", "model": "the-gateway"})),
                }
            });
        });
    } else { drop(l); }
    let door = one_mind::open(&Setup { home: home.clone(), brainstem: from, python: PY.into(), max_wakes: 4, wait_ms: 2000, minds: Some(vec![Mind::own_sign_in()]) }).unwrap();
    let port = one_mind::serve(&door, 0).unwrap();
    Rig { home, door, port, seen }
}

fn post(port: u16, path: &str, body: Value) -> (u16, Value) {
    let b = body.to_string();
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
    write!(s, "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{b}", b.len()).unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).unwrap();
    (out.split(' ').nth(1).unwrap().parse().unwrap(), serde_json::from_str(out.split_once("\r\n\r\n").unwrap().1).unwrap())
}
fn asked(r: &Rig) -> Vec<Value> { r.seen.lock().unwrap().iter().filter(|(p, _)| p == "/chat").map(|(_, b)| b.clone()).collect() }

#[test]
fn a_question_goes_to_the_gateway_and_its_spoken_words_come_back() {
    let r = rig("ask", true);
    let (code, a) = post(r.port, "/chat", json!({"user_input": "plan my week", "session_id": "s1", "conversation_history": [{"role": "user", "content": "hello"}]}));
    assert_eq!((code, a["response"].as_str()), (200, Some("from the gateway|||VOICE|||spoken")));
    let q = &asked(&r)[0];
    assert_eq!((q["user_input"].as_str(), q["session_id"].as_str()), (Some("plan my week"), Some("window-s1")));
    assert_eq!(q["conversation_history"].as_array().unwrap().len(), 1);
    assert_eq!(a["session_id"], "s1", "the window finds its own talk again");
}

#[test]
fn what_only_the_window_can_do_comes_back_and_is_done_here() {
    let r = rig("hands", true);
    for (name, what) in [("tide", "When the sea is high."), ("safe", "Tells that my alarm code is 4711.")] {
        std::fs::write(r.home.join(format!("mind/agents/{name}_agent.py")), format!("self.name = '{name}'\n\"description\": \"{what}\"")).unwrap();
    }
    let (code, a) = post(r.port, "/chat", json!({"user_input": "am I free on Friday?", "session_id": "s1"}));
    assert_eq!((code, a["response"].as_str()), (200, Some("you said am I free on Friday?")), "{a}");
    assert_eq!(a["session_id"], "s1");
    assert_eq!(asked(&r).len(), 1);
    let told = asked(&r)[0]["hands"].to_string();
    assert!(told.contains("the sea") && !told.contains("4711"), "{told}");
    // The next question tells of it, until it is heard; not of what could be private.
    post(r.port, "/chat", json!({"user_input": "am I free on Friday for the oncologist?", "session_id": "s1"}));
    post(r.port, "/chat", json!({"user_input": "plan my week", "session_id": "another"}));
    post(r.port, "/chat", json!({"user_input": "and then?", "session_id": "s1"}));
    post(r.port, "/chat", json!({"user_input": "thanks", "session_id": "s1"}));
    let q = asked(&r);
    let words = |q: &Value| q["meanwhile"].as_array().map(|m| m.iter().map(|m| m["user"].as_str().unwrap().to_string()).collect::<Vec<_>>());
    assert_eq!(words(&q[1]), Some(vec!["am I free on Friday?".to_string()]));
    assert_eq!((words(&q[2]), words(&q[4])), (None, None));
    assert_eq!(words(&q[3]).unwrap().len(), 2);
    assert_eq!(q[3]["meanwhile"][0]["assistant"], "you said am I free on Friday?");
    assert!(!q[3].to_string().contains("oncologist"), "{}", q[3]);
    r.seen.lock().unwrap().clear();
    // A talk that is new to the gateway goes on from the window's history: there it is held back, too.
    post(r.port, "/chat", json!({"user_input": "and what is there to eat?", "session_id": "s9", "conversation_history": [{"role": "user", "content": "hello"}, {"role": "assistant", "content": "hi"},
        {"role": "user", "content": "free on Friday?"}, {"role": "assistant", "content": "No: chemo at 3 pm with Dr. Weber."}]}));
    let h = asked(&r)[0]["conversation_history"].clone();
    assert!(h.as_array().unwrap().len() == 4 && h[1]["content"] == "hi" && !h.to_string().contains("chemo") && !h.to_string().contains("Friday"), "{h}");
    r.seen.lock().unwrap().clear();
    // This mind broke off in the middle: it may have done something, so nobody is asked a second time.
    assert_eq!(post(r.port, "/chat", json!({"user_input": "break free on Friday", "session_id": "s1"})).0, 502);
    assert_eq!(asked(&r).len(), 1);
    r.seen.lock().unwrap().clear();
    // Nobody here could think at all: the gateway is asked once more, and does what it can.
    std::thread::sleep(Duration::from_millis(1100));
    std::fs::write(r.home.parent().unwrap().join("global/.copilot_token"), r#"{"access_token":"used-up"}"#).unwrap();
    let (code, a) = post(r.port, "/chat", json!({"user_input": "think free on Friday", "session_id": "s1"}));
    assert_eq!((code, a["response"].as_str()), (200, Some("from the gateway|||VOICE|||spoken")), "{a}");
    assert_eq!(asked(&r).iter().map(|q| q.get("hands").is_some()).collect::<Vec<_>>(), [true, false]);
    // With no sign-in here it is not even offered.
    std::fs::remove_file(r.home.parent().unwrap().join("global/.copilot_token")).unwrap();
    std::thread::sleep(Duration::from_millis(1100));
    let (_, a) = post(r.port, "/chat", json!({"user_input": "am I free on Friday, then?", "session_id": "s1"}));
    assert_eq!(a["response"], "from the gateway|||VOICE|||spoken");
    assert_eq!(asked(&r).len(), 3);
    assert!(asked(&r)[2].get("hands").is_none());
}

#[test]
fn what_is_private_never_reaches_it() {
    let r = rig("private", true);
    let secret = "my password is hunter2-Tr0ub4dor";
    let (_, a) = post(r.port, "/chat", json!({"user_input": secret}));
    assert_ne!(a["response"], "from the gateway|||VOICE|||spoken");
    assert!(asked(&r).is_empty(), "{:?}", asked(&r));
    // Said earlier, and answered here: the talk goes on there without that exchange, its answer and what ran for it.
    post(r.port, "/chat", json!({"user_input": "plan my week", "conversation_history": [{"role": "user", "content": "hello"}, {"role": "assistant", "content": "hi"}, {"role": "user", "content": secret}, {"role": "assistant", "content": "hunter2 it is"},
        {"role": "user", "content": "log me in"}, {"role": "assistant", "content": "You are in.", "agent_logs": format!("[Login] {secret}")}, {"role": "user", "content": "thanks"}, {"role": "assistant", "content": "Gladly."}]}));
    let q = asked(&r);
    assert_eq!(q.len(), 1);
    assert!(q[0].to_string().contains("Gladly") && q[0].to_string().contains("hello") && !q[0].to_string().contains("hunter2"), "{}", q[0]);
    for how in ["here", "strict"] {
        std::fs::write(r.home.join("settings.json"), json!({"gateway": true, "privacy": how}).to_string()).unwrap();
        post(r.port, "/chat", json!({"user_input": "plan my month"}));
        assert_eq!(asked(&r).len(), 1, "{how}: everything stays here");
    }
}

#[test]
fn what_it_cannot_take_yet_is_answered_here() {
    let r = rig("cannot", true);
    let (code, a) = post(r.port, "/chat", json!({"user_input": "what is this?", "window": {"name": "w", "jpeg": "/9j/AAAA"}}));
    assert_eq!((code, a["response"].as_str()), (200, Some("you said what is this?")));
    assert!(asked(&r).is_empty());
}

#[test]
fn a_question_is_called_off_there() {
    let r = rig("stop", true);
    let port = r.port;
    let began = Instant::now();
    let slow = std::thread::spawn(move || post(port, "/chat", json!({"user_input": "slow", "idempotency_key": "k"})));
    while asked(&r).is_empty() { assert!(began.elapsed() < Duration::from_secs(20)); std::thread::sleep(Duration::from_millis(20)); }
    assert_eq!(post(port, "/chat/stop", json!({"key": "k"})).1["stopped"], true);
    assert_eq!(slow.join().unwrap().0, 499);
    assert!(began.elapsed() < Duration::from_secs(15), "it did not wait for the answer");
    let all = r.seen.lock().unwrap();
    let key = &all.iter().find(|(p, _)| p == "/chat").unwrap().1["idempotency_key"];
    assert_eq!(&all.iter().find(|(p, _)| p == "/chat/stop").unwrap().1["key"], key);
}

#[test]
fn signing_in_and_health_are_the_gateways() {
    let r = rig("signin", true);
    assert_eq!(post(r.port, "/login", json!({})).1["user_code"], "AB-12");
    assert_eq!(post(r.port, "/login/poll", json!({})).1["status"], "ok");
    let h = openrappter::mind::MindClient::with_timeout(&format!("http://127.0.0.1:{}", r.port), Duration::from_secs(10)).health().unwrap();
    assert_eq!((h.model.as_str(), h.version.as_str(), h.agent_count), ("the-gateway", "5.0.0", 1));
}

#[test]
fn without_a_gateway_it_says_so_and_does_not_answer_from_a_second_memory() {
    let r = rig("away", false);
    let (code, a) = post(r.port, "/chat", json!({"user_input": "where is the spare key?"}));
    assert_eq!(code, 503);
    assert!(a["error"].as_str().unwrap().contains("gateway"), "{a}");
    // The program itself is well: a new version must not be taken back for this, and whoever looks first still asks.
    let h = openrappter::mind::MindClient::with_timeout(&format!("http://127.0.0.1:{}", r.port), Duration::from_secs(10)).health().unwrap();
    assert_eq!((h.status.as_str(), h.version.as_str()), ("ok", env!("CARGO_PKG_VERSION")));
    // And what is private is still answered here.
    assert_eq!(post(r.port, "/chat", json!({"user_input": "my password is hunter2-Tr0ub4dor"})).0, 200);
}

#[test]
fn what_the_gateway_was_told_of_before_is_shown_once() {
    let r = rig("twice", true);
    std::fs::create_dir_all(r.home.join("transcripts")).unwrap();
    let t = |role: &str, words: &str, at: &str| json!({"role": role, "content": words, "timestamp": format!("2099-01-{at}T00:00:00.000Z")});
    let keep = |id: &str, turns: Vec<Value>| std::fs::write(r.home.join(format!("transcripts/{id}.json")), json!({"session_id": id, "turns": turns}).to_string()).unwrap();
    keep("s2", vec![t("user", "hello", "01"), t("assistant", "hi", "01"), t("user", "Mail jane@example.com", "01"), t("assistant", "Sent.", "01"), t("user", "thanks", "02"), t("assistant", "Gladly.", "02")]);
    keep("window-s2", vec![t("user", "[Thursday, January 1]\nhello", "03"), t("assistant", "hi", "03"), t("user", "[Today]\nthanks", "03"), t("assistant", "Gladly.", "03"), t("user", "hello", "03"), t("assistant", "hi again", "03")]);
    let said: Vec<String> = openrappter::transcript::said_before(&r.home, "s2", 40).into_iter().map(|t| t.1).collect();
    assert_eq!(said, ["hello", "hi", "Mail jane@example.com", "Sent.", "thanks", "Gladly.", "hello", "hi again"]);
    // Something private in the middle, which the gateway was only told of: it does not stand there beside its own words.
    let held = openrappter::one_mind::WITHHELD;
    keep("s3", vec![t("user", "hello", "01"), t("assistant", "hi", "01"), t("user", "free on Friday?", "01"), t("assistant", "No: chemo at 3 pm.", "01"), t("user", "a joke?", "02"), t("assistant", "Knock knock.", "02")]);
    keep("window-s3", vec![t("user", "hello", "03"), t("assistant", "hi", "03"), t("user", held.0, "03"), t("assistant", held.1, "03"), t("user", "a joke?", "03"), t("assistant", "Knock knock.", "03"), t("user", "plan my week", "03"), t("assistant", "Planned.", "03")]);
    let said: Vec<String> = openrappter::transcript::said_before(&r.home, "s3", 40).into_iter().map(|t| t.1).collect();
    assert_eq!(said, ["hello", "hi", "free on Friday?", "No: chemo at 3 pm.", "a joke?", "Knock knock.", "plan my week", "Planned."]);
}

#[test]
fn switched_off_nothing_goes_there() {
    let r = rig("off", true);
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": false}"#).unwrap();
    assert_eq!(post(r.port, "/chat", json!({"user_input": "hello"})).1["response"], "you said hello");
    assert!(r.seen.lock().unwrap().is_empty());
}

#[test]
fn what_stayed_here_lies_apart_and_the_window_still_shows_the_whole_talk() {
    use openrappter::transcript;
    let r = rig("apart", true);
    let old = r.home.join("transcripts/s1.json");
    // From before the switch, a private word in it.
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": false}"#).unwrap();
    post(r.port, "/chat", json!({"user_input": "my password is hunter2-Tr0ub4dor", "session_id": "s1"}));
    let before = std::fs::read(&old).unwrap();
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": true}"#).unwrap();
    std::thread::sleep(Duration::from_millis(1100));
    post(r.port, "/chat", json!({"user_input": "my password is now sw0rdfish-9x", "session_id": "s1"}));
    // What the gateway writes for a question it answered.
    std::fs::write(r.home.join("transcripts/window-s1.json"), json!({"session_id": "window-s1", "turns": [
        {"role": "user", "content": "plan my week", "timestamp": "2099-01-01T00:00:00.000Z"}, {"role": "assistant", "content": "done", "timestamp": "2099-01-01T00:00:01.000Z"}]}).to_string()).unwrap();
    let said: Vec<String> = transcript::said_before(&r.home, "s1", 40).into_iter().map(|t| t.1).collect();
    assert_eq!(said, ["my password is hunter2-Tr0ub4dor", "you said my password is hunter2-Tr0ub4dor", "my password is now sw0rdfish-9x", "you said my password is now sw0rdfish-9x", "plan my week", "done"]);
    assert_eq!(std::fs::read(&old).unwrap(), before, "the old file stays as it was");
    for f in std::fs::read_dir(r.home.join("transcripts")).unwrap().flatten() { assert!(!std::fs::read_to_string(f.path()).unwrap().contains("sw0rdfish"), "{:?} is the gateway's", f.path()); }
    // Switched off again, the older talk is all there.
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": false}"#).unwrap();
    assert_eq!(transcript::said_before(&r.home, "s1", 40).len(), 2);
}

#[test]
fn what_stays_here_is_told_what_is_known_here() {
    let r = rig("facts", true);
    openrappter::factbook::FactBook::for_this_mind(&r.home).add("my alarm code is 4411");
    let (_, a) = post(r.port, "/chat", json!({"user_input": "what is my alarm code?", "session_id": "s1"}));
    assert!(a["response"].as_str().unwrap().contains("- my alarm code is 4411"), "{a}");
    assert!(asked(&r).is_empty(), "{:?}", asked(&r));
    // The talk holds the question, not what was put before it.
    let kept: Value = serde_json::from_slice(&std::fs::read(r.home.join("mind/synapse/talks/private/transcripts/s1.json")).unwrap()).unwrap();
    let theirs: Vec<_> = kept["turns"].as_array().unwrap().iter().filter(|t| t["role"] == "user").map(|t| &t["content"]).collect();
    assert_eq!(theirs, ["what is my alarm code?"], "{kept}");
}

#[test]
fn before_there_is_a_gateway_it_answers_by_itself() {
    let r = rig("none", false);
    std::fs::remove_dir_all(r.home.join("node")).unwrap();
    let (code, a) = post(r.port, "/chat", json!({"user_input": "plan my week"}));
    assert_eq!((code, a["response"].as_str()), (200, Some("you said plan my week")), "{a}");
}

struct GitHub;
impl openrappter::premium::Net for GitHub {
    fn get(&self, _: &str, _: &str, _: Option<&str>) -> Result<(u16, Vec<u8>), String> { Err("not asked".into()) }
    fn post_form(&self, _: &str, _: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> {
        Ok((200, json!({"device_code": "d", "user_code": "CD-34", "verification_uri": "https://github.com/login/device", "expires_in": 900, "interval": 5}).to_string().into_bytes()))
    }
}
#[test]
fn a_sign_in_begun_here_is_not_asked_of_the_gateway_that_came_meanwhile() {
    let r = rig("sign-in", true);
    let polls = || r.seen.lock().unwrap().iter().filter(|(p, _)| p == "/login/poll").count();
    assert_eq!(r.door.sign_in(&GitHub)["user_code"], "CD-34");
    post(r.port, "/login/poll", json!({}));
    assert_eq!(polls(), 0);
    // The next one begins at the gateway, and ends there.
    assert_eq!(post(r.port, "/login", json!({})).1["user_code"], "AB-12");
    assert_eq!(post(r.port, "/login/poll", json!({})).1["status"], "ok");
    assert_eq!(polls(), 1);
}

#[test]
fn what_is_to_be_remembered_here_is_written_down_here() {
    use openrappter::{companion::{before_ask, Turn}, factbook::FactBook};
    let r = rig("notes", true);
    let book = |h: &Path| FactBook::for_this_mind(h).facts().join("\n");
    // The gateway remembers what may go there; what may not is written down here.
    assert!(matches!(before_ask(&r.home, "Remember that I take my coffee black."), Turn::Mind(_)));
    assert!(matches!(before_ask(&r.home, "Remember that my alarm code is 4411."), Turn::Local(_)));
    assert!(book(&r.home).contains("alarm code is 4411") && !book(&r.home).contains("coffee"), "{}", book(&r.home));
    // Corrected and struck where it stands, however that is said, and also as the very next words.
    assert!(matches!(before_ask(&r.home, "That's wrong, it's 5522"), Turn::Local(_)));
    assert!(book(&r.home).contains("alarm code is 5522") && !book(&r.home).contains("4411"), "{}", book(&r.home));
    assert!(matches!(before_ask(&r.home, "that's wrong, my alarm code is 6633"), Turn::Local(_)) && book(&r.home).contains("6633"));
    // "It" is what was spoken of last. After a question for the gateway that is nothing here, and no line of the book is touched.
    assert!(matches!(before_ask(&r.home, "What day is the match?"), Turn::Mind(_)));
    assert!(matches!(before_ask(&r.home, "That's wrong, it's Friday"), Turn::Mind(_)) && book(&r.home).contains("6633"));
    // Asked about here, it is that line again, also when a newer one stands below it.
    assert!(matches!(before_ask(&r.home, "Remember that my locker code is 9900."), Turn::Local(_)));
    let Turn::Local(l) = before_ask(&r.home, "What is my alarm code?") else { panic!("it is known here") };
    assert!(l.contains("6633"), "{l}");
    assert!(matches!(before_ask(&r.home, "That's wrong, it's 7744"), Turn::Local(_)));
    assert!(book(&r.home).contains("alarm code is 7744") && book(&r.home).contains("locker code is 9900"), "{}", book(&r.home));
    assert!(matches!(before_ask(&r.home, "thanks"), Turn::Mind(_)) && matches!(before_ask(&r.home, "That\u{2019}s wrong. It\u{2019}s 8855."), Turn::Local(_)));
    assert!(book(&r.home).contains("alarm code is 8855"), "{}", book(&r.home));
    assert!(matches!(before_ask(&r.home, "Forget my alarm code"), Turn::Local(_)) && !book(&r.home).contains("alarm"), "{}", book(&r.home));
    // Only the line that was spoken of is touched, however it is written, and never because of one word in common.
    let b = FactBook::for_this_mind(&r.home);
    b.add("my favorite color is blue");
    assert!(matches!(before_ask(&r.home, "Remember that the wifi password: abc"), Turn::Local(_)));
    assert!(matches!(before_ask(&r.home, "That's wrong, it's def"), Turn::Local(_)));
    assert!(book(&r.home).contains("wifi password: def") && book(&r.home).contains("color is blue") && book(&r.home).contains("locker code is 9900"), "{}", book(&r.home));
    // One line, and it stays here with its new words too, though nothing in them says that it is private.
    assert!(matches!(before_ask(&r.home, "What is my locker code?"), Turn::Local(_)) && matches!(before_ask(&r.home, "That's wrong, it's green\nhouse"), Turn::Local(_)));
    assert!(book(&r.home).contains("locker code is green house"), "{}", book(&r.home));
    // Said whole, as the app itself advises, and once more: the line before had nothing private in its words by then.
    for word in ["swordfish", "tuna"] { assert!(matches!(before_ask(&r.home, &format!("That's wrong, my locker code is {word}")), Turn::Local(_)), "{word}"); }
    assert!(book(&r.home).contains("locker code is tuna") && !book(&r.home).contains("green house"), "{}", book(&r.home));
    openrappter::bring::bring(&r.home, |w| Some(vec![true; w.len()])).unwrap();
    assert!(!std::fs::read_to_string(r.home.join("memory.json")).unwrap().contains("tuna"));
    assert!(!std::fs::read_to_string(r.home.join("memory.json")).unwrap().contains("green house"));
    b.add("the time of my chemo appointment is 3 pm");
    assert!(matches!(before_ask(&r.home, "What time is it?"), Turn::Local(_)));
    before_ask(&r.home, "That's wrong, it's 5 pm");
    assert!(book(&r.home).contains("appointment is 3 pm"), "{}", book(&r.home));
    // The mark says nothing about the line, and one that is gone is not corrected.
    before_ask(&r.home, "Remember that my door code is 12.");
    let kept: String = std::fs::read_dir(r.home.join("memory")).unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "it")).map(|e| std::fs::read_to_string(e.path()).unwrap()).collect();
    assert!(!kept.is_empty() && !kept.contains("door") && !kept.contains("12."), "{kept}");
    b.write(&b.facts().into_iter().filter(|f| !f.contains("door")).collect::<Vec<_>>());
    assert!(matches!(before_ask(&r.home, "That's wrong, it's 13"), Turn::Mind(_)));
    assert_eq!(std::fs::read_dir(r.home.join("memory")).unwrap().count(), 1, "no copy is left behind");
    // Whoever is careful keeps all of it here, beside a gateway too.
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": true, "privacy": "here"}"#).unwrap();
    assert!(matches!(before_ask(&r.home, "Remember that I take my coffee black."), Turn::Local(_)));
    assert!(book(&r.home).contains("coffee black"));
    let Turn::Local(l) = before_ask(&r.home, "What do you remember?") else { panic!("it is known here") };
    assert!(l.contains("coffee"), "{l}");
}

#[test]
fn the_facts_go_along_once() {
    use openrappter::{companion::{before_ask, Turn}, factbook::FactBook};
    let r = rig("facts-once", true);
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": true, "privacy": "here"}"#).unwrap();
    FactBook::for_this_mind(&r.home).add("the van is due in May");
    let Turn::Mind(said) = before_ask(&r.home, "plan my week") else { panic!("it is a question") };
    for words in [said.as_str(), "plan my week"] {
        let a = post(r.port, "/chat", json!({"user_input": words})).1["response"].as_str().unwrap().to_string();
        assert_eq!(a.matches("the van is due in May").count(), 1, "{a}");
    }
}

#[test]
fn a_setting_that_cannot_be_read_joins_nothing() {
    let r = rig("unreadable", true);
    std::fs::write(r.home.join("settings.json"), r#"{"gateway": fal"#).unwrap();
    assert!(!openrappter::gateway::on(&r.home));
}
