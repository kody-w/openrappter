//! The version line: `openrappter 3.0.0 (stable)`. A version with a dash after the numbers (`3.1.0-preview.1`) is the
//! preview channel; plain numbers are stable. Same rule as the release tags.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn channel(version: &str) -> &'static str { if version.contains('-') { "preview" } else { "stable" } }

pub fn line() -> String { format!("openrappter {VERSION} ({})", channel(VERSION)) }

/// What `--version` prints: the name people know first, then the build line.
pub fn header() -> String { format!("{}: {}\n{}", crate::brand::NAME, crate::brand::TAGLINE, line()) }

/// "https://github.com/o/r/releases/tag/v3.1.1" -> Some("v3.1.1"). Anything else -> None.
pub fn tag_from_redirect(url: &str) -> Option<String> {
    url.trim().rsplit_once("/releases/tag/").map(|(_, t)| t.to_string()).filter(|t| !t.is_empty() && !t.contains('/'))
}

/// True only when `latest` is a higher version than `mine` ("v3.1.1" > "v3.1.0"); never offers a step back.
pub fn is_newer(latest: &str, mine: &str) -> bool {
    let n = |t: &str| t.trim_start_matches('v').split(|c: char| !c.is_ascii_digit()).filter(|x| !x.is_empty()).take(3).map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    n(latest) > n(mine)
}


/// The "a newer OpenRappter is ready" card, when `latest` is newer than `mine` and a day has passed since the last
/// look. Its id names the version, so "Later" puts away that version only; the next one is offered again.
pub fn update_offer(latest: &str, mine: &str) -> Option<crate::needs::Need> {
    if !is_newer(latest, mine) { return None; }
    let v = latest.trim_start_matches('v');
    let mut n = crate::needs::Need::new(&format!("update-{v}"), "A newer OpenRappter Pack is ready",
        vec![crate::needs::NeedOption::new("Update").action(&format!("update:{latest}")), crate::needs::NeedOption::new("Later")]);
    n.ctx = Some(format!("Version {v}. Your set-ups and everything you've saved stay as they are."));
    Some(n)
}

/// Look for a newer version at most once a day (the time of the last look is kept in `stamp`).
pub fn update_check_due(stamp: &std::path::Path, now: f64) -> bool {
    let last = std::fs::read_to_string(stamp).ok().and_then(|s| s.trim().parse::<f64>().ok()).unwrap_or(0.0);
    now - last >= 86_400.0
}
