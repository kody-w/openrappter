//! One lock file shared by every writer that must take turns across threads and processes.
//! The file holds its owner's process number and a mark of its own. It is stale only when that process is
//! no longer running (or, as a last resort, when it is two minutes old). A stale lock is taken over in one
//! step, under a short guard: renamed to a name of its own before it is removed, so two takers never both win.
//! If the lock cannot be had in time, `take` says so; it never lets a caller write without it.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

static N: AtomicU64 = AtomicU64::new(0);
const LAST_RESORT: Duration = Duration::from_secs(120);

pub struct FileLock { path: PathBuf, mark: String }

impl FileLock {
    pub fn take(path: &Path, wait: Duration) -> std::io::Result<FileLock> {
        if let Some(d) = path.parent() { let _ = std::fs::create_dir_all(d); }
        let mark = format!("{} {}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed), nanos());
        let start = Instant::now();
        let mut pause = Duration::from_micros(200);
        loop {
            match std::fs::OpenOptions::new().write(true).create_new(true).open(path) {
                Ok(mut f) => { let _ = f.write_all(mark.as_bytes()); return Ok(FileLock { path: path.to_path_buf(), mark }); }
                // On Windows a lock being removed answers "access denied" for a moment: the same as one that exists.
                Err(e) if matches!(e.kind(), std::io::ErrorKind::AlreadyExists | std::io::ErrorKind::PermissionDenied) => {
                    if let Some(seen) = stale(path) { take_over(path, &seen); continue; }
                    if start.elapsed() >= wait { return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "the lock is held by a running process")); }
                    std::thread::sleep(pause); pause = (pause * 2).min(Duration::from_millis(1));
                }
                Err(e) => return Err(e),
            }
        }
    }
}

impl Drop for FileLock {
    // Only our own lock is removed: if it was ever taken from us, the new holder's stays.
    fn drop(&mut self) { if std::fs::read_to_string(&self.path).is_ok_and(|s| s == self.mark) { let _ = std::fs::remove_file(&self.path); } }
}

fn nanos() -> u128 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0) }

/// The lock's contents when it is stale, else None.
fn stale(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let age = std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).unwrap_or_default();
    let dead = match text.split_whitespace().next().and_then(|p| p.parse::<u32>().ok()) {
        Some(pid) => !alive(pid),
        // Still being written by its taker (or left half-made): only stale once clearly abandoned.
        None => age > Duration::from_secs(10),
    };
    (dead || age > LAST_RESORT).then_some(text)
}

/// Take over a stale lock in one step. Takers go one at a time through a short-lived guard file, and each looks
/// again under the guard: only the very lock judged stale is moved aside (renamed to a unique name, then removed),
/// never a fresh one another taker made a moment ago.
fn take_over(path: &Path, seen: &str) {
    let guard = path.with_extension("takeover");
    if std::fs::OpenOptions::new().write(true).create_new(true).open(&guard).is_err() {
        // A guard is held for microseconds; one left by a taker that died is cleared after ten seconds.
        let old = std::fs::metadata(&guard).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > Duration::from_secs(10));
        if old { let aside = path.with_extension(format!("guard-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed))); if std::fs::rename(&guard, &aside).is_ok() { let _ = std::fs::remove_file(aside); } }
        return;
    }
    if std::fs::read_to_string(path).is_ok_and(|s| s == seen) {
        let aside = path.with_extension(format!("stale-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        if std::fs::rename(path, &aside).is_ok() { let _ = std::fs::remove_file(&aside); }
    }
    let _ = std::fs::remove_file(&guard);
}

/// Is this process still running?
pub fn alive(pid: u32) -> bool {
    if pid == std::process::id() { return true; }
    #[cfg(unix)] {
        extern "C" { fn kill(pid: i32, sig: i32) -> i32; }
        if unsafe { kill(pid as i32, 0) } == 0 { return true; }
        // EPERM: running, just not ours.
        std::io::Error::last_os_error().raw_os_error() == Some(1)
    }
    #[cfg(windows)] { crate::started::alive(pid) }
    #[cfg(not(any(unix, windows)))] { let _ = pid; true }
}
