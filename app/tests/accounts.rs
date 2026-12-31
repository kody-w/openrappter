use openrappter::accounts::*;

const NOW: f64 = 1_796_580_000.0; // 2026-12-06

#[test]
fn status_is_read_and_said_plainly() {
    let a = parse_status("work", None, r#"{"loggedIn": true, "subscriptionType": "max", "loginExpiresAt": "2026-12-14T00:54:41.676Z"}"#);
    assert!(a.signed_in);
    assert_eq!(days_left(&a.ends, NOW), Some(8));
    assert_eq!(line(&a, NOW), "work: signed in, Max plan");
    let b = parse_status("home", None, r#"{"loggedIn": false, "loginExpiresAt": null}"#);
    assert_eq!(line(&b, NOW), "home: not signed in");
    assert_eq!(line(&parse_status("x", None, "not json"), NOW), "x: I couldn't tell if it is signed in (its own check gave no answer)");
}

#[test]
fn an_ending_sign_in_is_said_before_it_ends() {
    let mut a = parse_status("work", None, r#"{"loggedIn": true, "loginExpiresAt": "2026-12-09T10:00:00Z"}"#);
    assert_eq!(line(&a, NOW), "work: signed in, sign-in ends in 3 days");
    a.ends = "2026-12-06T23:00:00Z".into();
    assert_eq!(line(&a, NOW), "work: signed in, sign-in ends today");
    a.ends = "2026-12-01T00:00:00Z".into();
    assert_eq!(line(&a, NOW), "work: signed in, sign-in has ended");
    assert!(most_room(&[a], NOW).is_none());
}

#[test]
fn limits_come_from_the_status_line_and_go_stale() {
    let l = parse_limits(r#"{"rate_limits": {"five_hour": {"used_percentage": 41.6, "resets_at": 1796590000}, "seven_day": {"used_percentage": 12, "resets_at": "1796900000"}}}"#, NOW).unwrap();
    assert_eq!((l.five_hour, l.week, l.week_resets), (Some(41.6), Some(12.0), Some(1796900000.0)));
    assert!(parse_limits(r#"{"model": "x"}"#, NOW).is_none());
    assert!(parse_limits(r#"{"rate_limits": {}}"#, NOW).is_none());
    let mut a = parse_status("work", None, r#"{"loggedIn": true}"#);
    a.limits = Some(l);
    assert_eq!(line(&a, NOW), "work: signed in, 42% of this 5 hours used, 12% of this week used");
    assert_eq!(line(&a, NOW + 6.0 * 3600.0), "work: signed in, 12% of this week used");
    assert_eq!(line(&a, NOW + 8.0 * 86400.0), "work: signed in");
}

#[test]
fn summary_counts_and_most_room_picks_the_least_used() {
    let on = |n: &str, used: Option<f64>| { let mut a = parse_status(n, None, r#"{"loggedIn": true}"#); a.limits = used.map(|u| Limits { five_hour: Some(u), seen: NOW, ..Default::default() }); a };
    let off = parse_status("c", None, r#"{"loggedIn": false}"#);
    assert_eq!(summary(&[on("a", None)]), None);
    assert_eq!(summary(&[on("a", None), on("b", None)]).unwrap(), "Claude Code: 2 accounts, all signed in");
    let all = [on("a", Some(80.0)), on("b", Some(10.0)), off.clone(), on("d", None)];
    assert_eq!(summary(&all).unwrap(), "Claude Code: 4 accounts, 3 signed in, 1 not signed in");
    assert_eq!(most_room(&all, NOW).unwrap().name, "b");
    assert!(most_room(&[off], NOW).is_none());
}

#[test]
fn folders_and_kept_limits() {
    let home = std::env::temp_dir().join(format!("or-acct-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    for n in ["work", "empty", "never"] { std::fs::create_dir_all(home.join(".claude-accounts").join(n)).unwrap(); }
    std::fs::write(home.join(".claude-accounts/work/.claude.json"), r#"{"oauthAccount": {}}"#).unwrap();
    std::fs::write(home.join(".claude-accounts/never/.claude.json"), "{}").unwrap();
    let names: Vec<String> = folders(&home).into_iter().map(|f| f.0).collect();
    assert_eq!(names, ["main", "work"]);
    let l = Limits { five_hour: Some(5.0), seen: NOW, ..Default::default() };
    keep_limits(&home, "work", &l).unwrap();
    assert_eq!(read_limits(&home, "work"), Some(l.clone()));
    assert!(keep_limits(&home, "../x", &l).is_err());
    assert!(read_limits(&home, "nobody").is_none());
}

fn on(n: &str, used: Option<f64>) -> Account { let mut a = parse_status(n, None, r#"{"loggedIn": true}"#); a.limits = used.map(|u| Limits { five_hour: Some(u), seen: NOW, ..Default::default() }); a }
fn args(a: &[&str]) -> Vec<String> { a.iter().map(|s| s.to_string()).collect() }

#[test]
fn send_words_are_read_from_the_command() {
    assert_eq!(parse_send(&args(&["openrappter", "--accounts"])), None);
    assert_eq!(parse_send(&args(&["openrappter", "--accounts", "--send", "say hi"])), Some(Ok(Job { prompt: "say hi".into(), to: None, model: None })));
    assert_eq!(parse_send(&args(&["x", "--accounts", "--to", "work", "--send", "say hi", "--model", "haiku"])), Some(Ok(Job { prompt: "say hi".into(), to: Some("work".into()), model: Some("haiku".into()) })));
    assert_eq!(parse_send(&args(&["x", "--accounts", "--send"])), Some(Err("Say what to send, in quotes, after --send.".into())));
    assert_eq!(parse_send(&args(&["x", "--accounts", "--send", "--to", "work"])), Some(Err("Say what to send, in quotes, after --send.".into())));
    assert_eq!(parse_send(&args(&["x", "--accounts", "--send", "  "])), Some(Err("Say what to send, in quotes, after --send.".into())));
    assert_eq!(parse_send(&args(&["x", "--accounts", "--send", "hi", "--to"])), Some(Err("Name the account after --to.".into())));
    assert_eq!(parse_send(&args(&["x", "--accounts", "--send", "hi", "--model", "--to", "a"])), Some(Err("Name the model after --model.".into())));
}

#[test]
fn a_job_goes_to_the_most_room_or_the_named_account() {
    let all = [on("a", Some(80.0)), on("b", Some(10.0)), parse_status("c", None, r#"{"loggedIn": false}"#), on("d", None)];
    assert_eq!(choose(&all, &[], None, NOW).unwrap(), Pick { name: "b".into(), instead_of: None });
    assert_eq!(choose(&all, &[], Some("a"), NOW).unwrap(), Pick { name: "a".into(), instead_of: None });
    assert_eq!(choose(&all, &[], Some("c"), NOW).unwrap_err(), "c is not signed in. Sign in to it, then send again.");
    assert_eq!(choose(&all, &[], Some("zed"), NOW).unwrap_err(), "There is no account named zed. See them with: openrappter --accounts");
    let mut over = on("old", None);
    over.ends = "2026-12-01T00:00:00Z".into();
    assert_eq!(choose(&[over.clone()], &[], Some("old"), NOW).unwrap_err(), "The sign-in for old has ended. Sign in to it again, then send again.");
    let nobody = "No Claude Code account is signed in. Sign in to one, then send again.";
    assert_eq!(choose(&[over, parse_status("c", None, r#"{"loggedIn": false}"#)], &[], None, NOW).unwrap_err(), nobody);
    assert_eq!(choose(&[], &[], None, NOW).unwrap_err(), nobody);
}

#[test]
fn a_busy_account_is_passed_over_and_all_busy_is_said() {
    let all = [on("a", Some(80.0)), on("b", Some(10.0)), parse_status("c", None, r#"{"loggedIn": false}"#), on("d", None)];
    // b has the most room but is busy: the next best free one is d (unknown counts as half used), then a.
    assert_eq!(choose(&all, &args(&["b"]), None, NOW).unwrap(), Pick { name: "d".into(), instead_of: Some("b".into()) });
    assert_eq!(choose(&all, &args(&["b", "d"]), None, NOW).unwrap(), Pick { name: "a".into(), instead_of: Some("b".into()) });
    // A named account that is busy is passed over the same way, never to one that is not signed in.
    assert_eq!(choose(&all, &args(&["a"]), Some("a"), NOW).unwrap(), Pick { name: "b".into(), instead_of: Some("a".into()) });
    let every = "Every signed-in account is busy with another job. Send again when one finishes.";
    assert_eq!(choose(&all, &args(&["a", "b", "d"]), None, NOW).unwrap_err(), every);
    assert_eq!(choose(&all, &args(&["a", "b", "d"]), Some("a"), NOW).unwrap_err(), every);
    assert_eq!(choose(&[on("solo", None), parse_status("c", None, r#"{"loggedIn": false}"#)], &args(&["solo"]), None, NOW).unwrap_err(), "solo is busy with another job, and no other extra account is signed in. Send again when it finishes.");
    assert_eq!(sending_words(&Pick { name: "d".into(), instead_of: Some("b".into()) }), "b is busy with another job, so this goes to d.");
    assert_eq!(sending_words(&Pick { name: "b".into(), instead_of: None }), "Sending to b.");
}

#[test]
fn the_record_words_name_the_account_and_keep_80_characters() {
    assert_eq!(job_who("work"), "Claude Code (work)");
    assert_eq!(job_words("Reply with the single word READY.", true), "Reply with the single word READY.: done");
    assert_eq!(job_words("two\nlines   here", false), "two lines here: failed");
    assert_eq!(job_words(&"é".repeat(200), true), format!("{}: done", "é".repeat(80)));
}

#[test]
fn sending_holds_one_account_per_job_and_writes_the_record() {
    let root = std::env::temp_dir().join(format!("or-send-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let all = [on("a", Some(80.0)), on("b", Some(10.0))];
    let job = Job { prompt: "count the files".into(), to: None, model: Some("haiku".into()) };
    let every = "Every signed-in account is busy with another job. Send again when one finishes.";
    // While a job runs, its account is held: a second job goes to the other account, a third is refused.
    let mut ran = vec![];
    let (pick, code) = send(&all, &root, &job, NOW, &mut |p, j| {
        assert!(hold(&root, "b").is_none());
        let (second, _) = send(&all, &root, j, NOW, &mut |p2, _| {
            assert_eq!(send(&all, &root, j, NOW, &mut |_, _| panic!("must not run")).unwrap_err(), every);
            ran.push(p2.name.clone()); 3
        }).unwrap();
        assert_eq!(second, Pick { name: "a".into(), instead_of: Some("b".into()) });
        ran.push(p.name.clone()); 0
    }).unwrap();
    assert_eq!((pick, code), (Pick { name: "b".into(), instead_of: None }, 0));
    assert_eq!(ran, ["a", "b"]);
    // The hold ends with the job.
    assert!(hold(&root, "b").is_some());
    // A refusal runs nothing and writes nothing.
    let none = Job { to: Some("zed".into()), ..job.clone() };
    assert!(send(&all, &root, &none, NOW, &mut |_, _| panic!("must not run")).is_err());
    let r = openrappter::record::read_from(&root, "0000-00-00");
    let said: Vec<(&str, &str, &str)> = r.events.iter().map(|e| (e.kind.as_str(), e.who.as_str(), e.what.as_str())).collect();
    assert_eq!(said, [("job", "Claude Code (a)", "count the files: failed"), ("job", "Claude Code (b)", "count the files: done")]);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_job_never_lands_on_main_unless_named() {
    let on = |n: &str| parse_status(n, None, r#"{"loggedIn": true}"#);
    let all = [on("main"), on("work")];
    assert_eq!(choose(&all, &[], None, NOW).unwrap().name, "work");
    assert!(choose(&all, &["work".to_string()], None, NOW).is_err());
    assert_eq!(choose(&all, &[], Some("main"), NOW).unwrap().name, "main");
    assert_eq!(choose(&[on("main")], &[], None, NOW).unwrap().name, "main");
    let off = parse_status("work", None, r#"{"loggedIn": false}"#);
    assert!(choose(&[on("main"), off], &[], None, NOW).unwrap_err().contains("--to main"));
}

#[test]
fn an_account_that_is_almost_out_gets_no_job_until_it_starts_over() {
    let acct = |name: &str, week: Option<f64>, resets: Option<f64>| Account { name: name.into(), folder: None, signed_in: true, unknown: false, plan: "max".into(), ends: String::new(), same_as: None,
        limits: week.map(|w| Limits { five_hour: None, five_hour_resets: None, week: Some(w), week_resets: resets, seen: NOW }) };
    let full = acct("work", Some(99.0), Some(NOW + 5.4 * 3600.0));
    assert_eq!(line(&full, NOW), "work: signed in, Max plan, 99% of this week used (starts over in 6 hours)");
    assert_eq!(out_of_room(&full, NOW).unwrap(), "work is almost out for this week (starts over in 6 hours)");
    let all = vec![acct("main", None, None), full.clone()];
    // The only extra is out of room: say when, and never fall onto main without being told.
    assert_eq!(choose(&all, &[], None, NOW).unwrap_err(), "work is almost out for this week (starts over in 6 hours). Send again then, or use your own with: --to main.");
    // Naming it is the owner's call.
    assert_eq!(choose(&all, &[], Some("work"), NOW).unwrap().name, "work");
    // A second extra with room takes the job.
    let three = vec![acct("main", None, None), acct("spare", Some(20.0), Some(NOW + 86400.0)), full.clone()];
    assert_eq!(choose(&three, &[], None, NOW).unwrap().name, "spare");
    // Once the week starts over, the old number says nothing: the account has room again.
    let later = NOW + 6.0 * 3600.0;
    assert!(out_of_room(&full, later).is_none());
    assert_eq!(line(&full, later), "work: signed in, Max plan");
    assert_eq!(choose(&all, &[], None, later).unwrap().name, "work");
    assert_eq!(in_words(90.0), "in 2 minutes");
    assert_eq!(in_words(3.0 * 86400.0), "in 3 days");
    assert_eq!(card_lines(&all, NOW).len(), 2);
    assert!(card_lines(&all[..1], NOW).is_empty());
}

#[test]
fn a_job_asked_to_wait_goes_when_the_account_starts_over() {
    let home = std::env::temp_dir().join(format!("or-wait-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let resets = NOW + 5.0 * 3600.0;
    let acct = |name: &str, week: Option<f64>| Account { name: name.into(), folder: None, signed_in: true, unknown: false, plan: "max".into(), ends: String::new(), same_as: None,
        limits: week.map(|w| Limits { five_hour: None, five_hour_resets: None, week: Some(w), week_resets: Some(resets), seen: NOW }) };
    let all = vec![acct("main", None), acct("work", Some(99.0))];
    assert_eq!(next_room(&all, NOW), Some(resets));
    assert_eq!(next_room(&[acct("main", None), acct("work", Some(10.0))], NOW), None);
    let job = Job { prompt: "say hello".into(), to: None, model: None };
    let w = keep_waiting(&home, &job, NOW, resets).unwrap();
    assert_eq!(read_waiting(&home), vec![w.clone()]);
    assert_eq!(waiting_words(&read_waiting(&home), NOW), vec!["say hello: goes in 5 hours"]);
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(home.join("accounts/waiting.jsonl")).unwrap().permissions().mode() & 0o777, 0o600); }
    // Too early: nothing is sent, nothing is lost.
    let mut ran: Vec<String> = vec![];
    assert_eq!(go(&all, &home, NOW + 60.0, &mut |_, p, _| { ran.push(p.name.clone()); 0 }), (0, 1));
    assert!(ran.is_empty());
    // Its time has come and the week has started over: it goes to the extra account, never main, and leaves the list.
    assert_eq!(go(&all, &home, resets + 60.0, &mut |_, p, _| { ran.push(p.name.clone()); 0 }), (1, 0));
    assert_eq!(ran, vec!["work"]);
    assert!(read_waiting(&home).is_empty());
    // Its time has come but the account is still out (a fresh reading says so): it stays, with a new time.
    let later = resets + 60.0;
    let still = vec![acct("main", None), Account { limits: Some(Limits { five_hour: None, five_hour_resets: None, week: Some(97.0), week_resets: Some(later + 7.0 * 86400.0), seen: later }), ..acct("work", None) }];
    let w2 = keep_waiting(&home, &job, NOW, resets).unwrap();
    assert_eq!(go(&still, &home, later, &mut |_, _, _| panic!("must not run")), (0, 1));
    assert_eq!(read_waiting(&home)[0].not_before, later + 7.0 * 86400.0);
    assert!(worth_waiting(&choose(&all, &[], None, NOW).unwrap_err()));
    assert!(worth_waiting(&choose(&[acct("main", None), acct("work", None)], &["work".into()], None, NOW).unwrap_err()));
    let off = Account { signed_in: false, ..acct("gone", None) };
    assert!(!worth_waiting(&choose(&[acct("main", None), off], &[], Some("gone"), NOW).unwrap_err()));
    assert!(!worth_waiting(&choose(&all, &[], Some("nobody"), NOW).unwrap_err()));
    assert!(!anything_due(&home, NOW));
    assert!(anything_due(&home, later + 8.0 * 86400.0));
    assert_eq!(went_words(1), "1 waiting job went out. Its answer is ready.");
    assert_eq!(went_words(3), "3 waiting jobs went out. Their answers are ready.");
    assert!(drop_waiting(&home, &w2.id));
    assert!(!drop_waiting(&home, &w2.id));
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn a_folder_on_the_same_account_as_main_is_not_an_extra() {
    assert_eq!(account_id(r#"{"oauthAccount":{"accountUuid":"abc","emailAddress":"x@y"}}"#).as_deref(), Some("abc"));
    assert_eq!(account_id("{}"), None);
    let on = |n: &str| parse_status(n, None, r#"{"loggedIn":true,"subscriptionType":"max"}"#);
    let mut all = vec![on("main"), on("spare"), on("twin")];
    mark_same(&mut all, &[Some("A".into()), Some("B".into()), Some("A".into())]);
    assert_eq!(all[2].same_as.as_deref(), Some("main"));
    assert!(all[1].same_as.is_none());
    assert_eq!(line(&all[2], NOW), "twin: signed in to the same account as main, so it adds no room. Sign it in to a different account.");
    assert_eq!(summary(&all).unwrap(), "Claude Code: 3 accounts, all signed in, 1 is a repeat of another");
    // Jobs go to the real extra, never to the twin of main.
    assert_eq!(choose(&all, &[], None, NOW).unwrap().name, "spare");
    assert_eq!(choose(&all, &["spare".into()], None, NOW).unwrap_err(), "spare is busy with another job, and no other extra account is signed in. Send again when it finishes, or use your own with: --to main.");
    assert_eq!(choose(&all, &[], Some("twin"), NOW).unwrap_err(), "twin is signed in to the same account as main. Send to main instead, or sign twin in to a different account.");
    // With only main and its twin, the twin is no extra at all: the one real account takes the job.
    let mut two = vec![on("main"), on("twin")];
    mark_same(&mut two, &[Some("A".into()), Some("A".into())]);
    assert_eq!(choose(&two, &[], None, NOW).unwrap().name, "main");
}

#[test]
fn a_check_that_gave_no_answer_is_never_called_not_signed_in() {
    let quiet = parse_status("work", None, "");
    assert!(quiet.unknown && !quiet.signed_in);
    assert_eq!(line(&quiet, 0.0), "work: I couldn't tell if it is signed in (its own check gave no answer)");
    let off = parse_status("old", None, r#"{"loggedIn": false}"#);
    assert!(!off.unknown);
    assert_eq!(line(&off, 0.0), "old: not signed in");
    let on = parse_status("main", None, r#"{"loggedIn": true}"#);
    assert_eq!(summary(&[on.clone(), quiet.clone(), off]).unwrap(), "Claude Code: 3 accounts, 1 signed in, 1 not signed in, 1 I couldn't check");
    assert_eq!(summary(&[on, quiet]).unwrap(), "Claude Code: 2 accounts, 1 signed in, 1 I couldn't check");
}

#[test]
fn an_account_that_could_not_be_checked_is_never_told_as_nobody_signed_in() {
    let quiet = parse_status("work", None, "");
    let off = parse_status("old", None, r#"{"loggedIn": false}"#);
    assert_eq!(choose(&[quiet.clone(), off.clone()], &[], None, NOW).unwrap_err(), "I couldn't check 1 account, so I sent nothing. Try again in a moment.");
    assert_eq!(choose(&[off], &[], None, NOW).unwrap_err(), "No Claude Code account is signed in. Sign in to one, then send again.");
}
