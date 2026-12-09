//! Folder words and spans reach the saved chat as the person said them: "my downloads folder" is Downloads, a folder
//! named in the ask is taken, "2 weeks" is 14 days, and big files are listed biggest first with their unit.
use std::path::Path;

fn sized(p: &Path, bytes: u64, days_old: u64) {
    let f = std::fs::File::create(p).unwrap(); f.set_len(bytes).unwrap(); drop(f);
    let t = std::time::SystemTime::now() - std::time::Duration::from_secs(days_old * 86400);
    std::fs::File::options().write(true).open(p).unwrap().set_times(std::fs::FileTimes::new().set_accessed(t).set_modified(t)).unwrap();
}

#[test]
fn folder_words_named_folders_and_spans() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let h = std::env::temp_dir().join(format!("still-folders-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&h);
    let dl = h.join("Downloads"); std::fs::create_dir_all(&dl).unwrap();
    sized(&dl.join("a.bin"), 1_000_000, 5);
    sized(&dl.join("m.bin"), 2_000_000, 1);
    sized(&dl.join("z.bin"), 3_000_000, 20);
    // This binary has only this test, so pointing home at the temp folder touches nothing else.
    std::env::set_var("HOME", &h); std::env::set_var("USERPROFILE", &h);
    let chat = h.join("still-chat.json");

    // A folder named in the ask is taken, and the list is biggest first with its unit.
    let a = openrappter::still::engine(&h, "find large files in Downloads").unwrap_or_default();
    println!("1: {a}");
    assert!(!a.contains("Which folder"), "{a}");
    let (z, m, x) = (a.find("z.bin 3 MB"), a.find("m.bin 2 MB"), a.find("a.bin 1 MB"));
    assert!(z.is_some() && m.is_some() && x.is_some() && z < m && m < x, "{a}");

    // Folder words in a reply are the folder.
    let _ = std::fs::remove_file(&chat);
    let q = openrappter::still::engine(&h, "What are the biggest files in my folder?").unwrap_or_default();
    assert!(q.contains("Which folder"), "{q}");
    let b = openrappter::still::engine(&h, "my downloads folder").unwrap_or_default();
    println!("2: {b}");
    assert!(!b.contains("couldn't") && b.contains("z.bin"), "{b}");

    // A span in words is days: 2 weeks keeps z (20 days) and drops a (5 days).
    let q = openrappter::still::engine(&h, "Only the old ones I haven't opened").unwrap_or_default();
    assert!(q.contains("how many days"), "{q}");
    let c = openrappter::still::engine(&h, "2 weeks").unwrap_or_default();
    println!("3: {c}");
    let old = c.lines().find(|l| l.starts_with("- Only the old")).unwrap_or("");
    assert!(old.contains("z.bin") && !old.contains("a.bin"), "{c}");
}
