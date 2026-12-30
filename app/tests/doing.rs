//! What each AI is doing, graded trouble, and stopped services.
use openrappter::doing::*;
use std::path::PathBuf;

const NOW: f64 = 1_796_600_000.0;
fn temp(tag: &str) -> PathBuf { let p = std::env::temp_dir().join(format!("or-doing-{tag}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&p); std::fs::create_dir_all(&p).unwrap(); p }
fn msg(hook: &str, session: &str, more: &str) -> String { format!(r#"{{"hook_event_name":"{hook}","session_id":"{session}"{more}}}"#) }

#[test]
fn trouble_is_graded_and_zero_errors_is_not_trouble() {
    assert_eq!(grade("test result: ok. 12 passed; 0 failed"), Grade::Info);
    assert_eq!(grade("Build finished with 0 errors"), Grade::Info);
    assert_eq!(grade("warning: unused variable"), Grade::Minor);
    assert_eq!(grade("request failed, will continue"), Grade::Moderate);
    assert_eq!(grade("Traceback (most recent call last):\n  File x"), Grade::Major);
    assert_eq!(grade("thread 'main' panicked at src/x.rs"), Grade::Critical);
    assert_eq!(grade("FATAL: password authentication failed for user"), Grade::Critical);
    assert!(Grade::Critical > Grade::Major && Grade::Minor.bump() == Grade::Moderate && Grade::Critical.bump() == Grade::Critical);
    assert_eq!(Grade::parse("major"), Some(Grade::Major));
}

#[test]
fn the_hooks_say_who_is_working_and_helpers_go_in_the_record() {
    let home = temp("who");
    assert!(lines(&read(&home, NOW), NOW).is_empty());
    assert_eq!(intake(&home, "claude", "", &msg("SessionStart", "s1", ""), NOW), Told::default());
    assert!(lines(&read(&home, NOW), NOW).is_empty(), "an open window that is not working says nothing");
    intake(&home, "claude", "", &msg("UserPromptSubmit", "s1", r#","prompt":"secret words""#), NOW);
    intake(&home, "claude", "", &msg("PreToolUse", "s1", r#","tool_name":"Edit","tool_input":{"file_path":"/private/x"}"#), NOW);
    assert_eq!(intake(&home, "claude", "", &msg("SubagentStart", "s1", r#","agent_type":"Explore""#), NOW).record.unwrap(), "Claude Code started a helper (Explore)");
    intake(&home, "claude", "", &msg("SubagentStart", "s1", ""), NOW);
    intake(&home, "claude", "", &msg("UserPromptSubmit", "s2", ""), NOW);
    intake(&home, "claude", "work", &msg("UserPromptSubmit", "s3", ""), NOW);
    intake(&home, "codex", "", &msg("PreToolUse", "c1", r#","tool_name":"shell""#), NOW);
    assert_eq!(lines(&read(&home, NOW), NOW), vec!["Claude Code: working in 2 windows, 2 helpers", "Claude Code (work): working", "Codex CLI: working"]);
    // Only the tool's name is kept: never the person's words or file paths.
    let kept: String = std::fs::read_dir(home.join("doing")).unwrap().flatten().map(|e| std::fs::read_to_string(e.path()).unwrap_or_default()).collect();
    assert!(!kept.contains("secret words") && !kept.contains("/private/x"), "{kept}");
    assert_eq!(intake(&home, "claude", "", &msg("SubagentStop", "s1", r#","agent_type":"Explore""#), NOW).record.unwrap(), "Claude Code: a helper (Explore) finished");
    intake(&home, "claude", "", &msg("Stop", "s1", ""), NOW);
    intake(&home, "claude", "", &msg("SessionEnd", "s2", ""), NOW);
    assert_eq!(lines(&read(&home, NOW), NOW), vec!["Claude Code (work): working", "Codex CLI: working"]);
    // A window that went quiet for 15 minutes is not counted as working; after a day its file is cleared.
    assert!(lines(&read(&home, NOW + 1000.0), NOW + 1000.0).is_empty());
    assert!(read(&home, NOW + 90000.0).is_empty());
    // A broken or strange message never fails and never writes.
    assert_eq!(intake(&home, "claude", "", "not json", NOW), Told::default());
    assert_eq!(intake(&home, "claude", "", r#"{"hook_event_name":"Stop","session_id":"../../x"}"#, NOW), Told::default());
    assert!(!home.join("x.json").exists());
}

/// Agent-Office's own test cases (plugin/office/severity.test.mjs), kept as they are: they are the judge of the
/// borrowed rules. If one of these fails, the port is wrong, not the case.
#[test]
fn the_borrowed_grading_rules_pass_their_own_test_cases() {
    let cases: &[(&str, &str)] = &[
        ("[2026-11-12 10:01:02,331: CRITICAL/MainProcess] Unrecoverable error: VersionMismatch('Redis transport requires redis-py versions 3.2.0 or later')", "critical"),
        ("FATAL:  role \"smartshop\" does not exist", "critical"),
        ("asyncpg.exceptions.InvalidPasswordError: password authentication failed for user \"postgres\"", "critical"),
        ("2026-11-12 09:00:00.123 UTC [77] FATAL:  database \"novera\" does not exist", "critical"),
        ("Error: connect ECONNREFUSED 127.0.0.1:5432", "critical"),
        ("container exited: OOMKilled", "critical"),
        ("Segmentation fault (core dumped)", "critical"),
        ("panic: runtime error: index out of range [3] with length 3", "critical"),
        ("IndexError: pop from empty list", "major"),
        ("Traceback (most recent call last):", "major"),
        ("TypeError: Cannot read properties of undefined (reading 'id')", "major"),
        ("java.lang.NullPointerException: name is null", "major"),
        ("UnhandledPromiseRejectionWarning: something broke", "major"),
        ("    at Object.<anonymous> (/app/src/server.js:12:5)", "major"),
        ("npm error code 1 — Exit code 1", "major"),
        ("[2026-11-12 10:00:00,000: ERROR/ForkPoolWorker-1] task.failed name=sync.process_queue", "moderate"),
        ("GET /api/x 500", "moderate"),
        ("\"POST /api/orders HTTP/1.1\" 502 0", "moderate"),
        ("ERROR could not send email, will continue", "moderate"),
        ("Error: connect ECONNREFUSED 10.0.0.9:8080", "moderate"),
        ("WARNING urllib3 Retrying (Retry(total=2)) after connection broken", "minor"),
        ("DeprecationWarning: datetime.utcnow() is deprecated", "minor"),
        ("GET /api/x 401", "minor"),
        ("request timed out after 30s", "minor"),
        ("GET /api/x 404", "info"),
        ("GET /api/x 200 12ms", "info"),
        ("\"GET /health HTTP/1.1\" 304 0", "info"),
        ("0 errors", "info"),
        ("no errors found", "info"),
        ("registered error_handler for 500", "info"),
        ("Compiled successfully in 1.2s", "info"),
        ("", "info"),
    ];
    let wrong: Vec<String> = cases.iter().filter(|(line, want)| grade(line).word() != *want).map(|(line, want)| format!("{want} <- {line} (got {})", grade(line).word())).collect();
    assert!(wrong.is_empty(), "{} of {} of their cases fail:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
    // Their repeat rule: the same line with different times and numbers is the same trouble.
    assert_eq!(normalize("2026-11-12 10:00:01 FATAL: conn 17 failed id=3f1c2a9e-1111-2222-3333-444455556666"), normalize("2026-11-12 10:05:44 FATAL: conn 99 failed id=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"));
    // Their service rule.
    assert_eq!(service_grade("exited", "Exited (1) 2 hours ago"), Grade::Critical);
    assert_eq!(service_grade("exited", "Exited (0) 2 hours ago"), Grade::Info);
    assert_eq!(service_grade("restarting", "Restarting (1) 5 seconds ago"), Grade::Major);
    assert_eq!(service_grade("running", "Up 2 hours (unhealthy)"), Grade::Major);
    assert_eq!(service_grade("running", "Up 2 hours"), Grade::Info);
}

#[test]
fn only_serious_trouble_becomes_a_card_and_only_once() {
    let home = temp("card");
    let fail = |tool: &str, err: &str, at: f64| intake(&home, "claude", "", &msg("PostToolUseFailure", "s1", &format!(r#","tool_name":"{tool}","error":"{err}""#)), at);
    // The line is major unless the person chose otherwise (the borrowed default).
    assert_eq!(level(&home), Grade::Major);
    assert!(fail("Read", "the request failed", NOW).card.is_none(), "a moderate problem is not a card");
    assert_eq!(fail("Bash", "Exit code 1\\nbuild failed", NOW + 1.0).card.unwrap(), "Claude Code hit a serious problem: build failed");
    assert!(fail("Bash", "Exit code 1\\nbuild failed", NOW + 2.0).card.is_none(), "one card per ten minutes");
    assert!(fail("Bash", "Exit code 1\\nbuild failed", NOW + 700.0).card.is_some());
    // The same moderate trouble five times in two minutes goes up a step and becomes a card, even as its numbers change.
    let home2 = temp("repeat");
    let again = |i: u32| intake(&home2, "codex", "", &msg("PostToolUseFailure", "c", &format!(r#","tool_name":"Read","error":"attempt {i} failed""#)), NOW + i as f64);
    for i in 0..4 { assert!(again(i).card.is_none()); }
    assert_eq!(again(4).card.unwrap(), "Codex CLI hit a serious problem: attempt 4 failed");
    // The person raises the line: now only the worst is a card.
    let home3 = temp("level");
    std::fs::create_dir_all(home3.join("doing")).unwrap(); std::fs::write(home3.join("doing/level"), "critical\n").unwrap();
    assert!(intake(&home3, "claude", "", &msg("StopFailure", "s", r#","error":"overloaded""#), NOW).card.is_none());
    assert!(intake(&home3, "claude", "", &msg("PostToolUseFailure", "s", r#","tool_name":"Bash","error":"Exit code 101\nthread main panicked at src/x.rs""#), NOW).card.is_some());
    // Error words in the output of a command that worked are graded too, and "0 errors" stays quiet.
    assert!(intake(&home, "claude", "", &msg("PostToolUse", "s9", r#","tool_name":"Bash","tool_response":{"stderr":"Build finished with 0 errors"}"#), NOW).card.is_none());
}

#[test]
fn stopped_services_are_named() {
    let all = services("api\texited\tExited (1) 2 hours ago\ndb\trunning\tUp 3 days\nworker\trestarting\tRestarting (1) 5 seconds ago\nold\tdead\t\ndone\texited\tExited (0) 1 hour ago\n\n");
    assert_eq!(all.len(), 5);
    assert_eq!(stopped_line(&all).unwrap(), "Docker: 2 services stopped (api, old), 1 service keeps restarting (worker)");
    assert_eq!(stopped_line(&services("db\trunning\tUp")), None);
    assert_eq!(stopped_line(&services("")), None);
    assert_eq!(stopped_line(&services("a\texited\tExited (2) now")).unwrap(), "Docker: 1 service stopped (a)");
    assert_eq!(stopped_line(&services("job\texited\tExited (0) now")), None, "a service that finished cleanly is not trouble");
    assert_eq!(stopped_line(&services("web\trunning\tUp 2 hours (unhealthy)")).unwrap(), "Docker: 1 service is not healthy (web)");
}

#[test]
fn a_short_job_an_ai_left_running_for_a_day_is_named() {
    let ps = "  100     1 05-06:43:47 /usr/local/bin/claude\n  200   100 01-07:12:19 /bin/zsh\n  201   200 01-07:12:19 /usr/bin/grep\n  300   100    02:10:05 /usr/bin/grep\n  400     1 03-00:00:00 /usr/bin/grep\n  500   100 02-00:00:00 /usr/bin/python3\n  600   100 02-01:00:00 /usr/bin/tar\nbroken line\n";
    let v = left_running(ps);
    assert_eq!(v, vec![("tar".to_string(), 176400), ("grep".to_string(), 112339)], "not the young grep, not one no AI started, not a server");
    assert_eq!(left_running_line(&v).unwrap(), "2 jobs helpers started have been running for over a day (longest: tar, 2 days)");
    assert_eq!(left_running_line(&v[1..]).unwrap(), "1 job a helper started has been running for over a day (grep, 31 hours)");
    assert_eq!(left_running_line(&[]), None);
}

#[test]
fn a_forgotten_job_gets_one_card_with_a_stop_button() {
    let home = temp("left");
    let ps = "  100     1 05-06:43:47 /usr/local/bin/claude\n  200   100 01-07:12:19 /bin/zsh\n  201   200 01-07:12:19 /usr/bin/grep\n  300   100    02:10:05 /usr/bin/grep\n";
    assert_eq!(offer_stop(&home, ps), 1);
    assert_eq!(offer_stop(&home, ps), 0, "asked once, never again for the same job");
    let card = std::fs::read_to_string(home.join("needs/doing-left-201.json")).unwrap();
    assert!(card.contains("A grep job a helper started 31 hours ago is still running. Stop it?") && card.contains("doing:stop:201:grep") && card.contains("Leave it"), "{card}");
    assert!(openrappter::nightly::is_own_card("doing:stop:201:grep"));
    // The job is no longer there (or is not that job any more): nothing is stopped.
    // On Windows the job list cannot be read this way, so it says so and stops nothing.
    let gone = stop(&home, "4000000:grep");
    if cfg!(windows) { assert_eq!(gone, "I couldn't check if it was still running, so I stopped nothing. Try again in a moment."); }
    else { assert_eq!(gone, "It had already finished. Nothing to stop."); }
    assert_eq!(stop(&home, "nonsense"), "I couldn't tell which job that was.");
}

#[test]
fn silence_from_the_tools_is_never_told_as_nobody_working() {
    assert_eq!(openrappter::doing::nobody_words(true), "No helper is working right now.");
    assert!(openrappter::doing::nobody_words(false).starts_with("I can't see what your helpers are doing"));
}

#[test]
fn a_list_that_could_not_be_read_is_never_told_as_already_finished() {
    assert_eq!(openrappter::doing::still_running(None, 7, "grep", 86400), None);
    assert_eq!(openrappter::doing::still_running(Some(""), 7, "grep", 86400), Some(false));
}

#[test]
fn helpers_started_together_are_all_counted() {
    // Claude Code runs one hook process per event, and helpers start together: no count may be lost.
    let home = temp("together");
    for round in 0..10 {
        let s = format!("w{round}");
        for hook in ["SubagentStart", "SubagentStop"] {
            let hs: Vec<_> = (0..16).map(|_| { let (h, m) = (home.clone(), msg(hook, &s, "")); std::thread::spawn(move || { intake(&h, "claude", "main", &m, NOW); }) }).collect();
            for h in hs { h.join().unwrap(); }
            let d = std::fs::read_to_string(home.join("doing").join(format!("claude-{s}.json"))).unwrap();
            let n = serde_json::from_str::<serde_json::Value>(&d).unwrap()["helpers"].as_i64().unwrap();
            assert_eq!(n, if hook == "SubagentStart" { 16 } else { 0 }, "round {round} after 16 {hook}");
        }
    }
    let left: Vec<_> = std::fs::read_dir(home.join("doing")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| !n.ends_with(".json")).collect();
    assert!(left.is_empty(), "nothing but window files is left behind: {left:?}");
}
