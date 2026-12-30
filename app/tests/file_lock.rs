//! One shared lock: held by a live process it is never written past; left by a dead one it is taken over.
use openrappter::file_lock::FileLock;
use std::path::PathBuf;
use std::time::Duration;

fn temp(tag: &str) -> PathBuf { let p = std::env::temp_dir().join(format!("or-flock-{tag}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&p); std::fs::create_dir_all(&p).unwrap(); p }
fn dead_pid() -> u32 {
    #[cfg(windows)] let mut c = std::process::Command::new("cmd"); #[cfg(windows)] c.args(["/c", "exit"]);
    #[cfg(not(windows))] let mut c = std::process::Command::new("true");
    let mut ch = c.spawn().unwrap(); let pid = ch.id(); ch.wait().unwrap(); pid
}
fn set_old(p: &std::path::Path, secs: u64) {
    let f = std::fs::OpenOptions::new().write(true).open(p).unwrap();
    f.set_modified(std::time::SystemTime::now() - Duration::from_secs(secs)).unwrap();
}

#[test]
fn a_lock_held_by_a_live_process_is_waited_for_even_when_old() {
    let d = temp("live"); let lock = d.join("x.lock");
    std::fs::write(&lock, format!("{} held", std::process::id())).unwrap();
    set_old(&lock, 60); // older than the old 10 s rule: still not stale, its holder is alive
    let r = FileLock::take(&lock, Duration::from_millis(400));
    assert!(r.is_err(), "a live holder's lock is never taken");
    assert!(std::fs::read_to_string(&lock).unwrap().ends_with("held"), "the holder's lock is untouched");
}

#[test]
fn a_lock_left_by_a_dead_process_is_taken_over_at_once() {
    let d = temp("dead"); let lock = d.join("x.lock");
    std::fs::write(&lock, format!("{} gone", dead_pid())).unwrap();
    let start = std::time::Instant::now();
    let held = FileLock::take(&lock, Duration::from_secs(5)).expect("taken over");
    assert!(start.elapsed() < Duration::from_secs(8), "no ten-second wait for a dead holder");
    assert!(std::fs::read_to_string(&lock).unwrap().starts_with(&std::process::id().to_string()));
    drop(held);
    let left: Vec<_> = std::fs::read_dir(&d).unwrap().flatten().collect();
    assert!(left.is_empty(), "nothing left behind: {:?}", left.iter().map(|e| e.file_name()).collect::<Vec<_>>());
}

#[test]
fn many_takers_of_a_dead_lock_never_overlap() {
    let d = temp("race"); let lock = d.join("x.lock"); let count = d.join("n");
    std::fs::write(&lock, format!("{} gone", dead_pid())).unwrap();
    std::fs::write(&count, "0").unwrap();
    let hs: Vec<_> = (0..16).map(|_| { let (l, c) = (lock.clone(), count.clone()); std::thread::spawn(move || {
        for _ in 0..20 { let _g = FileLock::take(&l, Duration::from_secs(60)).unwrap();
            let n: u64 = std::fs::read_to_string(&c).unwrap().trim().parse().unwrap(); std::fs::write(&c, (n + 1).to_string()).unwrap(); }
    }) }).collect();
    for h in hs { h.join().unwrap(); }
    assert_eq!(std::fs::read_to_string(&count).unwrap(), "320");
}

#[test]
fn writers_never_write_past_a_live_lock_after_the_old_waits() {
    // doing used to give up after 5 s and driver after 15 s and write anyway. Hold both locks 16 s: nothing may be written.
    let home = temp("writers");
    let doing_file = home.join("doing").join("claude-w1.json"); std::fs::create_dir_all(home.join("doing")).unwrap();
    let chats = home.join("chats"); std::fs::create_dir_all(&chats).unwrap();
    let (day, _) = openrappter::driver::stamp_for_tests();
    let day_file = chats.join(format!("openrappter-{day}.json"));
    let me = format!("{} held", std::process::id());
    std::fs::write(doing_file.with_extension("lock"), &me).unwrap();
    std::fs::write(day_file.with_extension("lock"), &me).unwrap();
    let h1 = { let h = home.clone(); std::thread::spawn(move || { openrappter::doing::intake(&h, "claude", "", r#"{"hook_event_name":"SubagentStart","session_id":"w1"}"#, 1.0); }) };
    let h2 = { let c = chats.clone(); std::thread::spawn(move || openrappter::driver::save_turn(&c, None, "q", "a")) };
    std::thread::sleep(Duration::from_secs(16));
    assert!(!doing_file.exists(), "no window write past a live lock");
    assert!(!day_file.exists(), "no chat write past a live lock");
    std::fs::remove_file(doing_file.with_extension("lock")).unwrap();
    std::fs::remove_file(day_file.with_extension("lock")).unwrap();
    h1.join().unwrap(); h2.join().unwrap();
    let d: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&doing_file).unwrap()).unwrap();
    assert_eq!(d["helpers"], 1);
    let c: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&day_file).unwrap()).unwrap();
    assert_eq!(c["turns"].as_array().unwrap().len(), 2);
}
