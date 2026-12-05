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
    for _ in 0..20 { q.reload(); }
    let twenty = again.elapsed();
    println!("first look {first:?}; 20 more looks with nothing changed {twenty:?}");
    assert!(twenty.as_millis() < 50, "looking again at an unchanged box must be quick, took {twenty:?}");
    let card = Need::new("new-one", "New question", vec![NeedOption::new("Yes").rec().action("yes"), NeedOption::new("No").action("no")]).source("x").created(t);
    std::fs::write(d.join("new-one.json"), serde_json::to_vec(&card).unwrap()).unwrap();
    q.reload();
    assert!(q.needs.iter().any(|n| n.id == "new-one"), "a new card shows on the next look");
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
