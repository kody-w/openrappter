//! Every digest in OpenRappter's local RAR (rar/agents/@<publisher>/*_agent.py) passes its own checks: each one is a
//! single Brainstem agent file that is also a controller, and carries its tests. Nothing in OpenRappter loads them.
use std::path::Path;

#[test]
fn every_digest_in_the_local_rar_passes_its_own_checks() {
    let Some(py) = openrappter::jobs::python() else { return };
    let agents = Path::new(env!("CARGO_MANIFEST_DIR")).join("rar").join("agents");
    let mut ran = 0;
    let files = std::fs::read_dir(&agents).unwrap().flatten().map(|e| e.path()).filter(|p| p.is_dir())
        .flat_map(|d| std::fs::read_dir(d).unwrap().flatten().map(|e| e.path()).collect::<Vec<_>>());
    for f in files.filter(|p| p.to_string_lossy().ends_with("_agent.py")) {
        let out = std::process::Command::new(&py).arg("-B").arg(&f).arg("--check").env("PYTHONUTF8", "1").output().unwrap();
        assert!(out.status.success(), "{}: {}{}", f.display(), String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        ran += 1;
    }
    assert!(ran >= 1, "the local RAR has its digests");
}
