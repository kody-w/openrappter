//! "Something's wrong": a report with nothing private in it, and one card to send it on GitHub.
use openrappter::trouble::*;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn scratch(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("trouble-{tag}-{n}"));
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn secrets_paths_and_addresses_are_hidden_but_plain_words_stay() {
    let home = PathBuf::from("/Users/me");
    // Secret-shaped values are put together here, so no scanner mistakes this test for a leak.
    let gh = ["gh", "p_", "abcdefghijklmnopqrstuvwxyz0123"].concat();
    let sk = ["s", "k-", "1234567890abcdefghij"].concat();
    let t = redact(&format!("token {gh} at /Users/me/.openrappter by me@example.com key={sk} id 0123456789abcdef0123456789abcdef9 talked to its Brainstem"), &home);
    for secret in ["ghp_", "/Users/me", "me@example.com", "sk-123", "0123456789abcdef0123456789abcdef9"] { assert!(!t.contains(secret), "{secret} leaked: {t}"); }
    assert!(t.contains("~/.openrappter") && t.contains("talked to its Brainstem"), "{t}");
    // Secret-shaped values are put together from parts, so no scanner mistakes this test for a leak.
    let sk2 = ["s", "k-", "abcdefghijklmnopqrstu"].concat();
    let gh2 = ["gh", "p_", "abcdefghijklmnopqrstuvwxyz"].concat();
    let hook = ["https://hooks.", "slack.com/services/", "T0AAAA/B0BBBB/XyZ12abcDEF34ghiJKL56mno"].concat();
    let jwt = ["ey", "JhbGciOiJIUzI1NiJ9.", "ey", "JzdWIiOiIxMjM0NTY3ODkwIn0.", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"].concat();
    let aws = ["wJalrXUtn", "FEMI/K7MDENG/", "bPxRfiCY", "EXAMPLEKEY+9="].concat();
    let u = "/Users"; // Names that only begin like the home folder's.
    let more = redact(&format!("auth:{sk2} url https://api.example.com/v1/{gh2}/x hook {hook} Bearer {jwt} aws {aws} mail <me@example.com> {u}/meelse/x {u}/mex/y /Volumes/Kody Drive2/z /private/var/folders/5w/0xfp08/T/a version 0.6.16 at 2026-12-10T21:52:26-05:00 api.example.com"), &home);
    for secret in ["sk-abc", "ghp_", "XyZ12abc", "eyJ", "wJalrXUtn", "me@example.com", "meelse", "mex/", "Kody", "0xfp08"] { assert!(!more.contains(secret), "{secret} leaked: {more}"); }
    for kept in ["version 0.6.16", "2026-12-10T21:52:26-05:00", "api.example.com", "/Users/[someone]/x"] { assert!(more.contains(kept), "{kept} lost: {more}"); }
}

#[test]
fn the_report_never_carries_what_was_said() {
    let home = scratch("home"); let user = scratch("user");
    openrappter::record::log_in(&home, &openrappter::record::Event::new("you", "job", "Did the job \"email my doctor about the rash\"")).unwrap();
    std::fs::create_dir_all(home.join("logs")).unwrap();
    std::fs::write(home.join("logs/openrappter.log"), format!("1 started from {}/Applications\n2 talked to its Brainstem\n", user.display())).unwrap();
    let (title, body) = build(&home, &user, &[]);
    assert!(title.contains("openrappter"));
    assert!(!body.contains("doctor") && !body.contains("rash"), "the words of a job never leave: {body}");
    assert!(body.contains(" job (you)"), "only the kind and the time: {body}");
    assert!(body.contains("talked to its Brainstem") && !body.contains(&user.display().to_string()));
}

#[test]
fn the_github_address_is_filled_in_and_short_enough_for_a_browser() {
    for long in ["a b\n".repeat(5_000), "é 🦖 ".repeat(3_000)] {
        let url = issue_url("Something went wrong", &long);
        assert!(url.starts_with("https://github.com/kody-w/openrappter/issues/new?title=Something%20went%20wrong&body="));
        assert!(url.len() <= 7_000, "{}", url.len());
        assert!(url.contains("report%20file"));
        assert!(!url.contains("%F0%9F%A6") || url.matches('%').count() > 0);
    }
    let short = issue_url("t", "hello there");
    assert!(short.ends_with("body=hello%20there"));
}

#[test]
fn asking_puts_up_one_card_that_opens_github_or_the_file() {
    let home = scratch("card"); let user = scratch("u");
    let (file, url) = make(&home, &user, &[]).unwrap();
    assert!(file.is_file());
    let card: serde_json::Value = std::fs::read_dir(home.join("needs")).unwrap().flatten()
        .map(|e| serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap()).next().unwrap();
    assert_eq!(card["opts"][0]["action"].as_str().unwrap(), format!("open:{url}"));
    assert_eq!(card["opts"][1]["action"].as_str().unwrap(), format!("open:{}", file.display()));
    for ask in ["Something's wrong", "something is wrong with you", "Report a bug.", "you\u{2019}re broken!", "oh no, something went wrong again"] { assert!(is_report_ask(ask), "{ask}"); }
    for ask in ["what's wrong with my wifi", "report this week's sales", "something went wrong with my npm build, can you help?", "help me file a bug against my repo", "my code says something is wrong in line 4"] { assert!(!is_report_ask(ask), "{ask}"); }
}
