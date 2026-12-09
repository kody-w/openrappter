//! Logs never grow without bound: past the limit a log keeps only its newest part.
use std::io::Write;
use std::path::Path;

/// The size a log may reach before it is trimmed.
pub const LIMIT: u64 = 2 * 1024 * 1024;

/// If the file is past `limit`, keep only its newest half (cut at a line start). Never fails loudly.
pub fn cap(path: &Path, limit: u64) {
    let Ok(meta) = std::fs::metadata(path) else { return };
    if meta.len() <= limit { return; }
    let Ok(bytes) = std::fs::read(path) else { return };
    let start = bytes.len().saturating_sub((limit / 2) as usize);
    let start = bytes[start..].iter().position(|&b| b == b'\n').map(|i| start + i + 1).unwrap_or(bytes.len());
    let _ = std::fs::write(path, &bytes[start..]);
}

/// Append one line to the log, trimming it first so it stays under about twice the limit.
pub fn append_line(path: &Path, line: &str, limit: u64) {
    if let Some(d) = path.parent() { let _ = std::fs::create_dir_all(d); }
    cap(path, limit);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) { let _ = writeln!(f, "{line}"); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_full_log_is_trimmed_and_keeps_the_newest_line() {
        let dir = std::env::temp_dir().join(format!("orlogcap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let p = dir.join("logs").join("openrappter.log");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        let limit = 64 * 1024;
        let old: String = (0..5000).map(|i| format!("{i} old line padding padding padding\n")).collect();
        std::fs::write(&p, &old).unwrap();
        assert!(std::fs::metadata(&p).unwrap().len() > 2 * limit);
        append_line(&p, "999 newest", limit);
        let text = std::fs::read_to_string(&p).unwrap();
        assert!((text.len() as u64) <= limit, "log is {} bytes, cap {}", text.len(), limit);
        assert_eq!(text.lines().last(), Some("999 newest"));
        assert!(text.lines().next().unwrap().ends_with("padding"), "trim starts on a whole line");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
