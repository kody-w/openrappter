//! The cardinal sin of an app that lives in the menu bar is slowing the computer down. Over 20% of one core for a
//! full minute, it turns itself off: it stops starting at sign-in and quits. Opening it again turns it back on.
//! Carried over from CPUGuard.swift.
use std::path::{Path, PathBuf};

pub const LIMIT: f64 = 20.0;
/// Looked at every ten seconds; six hot looks in a row is a minute.
pub const EVERY_SECS: u64 = 10;
pub const HOT_LOOKS: u32 = 6;

pub fn percent(used: f64, over: f64) -> f64 { if over > 0.0 { used / over * 100.0 } else { 0.0 } }
pub fn hot(pct: f64) -> bool { pct > limit() }

/// The limit, tunable only for a proof (`OPENRAPPTER_CPU_LIMIT`, a number of percent); anything else is the 20%.
pub fn limit() -> f64 { tuned(std::env::var("OPENRAPPTER_CPU_LIMIT").ok().as_deref(), LIMIT) }
/// Seconds between looks, tunable only for a proof (`OPENRAPPTER_CPU_EVERY`, 1 to 10).
pub fn every() -> u64 { tuned(std::env::var("OPENRAPPTER_CPU_EVERY").ok().as_deref(), EVERY_SECS as f64).clamp(1.0, EVERY_SECS as f64) as u64 }
fn tuned(v: Option<&str>, normal: f64) -> f64 { v.and_then(|s| s.trim().parse::<f64>().ok()).filter(|x| x.is_finite()).unwrap_or(normal) }

/// Seconds of processor time this program has used so far (None where that cannot be read).
pub fn used_seconds() -> Option<f64> {
    #[cfg(unix)]
    {
        // On a Mac the microseconds are a 32-bit number followed by padding; elsewhere a 64-bit one.
        #[cfg(target_os = "macos")] #[repr(C)] struct TimeVal { sec: i64, usec: i32, _pad: i32 }
        #[cfg(not(target_os = "macos"))] #[repr(C)] struct TimeVal { sec: i64, usec: i64 }
        #[repr(C)] struct RUsage { utime: TimeVal, stime: TimeVal, rest: [i64; 14] }
        extern "C" { fn getrusage(who: i32, usage: *mut RUsage) -> i32; }
        let mut u: RUsage = unsafe { std::mem::zeroed() };
        if unsafe { getrusage(0, &mut u) } != 0 { return None; }
        Some((u.utime.sec + u.stime.sec) as f64 + (u.utime.usec as i64 + u.stime.usec as i64) as f64 / 1e6)
    }
    #[cfg(not(unix))]
    { None }
}

/// The sign-in file that starts it on a Mac.
pub fn login_file(user_home: &Path) -> PathBuf { user_home.join("Library").join("LaunchAgents").join("com.airaptr.openrappter.plist") }

/// Stop it from starting by itself. The sign-in file is set aside (`.off`), never deleted.
pub fn disable(user_home: &Path) {
    let p = login_file(user_home);
    #[cfg(not(windows))]
    {
        extern "C" { fn getuid() -> u32; }
        let _ = std::process::Command::new("/bin/launchctl").args(["bootout", &format!("gui/{}", unsafe { getuid() })]).arg(&p).output();
    }
    #[cfg(windows)]
    { let _ = std::process::Command::new("reg").args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "OpenRappter", "/f"]).output(); }
    if p.exists() { let _ = std::fs::rename(&p, PathBuf::from(format!("{}.off", p.display()))); }
}

/// Watch this program in the background; over the limit for a minute, `off` is called (switch off and quit).
pub fn watch(off: impl Fn() + Send + 'static) {
    if std::env::var("OPENRAPPTER_NO_CPU_GUARD").is_ok() { return; }
    std::thread::spawn(move || {
        let (mut last, mut hot_looks) = (None::<(f64, std::time::Instant)>, 0u32);
        loop {
            std::thread::sleep(std::time::Duration::from_secs(every()));
            let Some(used) = used_seconds() else { return };
            if let Some((prev, at)) = last {
                hot_looks = if hot(percent(used - prev, at.elapsed().as_secs_f64())) { hot_looks + 1 } else { 0 };
                if hot_looks >= HOT_LOOKS { off(); return; }
            }
            last = Some((used, std::time::Instant::now()));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tuning_falls_back_to_the_normal_limit() {
        assert_eq!(tuned(None, LIMIT), 20.0);
        assert_eq!(tuned(Some("nonsense"), LIMIT), 20.0);
        assert_eq!(tuned(Some("NaN"), LIMIT), 20.0);
        assert_eq!(tuned(Some(" -1 "), LIMIT), -1.0);
        assert!(!hot(5.0) || std::env::var("OPENRAPPTER_CPU_LIMIT").is_ok());
    }
}
