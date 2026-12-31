//! One switch for anything that can surface on the person's screen (a browser page, a Finder window, the clipboard,
//! a sign-in program that opens a browser, a notification). It stays shut for tests, proofs and persona panels:
//! `OPENRAPPTER_NO_SIDE_EFFECTS` (or `OPENRAPPTER_NO_UI`) or `OPENRAPPTER_TEST` set, or HOME redirected away from the
//! account's own home. Shut, each one prints what it would have done instead (`would`).

/// Whether this process may surface anything. Checked once per process.
pub fn allowed() -> bool {
    static ALLOWED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ALLOWED.get_or_init(|| decide(std::env::var_os("OPENRAPPTER_NO_SIDE_EFFECTS").is_some() || std::env::var_os("OPENRAPPTER_NO_UI").is_some(), std::env::var_os("OPENRAPPTER_TEST").is_some(),
        std::env::var("HOME").or_else(|_| std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" })).ok().as_deref(), account_home().as_deref()))
}

/// The rule itself: no flag set, and HOME is the account's own home (when either can't be told, it stays shut).
pub fn decide(no_ui: bool, test: bool, home_env: Option<&str>, account_home: Option<&str>) -> bool {
    if no_ui || test { return false; }
    match (home_env, account_home) {
        (Some(h), Some(a)) if cfg!(windows) => { let same = |p: &str| p.replace('/', "\\").trim_end_matches('\\').to_lowercase(); !h.is_empty() && same(h) == same(a) }
        (Some(h), Some(a)) => !h.is_empty() && std::path::Path::new(h.trim_end_matches('/')) == std::path::Path::new(a.trim_end_matches('/')),
        _ => false,
    }
}

/// The account's home folder as the system knows it (not `$HOME`).
fn account_home() -> Option<String> {
    #[cfg(target_os = "macos")] {
        let user = std::process::Command::new("/usr/bin/id").arg("-un").output().ok()?;
        let user = String::from_utf8_lossy(&user.stdout).trim().to_string();
        if user.is_empty() { return None; }
        let out = std::process::Command::new("/usr/bin/dscl").args([".", "-read", &format!("/Users/{user}"), "NFSHomeDirectory"]).output().ok()?;
        String::from_utf8_lossy(&out.stdout).split_whitespace().nth(1).map(String::from)
    }
    // The account's own folder from Windows itself; the environment may have been redirected.
    #[cfg(windows)] {
        #[link(name = "userenv")] extern "system" { fn GetUserProfileDirectoryW(token: isize, dir: *mut u16, size: *mut u32) -> i32; }
        let (mut dir, mut size) = ([0u16; 1024], 1024u32);
        const THIS_PROCESS: isize = -4;   // GetCurrentProcessToken()
        if unsafe { GetUserProfileDirectoryW(THIS_PROCESS, dir.as_mut_ptr(), &mut size) } == 0 { return None; }
        Some(String::from_utf16_lossy(&dir[..dir.iter().position(|c| *c == 0)?]))
    }
    #[cfg(not(any(target_os = "macos", windows)))] {
        let said = |c: &str, a: &[&str]| std::process::Command::new(c).args(a).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).filter(|s| !s.is_empty());
        let user = said("id", &["-un"]).or_else(|| std::env::var("USER").ok())?;
        said("getent", &["passwd", &user]).or_else(|| std::fs::read_to_string("/etc/passwd").ok())?.lines().find_map(|l| { let f: Vec<&str> = l.split(':').collect(); (f.first() == Some(&user.as_str()) && f.len() > 5).then(|| f[5].to_string()) })
    }
}

/// The line printed instead of a side effect: `[no side effects] would have <what>`.
pub fn would_line(what: &str) -> String { format!("[no side effects] would have {what}") }

/// Allowed: true. Shut: prints what would have happened (to stderr, so answers on stdout stay clean) and false.
pub fn allow_or_say(what: &str) -> bool {
    if allowed() { return true; }
    eprintln!("{}", would_line(what));
    false
}
