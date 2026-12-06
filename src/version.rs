//! The version line: `openrappter 3.0.0 (stable)`. A version with a dash after the numbers (`3.1.0-preview.1`) is the
//! preview channel; plain numbers are stable. Same rule as the release tags.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn channel(version: &str) -> &'static str { if version.contains('-') { "preview" } else { "stable" } }

pub fn line() -> String { format!("openrappter {VERSION} ({})", channel(VERSION)) }

/// "https://github.com/o/r/releases/tag/v3.1.1" -> Some("v3.1.1"). Anything else -> None.
pub fn tag_from_redirect(url: &str) -> Option<String> {
    url.trim().rsplit_once("/releases/tag/").map(|(_, t)| t.to_string()).filter(|t| !t.is_empty() && !t.contains('/'))
}

/// True only when `latest` is a higher version than `mine` ("v3.1.1" > "v3.1.0"); never offers a step back.
pub fn is_newer(latest: &str, mine: &str) -> bool {
    let n = |t: &str| t.trim_start_matches('v').split(|c: char| !c.is_ascii_digit()).filter(|x| !x.is_empty()).take(3).map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    n(latest) > n(mine)
}
