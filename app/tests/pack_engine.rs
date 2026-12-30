use openrappter::pack_engine::*;
use std::fs;

fn home(tag: &str) -> std::path::PathBuf {
    let h = std::env::current_dir().unwrap().join("target").join(format!("pack-engine-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&h);
    fs::create_dir_all(h.join(".openrappter").join(ENGINE_DIR)).unwrap();
    h
}

#[test]
fn open_engine_verifies_only_existing_evidence() {
    let mut e = OpenEngine::default();
    let c = |ev: Vec<String>| Claim { brainstem: "a".into(), text: "did it".into(), evidence: ev };
    assert_eq!(e.verify(&c(vec![])).outcome, Outcome::Unverified);
    assert_eq!(e.verify(&c(vec!["Cargo.toml".into()])).outcome, Outcome::Verified);
    assert_eq!(e.verify(&c(vec!["no/such/file".into()])).outcome, Outcome::Refuted);
    assert_eq!(e.events().len(), 3);
    assert!(e.events().is_empty());
}

#[test]
fn no_declared_engine_or_bad_program_falls_back_to_open() {
    let h = home("none");
    assert_eq!(load(&h).name(), "open");
    fs::write(engine_file(&h), r#"{"protocol":"pack-engine/1","name":"x","command":["sh","-c","true"]}"#).unwrap();
    assert!(read_spec(&h).is_none());
    assert_eq!(load(&h).name(), "open");
}

#[test]
fn a_local_engine_process_plugs_in() {
    let h = home("proc");
    let dir = h.join(".openrappter").join(ENGINE_DIR);
    fs::write(dir.join("engine.py"), r#"
import sys, json
for line in sys.stdin:
    r = json.loads(line); op = r["op"]
    out = {"hello": {"protocol": "pack-engine/1"},
           "verify": {"verdict": {"outcome": "verified", "reason": "local", "by": "local"}},
           "events": {"events": [{"brainstem": "b", "kind": "note", "text": "hi"}]},
           "tune": {"ok": True}}[op]
    print(json.dumps(out), flush=True)
"#).unwrap();
    fs::write(engine_file(&h), r#"{"protocol":"pack-engine/1","name":"local","command":["python3","engine.py"]}"#).unwrap();
    let mut e = load(&h);
    assert_eq!(e.name(), "local");
    let v = e.verify(&Claim { brainstem: "a".into(), text: "t".into(), evidence: vec![] });
    assert_eq!(v.outcome, Outcome::Verified);
    assert_eq!(e.events()[0].kind, "note");
    assert!(e.tune(&Outcomes { brainstem: "a".into(), task: "t".into(), ok: true }));
}
