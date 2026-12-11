//! Every digest in OpenRappter's local RAR (rar/agents/@openrappter/*_agent.py) passes its own checks: each one is a
//! single Brainstem agent file that is also a controller, and carries its tests. Nothing in OpenRappter loads them.
use std::path::Path;

#[test]
fn every_digest_in_the_local_rar_passes_its_own_checks() {
    let Some(py) = openrappter::jobs::python() else { return };
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("rar").join("agents").join("@openrappter");
    let mut ran = 0;
    for f in std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.to_string_lossy().ends_with("_agent.py")) {
        let out = std::process::Command::new(&py).arg("-B").arg(&f).arg("--check").env("PYTHONUTF8", "1").output().unwrap();
        assert!(out.status.success(), "{}: {}{}", f.display(), String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        ran += 1;
    }
    assert!(ran >= 1, "the local RAR has its digests");
}
