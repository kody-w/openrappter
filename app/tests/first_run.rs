//! First-run walkthrough: a brand-new person's first minutes, from an empty home folder, with no model, no network
//! and no Brainstem running. Runs the built program the way a person would and checks the plain words it says.
//! Every release runs this (test.yml on each PR, release.yml before publishing).
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn fresh_home() -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let h = std::env::temp_dir().join(format!("openrappter-first-run-{n}"));
    std::fs::create_dir_all(&h).unwrap();
    h
}

/// The program with only the temp home: no OpenRappter settings from this machine, no Brainstem address, and its own
/// Brainstem looked for on a port nothing answers on (never 7071, never 18790).
fn run(home: &Path, args: &[&str]) -> Output {
    let mut c = Command::new(env!("CARGO_BIN_EXE_openrappter"));
    c.args(args).env_clear().env("HOME", home).env("USERPROFILE", home).env("OPENRAPPTER_OWN_PORT", "9");
    for keep in ["PATH", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR"] { if let Ok(v) = std::env::var(keep) { c.env(keep, v); } }
    c.output().unwrap()
}
fn out(o: &Output) -> String { format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)) }

fn files(dir: &Path, all: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        all.push(p.clone());
        if p.is_dir() { files(&p, all); }
    }
}

#[test]
fn first_run_walkthrough() {
    let home = fresh_home();
    let real = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);

    // 1. Which build this is.
    let o = run(&home, &["--version"]);
    assert!(o.status.success() && out(&o).contains(env!("CARGO_PKG_VERSION")), "1. --version: {}", out(&o));

    // 2. Help lists what the README teaches.
    let o = run(&home, &["--help"]);
    let help = out(&o);
    for cmd in ["--say", "--skills", "--add", "--next-job", "--job-answer", "--uninstall", "--version"] {
        assert!(help.contains(cmd), "2. --help is missing {cmd}: {help}");
    }

    // 3. Asking with nothing running: the time is answered, and anything else says how to sign in.
    let o = run(&home, &["--say", "what time is it"]);
    assert!(o.status.success() && out(&o).starts_with("It's "), "3a. time ask: {}", out(&o));
    let o = run(&home, &["--say", "write me a short poem about rivers"]);
    assert!(out(&o).contains("openrappter login") && !out(&o).contains("open my menu") && out(&o).trim().lines().count() == 1, "3b. ask before sign-in: {}", out(&o));

    // 4. No skills yet, and how to add one.
    let o = run(&home, &["--skills"]);
    let s = out(&o);
    assert!(o.status.success() && s.contains("No skills yet") && s.contains("--add"), "4. --skills: {s}");

    // 6. Uninstall (dry): the sign-in entries in the temp home go, the program stays.
    let la = home.join("Library").join("LaunchAgents");
    std::fs::create_dir_all(&la).unwrap();
    let entries = [la.join("com.airaptr.openrappter.plist"), la.join(format!("{}.plist", openrappter::mind::SERVICE_LABEL))];
    if cfg!(not(windows)) { for e in &entries { std::fs::write(e, "x").unwrap(); } }
    let o = run(&home, &["--uninstall", "--dry"]);
    assert!(o.status.success() && out(&o).contains("Kept everything it saved"), "6. uninstall: {}", out(&o));
    for e in &entries { assert!(!e.exists(), "6. still there: {}", e.display()); }
    assert!(Path::new(env!("CARGO_BIN_EXE_openrappter")).exists(), "6. the program was removed by --dry");

    // 5. Everything it wrote is in the temp home, and it never named the real home.
    let mut all = vec![]; files(&home, &mut all);
    assert!(all.iter().all(|p| p.starts_with(&home)));
    if let Some(r) = real.filter(|r| !home.starts_with(r)) {
        let said = r.to_string_lossy().to_string();
        for p in all.iter().filter(|p| p.is_file()) {
            let t = String::from_utf8_lossy(&std::fs::read(p).unwrap_or_default()).to_string();
            assert!(!t.contains(&said), "5. {} names the real home", p.display());
        }
    }
    let _ = std::fs::remove_dir_all(&home);
}
