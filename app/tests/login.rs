use openrappter::login::{device_login, save_sign_in, signed_out_line, CLIENT_ID};
use openrappter::premium::Net;
use std::cell::RefCell;

struct FakeGitHub { polls: RefCell<Vec<&'static str>>, asked: RefCell<Vec<String>> }
impl Net for FakeGitHub {
    fn get(&self, _: &str, _: &str, _: Option<&str>) -> Result<(u16, Vec<u8>), String> { Err("no".into()) }
    fn post_form(&self, url: &str, form: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> {
        self.asked.borrow_mut().push(format!("{url} {}", form.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&")));
        if url.ends_with("/login/device/code") { return Ok((200, br#"{"device_code":"dc1","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","interval":1,"expires_in":30}"#.to_vec())); }
        Ok((200, self.polls.borrow_mut().remove(0).as_bytes().to_vec()))
    }
}

#[test]
fn device_login_shows_the_code_waits_and_keeps_the_refresh() {
    let gh = FakeGitHub { polls: RefCell::new(vec![r#"{"error":"authorization_pending"}"#, r#"{"error":"slow_down"}"#, r#"{"access_token":"ghu_abcdefghijkl","refresh_token":"ghr_abcdefghijkl"}"#]), asked: Default::default() };
    let (shown, slept) = (RefCell::new(String::new()), RefCell::new(vec![]));
    let got = device_login(&gh, CLIENT_ID, &|d| *shown.borrow_mut() = d.user_code.clone(), &|s| slept.borrow_mut().push(s)).unwrap();
    assert_eq!(got, ("ghu_abcdefghijkl".into(), Some("ghr_abcdefghijkl".into())));
    assert_eq!(*shown.borrow(), "WDJB-MJHT");
    assert_eq!(*slept.borrow(), vec![1, 1, 6], "slow_down adds five seconds");
    assert!(gh.asked.borrow()[1].contains("grant_type=urn:ietf:params:oauth:grant-type:device_code"));
}

#[test]
fn device_login_stops_on_cancel_and_on_a_bad_token() {
    let gh = FakeGitHub { polls: RefCell::new(vec![r#"{"error":"access_denied"}"#]), asked: Default::default() };
    assert!(device_login(&gh, CLIENT_ID, &|_| {}, &|_| {}).unwrap_err().contains("cancelled"));
    let gh = FakeGitHub { polls: RefCell::new(vec![r#"{"access_token":"bad token!"}"#]), asked: Default::default() };
    assert!(device_login(&gh, CLIENT_ID, &|_| {}, &|_| {}).is_err());
}

#[test]
fn the_sign_in_is_saved_private_and_whole() {
    let dir = std::env::current_dir().unwrap().join("target").join(format!("login-test-{}", std::process::id()));
    let own = dir.join("kernel/src/rapp_brainstem");
    save_sign_in(&own, "ghu_abcdefghijkl", Some("ghr_abcdefghijkl")).unwrap();
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(own.join(".copilot_token")).unwrap()).unwrap();
    assert_eq!((v["access_token"].as_str(), v["refresh_token"].as_str()), (Some("ghu_abcdefghijkl"), Some("ghr_abcdefghijkl")));
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(own.join(".copilot_token")).unwrap().permissions().mode() & 0o777, 0o600); }
    assert!(openrappter::estate::own_signed_in(&dir));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_signed_out_line_is_plain_one_line_and_says_what_still_works() {
    for other in [None, Some(8123)] {
        let l = signed_out_line(other).to_lowercase();
        for w in openrappter::login::JARGON { assert!(!l.split(|c: char| !c.is_alphanumeric() && c != '-').any(|x| x == *w), "{w} in: {l}"); }
        assert!(!l.contains('\n') && l.contains("pack try daily-ops") && l.contains("github.com/signup"), "{l}");
        let raw = signed_out_line(other);
        assert!(raw.starts_with("Sign in to let me think with AI") && raw.contains("Meanwhile I'll keep your notes and work on files on this computer"), "{raw}");
    }
    assert!(signed_out_line(None).contains("openrappter login"));
    assert!(signed_out_line(Some(8123)).contains("openrappter connect"));
}

#[test]
fn notes_are_recalled_by_name_without_a_model() {
    let dir = std::env::current_dir().unwrap().join("target").join(format!("recall-test-{}", std::process::id()));
    let book = openrappter::factbook::FactBook::new("m", &dir);
    book.add("my client glossary for Acme: always use 'customer' never 'client', use metric units");
    book.add("my dog is Rex");
    let r = openrappter::factbook::recall_about(&book, "What are Acme's preferences?").unwrap();
    assert!(r.contains("metric units") && !r.contains("Rex"), "{r}");
    assert_eq!(openrappter::factbook::recall_about(&book, "What is the weather in Paris?"), None);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn sign_in_asks_get_commands_not_a_menu() {
    for w in ["sign me in", "Sign me in please", "how do I sign in?", "log in"] { assert!(openrappter::login::is_sign_in_ask(w), "{w}"); }
    for w in ["write me a poem about logging in the forest at dawn please", "what time is it"] { assert!(!openrappter::login::is_sign_in_ask(w), "{w}"); }
    let t = openrappter::login::how_to_sign_in(Some(8123));
    assert!(t.contains("openrappter --login") && t.contains("openrappter connect") && !t.contains("menu") && !t.to_lowercase().contains("brainstem"), "{t}");
}

#[test]
fn the_thread_sign_in_shows_the_code_then_signs_in_without_a_brainstem() {
    use openrappter::login::{card_event, poll, start, Step};
    let gh = FakeGitHub { polls: RefCell::new(vec![r#"{"error":"authorization_pending"}"#, r#"{"access_token":"ghu_abcdefghijkl"}"#]), asked: Default::default() };
    let s = start(&gh, None).unwrap();
    let ev = card_event(Some(&s), &Step::Waiting);
    assert_eq!((ev["type"].as_str(), ev["card"]["code"].as_str(), ev["card"]["url"].as_str()), (Some("sign-in"), Some("WDJB-MJHT"), Some("https://github.com/login/device")));
    assert_eq!(ev["card"]["line"], "Type WDJB-MJHT at github.com/login/device");
    let dir = std::env::current_dir().unwrap().join("target").join(format!("thread-test-{}", std::process::id()));
    let own = dir.join("kernel/src/rapp_brainstem");
    assert_eq!(poll(&gh, &s, &own), Step::Waiting);
    assert_eq!(poll(&gh, &s, &own), Step::Done);
    assert!(openrappter::estate::own_signed_in(&dir));
    let done = card_event(Some(&s), &Step::Done);
    assert_eq!((done["card"]["line"].as_str(), done["card"]["done"].as_bool()), (Some("Signed in."), Some(true)));
    assert!(card_event(None, &Step::Failed("You cancelled on GitHub.".into()))["card"].get("code").is_none());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_guessed_sign_in_flag_is_pointed_at_login() {
    let args = |w: &[&str]| std::iter::once("openrappter").chain(w.iter().copied()).map(String::from).collect::<Vec<_>>();
    let (code, words) = openrappter::unknown::check(&args(&["--log-in"])).unwrap();
    assert_eq!(code, 2);
    assert!(words.contains("Did you mean: openrappter login"), "{words}");
    for known in ["--sign-in", "--signin", "--login"] { assert!(openrappter::unknown::check(&args(&[known])).is_none(), "{known}"); }
}

#[test]
fn find_says_whether_a_brainstem_is_signed_in_by_the_same_rule_as_estate() {
    use openrappter::find::health_signed_in;
    assert_eq!(health_signed_in(&[(8001, serde_json::json!({"copilot": "\u{2717}"}))]), Some(false));
    assert_eq!(health_signed_in(&[(8001, serde_json::json!({"copilot": "\u{2717}"})), (8002, serde_json::json!({"copilot": "\u{2713}"}))]), Some(true));
    assert_eq!(health_signed_in(&[(8001, serde_json::json!({"status": "ok"}))]), None);
}

#[test]
fn find_port_override_never_scans_the_persons_own_ports() {
    let h: openrappter::find::Health = serde_json::from_value(serde_json::json!({"ports": [7000, 7999], "path": "/health"})).unwrap();
    assert_eq!(openrappter::find::scan_ports(&h, Some("8123, 7071,7181,8124")), vec![8123, 8124]);
    if !openrappter::no_ui::allowed() { assert_eq!(openrappter::find::scan_ports(&h, None).len(), 998); } // test mode: 7071 and 7181 dropped
}

#[test]
fn loopback_means_the_host_itself() {
    use openrappter::login::is_loopback;
    for ok in ["http://127.0.0.1:8123", "http://localhost:8123/x", "http://[::1]:8123", "http://127.0.0.1"] { assert!(is_loopback(ok), "{ok}"); }
    for bad in ["http://127.0.0.1:@evil.example/", "http://127.0.0.1.evil.example:80", "http://evil.example/127.0.0.1:1", "https://127.0.0.1:1", "http://127.0.0.1:x", "http://localhost@evil:1"] { assert!(!is_loopback(bad), "{bad}"); }
}

#[test]
fn test_mode_never_picks_the_persons_brainstem_ports() {
    let env: std::collections::HashMap<String, String> = [("OPENRAPPTER_TEST".to_string(), "1".to_string())].into();
    let r = openrappter::mind::MindRunner::with_env(&env);
    let c = format!("{:?}", r.candidates);
    for p in ["18790", "7071", "7181"] { assert!(!c.contains(p), "{c}"); }
    if std::env::var("OPENRAPPTER_OWN_PORT").is_err() && !openrappter::no_ui::allowed() { assert_eq!(openrappter::mind::own_mind_url(), openrappter::mind::NO_MIND); }
}

#[test]
fn signed_out_code_ask_names_the_offline_check_of_its_folder() {
    use openrappter::login::{code_folder, signed_out_for};
    assert_eq!(code_folder("Fix billing_retry/retry.py so it works, verify pytest passes").as_deref(), Some("billing_retry"));
    assert_eq!(code_folder("make pytest pass").as_deref(), Some("."));
    assert_eq!(code_folder("plan my bakery launch"), None);
    let l = signed_out_for("Fix billing_retry/retry.py", None);
    assert!(l.contains("pack try dev billing_retry") && l.contains("openrappter login"), "{l}");
}

#[test]
fn a_sign_in_made_here_is_renewed_before_it_runs_out() {
    use openrappter::login::renew;
    let own = std::env::temp_dir().join(format!("renew-{}", std::process::id()));
    save_sign_in(&own, "ghu_abcdefghijkl", Some("ghr_abcdefghijkl")).unwrap();
    struct Net(std::cell::Cell<u32>);
    impl openrappter::premium::Net for Net {
        fn get(&self, _: &str, _: &str, _: Option<&str>) -> Result<(u16, Vec<u8>), String> { Err("not asked".into()) }
        fn post_form(&self, _: &str, form: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> {
            assert!(form.contains(&("grant_type", "refresh_token")) && form.contains(&("refresh_token", "ghr_abcdefghijkl")));
            self.0.set(self.0.get() + 1);
            Ok((200, br#"{"access_token":"ghu_secondsecond","refresh_token":"ghr_secondsecond"}"#.to_vec()))
        }
    }
    let net = Net(0.into());
    assert!(!renew(&net, &own) && net.0.get() == 0, "a fresh one is left alone");
    let f = std::fs::File::options().write(true).open(own.join(".copilot_token")).unwrap();
    f.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(8 * 3600)).unwrap();
    drop(f);
    assert!(renew(&net, &own) && !renew(&net, &own), "once");
    let kept = std::fs::read_to_string(own.join(".copilot_token")).unwrap();
    assert!(kept.contains("ghu_secondsecond") && kept.contains("ghr_secondsecond"));
    let _ = std::fs::remove_dir_all(own);
}

/// A renewal and a sign-in that end at the same moment: both are saved, and the file is always a whole one. The part that renews
/// works only once, so one that is not written down means signing in again.
#[test]
fn two_sign_ins_saved_at_once_are_both_saved() {
    let own = std::env::temp_dir().join(format!("login-at-once-{}", std::process::id()));
    for n in 0..60 {
        let start = std::sync::Barrier::new(4);
        std::thread::scope(|s| for who in 0..4 { let (own, start) = (&own, &start); s.spawn(move || {
            start.wait();
            save_sign_in(own, &format!("ghu_{who}"), Some(&format!("ghr_{who}"))).unwrap_or_else(|e| panic!("round {n}: {e}"));
        }); });
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(own.join(".copilot_token")).unwrap()).unwrap();
        assert_eq!(v["access_token"].as_str().unwrap()[4..], v["refresh_token"].as_str().unwrap()[4..], "one whole sign-in");
        assert_eq!(std::fs::read_dir(&own).unwrap().count(), 1, "no half file stays");
    }
    let _ = std::fs::remove_dir_all(&own);
}
