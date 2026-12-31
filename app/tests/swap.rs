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

/// An app whose program is a small script.
#[cfg(unix)]
fn app(at: &std::path::Path, mark: &str, script: &str) {
    use std::os::unix::fs::PermissionsExt;
    let p = swap::program(at);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(at.join("mark"), mark).unwrap();
    fs::write(&p, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
}
#[cfg(unix)]
fn mark(at: &std::path::Path) -> String { fs::read_to_string(at.join("mark")).unwrap_or_default() }

#[cfg(unix)]
#[test]
fn a_new_app_that_does_not_even_start_never_moves_in() {
    let d = tmp("dead");
    let (a, n) = (d.join("OpenRappter.app"), d.join("OpenRappter.new.app"));
    app(&a, "old", "exit 0"); app(&n, "new", "exit 1");
    assert_eq!(swap::try_new(&d.join("home"), &n, &a, "v9").unwrap_err(), "the new app does not start");
    assert_eq!(mark(&a), "old");
}

#[cfg(target_os = "linux")]
#[test]
fn a_new_app_that_is_still_held_open_is_waited_for() {
    let d = tmp("busy");
    let (a, n) = (d.join("OpenRappter.app"), d.join("OpenRappter.new.app"));
    app(&a, "old", "exit 0"); app(&n, "new", "exit 0");
    let held = fs::OpenOptions::new().append(true).open(swap::program(&n)).unwrap();
    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(400)); drop(held); });
    swap::try_new(&d.join("home"), &n, &a, "v9").unwrap();
    assert_eq!(mark(&a), "new");
}

#[cfg(unix)]
#[test]
fn a_bad_update_puts_the_old_app_back_and_a_good_one_stays() {
    use std::{cell::RefCell, time::Duration};
    let d = tmp("trial");
    let (home, a, n) = (d.join("home"), d.join("OpenRappter.app"), d.join("OpenRappter.new.app"));
    app(&a, "old", "exit 0"); app(&n, "new", "exit 0");
    // It opens but never shows that it works.
    swap::try_new(&home, &n, &a, "v9").unwrap();
    assert_eq!(mark(&a), "new");
    let opened = RefCell::new(vec![]);
    assert!(!swap::watch(&home, &a, Duration::from_millis(300), |p| opened.borrow_mut().push(mark(p)), |_| {}));
    assert_eq!(*opened.borrow(), ["new", "old"], "the old one is opened again");
    assert_eq!(mark(&a), "old");
    // A good one stays, and the old one is kept to go back to.
    app(&n, "newer", "exit 0");
    swap::try_new(&home, &n, &a, "v10").unwrap();
    assert!(swap::watch(&home, &a, Duration::from_secs(5), |_| swap::well(&home), |_| {}));
    assert_eq!((mark(&a), mark(&swap::previous(&home, &a))), ("newer".into(), "old".into()));
    swap::back(&home, &a, "asked").unwrap();
    assert_eq!((mark(&a), mark(&swap::previous(&home, &a))), ("old".into(), "newer".into()), "and back again is possible too");
}

#[cfg(unix)]
#[test]
fn with_nobody_waiting_the_third_start_brings_the_old_app_back() {
    let d = tmp("alone");
    let (home, a, n) = (d.join("home"), d.join("OpenRappter.app"), d.join("OpenRappter.new.app"));
    app(&a, "old", "exit 0"); app(&n, "new", "exit 0");
    swap::try_new(&home, &n, &a, "v9").unwrap();
    assert!(!swap::starting(&home, &a) && !swap::starting(&home, &a));
    assert!(swap::starting(&home, &a), "the third time");
    assert_eq!(mark(&a), "old");
    assert!(!swap::starting(&home, &a), "and that is the end of it");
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

#[test]
fn what_an_update_left_half_done_goes_away_whatever_it_is() {
    let d = std::env::temp_dir().join(format!("swap-clear-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
    let staged = d.join("OpenRappter.new.app");
    std::fs::write(&staged, "half").unwrap(); openrappter::swap::clear(&staged); assert!(!staged.exists());
    std::fs::create_dir_all(staged.join("Contents")).unwrap(); openrappter::swap::clear(&staged); assert!(!staged.exists());
    openrappter::swap::clear(&staged);
    let _ = std::fs::remove_dir_all(&d);
}
