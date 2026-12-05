//! A needs box with 18,000 files (the size of a real one on the Mac): looking again must be quick when nothing
//! changed, and a new card must still show at once.
use openrappter::needs::{Need, NeedOption, NeedsQueue};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[test]
fn a_box_of_eighteen_thousand_files_is_looked_at_quickly() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("big-box-{n}"));
    std::fs::create_dir_all(&d).unwrap();
    let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64();
    for i in 0..8_995 {
        let id = format!("old-{i}");
        let card = Need::new(&id, "Old question", vec![NeedOption::new("Yes").rec().action("yes"), NeedOption::new("No").action("no")]).source("x").created(t);
        std::fs::write(d.join(format!("{id}.json")), serde_json::to_vec(&card).unwrap()).unwrap();
        std::fs::write(d.join(format!("{id}.answer.json")), format!(r#"{{"id":"{id}","label":"Yes","action":"yes","answered":{t}}}"#)).unwrap();
    }
    for i in 0..5 {
        let card = Need::new(&format!("open-{i}"), "Open question", vec![NeedOption::new("Yes").rec().action("yes"), NeedOption::new("No").action("no")]).source("x").created(t);
        std::fs::write(d.join(format!("open-{i}.json")), serde_json::to_vec(&card).unwrap()).unwrap();
    }
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 17_995);
    let start = Instant::now();
    let mut q = NeedsQueue::new(Some(d.clone()));
    let first = start.elapsed();
    assert_eq!(q.needs.len(), 5, "only the 5 unanswered cards are open");
    let again = Instant::now();
    let scans = q.scans;
    for _ in 0..20 { q.reload(); }
    let twenty = again.elapsed();
    assert_eq!(q.scans, scans, "an unchanged box is not read again");
    println!("first look {first:?}; 20 more looks with nothing changed {twenty:?}");
    assert!(twenty.as_millis() < 50, "looking again at an unchanged box must be quick, took {twenty:?}");
    let card = Need::new("new-one", "New question", vec![NeedOption::new("Yes").rec().action("yes"), NeedOption::new("No").action("no")]).source("x").created(t);
    std::fs::write(d.join("new-one.json"), serde_json::to_vec(&card).unwrap()).unwrap();
    q.reload();
    assert!(q.needs.iter().any(|n| n.id == "new-one"), "a new card shows on the next look");
    let _ = std::fs::remove_dir_all(&d);
}

/// What GitHub's Windows machines do: something (a virus scanner, the indexer) moves the folder's modified time while
/// no card changes. The box must not read 18,000 files again for that, but must still see a card that is rewritten.
#[cfg(windows)]
#[test]
fn a_moved_folder_time_alone_does_not_make_it_look_again_on_windows() {
    use std::os::windows::fs::OpenOptionsExt;
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("moved-time-{n}"));
    std::fs::create_dir_all(&d).unwrap();
    let card = |title: &str| Need::new("open-1", title, vec![NeedOption::new("Yes").rec().action("yes"), NeedOption::new("No").action("no")]).source("x");
    std::fs::write(d.join("open-1.json"), serde_json::to_vec(&card("First")).unwrap()).unwrap();
    for i in 0..2_000 { std::fs::write(d.join(format!("old-{i}.json")), b"{}").unwrap(); std::fs::write(d.join(format!("old-{i}.answer.json")), b"{}").unwrap(); }
    let mut q = NeedsQueue::new(Some(d.clone()));
    let scans = q.scans;
    // FILE_FLAG_BACKUP_SEMANTICS lets a folder be opened to set its time.
    let folder = std::fs::OpenOptions::new().write(true).custom_flags(0x0200_0000).open(&d).unwrap();
    let base = SystemTime::now();
    for i in 0..20u64 {
        folder.set_modified(base + std::time::Duration::from_secs(60 * (i + 1))).unwrap();
        q.reload();
    }
    assert_eq!(q.scans, scans, "moving the folder's time alone is not a change");
    std::fs::write(d.join("open-1.json"), serde_json::to_vec(&card("Second")).unwrap()).unwrap();
    q.reload();
    assert_eq!(q.scans, scans + 1, "a rewritten card is a change");
    drop(folder);
    let _ = std::fs::remove_dir_all(&d);
}

/// Run by hand against a copy of a real box: `OPENRAPPTER_BOX_COPY=<copy> cargo test --release -- --ignored --nocapture`.
#[test]
#[ignore]
fn a_copy_of_a_real_box() {
    let Some(d) = std::env::var_os("OPENRAPPTER_BOX_COPY") else { return };
    let files = std::fs::read_dir(&d).unwrap().count();
    let start = Instant::now();
    let mut q = NeedsQueue::new(Some(d.into()));
    let first = start.elapsed();
    let again = Instant::now();
    for _ in 0..20 { q.reload(); }
    println!("{files} files; first look {first:?}; 20 more looks {:?}; {} open", again.elapsed(), q.needs.len());
}
