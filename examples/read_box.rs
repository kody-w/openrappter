//! Reads a needs box without changing it: how many card and answer files this code understands.
use openrappter::needs::{Need, NeedAnswer};
fn main() {
    let dir = std::env::args().nth(1).map(std::path::PathBuf::from).unwrap_or_else(|| openrappter::needs::home().join(".openrappter/needs"));
    let (mut c, mut cok, mut a, mut aok) = (0, 0, 0, 0);
    for d in [dir.clone(), dir.join("archive")] {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if !n.ends_with(".json") || n.starts_with('.') { continue; }
            let Ok(b) = std::fs::read(e.path()) else { continue };
            if n.ends_with(".answer.json") { a += 1; if serde_json::from_slice::<NeedAnswer>(&b).is_ok() { aok += 1; } }
            else { c += 1; if serde_json::from_slice::<Need>(&b).is_ok() { cok += 1; } }
        }
    }
    println!("cards understood: {cok} of {c}; answers understood: {aok} of {a}");
}
