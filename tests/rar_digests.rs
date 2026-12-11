//! Every digest in OpenRappter's local RAR (rar/digests/<name>/) passes its own tests where it sits, the same way the
//! built-in controllers' tests run. Digests are controllers OpenRappter takes in; nothing in OpenRappter loads them.
use std::path::Path;

#[test]
fn every_digest_in_the_local_rar_passes_its_own_tests() {
    let Some(py) = openrappter::jobs::python() else { return };
    let digests = Path::new(env!("CARGO_MANIFEST_DIR")).join("rar").join("digests");
    let mut ran = 0;
    for d in std::fs::read_dir(&digests).unwrap().flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
        let name = d.file_name().unwrap().to_string_lossy().to_string();
        let out = std::process::Command::new(&py).args(["-B", "-m", "unittest", &format!("test_{name}_agent")]).current_dir(&d)
            .env("OPENRAPPTER_HOME", std::env::temp_dir().join(format!("rar-digest-{name}-{}", std::process::id()))).output().unwrap();
        assert!(out.status.success(), "{name}: {}", String::from_utf8_lossy(&out.stderr));
        ran += 1;
    }
    assert!(ran >= 1, "the local RAR has its digests");
}
