//! The two socket tests from the Mac app's DoorsTests.swift.
use openrappter::doors::*;
use openrappter::line::*;
use serde_json::json;
use std::io::Write;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn tmp(tag: &str) -> std::path::PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dl-{tag}-{n}")); std::fs::create_dir_all(&d).unwrap(); d
}

#[test]
fn socket_is_0600_and_round_trips() {
    let d = tmp("r"); let path = d.join("doors.sock");
    let s = DoorServer::new(DoorAllowList::new(d.join("a.json")), Record::in_dir(&d));
    let line = DoorLine::start(s, &path).unwrap();
    #[cfg(unix)]
    { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600); }
    let got = call(&path, r#"{"door":"doors.hello"}"#).unwrap();
    assert!(got.contains("\"ok\":true"), "{got}");
    line.stop();
}

/// A caller hanging up before its reply once ended the Mac app silently. If this comes back, the test process dies here.
#[test]
fn caller_hanging_up_does_not_kill_the_server() {
    let d = tmp("h"); let path = d.join("doors.sock");
    let s = DoorServer::new(DoorAllowList::new(d.join("a.json")), Record::in_dir(&d));
    s.door("slow.door", |_| { std::thread::sleep(Duration::from_millis(200)); Ok(json!("x".repeat(200_000))) });
    s.set_approve(|_, _| DoorDecision::Once);
    let line = DoorLine::start(s, &path).unwrap();
    for _ in 0..5 { let mut c = UnixStream::connect(&path).unwrap(); c.write_all(b"{\"door\":\"slow.door\"}\n").unwrap(); drop(c); }
    std::thread::sleep(Duration::from_millis(600));
    assert!(call(&path, r#"{"door":"doors.hello"}"#).unwrap().contains("\"ok\":true"));
    line.stop();
}
