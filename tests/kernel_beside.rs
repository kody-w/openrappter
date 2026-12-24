//! An older install's carried kernel is still found (only for its bundled Python; nothing is started from it).
use openrappter::mind::kernel_dir_for;
use std::fs;

#[test]
fn finds_the_kernel_in_a_mac_app_and_beside_a_zipped_program() {
    let root = std::env::temp_dir().join(format!("or-kbeside-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let mac = root.join("OpenRappter.app/Contents");
    fs::create_dir_all(mac.join("MacOS")).unwrap(); fs::create_dir_all(mac.join("Resources/kernel")).unwrap();
    fs::write(mac.join("Resources/kernel/run.sh"), "").unwrap();
    assert_eq!(kernel_dir_for(&mac.join("MacOS/openrappter")).unwrap(), mac.join("Resources/kernel"));
    let zip = root.join("unzipped");
    fs::create_dir_all(zip.join("kernel")).unwrap(); fs::write(zip.join("kernel/run.sh"), "").unwrap();
    assert_eq!(kernel_dir_for(&zip.join("openrappter.exe")).unwrap(), zip.join("kernel"));
    assert!(kernel_dir_for(&root.join("nothing/openrappter.exe")).is_none());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn the_on_device_grail_layer_wraps_and_never_replaces() {
    let t = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/grail_layer_test.py");
    let out = std::process::Command::new(if cfg!(windows) { "python" } else { "python3" }).arg(t).env_remove("OPENRAPPTER_ON_DEVICE").output().expect("python");
    assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
}

#[test]
fn an_inherited_mind_address_never_leaks_into_a_proof_run() {
    let t = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/run_clean_test.py");
    let out = std::process::Command::new(if cfg!(windows) { "python" } else { "python3" }).arg(t).output().expect("python");
    assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
}
