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

#[test]
fn a_newer_version_is_offered_once_per_version_with_update_and_later() {
    use openrappter::version::*;
    assert!(update_offer("v3.5.1", "v3.5.2").is_none() && update_offer("v3.5.2", "v3.5.2").is_none());
    let n = update_offer("v3.5.3", "v3.5.2").unwrap();
    assert_eq!(n.id, "update-3.5.3");
    assert_eq!(n.opts.iter().map(|o| o.label.as_str()).collect::<Vec<_>>(), vec!["Update", "Later"]);
    assert_eq!(n.opts[0].action.as_deref(), Some("update:v3.5.3"));
    let d = std::env::temp_dir().join(format!("upd-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
    let st = d.join("stamp");
    assert!(update_check_due(&st, 100_000.0));
    std::fs::write(&st, "100000").unwrap();
    assert!(!update_check_due(&st, 150_000.0) && update_check_due(&st, 186_400.0));
}
