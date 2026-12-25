//! Every line the creature can say, read straight from its source, must come out free of Mac words on Windows.
use openrappter::words::for_windows;

#[test]
fn no_mac_words_reach_a_windows_screen() {
    let src = include_str!("../src/creature.rs");
    let (mut seen, mut changed) = (0, 0);
    for piece in src.split('"').skip(1).step_by(2) {
        let said = for_windows(piece); seen += 1; if said != piece { changed += 1; }
        for word in ["Mac", "Apple", "Option", "Applications", "x-apple", "Finder", "System Settings"] {
            let hit = said.split(|c: char| !c.is_alphanumeric() && c != '-').any(|w| w == word) || (word.contains(' ') && said.contains(word)) || (word == "x-apple" && said.contains(word));
            assert!(!hit, "still says {word}: {said}");
        }
    }
    assert!(seen > 100 && changed >= 10, "read {seen} lines, changed {changed}");
}

#[test]
fn a_mac_line_reads_right_on_windows() {
    assert_eq!(for_windows("My mind will be ready, and I'll come back when you sign in to this Mac."), "My mind will be ready, and I'll come back when you sign in to this computer.");
    assert_eq!(for_windows("open:x-apple.systempreferences:com.apple.Sound-Settings.extension"), "open:ms-settings:sound");
}

#[test]
fn on_windows_it_names_the_keys_that_windows_has() {
    assert_eq!(for_windows("Hold Option and Space and talk to me."), "Hold Ctrl, Alt and Space and talk to me.");
    assert_eq!(for_windows("open:x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"), "open:ms-settings:privacy-microphone");
}

#[test]
fn emphasis_marks_are_not_shown() { assert_eq!(openrappter::words::plain("18% of 240 is **43.2**."), "18% of 240 is 43.2."); }
