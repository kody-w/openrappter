//! Pages in the card (ui_page.rs), with the real pinned reader: every form of rapp-html/1 from the spec's own
//! vectors, a changed byte refused whole, a page the rappter makes kept as an in-place application that the
//! reference reader accepts, and `--show` putting a file in line for the card.
use openrappter::ui_page as P;
use serde_json::Value;
use std::path::{Path, PathBuf};

fn fixture(name: &str) -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rapp-html").join(name) }
fn home(tag: &str) -> PathBuf {
    let h = std::env::temp_dir().join(format!("or-pages-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(&h).unwrap(); h
}
fn b64(s: &str) -> Vec<u8> {
    let t = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let (mut out, mut acc, mut n) = (vec![], 0u32, 0);
    for c in s.bytes().filter(|c| *c != b'=') { acc = acc << 6 | t.iter().position(|x| *x == c).unwrap() as u32; n += 6; if n >= 8 { n -= 8; out.push((acc >> n) as u8); } }
    out
}
fn names(v: &Value) -> Vec<(String, bool)> {
    v["parts"].as_array().unwrap().iter().map(|p| (p["kind"].as_str().unwrap().to_string(), p["skipped"].as_bool().unwrap())).collect()
}

#[test]
fn every_form_is_told_apart_by_the_reference_reader() {
    if openrappter::jobs::python().is_none() { let _ = std::io::Write::write_all(&mut std::io::stderr(), b"NOT TRIED: no Python here\n"); return; }
    let h = home("forms");
    let app = P::look_file(&h, &fixture("in-place/outside.html"));
    assert_eq!(app["form"], "app");
    assert_eq!(app["in_place"], true);
    assert_eq!(app["network"], serde_json::json!(["api.example.org", "cdn.example.org", "fonts.example.net", "live.example.org:8443"]));
    assert_eq!(app["undeclared"], serde_json::json!([]));
    assert!(String::from_utf8(b64(app["page_b64"].as_str().unwrap())).unwrap().contains("<html"));

    let packed = P::look_file(&h, &fixture("app-packed.html"));
    assert_eq!((packed["form"].as_str(), packed["in_place"].as_bool()), (Some("app"), Some(false)));
    assert_eq!(packed["page_hash"], app["page_hash"], "the same page, carried two ways");

    let tidy = P::look_file(&h, &fixture("tidy.html"));
    assert_eq!(tidy["form"], "container");
    let kinds: Vec<String> = names(&tidy).into_iter().map(|k| k.0).collect();
    assert!(kinds.contains(&"agent".into()) && kinds.contains(&"egg".into()) && kinds.contains(&"card".into()));

    let unknown = P::look_file(&h, &fixture("unknown-kind.html"));
    assert_eq!(unknown["form"], "container");
    assert!(names(&unknown).contains(&("hologram".into(), true)), "a kind it does not know is skipped, never opened");

    let plain = h.join("plain.html"); std::fs::write(&plain, "<!doctype html><p>hi</p>").unwrap();
    assert_eq!(P::look_file(&h, &plain)["form"], "plain");
    let _ = std::fs::remove_dir_all(&h);
}

#[test]
fn one_changed_byte_in_a_carried_file_refuses_the_whole_container() {
    if openrappter::jobs::python().is_none() { return; }
    let h = home("changed");
    let mut b = std::fs::read(fixture("tidy.html")).unwrap();
    let tag = b"id=\"rapp-html-file-1-0\">";
    let at = b.windows(tag.len()).position(|w| w == tag).unwrap() + tag.len() + 10;
    b[at] = if b[at] == b'A' { b'B' } else { b'A' };
    let f = h.join("changed.html"); std::fs::write(&f, &b).unwrap();
    let v = P::look_file(&h, &f);
    assert_eq!(v["form"], "refused", "{v}");
    assert!(v["page_b64"].is_null() && v["parts"].is_null(), "nothing from a refused file is handed on");
    let _ = std::fs::remove_dir_all(&h);
}

#[test]
fn a_page_the_rappter_makes_is_kept_as_an_application_with_its_answer() {
    if openrappter::jobs::python().is_none() { return; }
    let h = home("made");
    let page = "<!doctype html><html><head><title>Quote</title></head><body><p>Hi <a href=\"https://example.com\">x</a></p></body></html>";
    let sha = P::remember(&h, "Here is today's quote.", page).unwrap();
    assert_eq!(P::for_answer(&h, "Here is today's quote."), Some(sha.clone()));
    assert_eq!(P::for_answer(&h, "Another answer."), None);
    let v = P::look(&h, &sha);
    assert_eq!((v["form"].as_str(), v["in_place"].as_bool()), (Some("app"), Some(true)), "{v}");
    assert_eq!(v["network"], serde_json::json!([]), "it uses no outside site");
    assert_eq!(v["unused"], serde_json::json!(["example.com"]), "a site it only names is said, not hidden");
    assert_eq!(String::from_utf8(b64(v["page_b64"].as_str().unwrap())).unwrap(), page, "taking the region out gives the page back exactly");
    // The kept file is the one the reader checked: its name is its fingerprint.
    let kept = std::fs::read(P::page_path(&h, &sha).unwrap()).unwrap();
    assert_eq!(openrappter::premium::sha256_hex(&kept), sha);
    let _ = std::fs::remove_dir_all(&h);
}

#[test]
fn show_puts_a_checked_file_in_line_for_the_card_once() {
    if openrappter::jobs::python().is_none() { return; }
    let h = home("show");
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_openrappter")).args(["--show", fixture("tidy.html").to_str().unwrap()])
        .env("OPENRAPPTER_HOME", &h).env("OPENRAPPTER_GLANCE", "off").output().unwrap();
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "{said} {}", String::from_utf8_lossy(&out.stderr));
    assert!(said.contains("rapp-html/1 container, checked") && said.contains("It is in the card now."), "{said}");
    let (sha, title) = P::next_shown(&h).unwrap();
    assert_eq!(title, "tidy.html");
    assert!(P::is_sha(&sha) && P::next_shown(&h).is_none(), "taken out of line once");
    let missing = std::process::Command::new(env!("CARGO_BIN_EXE_openrappter")).args(["--show", "/no/such/file.html"]).env("OPENRAPPTER_HOME", &h).output().unwrap();
    assert_eq!(missing.status.code(), Some(1));
    let _ = std::fs::remove_dir_all(&h);
}

/// All of the chat page is one function, where a second `var` of the same name quietly takes the first one's place: the example
/// questions in the box once became "undefined" that way.
#[test]
fn the_chat_page_gives_no_name_twice() {
    let page = include_str!("../ui/chat.html");
    let mut seen = std::collections::BTreeSet::new();
    for line in page.lines() {
        let mut names = vec![];
        if let Some(rest) = line.strip_prefix("  function ") { names.push(rest.split('(').next().unwrap_or("")); }
        if line.starts_with("  var ") {
            let parts: Vec<_> = line.split(" = ").collect();
            names.extend(parts[..parts.len() - 1].iter().filter_map(|p| p.rsplit_once(' ').filter(|(before, _)| before.ends_with("var") || before.ends_with(',')).map(|(_, name)| name)));
        }
        for name in names { assert!(seen.insert(name), "{name} is declared twice"); }
    }
    assert!(seen.len() > 100 && seen.contains("ASKS"), "the page is written another way now: {}", seen.len());
}
