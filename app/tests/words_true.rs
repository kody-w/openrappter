//! What people read must be true: help names what the README teaches, the plain start names the right system,
//! --skills never prints nothing, and --uninstall on a Mac takes away both start-at-sign-in files.
use std::process::Command;

fn bin() -> &'static str { env!("CARGO_BIN_EXE_openrappter") }
fn fresh(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("or-words-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d
}

#[test]
fn help_names_every_command_the_readme_teaches() {
    let readme = include_str!("../README.md");
    let help = openrappter::unknown::help();
    let mut missing = vec![];
    for (i, _) in readme.match_indices("openrappter --") {
        let w: String = readme[i + 12..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
        if !help.contains(&w) { missing.push(w); }
    }
    assert!(missing.is_empty(), "help leaves out: {missing:?}");
}

#[test]
fn plain_start_names_the_right_system() {
    let w = openrappter::unknown::plain_start("windows");
    assert!(w.contains("Windows"));
    let l = openrappter::unknown::plain_start("linux");
    assert!(!l.contains("for Windows"), "{l}");
    assert!(l.contains("--serve"));
}

#[test]
fn readme_note_names_no_old_version() {
    let readme = include_str!("../README.md");
    let note: String = readme.lines().skip_while(|l| !l.contains("[!NOTE]")).take_while(|l| l.starts_with('>')).collect();
    assert!(!note.contains("3.0.0"), "{note}");
    // Any X.Y.Z in the note must be the version being built, never an old one.
    let b = note.as_bytes();
    for i in 0..b.len().saturating_sub(4) {
        if b[i].is_ascii_digit() && b[i + 1] == b'.' && b[i + 2].is_ascii_digit() && b[i + 3] == b'.' {
            assert!(note[i..].starts_with(env!("CARGO_PKG_VERSION")), "{note}");
        }
    }
}

#[test]
fn skills_on_a_fresh_install_says_none_yet() {
    let h = fresh("skills");
    let out = Command::new(bin()).arg("--skills").env("HOME", &h).env("USERPROFILE", &h).output().unwrap();
    let s = String::from_utf8_lossy(&out.stdout);
    assert!(s.to_lowercase().contains("no skills yet"), "said: {s:?}");
    assert!(s.contains("--add"));
}

#[cfg(unix)]
#[test]
fn uninstall_takes_away_both_sign_in_files() {
    let h = fresh("uninstall");
    let la = h.join("Library").join("LaunchAgents");
    std::fs::create_dir_all(&la).unwrap();
    for f in ["com.airaptr.openrappter.plist", "com.openrappter.kernel.plist", "com.other.keep.plist"] { std::fs::write(la.join(f), "x").unwrap(); }
    let out = Command::new(bin()).args(["--uninstall", "--dry"]).env("HOME", &h).output().unwrap();
    let s = String::from_utf8_lossy(&out.stdout);
    assert!(!la.join("com.airaptr.openrappter.plist").exists(), "{s}");
    assert!(!la.join("com.openrappter.kernel.plist").exists(), "{s}");
    assert!(la.join("com.other.keep.plist").exists());
    assert!(std::path::Path::new(bin()).exists(), "a dry run must not delete the program");
}

#[test]
fn version_and_help_start_with_the_pack_name() {
    let out = Command::new(bin()).arg("--version").output().unwrap();
    let v = String::from_utf8_lossy(&out.stdout);
    assert!(v.starts_with("OpenRappter: The AI that eats other AIs. Specialization is for insects.\n"), "{v}");
    assert!(v.contains(&openrappter::version::line()), "{v}");
    assert!(openrappter::unknown::help().starts_with("OpenRappter: "));
}

/// They are dinos, of many kinds. "raptr" stays only as a name inside the code: no person and no AI reads it.
#[test]
fn nobody_reads_the_word_raptr() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut files = vec![root.join("ui/chat.html"), root.join("README.md")];
    for d in ["src", "agents", "native"] { files.extend(std::fs::read_dir(root.join(d)).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "rs" || x == "py" || x == "swift"))); }
    let mut bad = vec![];
    for f in files {
        let all = std::fs::read_to_string(&f).unwrap();
        let text = all.split("#[cfg(test)]").next().unwrap();
        for (n, line) in text.lines().enumerate() {
            let l = line.trim_start();
            if l.starts_with("//") || l.starts_with('#') || l.starts_with("\"\"\"") || l.starts_with("/*") { continue; }
            // Words between quotes with a space in them are read by somebody; a bare name is not.
            for s in line.split('"').skip(1).step_by(2).filter(|s| s.contains(' ') && !s.contains("t === ")) {
                if s.to_lowercase().split(|c: char| !c.is_alphanumeric()).any(|w| w == "raptr" || w == "raptrs") { bad.push(format!("{}:{}: {s}", f.file_name().unwrap().to_string_lossy(), n + 1)); }
            }
        }
    }
    assert!(bad.is_empty(), "say dino: {bad:#?}");
}

/// It types for you and it does not press buttons, so nothing a person reads says that it can. The day it can press,
/// this test goes, and the words come back.
#[test]
fn nobody_reads_that_it_clicks_for_them() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut files = vec![root.join("README.md"), root.join("ui/opening.html"), root.join("ui/chat.html")];
    for d in ["src", "agents", "native", "docs"] { files.extend(std::fs::read_dir(root.join(d)).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| ["rs", "py", "swift", "md"].iter().any(|e| x == *e)))); }
    let bad: Vec<String> = files.iter().flat_map(|f| {
        let l = std::fs::read_to_string(f).unwrap().to_lowercase();
        ["click and type", "click or type for", "type or click", "type and click", "click for you", "press buttons for you", "clicks for you"].iter().filter(|w| l.contains(**w)).map(|w| format!("{}: {w}", f.file_name().unwrap().to_string_lossy())).collect::<Vec<_>>()
    }).collect();
    assert!(bad.is_empty(), "it can't click yet: {bad:#?}");
}
