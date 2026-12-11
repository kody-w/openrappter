//! The program finds the kernel it carries in both shapes it ships in, and Windows starts it without sh.
use openrappter::mind::{kernel_dir_for, launcher};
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
fn the_repo_ships_a_windows_launcher_and_windows_uses_it() {
    let k = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("kernel");
    let ps1 = fs::read_to_string(k.join("run.ps1")).expect("kernel/run.ps1");
    assert!(ps1.contains("kernel.json") && ps1.contains("checkout") && ps1.contains("brainstem.py"));
    assert!(!ps1.contains("ErrorActionPreference = \"Stop\""), "git and pip progress on the error stream must not stop a first start");
    assert!(ps1.contains("sys.version_info") && ps1.contains("WindowsApps"), "each Python is tried before it is trusted (the py launcher fails outside the usual profile)");
    let c = launcher(&k.join("run.sh"));
    let prog = c.get_program().to_string_lossy().to_string();
    if cfg!(windows) { assert_eq!(prog, "powershell"); } else { assert_eq!(prog, "/bin/sh"); }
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

#[cfg(unix)]
#[test]
fn every_start_keeps_the_kernel_env_current_and_the_persons_keys() {
    let k = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("kernel");
    let src = std::env::temp_dir().join(format!("or-kenvsync-{}", std::process::id()));
    let _ = fs::remove_dir_all(&src);
    fs::create_dir_all(&src).unwrap();
    fs::write(src.join(".env.example"), "PORT=7071\nGITHUB_TOKEN=\nNEW_KEY=default\n").unwrap();
    for script in ["run.sh", "run-with-system-python.sh"] {
        fs::write(src.join(".env"), "PORT=7071\nGITHUB_TOKEN=mine\n").unwrap();
        let body = fs::read_to_string(k.join(script)).unwrap();
        let start = body.find("sync_env() {").expect(script);
        let func = &body[start..start + body[start..].find("\n}\n").unwrap() + 3];
        for _ in 0..2 {
            let ok = std::process::Command::new("/bin/sh").arg("-c").arg(format!("{func}sync_env"))
                .env("SRC", &src).env("PORT", "18790").status().unwrap();
            assert!(ok.success());
        }
        assert_eq!(fs::read_to_string(src.join(".env")).unwrap(), "PORT=18790\nGITHUB_TOKEN=mine\nNEW_KEY=default\n", "{script}");
    }
    let _ = fs::remove_dir_all(&src);
}
