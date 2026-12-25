//! There is one pair of ears for the whole program (`driver::hear_over`), so this stands in a process of its own: beside
//! tests/talk_over.rs a line of another test could still be ending and take the ears.
use openrappter::creature::CreatureFailure;
use std::sync::{Arc, Mutex};

/// The line before ends a moment after the next has begun: the next one still hears.
#[test]
fn a_line_that_ends_does_not_make_the_next_one_deaf() {
    #[derive(Default)]
    struct Ears { on: Mutex<Option<openrappter::senses::Words>>, off: std::sync::atomic::AtomicUsize }
    impl openrappter::senses::Senses for Ears {
        fn may_hear(&self) -> openrappter::creature::HearingPermission { openrappter::creature::HearingPermission::Allowed }
        fn listen(&self, _: i64, _: openrappter::senses::Words) -> Result<(), openrappter::senses::Deaf> { Ok(()) }
        fn heard(&self, _: i64) -> String { String::new() }
        fn cancel(&self) {}
        fn type_words(&self, _: &str) -> bool { false }
        fn read_window(&self) -> Result<String, CreatureFailure> { Err(CreatureFailure::NothingToRead) }
        fn over(&self, _: i64, to: openrappter::senses::Words) -> bool { *self.on.lock().unwrap() = Some(to); true }
        fn over_done(&self) { *self.on.lock().unwrap() = None; self.off.fetch_add(1, std::sync::atomic::Ordering::SeqCst); }
    }
    let ears = Arc::new(Ears::default());
    let first = openrappter::driver::hear_over(ears.clone(), "one", |_, _| {});
    let second = openrappter::driver::hear_over(ears.clone(), "two", |_, _| {});
    assert_eq!(first(), None);
    let say = ears.on.lock().unwrap().clone().expect("the second still hears");
    say(0, "what about Friday".into());
    assert_eq!(second(), Some(Some("what about Friday".into())));
    assert_eq!(ears.off.load(std::sync::atomic::Ordering::SeqCst), 1);
}
