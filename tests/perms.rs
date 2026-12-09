use openrappter::perms::*;

#[test]
fn before_opening_there_is_one_screen() {
    assert_eq!(what_to_show(false, Granted::default()), Some(Show::Open));
    // Even when everything happens to be on already, it opens once.
    assert_eq!(what_to_show(false, Granted::parse("mic,screen,ax")), Some(Show::Open));
}

#[test]
fn after_opening_it_never_asks_again_when_all_is_well() {
    assert_eq!(what_to_show(true, Granted::parse("mic,screen,ax")), None);
}

#[test]
fn a_lost_permission_is_exactly_one_card() {
    assert_eq!(what_to_show(true, Granted::parse("mic,ax")), Some(Show::Fix(Perm::Screen)));
    assert_eq!(what_to_show(true, Granted::parse("screen,ax")), None, "the microphone is optional: no card");
    assert_eq!(what_to_show(true, Granted::parse("mic,screen")), Some(Show::Fix(Perm::Accessibility)));
    // Several lost: still one card, the first; the next shows only after that one is fixed.
    assert_eq!(what_to_show(true, Granted::parse("none")), Some(Show::Fix(Perm::Screen)));
    assert_eq!(what_to_show(true, Granted::parse("mic")), Some(Show::Fix(Perm::Screen)));
}

#[test]
fn opened_is_remembered() {
    let d = std::env::temp_dir().join(format!("perms-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    assert!(!opened(&d));
    mark_opened(&d).unwrap();
    assert!(opened(&d));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn every_permission_says_what_it_lets_the_creature_do() {
    for p in ALL { assert!(!p.lets_me().is_empty()); assert!(fix_words(p).1.contains(p.name())); }
}

#[test]
fn later_puts_a_card_away_and_only_that_card() {
    let g = Granted::parse("screen,ax");
    let g = Granted::parse("mic,ax");
    assert_eq!(what_to_show_unless(true, g, &[Show::Fix(Perm::Screen)]), None);
    assert_eq!(what_to_show_unless(true, g, &[Show::Fix(Perm::Accessibility)]), Some(Show::Fix(Perm::Screen)));
    assert_eq!(what_to_show_unless(false, g, &[Show::Open]), None);
}
