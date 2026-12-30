//! Tidy: from what Find saw, the AIs that could be switched off. Two kinds:
//! - copies: a second Brainstem serving a folder another one already serves, or a Brainstem running from a temporary
//!   folder;
//! - hogs: an AI that keeps using more than 20% of the computer's power, or more than 1 GB of memory.
//!
//! Switching off stops that one program. It never deletes a file. Before stopping it, Tidy writes down exactly how it
//! was started (its command line, folder and settings, which include its port), so Undo starts it again the same
//! way. Anything Tidy cannot write down exactly (for example a program running in a terminal window) is not offered.
//! Records live in `~/.openrappter/tidy/`.
use crate::find::{Found, Plug};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const CPU_LIMIT: f64 = 20.0;
pub const MEMORY_LIMIT_KB: u64 = 1024 * 1024;

/// How to start a program again, exactly as it was.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Restore {
    pub argv: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: String,
    #[serde(default)] pub port: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    /// The AI's name, e.g. "RAPP Brainstem".
    pub name: String,
    /// Why it is listed, in plain words.
    pub why: String,
    pub pid: u32,
    /// What it is, in plain words: "a test Brainstem left running from a temporary folder".
    #[serde(default)] pub what: String,
    /// Ticked on the card at first: only temporary-folder leftovers.
    #[serde(default)] pub ticked: bool,
    #[serde(default)] pub port: Option<u16>,
    #[serde(default)] pub folder: Option<String>,
    pub restore: Restore,
}

/// A folder that is meant to be thrown away.
pub fn is_scratch(folder: &str) -> bool {
    ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"].iter().any(|p| folder.starts_with(p)) || folder.contains("/scratchpad/")
        || crate::started::is_temp(folder)
}

/// One running Brainstem program: the port it answers on, the folder it serves, its process.
#[derive(Debug, Clone, PartialEq)]
pub struct Served { pub port: u16, pub folder: String, pub pid: u32 }

/// Copies: per folder, the program on the lowest port stays; every other program serving that folder is a copy.
/// A program running from a temporary folder is listed too. Ports of one program count once.
pub fn copies(served: &[Served]) -> Vec<(Served, String)> {
    let mut by: BTreeMap<&str, Vec<&Served>> = BTreeMap::new();
    for s in served { by.entry(&s.folder).or_default().push(s); }
    let mut out = vec![];
    for (folder, mut list) in by {
        list.sort_by_key(|s| s.port);
        let mut pids: Vec<u32> = vec![];
        for s in list {
            if pids.contains(&s.pid) { continue; }
            let first = pids.is_empty();
            pids.push(s.pid);
            if is_scratch(folder) { out.push(((*s).clone(), "Temporary folders are for tests, so it was probably left on.".to_string())); }
            else if !first { out.push(((*s).clone(), "Another copy of a Brainstem that is already running from the same folder.".to_string())); }
        }
    }
    out.sort_by_key(|(s, _)| s.port);
    out
}

/// One look at a program: power used (percent of one core) and memory (KB).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample { pub pid: u32, pub cpu: f64, pub rss_kb: u64 }

/// Hogs: programs over a limit in every look (so a short burst does not count). The why says which limit.
pub fn hogs(looks: &[Vec<Sample>]) -> Vec<(u32, String)> {
    let Some(first) = looks.first() else { return vec![] };
    let mut out = vec![];
    for s in first {
        let all: Vec<Sample> = looks.iter().filter_map(|l| l.iter().find(|x| x.pid == s.pid).copied()).collect();
        if all.len() != looks.len() { continue; }
        let cpu = all.iter().all(|x| x.cpu > CPU_LIMIT);
        let mem = all.iter().all(|x| x.rss_kb > MEMORY_LIMIT_KB);
        let avg = all.iter().map(|x| x.cpu).sum::<f64>() / all.len() as f64;
        let gb = all.iter().map(|x| x.rss_kb).max().unwrap_or(0) as f64 / (1024.0 * 1024.0);
        let why = match (cpu, mem) {
            (true, true) => format!("It keeps using a lot of the computer's power (about {avg:.0}%) and memory ({gb:.1} GB)."),
            (true, false) => format!("It keeps using a lot of the computer's power (about {avg:.0}%)."),
            (false, true) => format!("It keeps using a lot of memory ({gb:.1} GB)."),
            _ => continue,
        };
        out.push((s.pid, why));
    }
    out
}

/// Call helpers: apps that only matter on a call (name of the program, the name people know, what it does).
pub const CALL_HELPERS: &[(&str, &str, &str)] = &[("krisp", "Krisp", "cancelling call noise")];

/// A call helper is worth switching off only when it keeps working hard and no microphone is in use.
/// `mic` is None when the computer could not tell: then it is never listed (fail closed).
pub fn idle_helper(known: &str, does: &str, looks: &[f64], mic: Option<bool>) -> Option<String> {
    if mic != Some(false) || looks.is_empty() || !looks.iter().all(|c| *c > CPU_LIMIT) { return None; }
    let avg = looks.iter().sum::<f64>() / looks.len() as f64;
    Some(format!("{known} is {does} with no call on, keeping about {:.1} of the computer's cores busy. Open it again before your next call.", avg / 100.0))
}

/// Is any microphone in use right now? None when it cannot be told.
#[cfg(target_os = "macos")]
pub fn mic_in_use() -> Option<bool> {
    #[repr(C)] struct Addr { sel: u32, scope: u32, elem: u32 }
    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyDataSize(o: u32, a: *const Addr, q: u32, qd: *const u8, s: *mut u32) -> i32;
        fn AudioObjectGetPropertyData(o: u32, a: *const Addr, q: u32, qd: *const u8, s: *mut u32, d: *mut u8) -> i32;
    }
    let fc = |b: &[u8; 4]| u32::from_be_bytes(*b);
    let (glob, input) = (fc(b"glob"), fc(b"inpt"));
    unsafe {
        let a = Addr { sel: fc(b"dev#"), scope: glob, elem: 0 };
        let mut sz = 0u32;
        if AudioObjectGetPropertyDataSize(1, &a, 0, std::ptr::null(), &mut sz) != 0 { return None; }
        let mut ids = vec![0u32; sz as usize / 4];
        if AudioObjectGetPropertyData(1, &a, 0, std::ptr::null(), &mut sz, ids.as_mut_ptr() as *mut u8) != 0 { return None; }
        let mut any = false;
        for d in ids {
            let st = Addr { sel: fc(b"stm#"), scope: input, elem: 0 };
            let mut n = 0u32;
            if AudioObjectGetPropertyDataSize(d, &st, 0, std::ptr::null(), &mut n) != 0 || n == 0 { continue; }
            let r = Addr { sel: fc(b"gone"), scope: glob, elem: 0 };
            let (mut v, mut z) = (0u32, 4u32);
            if AudioObjectGetPropertyData(d, &r, 0, std::ptr::null(), &mut z, &mut v as *mut u32 as *mut u8) != 0 { return None; }
            any |= v != 0;
        }
        Some(any)
    }
}
#[cfg(not(target_os = "macos"))]
pub fn mic_in_use() -> Option<bool> { None }

/// Split the kernel's record of a process (KERN_PROCARGS2: argc, the program path, padding, argv, then env).
pub fn parse_procargs(buf: &[u8]) -> Option<(Vec<String>, Vec<(String, String)>)> {
    if buf.len() < 4 { return None; }
    let argc = i32::from_ne_bytes(buf[0..4].try_into().ok()?) as usize;
    let mut i = 4;
    while i < buf.len() && buf[i] != 0 { i += 1; }   // the program path
    while i < buf.len() && buf[i] == 0 { i += 1; }   // padding
    let mut words = vec![];
    while i < buf.len() {
        let end = buf[i..].iter().position(|b| *b == 0).map(|p| i + p).unwrap_or(buf.len());
        if end == i { break; }   // an empty string ends the list
        words.push(String::from_utf8_lossy(&buf[i..end]).into_owned());
        i = end + 1;
    }
    if words.len() < argc || argc == 0 { return None; }
    let env = words[argc..].iter().filter_map(|w| w.split_once('=').map(|(k, v)| (k.to_string(), v.to_string()))).collect();
    Some((words[..argc].to_vec(), env))
}

/// Can this be restored exactly: a command line, a folder that still exists, and no terminal window it belongs to.
pub fn restorable(r: &Restore, tty: &str) -> bool {
    !r.argv.is_empty() && !r.argv[0].is_empty() && Path::new(&r.cwd).is_dir() && (tty.is_empty() || tty == "??")
}

/// Apply and Undo stop and start real programs, so they run only in a test home (a temporary folder) or when asked
/// for by `OPENRAPPTER_TIDY_LIVE=1`. In a test home, only programs running inside that home can be touched.
pub fn may_touch(item: &Item, home: &str, live: bool) -> Result<(), String> {
    if live { return Ok(()); }
    if !is_scratch(&format!("{}/", home.trim_end_matches('/'))) {
        return Err("Switching off is only for a test home, or with OPENRAPPTER_TIDY_LIVE=1.".into());
    }
    // On a Mac /var and /tmp are /private/var and /private/tmp; compare without that.
    let norm = |p: &str| p.strip_prefix("/private").filter(|r| r.starts_with("/var/") || r.starts_with("/tmp/")).unwrap_or(p).to_string();
    let inside = Path::new(&norm(&item.restore.cwd)).starts_with(norm(home));
    if inside { Ok(()) } else { Err(format!("{} is outside this test home, so it is left alone.", item.id)) }
}

/// The card's headline.
pub fn headline(n: usize) -> String {
    match n { 0 => "Nothing to tidy up.".into(), 1 => "Tidy up: 1 thing could be switched off".into(), n => format!("Tidy up: {n} things could be switched off") }
}

/// A copy that is also a hog keeps one line: its own reason, then the hog's.
pub fn also_busy(why: &str, busy: &str) -> String {
    if why.contains(busy) { why.to_string() } else { format!("{why} {busy}") }
}

pub fn item_id(kind: &str, port: Option<u16>, pid: u32) -> String {
    match port { Some(p) => format!("{kind}-{p}"), None => format!("{kind}-{pid}") }
}

// ---- looking at this computer (Mac) ----

#[cfg(target_os = "macos")]
mod sys {
    use std::ffi::c_void;
    extern "C" {
        fn sysctl(name: *mut i32, namelen: u32, oldp: *mut c_void, oldlenp: *mut usize, newp: *mut c_void, newlen: usize) -> i32;
        fn kill(pid: i32, sig: i32) -> i32;
    }
    pub fn procargs(pid: u32) -> Option<Vec<u8>> {
        let mut mib = [1i32, 49, pid as i32];   // CTL_KERN, KERN_PROCARGS2
        let mut size: usize = 1 << 20;
        let mut buf = vec![0u8; size];
        let rc = unsafe { sysctl(mib.as_mut_ptr(), 3, buf.as_mut_ptr() as *mut c_void, &mut size, std::ptr::null_mut(), 0) };
        if rc != 0 { return None; }
        buf.truncate(size); Some(buf)
    }
    pub fn signal(pid: u32, sig: i32) -> bool { unsafe { kill(pid as i32, sig) == 0 } }
    pub fn alive(pid: u32) -> bool { unsafe { kill(pid as i32, 0) == 0 } }
}
#[cfg(windows)]
mod sys {
    pub fn signal(pid: u32, sig: i32) -> bool { crate::started::stop(pid, sig == 9) }
    pub fn alive(pid: u32) -> bool { crate::started::alive(pid) }
}
#[cfg(not(any(target_os = "macos", windows)))]
mod sys {
    pub fn procargs(_pid: u32) -> Option<Vec<u8>> { None }
    pub fn signal(_pid: u32, _sig: i32) -> bool { false }
    pub fn alive(_pid: u32) -> bool { false }
}

fn run(cmd: &str, args: &[&str]) -> String {
    std::process::Command::new(cmd).args(args).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
}

use crate::find::pid_on_port;

/// Drop what this computer manages (started and kept running by the system): stopping it would break that service,
/// or the system would start it again, so Undo would mean nothing.
pub fn unmanaged<T>(items: Vec<(u32, T)>, managed: &BTreeMap<u32, String>) -> Vec<(u32, T)> {
    items.into_iter().filter(|(pid, _)| !managed.contains_key(pid)).collect()
}

/// `ps` elapsed time ("[[dd-]hh:]mm:ss") in plain words: "3 days", "5 hours", "12 minutes".
pub fn plain_age(etime: &str) -> Option<String> {
    let (days, rest) = match etime.split_once('-') { Some((d, r)) => (d.parse::<u64>().ok()?, r), None => (0, etime) };
    let n: Vec<u64> = rest.split(':').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    let (h, m) = match n.as_slice() { [h, m, _] => (*h, *m), [m, _] => (0, *m), _ => return None };
    let say = |n: u64, w: &str| if n == 1 { format!("1 {w}") } else { format!("{n} {w}s") };
    Some(if days > 0 { say(days, "day") } else if h > 0 { say(h, "hour") } else { say(m.max(1), "minute") })
}

/// What a listed thing is, in plain words, and whether it starts ticked.
pub fn what_it_is(kind: &str, name: &str, scratch: bool) -> (String, bool) {
    let short = name.strip_prefix("RAPP ").unwrap_or(name);
    match (kind, scratch) {
        ("copy", true) => (format!("A test {short} left running from a temporary folder"), true),
        ("copy", false) => (format!("An extra copy of a {short} on a folder another one already serves"), false),
        _ => (format!("{name}, working hard"), false),
    }
}

fn cwd_of(pid: u32) -> Option<String> {
    run("/usr/sbin/lsof", &["-a", "-p", &pid.to_string(), "-d", "cwd", "-Fn"]).lines().find_map(|l| l.strip_prefix('n').map(String::from))
}

#[cfg(not(windows))]
fn tty_of(pid: u32) -> String { run("/bin/ps", &["-o", "tty=", "-p", &pid.to_string()]).trim().to_string() }

/// How to start this program again, if that can be written down exactly. `folder` is the folder it serves (from its
/// reply), used on Windows where another program's working folder cannot be read.
#[cfg(not(windows))]
pub fn restore_of(pid: u32, port: Option<u16>, _folder: Option<&str>) -> Option<Restore> {
    let (argv, env) = parse_procargs(&sys::procargs(pid)?)?;
    let r = Restore { argv, env, cwd: cwd_of(pid)?, port };
    restorable(&r, &tty_of(pid)).then_some(r)
}
/// On Windows: its command line (with the full path of its program) and the folder it serves. Its settings cannot be
/// read from outside, so it starts again with this computer's usual settings; a program in an open terminal window is
/// not offered.
#[cfg(windows)]
pub fn restore_of(pid: u32, port: Option<u16>, folder: Option<&str>) -> Option<Restore> {
    let procs = crate::started::procs();
    let p = procs.iter().find(|p| p.pid == pid)?;
    let r = windows_restore(p, port, folder?)?;
    restorable(&r, if crate::started::in_terminal(p, &procs) { "console" } else { "" }).then_some(r)
}

/// The Windows restore record from one program's listing.
pub fn windows_restore(p: &crate::started::Proc, port: Option<u16>, folder: &str) -> Option<Restore> {
    let mut argv = crate::started::split_cmdline(p.cmdline.as_deref()?);
    if argv.is_empty() { return None; }
    if let Some(exe) = p.exe.clone().filter(|e| !e.is_empty()) { argv[0] = exe; }
    Some(Restore { argv, env: vec![], cwd: folder.to_string(), port })
}

fn samples() -> Vec<Sample> {
    run("/bin/ps", &["-axo", "pid=,pcpu=,rss="]).lines().filter_map(|l| {
        let mut w = l.split_whitespace();
        Some(Sample { pid: w.next()?.parse().ok()?, cpu: w.next()?.parse().ok()?, rss_kb: w.next()?.parse().ok()? })
    }).collect()
}

/// Program ids and names, for matching a hog to a found AI.
fn programs() -> Vec<(u32, String)> {
    run("/bin/ps", &["-axo", "pid=,comm="]).lines().filter_map(|l| {
        let (pid, comm) = l.trim().split_once(' ')?;
        Some((pid.parse().ok()?, comm.trim().rsplit('/').next()?.to_string()))
    }).collect()
}

/// Everything that could be switched off now, from Find's results.
pub fn list(found: &[Found], plugs: &[Plug]) -> Vec<Item> {
    let mut items = vec![];
    let mut served = vec![];
    // The folder each answering program serves: from its reply, else the folder it runs in.
    for f in found.iter().filter(|f| !f.ports.is_empty()) {
        for p in &f.ports {
            let Some(pid) = pid_on_port(*p) else { continue };
            let Some(folder) = f.folder.clone().or_else(|| cwd_of(pid)) else { continue };
            served.push(Served { port: *p, folder, pid });
        }
    }
    let system = crate::find::managed();
    let listed = unmanaged(copies(&served).into_iter().map(|(s, w)| (s.pid, (s, w))).collect(), &system);
    for (_, (s, why)) in listed {
        let Some(r) = restore_of(s.pid, Some(s.port), Some(&s.folder)) else { continue };
        let name = found.iter().find(|f| f.ports.contains(&s.port)).map(|f| f.name.clone()).unwrap_or_default();
        let (what, ticked) = what_it_is("copy", &name, is_scratch(&s.folder));
        let why = match plain_age(run("/bin/ps", &["-o", "etime=", "-p", &s.pid.to_string()]).trim()) { Some(age) => format!("{why} On for {age}."), None => why };
        items.push(Item { id: item_id("copy", Some(s.port), s.pid), name, what, ticked, why, pid: s.pid, port: Some(s.port), folder: Some(s.folder), restore: r });
    }
    // Hogs: programs that belong to a found AI (by its process names, or a Brainstem's port), looked at three times.
    let names: Vec<(String, String)> = plugs.iter().filter(|p| found.iter().any(|f| f.name == p.name))
        .flat_map(|p| p.detect.processes.iter().map(move |n| (n.clone(), p.name.clone()))).collect();
    let mut ours: BTreeMap<u32, (String, Option<u16>)> = programs().into_iter()
        .filter_map(|(pid, c)| names.iter().find(|(n, _)| *n == c).map(|(_, name)| (pid, (name.clone(), None)))).collect();
    for s in &served { ours.insert(s.pid, (found.iter().find(|f| f.ports.contains(&s.port)).map(|f| f.name.clone()).unwrap_or_default(), Some(s.port))); }
    let mut looks = vec![];
    for i in 0..3 { if i > 0 { std::thread::sleep(Duration::from_millis(700)); } looks.push(samples().into_iter().filter(|s| ours.contains_key(&s.pid)).collect()); }
    for (pid, why) in unmanaged(hogs(&looks), &system) {
        // Already listed as a copy: say it is also working hard, once.
        if let Some(i) = items.iter_mut().find(|i| i.pid == pid) { i.why = also_busy(&i.why, &why); continue; }
        let (name, port) = ours.get(&pid).cloned().unwrap_or_default();
        let folder = served.iter().find(|s| s.pid == pid).map(|s| s.folder.clone());
        let Some(r) = restore_of(pid, port, folder.as_deref()) else { continue };
        let folder = Some(r.cwd.clone());
        let (what, ticked) = what_it_is("hog", &name, false);
        items.push(Item { id: item_id("hog", port, pid), name, what, ticked, why, pid, port, folder, restore: r });
    }
    // Call helpers busy with no call on (never ticked: switching off waits for a press).
    let progs = programs();
    for (comm, known, does) in CALL_HELPERS {
        let Some((pid, _)) = progs.iter().find(|(_, c)| c == comm).cloned() else { continue };
        if items.iter().any(|i| i.pid == pid) { continue; }
        let mut cpus = vec![];
        for i in 0..3 { if i > 0 { std::thread::sleep(Duration::from_millis(700)); } cpus.push(samples().into_iter().find(|x| x.pid == pid).map(|x| x.cpu).unwrap_or(0.0)); }
        let Some(why) = idle_helper(known, does, &cpus, mic_in_use()) else { continue };
        let Some(r) = restore_of(pid, None, None) else { continue };
        items.push(Item { id: item_id("helper", None, pid), name: known.to_string(), what: format!("{known}, {does} with no call on"), ticked: false, why, pid, port: None, folder: Some(r.cwd.clone()), restore: r });
    }
    items
}

fn records() -> PathBuf { crate::needs::home().join(".openrappter").join("tidy") }

/// Stop one item, after writing down how to start it again.
pub fn apply(item: &Item) -> Result<String, String> {
    let dir = records(); std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{}.json", item.id)), serde_json::to_vec_pretty(item).unwrap_or_default()).map_err(|e| e.to_string())?;
    sys::signal(item.pid, 15);
    let start = Instant::now();
    while sys::alive(item.pid) && start.elapsed() < Duration::from_secs(5) { std::thread::sleep(Duration::from_millis(100)); }
    if sys::alive(item.pid) { sys::signal(item.pid, 9); std::thread::sleep(Duration::from_millis(300)); }
    if sys::alive(item.pid) { return Err(format!("{} would not stop.", item.id)); }
    let line = format!("Switched off {} ({}). Undo: openrappter --tidy --undo {}", item.name, item.id, item.id);
    crate::record::log(crate::record::Event::new("openrappter", "tidy", &format!("Switched off {} ({})", item.name, item.id)).undo(&format!("openrappter --tidy --undo {}", item.id)).refs(&[item.restore.cwd.clone()]));
    Ok(line)
}

pub fn recorded(id: &str) -> Option<Item> {
    std::fs::read(records().join(format!("{id}.json"))).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

/// Start it again exactly as it was; for a program with a port, wait until that port answers again.
#[cfg(not(any(unix, windows)))]
pub fn undo(_item: &Item) -> Result<String, String> { Err("Undo is for the Mac and Windows for now.".into()) }
#[cfg(windows)]
pub fn undo(item: &Item) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let r = &item.restore;
    let log = std::fs::File::create(records().join(format!("{}.log", item.id))).map_err(|e| e.to_string())?;
    // Its own group, no window, not tied to this program; out of this program's job too when Windows allows it (so
    // it keeps running when a remote session that asked for it closes).
    let spawn = |flags: u32| -> std::io::Result<std::process::Child> {
        let mut c = std::process::Command::new(&r.argv[0]);
        c.args(&r.argv[1..]).current_dir(&r.cwd);
        if !r.env.is_empty() { c.env_clear().envs(r.env.iter().map(|(k, v)| (k, v))); }
        c.stdin(std::process::Stdio::null()).stdout(log.try_clone()?).stderr(log.try_clone()?).creation_flags(flags).spawn()
    };
    let base = 0x0000_0008 | 0x0000_0200 | 0x0800_0000;
    spawn(base | 0x0100_0000).or_else(|_| spawn(base)).map_err(|e| format!("could not start it again: {e}"))?;
    after_start(item)
}
#[cfg(windows)]
fn after_start(item: &Item) -> Result<String, String> {
    let r = &item.restore;
    if let Some(p) = r.port {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(30) {
            if pid_on_port(p).is_some() { break; }
            std::thread::sleep(Duration::from_millis(250));
        }
        if pid_on_port(p).is_none() { return Err(format!("started it, but nothing answers on its port yet ({})", item.id)); }
    }
    let _ = std::fs::rename(records().join(format!("{}.json", item.id)), records().join(format!("{}.undone.json", item.id)));
    crate::record::log(crate::record::Event::new("you", "tidy", &format!("Switched {} back on ({})", item.name, item.id)).undo(&format!("openrappter --tidy --apply {}", item.id)).refs(&[r.cwd.clone()]));
    Ok(format!("Switched {} back on ({}).", item.name, item.id))
}
#[cfg(unix)]
pub fn undo(item: &Item) -> Result<String, String> {
    use std::os::unix::process::CommandExt;
    let r = &item.restore;
    let log = std::fs::File::create(records().join(format!("{}.log", item.id))).map_err(|e| e.to_string())?;
    std::process::Command::new(&r.argv[0]).args(&r.argv[1..]).env_clear().envs(r.env.iter().map(|(k, v)| (k, v))).current_dir(&r.cwd)
        .stdin(std::process::Stdio::null()).stdout(log.try_clone().map_err(|e| e.to_string())?).stderr(log).process_group(0)
        .spawn().map_err(|e| format!("could not start it again: {e}"))?;
    if let Some(p) = r.port {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(30) {
            if pid_on_port(p).is_some() { break; }
            std::thread::sleep(Duration::from_millis(250));
        }
        if pid_on_port(p).is_none() { return Err(format!("started it, but nothing answers on its port yet ({})", item.id)); }
    }
    let _ = std::fs::rename(records().join(format!("{}.json", item.id)), records().join(format!("{}.undone.json", item.id)));
    crate::record::log(crate::record::Event::new("you", "tidy", &format!("Switched {} back on ({})", item.name, item.id)).undo(&format!("openrappter --tidy --apply {}", item.id)).refs(&[r.cwd.clone()]));
    Ok(format!("Switched {} back on ({}).", item.name, item.id))
}

fn live() -> bool { std::env::var("OPENRAPPTER_TIDY_LIVE").map(|v| v == "1").unwrap_or(false) }

/// `openrappter --tidy [--json]` lists; `--tidy --apply <id>` and `--tidy --undo <id>` act (test home or live only).
pub fn cli(args: &[String]) -> Option<i32> {
    if !args.iter().any(|a| a == "--tidy") { return None; }
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    let home = crate::needs::home().to_string_lossy().into_owned();
    if let Some(id) = after("--undo") {
        let Some(item) = recorded(&id) else { eprintln!("Nothing switched off under {id}."); return Some(1) };
        if let Err(e) = may_touch(&item, &home, live()) { eprintln!("{e}"); return Some(2); }
        return Some(match undo(&item) { Ok(m) => { println!("{m}"); 0 } Err(e) => { eprintln!("{e}"); 1 } });
    }
    let (plugs, _) = crate::find::load(&crate::needs::home().join(".openrappter").join("plugs"));
    let items = list(&crate::find::find_all(&plugs), &plugs);
    if let Some(id) = after("--apply") {
        let Some(item) = items.iter().find(|i| i.id == id) else { eprintln!("{id} is not on the tidy list now."); return Some(1) };
        if let Err(e) = may_touch(item, &home, live()) { eprintln!("{e}"); return Some(2); }
        return Some(match apply(item) { Ok(m) => { println!("{m}"); 0 } Err(e) => { eprintln!("{e}"); 1 } });
    }
    if args.iter().any(|a| a == "--json") {
        // The list never prints how to restart (its settings can hold sign-in keys); that stays in the local record.
        let shown: Vec<_> = items.iter().map(|i| serde_json::json!({ "id": i.id, "what": i.what, "why": i.why, "ticked": i.ticked, "port": i.port })).collect();
        println!("{}", serde_json::to_string_pretty(&serde_json::json!({ "count": items.len(), "items": shown })).unwrap_or_default());
    } else {
        println!("{}", headline(items.len()));
        for i in &items { println!("  [{}] {}. {} ({})", if i.ticked { "x" } else { " " }, i.what, i.why, i.id); }
    }
    Some(0)
}

/// What the creature says after a switch-off: how many went off, and how many of the ticked ones did not.
/// (It used to say "Switched off 1 thing" and never mention the two that failed.)
pub fn switched_words(done: usize, asked: usize) -> String {
    let left = asked.saturating_sub(done);
    let ok = match done { 0 => String::new(), 1 => "Switched off 1 thing. Undo turns it back on.".to_string(), n => format!("Switched off {n} things. Undo turns them back on.") };
    let not = match left { 0 => String::new(), 1 => "1 could not be switched off and is still on.".to_string(), n => format!("{n} could not be switched off and are still on.") };
    match (done, left) { (0, _) => "Nothing could be switched off.".into(), (_, 0) => ok, _ => format!("{ok} {not}") }
}
