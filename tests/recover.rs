//! #483: when the creature's own mind dies mid-talk, it is started again without a click and the same ask is
//! answered by it, with the talk so far. A pretend Brainstem on a real port stands in for the kernel.
use openrappter::driver::{Brainstems, MindLink};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

/// A Brainstem on `port` that answers /health and /chat; each /chat body is kept in `seen`.
fn brainstem(port: u16, seen: Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind(("127.0.0.1", port)).unwrap();
    std::thread::spawn(move || for c in l.incoming().flatten() {
        let mut c = c; let mut got = vec![]; let mut buf = [0u8; 4096];
        loop {
            match c.read(&mut buf) { Ok(0) | Err(_) => break, Ok(n) => got.extend_from_slice(&buf[..n]) }
            let text = String::from_utf8_lossy(&got).to_string();
            let Some(end) = text.find("\r\n\r\n") else { continue };
            let len = text.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
            if got.len() >= end + 4 + len { break; }
        }
        let text = String::from_utf8_lossy(&got).to_string();
        let body = if text.starts_with("POST /chat") {
            seen.lock().unwrap().push(text[text.find("\r\n\r\n").unwrap() + 4..].to_string());
            r#"{"response": "Back again.", "session_id": "s1"}"#.to_string()
        } else { r#"{"status": "ok", "version": "0.6.17", "model": "m", "agents": ["A"], "copilot": "✓"}"#.to_string() };
        let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
    });
}

#[test]
fn the_own_mind_that_died_mid_talk_is_started_again_and_answers_the_same_ask() {
    let home = std::env::temp_dir().join(format!("recover-{}", std::process::id()));
    std::fs::create_dir_all(home.join(".openrappter")).unwrap();
    unsafe { std::env::set_var("HOME", &home); }
    let port = { let l = TcpListener::bind("127.0.0.1:0").unwrap(); l.local_addr().unwrap().port() };
    let url = format!("http://127.0.0.1:{port}");
    let seen = Arc::new(Mutex::new(vec![]));
    let started = Arc::new(Mutex::new(0));

    // Up at first, then gone: the first look finds it, the ask meets nothing.
    let mut minds = Brainstems::new(vec![url.clone()]);
    minds.own = Some((url.clone(), home.join(".openrappter/kernel"), home.join(".openrappter")));
    let (s2, n2) = (seen.clone(), started.clone());
    minds.start = Some(Box::new(move || { *n2.lock().unwrap() += 1; brainstem(port, s2.clone()); true }));
    let pretend_found = { let l = TcpListener::bind(("127.0.0.1", port)).unwrap(); let s = seen.clone();
        let t = std::thread::spawn(move || { let (mut c, _) = l.accept().unwrap(); let mut b = [0u8; 2048]; let _ = c.read(&mut b);
            let body = r#"{"status": "ok", "version": "0.6.17", "model": "m", "agents": ["A"], "copilot": "✓"}"#;
            let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()); drop(s); });
        minds.find().unwrap(); t.join().unwrap(); };
    let _ = pretend_found;

    let earlier = vec![BTreeMap::from([("role".to_string(), "user".to_string()), ("content".to_string(), "my name is Kody".to_string())])];
    let reply = minds.chat("what is my name?", None, &earlier).unwrap();
    assert_eq!(reply.text, "Back again.");
    assert_eq!(*started.lock().unwrap(), 1, "started once, with no click");
    let asked = seen.lock().unwrap();
    assert_eq!(asked.len(), 1);
    assert!(asked[0].contains("what is my name?") && asked[0].contains("my name is Kody"), "the talk so far went with it: {}", asked[0]);
}
