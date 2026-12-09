//! Crash-safe swaps: a crash in the middle of an update never leaves the person without their app or their agents.
use openrappter::swap;
use std::fs;

fn tmp(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("or-swap-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn crash_between_renames_is_put_back() {
    let d = tmp("crash");
    let app = d.join("OpenRappter.app");
    let old = swap::before_update(&app);
    fs::create_dir_all(&old).unwrap();
    fs::write(old.join("mark"), "old").unwrap();
    assert!(swap::recover(&app));
    assert_eq!(fs::read_to_string(app.join("mark")).unwrap(), "old");
    assert!(!old.exists());
    assert!(!swap::recover(&app), "nothing to do the second time");
}

#[test]
fn leftover_copy_beside_a_good_app_is_cleared() {
    let d = tmp("left");
    let app = d.join("OpenRappter.app");
    fs::create_dir_all(&app).unwrap();
    fs::create_dir_all(swap::before_update(&app)).unwrap();
    assert!(!swap::recover(&app));
    assert!(app.exists() && !swap::before_update(&app).exists());
}

#[test]
fn swap_in_replaces_and_keeps_no_old_copy() {
    let d = tmp("swap");
    let app = d.join("OpenRappter.app");
    let staged = d.join("OpenRappter.new.app");
    fs::create_dir_all(&app).unwrap(); fs::write(app.join("mark"), "old").unwrap();
    fs::create_dir_all(&staged).unwrap(); fs::write(staged.join("mark"), "new").unwrap();
    swap::swap_in(&staged, &app).unwrap();
    assert_eq!(fs::read_to_string(app.join("mark")).unwrap(), "new");
    assert!(!staged.exists() && !swap::before_update(&app).exists());
}

#[test]
fn swap_in_with_missing_staged_puts_the_old_app_back() {
    let d = tmp("fail");
    let app = d.join("OpenRappter.app");
    fs::create_dir_all(&app).unwrap(); fs::write(app.join("mark"), "old").unwrap();
    assert!(swap::swap_in(&d.join("nope.app"), &app).is_err());
    assert_eq!(fs::read_to_string(app.join("mark")).unwrap(), "old");
}

/// kernel/run.sh: a crash after `mv src src.old-*` must not lose the person's agents or data.
#[cfg(unix)]
mod kernel_swap {
    use std::{fs, process::Command};
    fn kernel_home(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let d = super::tmp(name);
        let here = d.join("kernel");
        fs::create_dir_all(&here).unwrap();
        fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/kernel/run.sh"), here.join("run.sh")).unwrap();
        // A fake bundle: python is a script that only proves it was reached.
        let b = d.join("bundle");
        fs::create_dir_all(b.join("python/bin")).unwrap();
        fs::create_dir_all(b.join("src/rapp_brainstem/agents")).unwrap();
        fs::write(b.join("src/rapp_brainstem/.env.example"), "PORT=1\n").unwrap();
        fs::write(b.join("src/rapp_brainstem/agents/basic.py"), "x").unwrap();
        fs::write(b.join("sha"), "NEW").unwrap();
        let py = b.join("python/bin/python3");
        fs::write(&py, "#!/bin/sh\necho started\n").unwrap();
        Command::new("chmod").arg("+x").arg(&py).status().unwrap();
        fs::write(here.join("bundle-from"), b.to_str().unwrap()).unwrap();
        (here, d.join("home"))
    }
    fn run(here: &std::path::Path, home: &std::path::Path) -> String {
        let o = Command::new("/bin/sh").arg(here.join("run.sh")).env("OPENRAPPTER_KERNEL_HOME", home).env("OPENRAPPTER_KERNEL_PORT", "1").output().unwrap();
        String::from_utf8_lossy(&o.stdout).to_string()
    }
    fn olds(home: &std::path::Path) -> usize {
        fs::read_dir(home).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with("src.old-")).count()
    }

    #[test]
    fn crash_after_first_move_keeps_agents_and_data() {
        let (here, home) = kernel_home("kcrash");
        // State a crash leaves: src is gone, the person's things are only in src.old-*.
        let old = home.join("src.old-123/rapp_brainstem");
        fs::create_dir_all(old.join("agents")).unwrap();
        fs::create_dir_all(old.join(".brainstem_data")).unwrap();
        fs::write(old.join("agents/mine.py"), "mine").unwrap();
        fs::write(old.join(".brainstem_data/memory.json"), "{}").unwrap();
        fs::write(home.join("src.old-123/.bundled-sha"), "OLD").unwrap();
        assert!(run(&here, &home).contains("started"));
        let s = home.join("src/rapp_brainstem");
        assert_eq!(fs::read_to_string(s.join("agents/mine.py")).unwrap(), "mine");
        assert!(s.join(".brainstem_data/memory.json").exists());
        assert!(s.join("agents/basic.py").exists());
        assert_eq!(olds(&home), 0, "old copies are removed after a good swap");
    }

    #[test]
    fn pin_change_leaves_no_old_copies() {
        let (here, home) = kernel_home("kpin");
        fs::create_dir_all(home.join("src/rapp_brainstem/agents")).unwrap();
        fs::write(home.join("src/rapp_brainstem/agents/mine.py"), "mine").unwrap();
        fs::write(home.join("src/.bundled-sha"), "OLD").unwrap();
        fs::create_dir_all(home.join("src.old-9")).unwrap();
        assert!(run(&here, &home).contains("started"));
        assert!(home.join("src/rapp_brainstem/agents/mine.py").exists());
        assert_eq!(olds(&home), 0);
    }
}

#[test]
fn app_of_sees_through_the_set_aside_copy() {
    let p = std::path::Path::new("/A/OpenRappter.before-update.app/Contents/MacOS/openrappter");
    assert_eq!(swap::app_of(p).unwrap(), std::path::Path::new("/A/OpenRappter.app"));
    assert_eq!(swap::app_of(std::path::Path::new("/A/OpenRappter.app/Contents/MacOS/x")).unwrap(), std::path::Path::new("/A/OpenRappter.app"));
    assert!(swap::app_of(std::path::Path::new("/usr/bin/x")).is_none());
}
