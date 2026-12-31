//! A computer with no Brainstem: OpenRappter gets one for itself, once.
//!
//! The person's own Brainstem always comes first and is only read. Where there is none, its published program files are
//! fetched at one pinned commit, each checked by its SHA-256, into `<home>/mind/brainstem`; where there is no Python
//! that can run it, a pinned one goes into `<home>/mind/python` with the pinned parts it needs (every one checked by its
//! SHA-256, packaging/mind-requirements.lock). Nothing outside OpenRappter's folder is made or changed: no installer, no
//! service, no `~/.brainstem`. The same pins as the older app that carried all of it (scripts/build-mind-bundle.sh).
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const FROM: &str = "https://raw.githubusercontent.com/kody-w/rapp-installer";
pub const PIN: &str = "0e43ee580e78c150b1c59002456822d2e779388e";
const FILES: [(&str, &str); 8] = [
    ("brainstem.py", "bd55a7f0bcf5efd3f7966ca39bb146da3c25fda9a0b1ce5ba587919d3c3775f4"),   // brand-lint: published names
    ("local_storage.py", "c38667c1f65a703174c1d4a8c42cbf36d499178ead41534d0086763e681b7ccb"),
    ("VERSION", "e94a7f87af28a51ae948939b0fc6f3d7b9853add0d06a4ffb6df7c67c68ffcc5"),
    ("index.html", "12a0019479dfbf4fa7e23607c66c7bd3e51c6255258a318bfb3fc4ce1c24c61b"),
    ("soul.md", "37d8138afdecebaa0d6216eaa3278637fe4cd2df5b946f402dcff5bc0b011d96"),
    ("agents/basic_agent.py", "701488bc00d536a7b23295e7da99c62f24e9b00f233daa325886430c736b78eb"),
    ("agents/context_memory_agent.py", "83563b7836cd6c79c78eb70369ccbf0ad7eba02d6adc562b1e9dc41a77617769"),
    ("agents/manage_memory_agent.py", "fe30c952f1ddd0507d05f7a84bc0406c2b5d5c82da5ad28f5380b050acb23f4f"),
];
const PYTHONS: &str = "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-";
const PARTS: &str = include_str!("../packaging/mind-requirements.lock");
/// What the Brainstem cannot start without. (`pyzipper` is only for its voice files.)
const PARTS_WORK: &str = "import sys, flask, flask_cors, requests, dotenv; sys.exit(sys.version_info < (3, 10))";
/// After a try that failed, how long until the next one; twice as long after each more, except when GitHub was not reached.
const AGAIN: Duration = Duration::from_secs(60);
const LONGEST: Duration = Duration::from_secs(6 * 3600);
const NOT_REACHED: &str = "I couldn't reach GitHub to fetch my mind. Is this computer online?";

pub const GETTING: &str = "I'm getting my mind ready. This is once, and takes less than a minute on a good line.";

/// The Python build for this computer: its name and SHA-256.
fn build() -> Option<(&'static str, &'static str)> {
    Some(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => ("aarch64-apple-darwin", "608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255"),
        ("macos", "x86_64") => ("x86_64-apple-darwin", "c6383b7e07bfda82bde259e716b1a66b57e794601bc883c4a60a14d5685fa995"),
        ("windows", "x86_64") => ("x86_64-pc-windows-msvc", "51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da"),
        ("linux", "x86_64") => ("x86_64-unknown-linux-gnu", "482ab7e324d42b0701f9ae88a8a86e9591b84a9a89d69e91d760796474609aad"),
        ("linux", "aarch64") => ("aarch64-unknown-linux-gnu", "377068f63325422b75679c9c1b3f9a73d5630ea545b289cfe4bc6b969dfd1c20"),
        _ => return None,
    })
}

/// Its own copy, which also holds the sign-in made in OpenRappter itself.
pub fn folder(home: &Path) -> PathBuf { home.join("mind").join("brainstem") }
fn has_one(dir: &Path) -> bool { dir.join(FILES[0].0).is_file() }

/// The Brainstem this home thinks with: the person's own, else its own copy.
pub fn in_use(home: &Path) -> PathBuf { let theirs = crate::brainstem::dir(); if has_one(&theirs) { theirs } else { folder(home) } }

fn bin_of(python: &Path) -> PathBuf { if cfg!(windows) { python.into() } else { python.join("bin") } }
fn program_in(python: &Path) -> PathBuf { bin_of(python).join(if cfg!(windows) { "python.exe" } else { "python3" }) }
/// Its own Python, once it is there and whole (it is put in place in one step).
pub fn python(home: &Path) -> Option<PathBuf> { Some(program_in(&home.join("mind").join("python"))).filter(|p| p.is_file()) }

/// On a Mac without Apple's developer tools `/usr/bin/python3` is not a Python: it opens a window that asks to install them.
pub fn only_a_window(program: &str) -> bool {
    static NO_TOOLS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    cfg!(target_os = "macos") && (program == "/usr/bin/python3" || program == "python3" && crate::find::which("python3", &path()).is_some_and(|p| p == Path::new("/usr/bin/python3")))
        && *NO_TOOLS.get_or_init(|| !Command::new("/usr/bin/xcode-select").arg("-p").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success()))
}
fn path() -> Vec<PathBuf> { std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default() }

/// Called first thing, before any thread: whatever asks for `python3` finds its own Python as soon as it is there, and
/// never Apple's window.
pub fn path_first(home: &Path) {
    let own = bin_of(&home.join("mind").join("python"));
    // A Python of the person's stays the one their own scripts get.
    let theirs = !only_a_window("python3") && ["python3", "python3.exe"].iter().any(|n| crate::find::which(n, &path()).is_some());
    let mut dirs = if theirs { vec![] } else { vec![own.clone()] };
    #[cfg(unix)]
    if only_a_window("python3") {
        use std::os::unix::fs::PermissionsExt;
        let none = std::env::temp_dir().join("openrappter-no-python");
        let at = none.join("python3");
        if std::fs::create_dir_all(&none).and_then(|_| std::fs::write(&at, "#!/bin/sh\n# There is no Python yet. Without this, macOS would open a window about it.\nexit 127\n"))
            .and_then(|_| std::fs::set_permissions(&at, std::fs::Permissions::from_mode(0o755))).is_ok() { dirs.push(none); }
    }
    dirs.extend(path());
    if theirs { dirs.push(own); }
    if let Ok(p) = std::env::join_paths(dirs) { std::env::set_var("PATH", p); }
}

fn python_is_missing() -> bool {
    let p = crate::brainstem::python();   // its own too: one that was damaged is fetched again
    if only_a_window(&p.to_string_lossy()) { return true; }
    !crate::procs::spawn_again(Command::new(p).args(["-B", "-c", PARTS_WORK]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()))
        .and_then(|mut c| c.wait().ok()).is_some_and(|s| s.success())
}

/// Whether something has to be fetched before it can think.
pub fn needed(home: &Path) -> bool { may() && (!has_one(&in_use(home)) || python_is_missing()) }
/// Whether it thinks with its own copy and that is not the one this app was made with.
fn older(home: &Path) -> bool { let f = folder(home); in_use(home) == f && has_one(&f) && std::fs::read_to_string(f.join(".pin")).ok().as_deref() != Some(PIN) }

/// Never from a test, a proof or a redirected home, unless that asks for it.
fn may() -> bool { crate::no_ui::allowed() || std::env::var_os("OPENRAPPTER_OWN_BRAINSTEM").is_some() }

/// `Failed`: why, when, and how long it rests before the next try.
enum Now { Quiet, Getting, Failed(String, Instant, Duration) }
static NOW: Mutex<Now> = Mutex::new(Now::Quiet);
fn now() -> std::sync::MutexGuard<'static, Now> { NOW.lock().unwrap_or_else(|e| e.into_inner()) }

/// What to tell somebody who asks for something meanwhile. None: nothing is being fetched, and nothing went wrong.
pub fn words() -> Option<String> {
    match &*now() { Now::Quiet => None, Now::Getting => Some(GETTING.into()), Now::Failed(why, ..) => Some(format!("I can't think yet: {why} I'll try again by myself.")) }
}
/// Wait while it is being fetched, at most this long. Whether there was anything to wait for.
pub fn wait(most: Duration) -> bool { if !matches!(*now(), Now::Getting) { return false; } let end = Instant::now() + most; while matches!(*now(), Now::Getting) && Instant::now() < end { std::thread::sleep(Duration::from_millis(300)); } true }

/// Fetch what is missing, off to the side; `then` once it is there. One at a time, and not again right after a failure.
pub fn start(home: &Path, then: fn() -> bool) -> bool {
    if !may() { return false; }
    let rest = {
        let mut n = now();
        let rest = match &*n { Now::Getting => return false, Now::Failed(_, t, rest) if t.elapsed() < *rest => return false, Now::Failed(_, _, rest) => (*rest * 2).min(LONGEST), Now::Quiet => AGAIN };
        *n = Now::Getting;
        rest
    };
    let home = home.to_path_buf();
    std::thread::spawn(move || {
        let r = get(&home);
        let ok = r.is_ok();
        if ok { then(); }
        *now() = match r { Ok(()) => Now::Quiet, Err(why) => { eprintln!("openrappter: {why}"); { let rest = if why == NOT_REACHED { AGAIN } else { rest }; Now::Failed(why, Instant::now(), rest) } } };
        if ok { compile(&home); }
    });
    true
}
/// The same for a command that answers once and ends: it waits.
pub fn get_now(home: &Path) -> Result<(), String> { if may() { eprintln!("{GETTING}"); get(home) } else { Ok(()) } }
/// A newer app brings a newer copy: fetched quietly, used from the next start on.
pub fn keep_up(home: &Path) { if may() && older(home) { let h = home.to_path_buf(); std::thread::spawn(move || { let _ = get(&h); }); } }

fn get(home: &Path) -> Result<(), String> {
    let root = home.join("mind");
    let io = |e: std::io::Error| format!("I can't write in {} ({e}).", root.display());
    std::fs::create_dir_all(&root).map_err(io)?;
    // The app and a command may both want it: the second waits, then finds it there.
    let one = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(root.join("getting.lock")).map_err(io)?;
    let _ = one.lock();
    let new = root.join(".new");
    let _ = std::fs::remove_dir_all(&new);
    std::fs::create_dir_all(&new).map_err(io)?;
    // Both at the same time: a person is waiting for the first answer.
    let r = std::thread::scope(|s| {
        let its_files = s.spawn(|| if !has_one(&in_use(home)) || older(home) { program(home, &new) } else { Ok(()) });
        let python = if python_is_missing() { own_python(home, &new) } else { Ok(()) };
        its_files.join().unwrap_or_else(|_| Err(NOT_REACHED.into())).and(python)
    });
    let _ = std::fs::remove_dir_all(&new);
    r
}

fn program(home: &Path, new: &Path) -> Result<(), String> {
    let (at, to) = (new.join("brainstem"), folder(home));
    std::fs::create_dir_all(at.join("agents")).map_err(|e| e.to_string())?;
    at_once(FILES.iter().map(|(f, sum)| { let to = at.join(f); move || fetch(&format!("{FROM}/{PIN}/{}/{f}", crate::brainstem::PUBLISHED_IN), &to, sum) }).collect())?;
    // What was made there since (the sign-in, the picked model) stays: only the program files are put in their place, the
    // one that says "it is there" last.
    std::fs::create_dir_all(to.join("agents")).map_err(|e| e.to_string())?;
    for (f, _) in FILES.iter().rev() { std::fs::rename(at.join(f), to.join(f)).map_err(|e| e.to_string())?; }
    std::fs::write(to.join(".pin"), PIN).map_err(|e| e.to_string())
}

fn own_python(home: &Path, new: &Path) -> Result<(), String> {
    let (name, sum) = build().ok_or("there is no Python here, and I know none for this computer. Install Python 3.12, then open me again.")?;
    let (packed, py) = (new.join("python.tar.gz"), new.join("python"));
    fetch(&format!("{PYTHONS}{name}-install_only_stripped.tar.gz"), &packed, sum)?;
    run(Command::new("tar").arg("-xzf").arg(&packed).arg("-C").arg(new), "I couldn't unpack Python.")?;
    // A Python that never ran has to read its installer for the first time: with all cores that is one second, not eight.
    let _ = run(Command::new(program_in(&py)).args(["-c", "import compileall, os, pip; compileall.compile_dir(os.path.dirname(pip.__file__), quiet=2, workers=0)"]), "The installer was not made ready.");
    // Fetched by four at the same time, then put in together: one after the other this was most of the first minute.
    let (wheels, pip) = (new.join("wheels"), |what: &str| { let mut c = Command::new(program_in(&py));
        c.args(["-m", "pip", what]).args("-q --disable-pip-version-check --no-cache-dir --only-binary :all: --no-deps --require-hashes".split(' ')); c });
    std::fs::create_dir_all(&wheels).map_err(|e| e.to_string())?;
    let lists: Vec<PathBuf> = shares(PARTS, 4).iter().enumerate().map(|(n, text)| { let f = new.join(format!("parts-{n}.txt")); std::fs::write(&f, text).map(|_| f) }).collect::<Result<_, _>>().map_err(|e| e.to_string())?;
    // The person's own pip settings count: a workplace may have its own place for these.
    at_once(lists.iter().map(|list| { let mut c = pip("download"); c.arg("-d").arg(&wheels).arg("-r").arg(list); move || run(&mut c, "I couldn't fetch the parts I think with.") }).collect())?;
    let mut put_in = pip("install");
    put_in.args("--no-compile --no-index --find-links".split(' ')).arg(&wheels);
    for list in &lists { put_in.arg("-r").arg(list); }
    run(&mut put_in, "I couldn't put in the parts I think with.")?;
    run(Command::new(program_in(&py)).args(["-c", PARTS_WORK]), "the Python I fetched doesn't run here.")?;
    let to = home.join("mind").join("python");
    let _ = std::fs::remove_dir_all(&to);   // a damaged one
    std::fs::rename(&py, to).map_err(|e| e.to_string())
}

/// Several pieces of work at the same time; the first thing that went wrong, if any did.
fn at_once<F: FnOnce() -> Result<(), String> + Send>(work: Vec<F>) -> Result<(), String> {
    std::thread::scope(|s| { let all: Vec<_> = work.into_iter().map(|w| s.spawn(w)).collect(); all.into_iter().try_for_each(|t| t.join().unwrap_or_else(|_| Err(NOT_REACHED.into()))) })
}
/// A list of parts in `n` lists, each part with its own hashes.
fn shares(list: &str, n: usize) -> Vec<String> {
    let (mut out, mut at) = (vec![String::new(); n], n - 1);
    for l in list.lines() { if l.contains("==") && !l.starts_with([' ', '#']) { at = (at + 1) % n; } out[at] += l; out[at] += "\n"; }
    out
}
/// Python starts faster with its parts compiled; done once it already answers.
fn compile(home: &Path) {
    let py = home.join("mind").join("python");
    if py.exists() { let _ = Command::new(program_in(&py)).args(["-m", "compileall", "-q"]).arg(&py).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
}

fn fetch(url: &str, to: &Path, sum: &str) -> Result<(), String> {
    run(Command::new("curl").args("-fsSL --proto =https --proto-redir =https --retry 2 --connect-timeout 20 --max-time 900 -o".split(' ')).arg(to).arg(url),
        NOT_REACHED)?;
    if !to.exists() { return Err(NOT_REACHED.into()); }   // the curl of macOS 27 says all is well after its last retry failed
    crate::verify::verify(to, sum).map(|_| ()).map_err(|_| "what I fetched is not the published file, so I didn't use it.".into())
}

fn run(c: &mut Command, what: &str) -> Result<(), String> {
    let o = c.stdin(Stdio::null()).output().map_err(|e| format!("{what} ({e})"))?;
    if o.status.success() { return Ok(()); }
    eprintln!("openrappter: {}", String::from_utf8_lossy(&o.stderr).trim());
    Err(what.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_part_is_named_by_its_fingerprint() {
        assert!(PIN.len() == 40 && FILES.iter().all(|(_, s)| s.len() == 64) && build().is_none_or(|(_, s)| s.len() == 64));
        for part in PARTS.lines().filter(|l| l.contains("==")) { assert!(part.trim_end().ends_with('\\'), "{part} has its hashes"); }
        for p in ["flask==", "flask-cors==", "requests==", "python-dotenv==", "pyzipper=="] { assert!(PARTS.contains(p), "{p}"); }
    }

    #[test]
    fn the_lists_together_are_the_whole_list() {
        let s = shares(PARTS, 4);
        let sorted = |t: String| { let mut l: Vec<String> = t.lines().map(String::from).collect(); l.sort(); l };
        assert_eq!(sorted(s.concat()), sorted(PARTS.to_string()));
        for one in &s { assert!(one.lines().next().is_some_and(|l| l.contains("==")) && one.contains("--hash=sha256:"), "{one}"); }
    }

    #[test]
    fn a_test_fetches_nothing() {
        let home = std::env::temp_dir().join(format!("own-brainstem-{}", std::process::id()));
        if std::env::var_os("OPENRAPPTER_OWN_BRAINSTEM").is_none() && !crate::no_ui::allowed() {
            assert!(!start(&home, || true) && get_now(&home).is_ok() && !home.exists());
        }
        assert!(words().is_none());
    }

    #[test]
    fn a_file_with_another_fingerprint_is_not_used() {
        let d = std::env::temp_dir().join(format!("own-brainstem-sum-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a"), "not it").unwrap();
        assert!(crate::verify::verify(&d.join("a"), FILES[0].1).is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
