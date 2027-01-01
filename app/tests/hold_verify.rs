//! Holds: two processes race, one wins; `~` and absolute spellings are one hold; old-style records still count.
//! Fingerprints: a tampered file is refused and nothing is written; an install keeps the old version.
use openrappter::{hold, premium::sha256_hex, verify};
use std::path::PathBuf;
use std::process::Command;

fn scratch(name: &str) -> PathBuf {
    let d = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("hv-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn run(home: &PathBuf, holds: &PathBuf, a: &[&str]) -> std::process::Child {
    Command::new(env!("CARGO_BIN_EXE_openrappter")).args(a).env("HOME", home).env("OPENRAPPTER_HOME", home.join(".openrappter")).env("OPENRAPPTER_HOLDS", holds)
        .stdout(std::process::Stdio::piped()).spawn().unwrap()
}

#[test]
fn two_processes_race_and_exactly_one_wins() {
    let d = scratch("race");
    let holds = d.join("holds");
    for round in 0..5 {
        let thing = format!("thing-{round}");
        let kids: Vec<_> = (0..6).map(|i| run(&d, &holds, &["--hold", &thing, "--who", &format!("p{i}"), "--why", "race"])).collect();
        let outs: Vec<String> = kids.into_iter().map(|k| String::from_utf8(k.wait_with_output().unwrap().stdout).unwrap()).collect();
        assert_eq!(outs.iter().filter(|o| o.trim() == "ok").count(), 1, "{outs:?}");
        assert!(outs.iter().filter(|o| o.trim() != "ok").all(|o| o.starts_with("held by p")), "{outs:?}");
    }
    assert_eq!(hold::list(&holds).len(), 5);
}

#[test]
fn a_waiting_hold_gets_it_once_let_go() {
    let d = scratch("wait");
    assert_eq!(hold::hold(&d, "w", "a", "first"), hold::Said::Ok);
    let dd = d.clone();
    let later = std::thread::spawn(move || hold::hold_waiting(&dd, "w", "b", "second", std::time::Duration::from_secs(5)));
    std::thread::sleep(std::time::Duration::from_millis(150));
    assert_eq!(hold::release(&d, "w", "a", false, "", hold::STALE_AFTER), hold::Said::Released(None));
    assert_eq!(later.join().unwrap(), hold::Said::Ok);
    assert!(matches!(hold::hold_waiting(&d, "w", "c", "x", std::time::Duration::from_millis(100)), hold::Said::HeldBy(_)));
}

#[test]
fn tilde_and_absolute_paths_are_one_hold() {
    let d = scratch("canon");
    let home = crate::scratch("canonhome");
    std::fs::create_dir_all(home.join("work")).unwrap();
    let holds = d.join("holds");
    let k = run(&home, &holds, &["--hold", "~/work/file.txt", "--who", "a", "--why", "edit"]).wait_with_output().unwrap();
    assert_eq!(String::from_utf8_lossy(&k.stdout).trim(), "ok");
    let abs = home.canonicalize().unwrap().join("work/./sub/../file.txt");
    let k = run(&home, &holds, &["--hold", abs.to_str().unwrap(), "--who", "b", "--why", "edit"]).wait_with_output().unwrap();
    assert!(String::from_utf8_lossy(&k.stdout).starts_with("held by a since "));
    let r: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(std::fs::read_dir(&holds).unwrap().flatten().find(|e| e.path().extension().is_some_and(|x| x == "json")).unwrap().path()).unwrap()).unwrap();
    assert_eq!(r["thing"], home.canonicalize().unwrap().join("work/file.txt").to_str().unwrap());
    assert_eq!(hold::canonical("plain-name"), "plain-name");
}

#[test]
fn records_written_the_older_way_are_honoured_and_stale_needs_force_and_reason() {
    let d = scratch("compat");
    // As the older writer leaves them: named by the SHA-256 of the exact thing, `since` in isoformat.
    let rec = serde_json::json!({"thing": "repo:main", "who": "old", "why": "push", "since": "2020-01-01T00:00:00.000001+00:00"});
    std::fs::write(d.join(format!("{}.json", sha256_hex(b"repo:main"))), rec.to_string()).unwrap();
    assert_eq!(hold::hold(&d, "repo:main", "new", "push").to_string(), "held by old since 2020-01-01T00:00:00.000001+00:00");
    assert_eq!(hold::release(&d, "repo:main", "old", false, "", hold::STALE_AFTER), hold::Said::Stale);
    assert_eq!(hold::release(&d, "repo:main", "new", true, "", hold::STALE_AFTER), hold::Said::Stale);
    assert_eq!(hold::release(&d, "repo:main", "new", true, "owner gone", hold::STALE_AFTER).to_string(), "Released. owner gone");
    assert_eq!(hold::hold(&d, "repo:main", "new", "push"), hold::Said::Ok);
    assert!(matches!(hold::release(&d, "repo:main", "someone", false, "", hold::STALE_AFTER), hold::Said::HeldBy(_)));
    let mine: serde_json::Value = serde_json::from_slice(&std::fs::read(d.join(format!("{}.json", sha256_hex(b"repo:main")))).unwrap()).unwrap();
    assert!(hold::parse_iso(mine["since"].as_str().unwrap()).is_some() && mine["since"].as_str().unwrap().ends_with("+00:00"));
}

#[test]
fn a_tampered_file_is_refused_and_nothing_is_written() {
    let d = scratch("tamper");
    let f = d.join("tool.py");
    std::fs::write(&f, b"good").unwrap();
    let sha = sha256_hex(b"good");
    assert!(verify::verify(&f, &sha).is_ok());
    std::fs::write(&f, b"evil").unwrap();
    assert!(verify::verify(&f, &sha).unwrap_err().contains("does not match its fingerprint"));
    assert!(verify::install(&f, &d.join("to"), &sha).is_err());
    assert!(!d.join("to/tool.py").exists());
    assert!(verify::verify(&f, "nothex").is_err());
    let out = Command::new(env!("CARGO_BIN_EXE_openrappter")).args(["--verify", f.to_str().unwrap(), "--sha256", &sha]).env("HOME", &d).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
}

#[test]
fn an_install_replaces_in_one_step_and_keeps_the_old_one() {
    let d = scratch("install");
    let (to, f) = (d.join("to"), d.join("tool.py"));
    std::fs::write(&f, b"v1").unwrap();
    let i = verify::install(&f, &to, &sha256_hex(b"v1")).unwrap();
    assert_eq!((std::fs::read(&i.target).unwrap(), i.backup), (b"v1".to_vec(), None));
    std::fs::write(&f, b"v2").unwrap();
    let i = verify::install(&f, &to, &sha256_hex(b"v2")).unwrap();
    let backup = i.backup.unwrap();
    assert_eq!(backup.file_name().unwrap().to_str().unwrap(), format!("tool.py.before-{}", &sha256_hex(b"v1")[..8]));
    assert_eq!((std::fs::read(&i.target).unwrap(), std::fs::read(&backup).unwrap()), (b"v2".to_vec(), b"v1".to_vec()));
    assert!(verify::install(&f, &to, &sha256_hex(b"v2")).unwrap().same);
    let left: Vec<_> = std::fs::read_dir(&to).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left.len(), 2, "{left:?}");
}
