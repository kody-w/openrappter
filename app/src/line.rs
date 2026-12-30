//! The line callers use to reach the doors: one socket file, `~/.openrappter/doors.sock`, on every desktop.
//! One JSON object per line in, one per line out. Only this person's account can reach the file.
use crate::doors::DoorServer;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[cfg(unix)]
pub use std::os::unix::net::{UnixListener, UnixStream};
#[cfg(windows)]
pub use uds_windows::{UnixListener, UnixStream};

pub fn default_socket() -> PathBuf { crate::needs::home().join(".openrappter").join("doors.sock") }

pub struct DoorLine { pub path: PathBuf, stop: Arc<AtomicBool> }

impl DoorLine {
    /// Start answering on the socket file. Each caller gets its own worker, so a slow one never holds up the rest,
    /// and a caller that hangs up before its reply only ends its own worker.
    pub fn start(server: Arc<DoorServer>, path: &Path) -> std::io::Result<Self> {
        if let Some(d) = path.parent() { std::fs::create_dir_all(d)?; }
        let _ = std::fs::remove_file(path);
        let listener = UnixListener::bind(path)?;
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?; }
        let stop = Arc::new(AtomicBool::new(false)); let s2 = stop.clone();
        std::thread::spawn(move || for c in listener.incoming() {
            if s2.load(Ordering::Relaxed) { break; }
            let Ok(c) = c else { continue };
            let server = server.clone();
            std::thread::spawn(move || serve(&server, c));
        });
        Ok(Self { path: path.to_path_buf(), stop })
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        let _ = UnixStream::connect(&self.path);   // wake the listener so it sees the stop
        let _ = std::fs::remove_file(&self.path);
    }
}
impl Drop for DoorLine { fn drop(&mut self) { self.stop(); } }

fn serve(server: &DoorServer, c: UnixStream) {
    let Ok(mut out) = c.try_clone() else { return };
    for line in BufReader::new(c).split(b'\n') {
        let Ok(line) = line else { return };
        if line.is_empty() { continue; }
        // Who is really behind the line is not read yet on either desktop: a caller with no name shows as "unknown".
        let mut reply = server.handle(&line, 0, "unknown");
        reply.push(b'\n');
        if out.write_all(&reply).is_err() { return; }
    }
}

/// One call, for callers written in Rust and for tests.
pub fn call(path: &Path, request: &str) -> std::io::Result<String> {
    let mut c = UnixStream::connect(path)?;
    c.write_all(request.as_bytes())?; c.write_all(b"\n")?;
    let mut s = String::new(); BufReader::new(c).read_line(&mut s)?;
    Ok(s)
}
