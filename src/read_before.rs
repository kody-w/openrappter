//! What was read in a PDF or a picture is kept, so that nobody waits for the same scan twice.
//!
//! The words lie on this computer only, in `<home>/given/words`, readable by its person alone. They count as long as the file is
//! the same (its size and its time), and go when the file is gone. After a search that ran out of time a program of its own reads
//! the rest of that folder quietly, so that the next question finds more.
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// Goes up when the reader (native/Read.swift) finds more than before: then everything is read anew.
const READER: u32 = 3;
const LONGEST: Duration = Duration::from_secs(600);

fn dir(home: &Path) -> PathBuf { home.join("given").join("words") }
fn place(home: &Path, p: &Path) -> PathBuf { dir(home).join(&crate::premium::sha256_hex(p.to_string_lossy().as_bytes())[..32]) }
fn stamp(p: &Path) -> Option<String> {
    let m = std::fs::metadata(p).ok()?;
    Some(format!("{READER} {} {}", m.len(), m.modified().ok()?.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_nanos()))
}
/// The words, or why there were none, if this very file was read before.
pub fn kept(home: &Path, p: &Path) -> Option<Result<String, String>> {
    let all = std::fs::read_to_string(place(home, p)).ok()?;
    let mut parts = all.splitn(4, '\n');
    let (of, when, how, words) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    if of != p.to_string_lossy() || when != stamp(p)? { return None; }
    Some(if how == "read" { Ok(words.into()) } else { Err(words.into()) })
}
/// The words in a PDF, a picture or a recording: from before, else read now and kept.
pub fn words(home: &Path, p: &Path) -> Result<String, String> {
    if let Some(w) = kept(home, p) { return w; }
    let when = stamp(p);
    let r = crate::senses::words_in(p);
    // What this Mac can't do yet it may do after an update: that is asked again.
    let not_yet = matches!(&r, Err(e) if e.starts_with("To listen"));
    if let Some(when) = when.filter(|w| !not_yet && stamp(p).as_ref() == Some(w) && !p.to_string_lossy().contains('\n')) {
        let (how, words) = match &r { Ok(w) => ("read", w), Err(e) => ("not", e) };
        if words.len() < 2_000_000 { let _ = write(home, p, &format!("{}\n{when}\n{how}\n{words}", p.to_string_lossy())); }
    }
    r
}
fn write(home: &Path, p: &Path, all: &str) -> std::io::Result<()> {
    let to = place(home, p);
    std::fs::create_dir_all(dir(home))?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(dir(home), std::fs::Permissions::from_mode(0o700))?; }
    let new = to.with_extension(format!("{}-{:?}", std::process::id(), std::thread::current().id()));
    std::fs::write(&new, all)?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&new, std::fs::Permissions::from_mode(0o600))?; }
    std::fs::rename(new, to)
}
/// The words of files that are gone go too. Files on a disk that is not plugged in count as gone: they can be read again.
pub fn sweep(home: &Path) {
    for e in std::fs::read_dir(dir(home)).into_iter().flatten().flatten() {
        let of = std::fs::File::open(e.path()).ok().and_then(|f| { let mut l = String::new(); std::io::BufRead::read_line(&mut std::io::BufReader::new(f), &mut l).ok().map(|_| l) }).unwrap_or_default();
        if e.file_name() != "going" && !Path::new(of.trim_end_matches('\n')).is_file() { let _ = std::fs::remove_file(e.path()); }
    }
}

/// Start the program that reads the rest of a folder. False when one is at it already, or it may not.
pub fn go_on(home: &Path, folder: &Path) -> bool {
    if !crate::no_ui::allowed() || busy(home) { return false; }
    let Ok(me) = std::env::current_exe() else { return false };
    // Behind everything the person does. (At the very lowest place, "-b", one scan takes eight seconds.)
    let mut c = if cfg!(target_os = "macos") { let mut c = std::process::Command::new("/usr/sbin/taskpolicy"); c.args(["-c", "utility"]).arg(me); c } else { std::process::Command::new(me) };
    c.arg("--read-on").arg(folder).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    crate::procs::own_group(&mut c).spawn().is_ok()
}
fn going(home: &Path) -> PathBuf { dir(home).join("going") }
fn busy(home: &Path) -> bool { std::fs::metadata(going(home)).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e < LONGEST + Duration::from_secs(60))) }
/// `openrappter --read-on <folder>`: read what nobody read yet in a folder that may be searched, for up to ten minutes.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--read-on")?;
    let at = PathBuf::from(args.get(i + 1)?);
    if !crate::given::may_search(home, None, &at) || busy(home) || std::fs::create_dir_all(dir(home)).is_err() || std::fs::write(going(home), "").is_err() { return Some(1); }
    let (left, end) = (crate::given::not_read(home, &at), Instant::now() + LONGEST);
    crate::given::read_through(home, left, &[], end);
    sweep(home);
    let _ = std::fs::remove_file(going(home));
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn a_scan_is_read_once_and_its_words_go_with_it() {
        let h = std::env::temp_dir().join(format!("read-before-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap(); let h = h.canonicalize().unwrap();
        let p = h.join("a.png"); std::fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/icon/pack-1024.png"), &p).unwrap();
        assert!(kept(&h, &p).is_none());
        let first = words(&h, &p); assert!(first.is_ok() && kept(&h, &p) == Some(first));
        // What is kept is what is told, as long as the file is the same.
        let when = stamp(&p).unwrap(); write(&h, &p, &format!("{}\n{when}\nread\nthe roof\ncosts 900", p.display())).unwrap();
        assert_eq!(words(&h, &p).unwrap(), "the roof\ncosts 900");
        std::fs::write(&p, "changed").unwrap();
        assert!(kept(&h, &p).is_none() && words(&h, &p).is_err() && kept(&h, &p).unwrap().is_err(), "what can't be read is not tried again either");
        sweep(&h); assert_eq!(std::fs::read_dir(dir(&h)).unwrap().count(), 1);
        std::fs::remove_file(&p).unwrap(); sweep(&h); assert_eq!(std::fs::read_dir(dir(&h)).unwrap().count(), 0);
        // Only a folder that may be searched is read on.
        assert_eq!(cli(&h, &["--read-on".into(), h.display().to_string()]), Some(1));
        let _ = std::fs::remove_dir_all(&h);
    }
}
