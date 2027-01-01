//! Runs with a time limit stop everything they started. Each run gets its own process group (Unix), so a limit,
//! or the run ending while something it started still holds the pipe, stops the whole group, not only the python.
use std::io::Read;
use std::process::{Child, Command, Output, Stdio};
use std::time::{Duration, Instant};

/// Start the command as the head of its own group (Unix). Elsewhere a no-op.
pub fn own_group(cmd: &mut Command) -> &mut Command {
    #[cfg(unix)] { use std::os::unix::process::CommandExt; cmd.process_group(0); }
    cmd
}

/// Stop whatever is left of this run's group (Unix: the whole group; elsewhere the run itself). Safe to call twice.
pub fn stop(child: &mut Child) {
    #[cfg(unix)] { let _ = Command::new("kill").arg("-KILL").arg("--").arg(format!("-{}", child.id())).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
    let _ = child.kill();
    let _ = child.wait();
}

/// Stop a run that went over its limit and everything it started. On Windows there is no group: a `.cmd` program is
/// cmd.exe with its real work in a child, so the whole tree is ended, else the child runs on alone.
pub fn stop_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).creation_flags(0x0800_0000)
            .stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    stop(child);
}

/// The same by its number, for a run somebody else is reading from.
pub fn stop_tree_of(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).creation_flags(0x0800_0000)
            .stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(unix)] { let _ = Command::new("kill").args(["-KILL", "--", &format!("-{pid}")]).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
}

/// Start a command. Windows sometimes refuses to start Store Python under load (error 1920,
/// "the file cannot be accessed"); that refusal passes, so try again a few times before giving up.
pub fn spawn_again(cmd: &mut Command) -> Option<std::process::Child> {
    for n in 0..5u64 {
        match cmd.spawn() {
            Ok(c) => return Some(c),
            Err(e) if e.raw_os_error() == Some(1920) && cfg!(windows) && n < 4 => std::thread::sleep(Duration::from_millis(300 * (n + 1))),
            Err(_) => return None,
        }
    }
    None
}

/// Run with a limit: Some(output) when it ended in time, None when it was stopped. Stdin is closed.
/// `output()` that tries again when the Windows Store Python refuses to start under load: the start fails
/// (error 1920) or the stub starts and cannot start Python (exit 101, "Unable to create process using").
/// Nothing ran in either case, so running again is safe.
pub fn output_again(cmd: &mut Command) -> std::io::Result<Output> {
    let mut n = 0u64;
    loop {
        let r = cmd.output();
        let refused = cfg!(windows) && n < 4 && match &r {
            Err(e) => e.raw_os_error() == Some(1920),
            Ok(o) => o.status.code() == Some(101) && o.stdout.is_empty() && o.stderr.starts_with(b"Unable to create process using"),
        };
        if !refused { return r; }
        n += 1; std::thread::sleep(Duration::from_millis(300 * n));
    }
}

pub fn run_within(cmd: &mut Command, limit: Duration) -> Option<Output> {
    // The Windows Store Python stub can start and then fail to start the real Python under load
    // (exit 101, "Unable to create process using ..."). Nothing ran, so run it again a few times.
    for n in 0..5u64 {
        let out = run_known(cmd, limit, |_| {})?;
        let refused = cfg!(windows) && out.status.code() == Some(101) && out.stdout.is_empty()
            && out.stderr.starts_with(b"Unable to create process using");
        if !refused || n == 4 { return Some(out); }
        std::thread::sleep(Duration::from_millis(300 * (n + 1)));
    }
    None
}

/// Like `run_within`, but `input` is written to the program's standard input (then closed): for words that must
/// not sit on a command line, where other people on the computer could read them and Windows cuts them short.
pub fn run_within_input(cmd: &mut Command, input: &[u8], limit: Duration) -> Option<Output> {
    let mut child = spawn_again(own_group(cmd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()))?;
    let (mut si, mut so, mut se) = (child.stdin.take()?, child.stdout.take()?, child.stderr.take()?);
    let input = input.to_vec();
    std::thread::spawn(move || { use std::io::Write; let _ = si.write_all(&input); });
    let out = std::thread::spawn(move || { let mut b = vec![]; let _ = so.read_to_end(&mut b); b });
    let err = std::thread::spawn(move || { let mut b = vec![]; let _ = se.read_to_end(&mut b); b });
    let end = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => { stop(&mut child); return Some(Output { status, stdout: out.join().ok()?, stderr: err.join().ok()? }); }
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(20)),
            _ => { stop_tree(&mut child); return None; }
        }
    }
}

/// The same, once, and `known` hears its number as soon as it runs: for work that goes on when this program is closed.
pub fn run_known(cmd: &mut Command, limit: Duration, known: impl FnOnce(u32)) -> Option<Output> {
    let mut child = spawn_again(own_group(cmd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()))?;
    known(child.id());
    let (mut so, mut se) = (child.stdout.take()?, child.stderr.take()?);
    let out = std::thread::spawn(move || { let mut b = vec![]; let _ = so.read_to_end(&mut b); b });
    let err = std::thread::spawn(move || { let mut b = vec![]; let _ = se.read_to_end(&mut b); b });
    let end = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => { stop(&mut child); return Some(Output { status, stdout: out.join().ok()?, stderr: err.join().ok()? }); }
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(20)),
            _ => { stop(&mut child); return None; }
        }
    }
}

/// Answer on a connection, and then end it for whoever asked. Closing it is not enough: a program that was started in the very moment the connection came in
/// can hold it too (macOS opens a connection and keeps it from others in two steps), and the one who asked would wait for the end as long as that program runs.
pub fn and_hang_up(s: std::net::TcpStream, answer: impl FnOnce(std::net::TcpStream)) {
    struct End(Option<std::net::TcpStream>);
    // Also when the answer breaks off half-way.
    impl Drop for End { fn drop(&mut self) { if let Some(e) = &self.0 { let _ = e.shutdown(std::net::Shutdown::Write); } } }
    let _end = End(s.try_clone().ok());
    answer(s);
}

#[cfg(test)]
mod hang_up_tests {
    use super::*;
    #[test]
    fn an_answer_ends_also_when_another_program_holds_the_connection() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut asks = std::net::TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let (s, _) = l.accept().unwrap(); let held = s.try_clone().unwrap();
        and_hang_up(s, |mut s| s.write_all(b"here it is").unwrap());
        asks.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut said = String::new(); asks.read_to_string(&mut said).expect("it ends"); assert_eq!(said, "here it is"); drop(held);
        let mut asks = std::net::TcpStream::connect(l.local_addr().unwrap()).unwrap(); let (s, _) = l.accept().unwrap(); let held = s.try_clone().unwrap();
        assert!(std::thread::spawn(move || and_hang_up(s, |_| panic!("on purpose"))).join().is_err());
        asks.set_read_timeout(Some(Duration::from_secs(5))).unwrap(); assert_eq!(asks.read_to_string(&mut said).expect("it ends too"), 0); drop(held);
    }
}
