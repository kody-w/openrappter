//! Before an ask reaches the mind: naming and remembering are done here; everything else carries the name and facts.
use openrappter::companion::*;

#[test]
fn naming_and_remembering_are_done_here_and_ride_on_every_ask() {
    if std::env::var("OPENRAPPTER_NAME").is_ok() || std::env::var("OPENRAPPTER_MIND").is_ok() { return; }
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let home = std::env::temp_dir().join(format!("companion-{n}"));
    let plain = "What's on today?\n\nAnswer in under 60 words.";
    assert_eq!(before_ask(&home, plain), Turn::Mind(plain.into()), "nothing told yet: the ask goes as it was");
    assert_eq!(before_ask(&home, "Call yourself Pip.\n\nAnswer in under 60 words."), Turn::Local("I'm Pip now.".into()));
    assert_eq!(before_ask(&home, "Remember that I take my coffee black.\n\nAnswer in under 60 words."), Turn::Local("I'll remember that.".into()));
    let Turn::Mind(m) = before_ask(&home, plain) else { panic!("should go to the mind") };
    assert!(m.starts_with("(Your owner named you Pip."), "{m}");
    assert!(m.contains("- I take my coffee black"), "{m}");
    assert!(m.ends_with(plain));
}
