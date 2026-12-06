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

#[test]
fn update_reads_the_latest_tag_from_the_plain_web_redirect() {
    use openrappter::version::tag_from_redirect;
    assert_eq!(tag_from_redirect("https://github.com/kody-w/openrappter/releases/tag/v3.1.1").as_deref(), Some("v3.1.1"));
    assert_eq!(tag_from_redirect(""), None);
    assert_eq!(tag_from_redirect("https://github.com/kody-w/openrappter/releases"), None);
}

#[test]
fn update_never_offers_a_step_back() {
    use openrappter::version::is_newer;
    assert!(is_newer("v3.1.1", "v3.1.0"));
    assert!(is_newer("v3.10.0", "v3.9.9"));
    assert!(!is_newer("v3.1.0", "v3.1.1"));
    assert!(!is_newer("v3.1.1", "v3.1.1"));
}
