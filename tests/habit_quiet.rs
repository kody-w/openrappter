//! A habit's line (a layer's tick "say") waits as a quiet suggestion: never pops open or speaks, gone after an hour.
use openrappter::layers::suggestion;
use openrappter::needs::{NeedsQueue, QUIET_LIFE};

#[test]
fn a_habit_line_is_a_quiet_suggestion_that_expires() {
    let now = openrappter::jobs::now();
    let n = suggestion("You've been at it a while. Stretch?", now);
    assert!(n.is_quiet(), "a habit line must be quiet: no pop-open, no voice");
    assert!(!n.opts.iter().any(|o| o.action.is_some()), "nothing runs unless pressed");
    assert!(!n.is_stale(now + 60.0));
    assert!(n.is_stale(now + QUIET_LIFE + 1.0), "it expires after an hour");
    assert_eq!(n.id, suggestion("You've been at it a while. Stretch?", now + 60.0).id, "same words keep one card");

    let dir = std::env::temp_dir().join(format!("habit-quiet-{}", std::process::id()));
    let mut q = NeedsQueue::new(Some(dir.clone()));
    q.add(&n);
    assert!(q.needs.iter().any(|x| x.id == n.id), "it waits in the box, not answered for the person");
    q.add(&suggestion("old line", now - QUIET_LIFE - 5.0));
    assert!(!q.needs.iter().any(|x| x.title == "old line"), "an hour-old line is gone");
    let _ = std::fs::remove_dir_all(dir);
}
