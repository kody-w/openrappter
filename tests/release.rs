//! Release basics: the version line names its channel, and a new home admits nobody.
use openrappter::doors::DoorAllowList;
use openrappter::version::{channel, line, VERSION};

#[test]
fn the_version_line_names_stable_or_preview() {
    assert_eq!(channel("1.0.0"), "stable");
    assert_eq!(channel("1.1.0-preview.1"), "preview");
    assert_eq!(line(), format!("openrappter {VERSION} ({})", channel(VERSION)));
}

#[test]
fn a_new_home_admits_nobody() {
    let d = std::env::temp_dir().join(format!("or-release-{}", std::process::id()));
    let allow = DoorAllowList::new(d.join("allow.json"));
    assert!(!allow.allows("anyone", "chat"));
    assert!(!allow.allows("anyone", "*"));
}
