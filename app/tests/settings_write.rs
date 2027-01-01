//! A settings write that fails is said plainly, leaves nothing behind, and an unreadable file is kept as .bad.
fn temp(tag: &str) -> std::path::PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let h = std::env::temp_dir().join(format!("settings-{tag}-{n}")); std::fs::create_dir_all(&h).unwrap(); h
}

#[cfg(unix)]
#[test]
fn a_read_only_home_does_not_claim_the_new_name_and_leaves_no_tmp() {
    use openrappter::companion::*; use std::os::unix::fs::PermissionsExt;
    if std::env::var("OPENRAPPTER_NAME").is_ok() || std::env::var("OPENRAPPTER_MIND").is_ok() { return; }
    let h = temp("ro");
    assert_eq!(before_ask(&h, "Call yourself Pip."), Turn::Local("I'm Pip now.".into()));
    std::fs::set_permissions(&h, std::fs::Permissions::from_mode(0o555)).unwrap();
    if std::fs::write(h.join("probe"), b"x").is_ok() { return; } // running as root: cannot make it read-only
    let said = before_ask(&h, "Call yourself Rex.");
    let left: Vec<_> = std::fs::read_dir(&h).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    std::fs::set_permissions(&h, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_ne!(said, Turn::Local("I'm Rex now.".into()));
    assert_ne!(said, Turn::Local("I'm Pip now.".into()), "must not claim the old name either");
    assert!(matches!(&said, Turn::Local(s) if s.contains("couldn't")), "{said:?}");
    assert!(!left.iter().any(|f| f.contains("tmp")), "{left:?}");
}

#[cfg(unix)]
#[test]
fn check_in_on_off_reports_a_failed_write() {
    use std::os::unix::fs::PermissionsExt;
    let h = temp("ck");
    std::fs::set_permissions(&h, std::fs::Permissions::from_mode(0o555)).unwrap();
    if std::fs::write(h.join("probe"), b"x").is_ok() { return; }
    let r = openrappter::checkin::turn_on(&h);
    std::fs::set_permissions(&h, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(r.is_err());
}

#[test]
fn an_unreadable_settings_file_is_kept_as_bad_before_it_is_replaced() {
    let h = temp("bad");
    std::fs::write(h.join("settings.json"), b"{bad").unwrap();
    openrappter::checkin::turn_on(&h).unwrap();
    assert_eq!(std::fs::read(h.join("settings.json.bad")).unwrap(), b"{bad");
    assert!(openrappter::checkin::on(&h));
}
