//! The kernel's Python environment: two starts at once (the app and the login service) never leave a working
//! environment marked "incomplete", and leftovers from earlier starts are cleaned up. The real
//! run-with-system-python.sh runs here with a pretend git and python3 first on the PATH and a scratch kernel home.
#![cfg(unix)]
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};

fn sha() -> String {
    let k: serde_json::Value = serde_json::from_str(&fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/kernel/kernel.json")).unwrap()).unwrap();
    k["sha"].as_str().unwrap().to_string()
}

fn script(p: &Path, body: &str) { fs::write(p, body).unwrap(); fs::set_permissions(p, fs::Permissions::from_mode(0o755)).unwrap(); }

/// A scratch kernel home with a pretend checkout, and a folder of pretend tools.
fn world(tag: &str) -> (PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("or-kenv-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let khome = root.join("kernel"); let bin = root.join("bin");
    fs::create_dir_all(khome.join("src/.git")).unwrap();
    fs::create_dir_all(khome.join("src/rapp_brainstem")).unwrap();
    fs::write(khome.join("src/rapp_brainstem/.env"), "PORT=1\n").unwrap();
    fs::write(khome.join("src/rapp_brainstem/requirements.txt"), "").unwrap();
    fs::create_dir_all(&bin).unwrap();
    script(&bin.join("git"), &format!("#!/bin/sh\ncase \"$*\" in *rev-parse*) echo {} ;; esac\nexit 0\n", sha()));
    let real = ["/usr/bin/python3", "/opt/homebrew/bin/python3", "/usr/local/bin/python3"].into_iter().find(|p| Path::new(p).exists()).unwrap_or("python3");
    // -c: the real Python (reads kernel.json). -m venv: a pretend environment, and with RACE set, another start
    // publishes its finished environment while this one is still building. Anything else: done.
    script(&bin.join("python3"), &format!(r#"#!/bin/sh
if [ -n "$UNSURE" ]; then case "$2" in *create_connection*) exit 1 ;; esac; fi
if [ "$1" = "-c" ]; then exec {real} "$@"; fi
if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then
  mkdir -p "$3/bin" && cp "$0" "$3/bin/python"
  if [ -n "$RACE_VENV" ]; then mkdir -p "$RACE_TARGET/bin" && cp "$0" "$RACE_TARGET/bin/python" && touch "$RACE_TARGET/.ready" && ln -s "$RACE_TARGET" "$RACE_VENV"; fi
fi
exit 0
"#));
    (khome, bin)
}

fn run(khome: &Path, bin: &Path, envs: &[(&str, String)]) {
    let path = format!("{}:/usr/bin:/bin", bin.display());
    let mut c = std::process::Command::new("/bin/sh");
    c.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/kernel/run-with-system-python.sh"))
        .env("PATH", path).env("OPENRAPPTER_KERNEL_HOME", khome).env("OPENRAPPTER_KERNEL_PORT", "1");
    for (k, v) in envs { c.env(k, v); }
    let out = c.output().unwrap();
    assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
}

fn age(p: &Path, minutes: u64) {
    let t = std::time::SystemTime::now() - std::time::Duration::from_secs(minutes * 60);
    fs::File::open(p).unwrap().set_modified(t).unwrap();
}

#[test]
fn leftovers_of_earlier_starts_are_cleaned_and_a_build_in_progress_is_left_alone() {
    let (k, bin) = world("clean");
    let envs = k.join("environments");
    for b in ["build.GOOD", "build.OLD", "build.STALE", "build.FRESH", "build.PREVPIN"] { fs::create_dir_all(envs.join(b).join("bin")).unwrap(); }
    // An older version's pin still points at its own build: never touched, however old.
    symlink(envs.join("build.PREVPIN"), k.join("env-0000000000000000000000000000000000000000")).unwrap();
    age(&envs.join("build.PREVPIN"), 600);
    // The leftover seen on a real Mac: a working environment wrongly set aside by a race.
    fs::copy(bin.join("python3"), envs.join("build.OLD/bin/python")).unwrap();
    fs::write(envs.join("build.OLD/.ready"), "").unwrap();
    fs::copy(bin.join("python3"), envs.join("build.GOOD/bin/python")).unwrap();
    fs::write(envs.join("build.GOOD/.ready"), "").unwrap();
    let venv = k.join(format!("env-{}", sha()));
    symlink(envs.join("build.GOOD"), &venv).unwrap();
    symlink(envs.join("build.OLD"), k.join(format!("env-{}-incomplete-26780", sha()))).unwrap();
    age(&envs.join("build.STALE"), 120);
    age(&envs.join("build.GOOD"), 120);

    run(&k, &bin, &[]);

    assert!(envs.join("build.GOOD").is_dir(), "the environment in use stays");
    assert!(fs::read_link(&venv).unwrap().ends_with("build.GOOD"));
    assert!(!envs.join("build.OLD").exists() && !k.join(format!("env-{}-incomplete-26780", sha())).exists(), "the set-aside copy is gone");
    assert!(!envs.join("build.STALE").exists(), "an old build nothing points to is gone");
    assert!(envs.join("build.FRESH").is_dir(), "a build that may still be going is left alone");
    assert!(envs.join("build.PREVPIN").is_dir(), "an older pin's environment is never touched");
}

#[test]
fn two_starts_at_once_never_mark_a_working_environment_incomplete() {
    let (k, bin) = world("race");
    let venv = k.join(format!("env-{}", sha()));
    let theirs = k.join("environments").join("build.THEIRS");
    fs::create_dir_all(theirs.parent().unwrap()).unwrap();

    run(&k, &bin, &[("RACE_VENV", venv.display().to_string()), ("RACE_TARGET", theirs.display().to_string())]);

    assert!(fs::read_link(&venv).unwrap().ends_with("build.THEIRS"), "the environment the other start finished is used");
    let names: Vec<String> = fs::read_dir(&k).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert!(!names.iter().any(|n| n.contains("-incomplete-")), "{names:?}");
    let builds: Vec<String> = fs::read_dir(k.join("environments")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(builds, vec!["build.THEIRS"], "our own duplicate build is removed");
}

#[test]
fn when_nobody_can_tell_whether_a_kernel_runs_a_working_leftover_is_kept() {
    let (k, bin) = world("unsure");
    let envs = k.join("environments");
    for b in ["build.LIVE", "build.WORKS"] { fs::create_dir_all(envs.join(b).join("bin")).unwrap(); fs::copy(bin.join("python3"), envs.join(b).join("bin/python")).unwrap(); fs::write(envs.join(b).join(".ready"), "").unwrap(); }
    symlink(envs.join("build.LIVE"), k.join(format!("env-{}", sha()))).unwrap();
    for n in 1..3 {
        symlink(envs.join("build.WORKS"), k.join(format!("env-{}-incomplete-{n}", sha()))).unwrap();
        run(&k, &bin, &[("UNSURE", if n == 1 { "1".into() } else { String::new() })]);
        assert_eq!(envs.join("build.WORKS").is_dir(), n == 1, "kept while it is not known, gone once the port says that nobody is there");
    }
}

#[test]
fn while_a_kernel_of_this_home_runs_a_working_leftover_is_kept() {
    let (k, bin) = world("busy");
    let envs = k.join("environments");
    fs::create_dir_all(envs.join("build.LIVE/bin")).unwrap(); fs::create_dir_all(envs.join("build.WORKS/bin")).unwrap();
    for b in ["build.LIVE", "build.WORKS"] { fs::copy(bin.join("python3"), envs.join(b).join("bin/python")).unwrap(); fs::write(envs.join(b).join(".ready"), "").unwrap(); }
    symlink(envs.join("build.LIVE"), k.join(format!("env-{}", sha()))).unwrap();
    symlink(envs.join("build.WORKS"), k.join(format!("env-{}-incomplete-1", sha()))).unwrap();
    let busy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = busy.local_addr().unwrap().port().to_string();
    let path = format!("{}:/usr/bin:/bin", bin.display());
    let out = std::process::Command::new("/bin/sh").arg(concat!(env!("CARGO_MANIFEST_DIR"), "/kernel/run-with-system-python.sh"))
        .env("PATH", path).env("OPENRAPPTER_KERNEL_HOME", &k).env("OPENRAPPTER_KERNEL_PORT", &port).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    assert!(envs.join("build.WORKS").is_dir(), "it might be the running kernel's");
    assert!(!k.join(format!("env-{}-incomplete-1", sha())).exists(), "the set-aside link itself goes");
}
