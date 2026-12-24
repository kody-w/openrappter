//! The creature's own mind thinks with the strongest model the account can use (Opus, then Sonnet), unless the
//! person chose a model themselves. The kernel here is a fake on a loopback port.
use openrappter::mind::{prefer_strongest, strongest, MindClient};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn ids(v: &[&str]) -> Vec<String> { v.iter().map(|s| s.to_string()).collect() }

#[test]
fn the_strongest_claude_is_opus_then_sonnet_newest_first() {
    assert_eq!(strongest(&ids(&["claude-haiku-5.5", "claude-opus-5.5", "claude-sonnet-5.5", "claude-opus-4.1", "gpt-4o"])).as_deref(), Some("claude-opus-5.5"));
    assert_eq!(strongest(&ids(&["claude-opus-5", "claude-opus-5.10", "claude-opus-5.9"])).as_deref(), Some("claude-opus-5.10"));
    assert_eq!(strongest(&ids(&["claude-haiku-5.5", "claude-sonnet-5", "claude-sonnet-4.5", "gpt-4o"])).as_deref(), Some("claude-sonnet-5"));
    assert_eq!(strongest(&ids(&["gpt-4o", "claude-haiku-5.5", "gemini-4-neon"])), None);
    // The shapes the kernel sees: Opus 4.1 as "41" never outranks a newer Opus; dashes and dates are read.
    assert_eq!(strongest(&ids(&["claude-opus-41", "claude-opus-4-5", "claude-sonnet-4-20250514"])).as_deref(), Some("claude-opus-4-5"));
    assert_eq!(strongest(&ids(&["claude-opus-41", "claude-opus-5.5"])).as_deref(), Some("claude-opus-5.5"));
    assert_eq!(strongest(&ids(&["claude-sonnet-4-6-20260217", "claude-sonnet-4-20250514"])).as_deref(), Some("claude-sonnet-4-6-20260217"));
}

/// A kernel that answers /models with `models` and remembers each /models/set.
fn kernel(models: Vec<(&'static str, bool)>, current: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let sets = Arc::new(Mutex::new(vec![]));
    let s2 = sets.clone();
    std::thread::spawn(move || for c in l.incoming().flatten() {
        let mut c = c; let mut got = vec![]; let mut buf = [0u8; 4096];
        loop {
            let n = c.read(&mut buf).unwrap_or(0); if n == 0 { break; } got.extend_from_slice(&buf[..n]);
            let t = String::from_utf8_lossy(&got).to_string();
            if let Some(i) = t.find("\r\n\r\n") {
                let len = t.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                if got.len() >= i + 4 + len { break; }
            }
        }
        let t = String::from_utf8_lossy(&got).to_string();
        let body = if t.starts_with("GET /models") {
            json!({"current": current, "models": models.iter().map(|(id, ok)| json!({"id": id, "available": ok})).collect::<Vec<_>>()})
        } else {
            let sent: Value = serde_json::from_str(t.split("\r\n\r\n").nth(1).unwrap_or("{}")).unwrap_or(json!({}));
            s2.lock().unwrap().push(sent["model"].as_str().unwrap_or("").to_string());
            json!({"model": sent["model"]})
        }.to_string();
        let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
    });
    (url, sets)
}

fn homes(tag: &str) -> (PathBuf, PathBuf) {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("model-{tag}-{n}"));
    let k = d.join("kernel"); std::fs::create_dir_all(k.join("src/rapp_brainstem")).unwrap();
    (k, d.join("home"))
}
fn sticky(k: &PathBuf, m: &str) { std::fs::write(k.join("src/rapp_brainstem/.brainstem_model"), json!({"model": m}).to_string()).unwrap(); }
fn client(url: &str) -> MindClient { MindClient::with_timeout(url, Duration::from_secs(5)) }

#[test]
fn a_fresh_own_mind_is_given_opus_not_the_fastest_or_gpt_4o() {
    let (url, sets) = kernel(vec![("claude-haiku-5.5", true), ("claude-opus-5.5", true), ("gpt-4o", true)], "claude-haiku-5.5");
    let (k, home) = homes("fresh");
    assert_eq!(prefer_strongest(&client(&url), &k.join("src/rapp_brainstem"), &home), Ok(Some("claude-opus-5.5".into())));
    assert_eq!(*sets.lock().unwrap(), vec!["claude-opus-5.5"]);
    // Then the person goes back to "auto" in the kernel's page (it clears its saved pick): that choice stays.
    std::fs::remove_file(k.join("src/rapp_brainstem/.brainstem_model")).ok();
    assert_eq!(prefer_strongest(&client(&url), &k.join("src/rapp_brainstem"), &home), Ok(None));
    assert_eq!(sets.lock().unwrap().len(), 1);
}

#[test]
fn before_the_real_model_list_comes_it_waits_and_never_takes_a_placeholder() {
    // The kernel's built-in list before sign-in: no "available" on any entry.
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    std::thread::spawn(move || for c in l.incoming().flatten() {
        let mut c = c; let mut buf = [0u8; 4096]; let _ = c.read(&mut buf);
        let body = json!({"current": "gpt-4o", "models": [{"id": "claude-sonnet-4"}, {"id": "gpt-4o"}]}).to_string();
        let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
    });
    let (k, home) = homes("placeholder");
    assert_eq!(prefer_strongest(&client(&url), &k.join("src/rapp_brainstem"), &home), Err(()));
    assert!(!home.join("model.json").exists());
}

#[test]
fn a_model_the_person_chose_is_never_changed() {
    let (url, sets) = kernel(vec![("claude-opus-5.5", true), ("gpt-4o", true)], "gpt-4o");
    let (k, home) = homes("person");
    sticky(&k, "gpt-4o");
    assert_eq!(prefer_strongest(&client(&url), &k.join("src/rapp_brainstem"), &home), Ok(None));
    assert!(sets.lock().unwrap().is_empty());
}

#[test]
fn its_own_earlier_choice_moves_up_to_a_newer_opus_and_an_unavailable_one_is_never_picked() {
    let (url, sets) = kernel(vec![("claude-opus-5.5", true), ("claude-opus-6", true), ("claude-opus-7", false)], "claude-opus-5.5");
    let (k, home) = homes("newer");
    sticky(&k, "claude-opus-5.5");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::write(home.join("model.json"), json!({"model": "claude-opus-5.5"}).to_string()).unwrap();
    assert_eq!(prefer_strongest(&client(&url), &k.join("src/rapp_brainstem"), &home), Ok(Some("claude-opus-6".into())));
    assert_eq!(*sets.lock().unwrap(), vec!["claude-opus-6"]);
}
