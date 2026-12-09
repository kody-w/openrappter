//! Two callers at once: every add gets its own job, and an errand is claimed by exactly one caller.
use openrappter::jobs::{JobBox, JobState};
use std::path::PathBuf;
use std::sync::{Arc, Barrier};

fn temp(tag: &str) -> PathBuf {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let d = std::env::temp_dir().join(format!("jobsrace-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn eight_callers_adding_fifty_each_make_four_hundred_jobs() {
    let home = temp("add");
    let hs: Vec<_> = (0..8).map(|t| { let h = home.clone(); std::thread::spawn(move || {
        let b = JobBox::new(&h);
        (0..50).map(|i| b.add(&format!("errand {t}-{i}"), None).id).collect::<Vec<_>>()
    }) }).collect();
    let ids: Vec<String> = hs.into_iter().flat_map(|h| h.join().unwrap()).collect();
    let distinct: std::collections::HashSet<_> = ids.iter().collect();
    assert_eq!(distinct.len(), 400, "ids handed back");
    let all = JobBox::new(&home).all();
    assert_eq!(all.len(), 400, "jobs on disk");
    let words: std::collections::HashSet<_> = all.iter().map(|j| j.words.clone()).collect();
    assert_eq!(words.len(), 400, "no job overwrote another");
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn two_callers_never_both_claim_one_errand() {
    let (mut both, mut idle) = (0, 0);
    for round in 0..200 {
        let home = temp("claim");
        JobBox::new(&home).add("one errand", None);
        let gate = Arc::new(Barrier::new(2));
        let hs: Vec<_> = (0..2).map(|t| { let h = home.clone(); let g = gate.clone(); std::thread::spawn(move || {
            g.wait();
            let _ = t; JobBox::new(&h).next_queued().is_some()
        }) }).collect();
        let _ = round;
        let got: usize = hs.into_iter().map(|h| h.join().unwrap() as usize).sum();
        if got > 1 { both += 1; }
        if !JobBox::new(&home).all().iter().all(|j| j.state == JobState::Working) { idle += 1; }
        let _ = std::fs::remove_dir_all(&home);
    }
    assert_eq!(both, 0, "rounds where both callers got the same errand");
    assert_eq!(idle, 0, "rounds where the claimed errand was not marked working");
}
