//! The version line: `openrappter 3.0.0 (stable)`. A version with a dash after the numbers (`3.1.0-preview.1`) is the
//! preview channel; plain numbers are stable. Same rule as the release tags.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn channel(version: &str) -> &'static str { if version.contains('-') { "preview" } else { "stable" } }

pub fn line() -> String { format!("openrappter {VERSION} ({})", channel(VERSION)) }
