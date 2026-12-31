//! The Mac app's CPUGuardTests.swift, carried over.
use openrappter::cpu_guard::*;

#[test]
fn over_twenty_is_hot() {
    assert!(hot(percent(2.5, 10.0)));
    assert!(!hot(percent(1.5, 10.0)));
    assert_eq!(percent(1.0, 0.0), 0.0);
}

#[cfg(unix)]
#[test]
fn it_can_read_its_own_time() {
    let a = used_seconds().unwrap();
    let mut x = 0u64; for i in 0..20_000_000u64 { x = x.wrapping_add(i * i); } std::hint::black_box(x);
    let b = used_seconds().unwrap();
    assert!(b >= a && b - a < 60.0, "{a} -> {b}");
}

#[test]
fn switching_off_sets_the_sign_in_file_aside() {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let home = std::env::temp_dir().join(format!("cpu-{n}"));
    let f = login_file(&home); std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(&f, "x").unwrap();
    disable(&home);
    assert!(!f.exists()); assert!(std::path::Path::new(&format!("{}.off", f.display())).exists());
}
