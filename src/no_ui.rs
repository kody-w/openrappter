//! One switch for anything that can surface on the person's screen (a browser page, a Finder window, the clipboard,
//! a sign-in program that opens a browser, a notification). It stays shut for tests, proofs and persona panels:
//! `OPENRAPPTER_NO_SIDE_EFFECTS` (or `OPENRAPPTER_NO_UI`) or `OPENRAPPTER_TEST` set, or HOME redirected away from the
//! account's own home. Shut, each one prints what it would have done instead (`would`).

/// Whether this process may surface anything. Checked once per process.
pub fn allowed() -> bool {
    static ALLOWED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ALLOWED.get_or_init(|| decide(std::env::var_os("OPENRAPPTER_NO_SIDE_EFFECTS").is_some() || std::env::var_os("OPENRAPPTER_NO_UI").is_some(), std::env::var_os("OPENRAPPTER_TEST").is_some(),
        std::env::var("HOME").ok().as_deref(), account_home().as_deref()))
}

/// The rule itself: no flag set, and HOME is the account's own home (when either can't be told, it stays shut).
pub fn decide(no_ui: bool, test: bool, home_env: Option<&str>, account_home: Option<&str>) -> bool {
    if no_ui || test { return false; }
    match (home_env, account_home) {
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
    #[cfg(not(target_os = "macos"))] {
        let user = std::env::var("USER").ok()?;
        std::fs::read_to_string("/etc/passwd").ok()?.lines().find_map(|l| { let f: Vec<&str> = l.split(':').collect(); (f.first() == Some(&user.as_str()) && f.len() > 5).then(|| f[5].to_string()) })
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
