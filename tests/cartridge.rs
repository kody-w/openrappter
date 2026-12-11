//! Single-file cartridges (rapp-html/1, kody-w/rapp-1 at the pinned commit): checked by the reference reader,
//! shown in plain words, added only with a yes bound to the exact bytes, and passed on as one file.
use openrappter::cartridge::*;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn temp(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("cart-{tag}-{n}"));
    std::fs::create_dir_all(d.join("needs")).unwrap();
    let agents = openrappter::shelves::agents_dir(&d);
    std::fs::create_dir_all(&agents).unwrap();
    std::fs::write(d.join("nightly.json"), format!("{{\"agents\": {:?}}}", agents.display().to_string())).unwrap();
    d
}
fn vector(name: &str) -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rapp-html").join(name) }
fn learned(home: &Path) -> PathBuf { openrappter::shelves::agents_dir(home).join(openrappter::shelves::LEARNED) }
fn yes_of(said: &[String]) -> String { said.last().unwrap().rsplit(' ').next().unwrap().to_string() }

#[test]
fn a_cartridge_is_shown_unsigned_and_nothing_is_added_without_a_yes() {
    let home = temp("look");
    let said = add(&home, &vector("tidy.html"), "tidy.html", None).unwrap();
    assert!(said[0].contains("not signed"), "{said:?}");
    assert!(said.iter().any(|l| l.contains("tidy_agent.py (would be added)")), "{said:?}");
    assert!(said.iter().any(|l| l.contains("tidy.egg (kept aside, never run)")), "{said:?}");
    assert!(!learned(&home).join("tidy_agent.py").exists());
}

#[test]
fn the_yes_is_bound_to_the_bytes_and_only_runnable_parts_are_added() {
    let home = temp("yes");
    let yes = yes_of(&add(&home, &vector("tidy.html"), "tidy.html", None).unwrap());
    assert_eq!(yes.len(), 64, "the whole sha256 is the yes");
    assert!(add(&home, &vector("tidy.html"), "tidy.html", Some("0000000000000000")).is_err());
    assert!(add(&home, &vector("tidy.html"), "tidy.html", Some(&yes[..32])).is_err(), "a part of it could be matched by other bytes made on purpose");
    assert!(!learned(&home).join("tidy_agent.py").exists());

    let said = add(&home, &vector("tidy.html"), "tidy.html", Some(&yes)).unwrap();
    assert!(said.iter().any(|l| l.contains("Added Tidy")), "{said:?}");
    let got = std::fs::read_dir(learned(&home)).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect::<Vec<_>>();
    assert_eq!(got, vec!["tidy_agent.py"], "egg and card are never put where code runs");
}

#[test]
fn one_changed_byte_is_refused_by_the_reader() {
    let home = temp("tamper");
    let mut s = std::fs::read_to_string(vector("tidy.html")).unwrap();
    let i = s.find("id=\"rapp-html-file-1-0\">").unwrap() + 40;
    let c = if &s[i..i + 1] == "A" { "B" } else { "A" };
    s.replace_range(i..i + 1, c);
    let bad = home.join("bad.html");
    std::fs::write(&bad, s).unwrap();
    let e = add(&home, &bad, "bad.html", None).unwrap_err();
    assert!(e.contains("did not pass its check"), "{e}");
}

#[test]
fn a_kind_from_the_future_is_skipped_not_run() {
    let home = temp("future");
    let said = add(&home, &vector("unknown-kind.html"), "u.html", None).unwrap();
    assert!(said.iter().any(|l| l.starts_with("  hologram") && l.contains("kept aside, never run")), "{said:?}");
}

#[test]
fn a_shared_ability_comes_back_byte_for_byte() {
    let home = temp("share");
    let yes = yes_of(&add(&home, &vector("tidy.html"), "tidy.html", None).unwrap());
    add(&home, &vector("tidy.html"), "tidy.html", Some(&yes)).unwrap();
    let out = temp("out");
    let packed = share(&home, "Tidy", &out).unwrap();

    let other = temp("other");
    let yes2 = yes_of(&add(&other, &packed, "packed.html", None).unwrap());
    add(&other, &packed, "packed.html", Some(&yes2)).unwrap();
    assert_eq!(std::fs::read(learned(&home).join("tidy_agent.py")).unwrap(), std::fs::read(learned(&other).join("tidy_agent.py")).unwrap());
}
