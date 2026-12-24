//! The first minutes with OpenRappter (onboard.rs): picking, watching, hatching on the person's own file,
//! bringing notes in with consent, swapping back, and the local time-to-wow log. Temp homes only.
use openrappter::onboard::{self, *};
use std::path::{Path, PathBuf};
use std::process::Command;

fn fresh(tag: &str) -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let h = std::env::temp_dir().join(format!("orp-onboard-{tag}-{n}"));
    std::fs::create_dir_all(&h).unwrap();
    h
}
fn welcome(home: &Path, args: &[&str]) -> String {
    let mut c = Command::new(env!("CARGO_BIN_EXE_openrappter"));
    c.arg("--welcome").args(args).env_clear().env("HOME", home).env("USERPROFILE", home).env("OPENRAPPTER_HOME", home.join(".openrappter")).env("OPENRAPPTER_OWN_PORT", "9");
    for keep in ["PATH", "TMPDIR"] { if let Ok(v) = std::env::var(keep) { c.env(keep, v); } }
    let o = c.output().unwrap();
    assert!(o.status.success(), "--welcome {args:?}: {}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout).to_string()
}
fn plain(s: &str) -> bool { !s.split(|c: char| !c.is_alphanumeric()).any(|w| w == "AI" || w == "AIs") }

#[cfg(unix)]
#[test]
fn connect_switch_and_disconnect_use_separate_controller_conversations() {
    use std::os::unix::fs::PermissionsExt;
    let home = fresh("clients");
    let app = home.join(".openrappter");
    for client in ["claude", "copilot", "hermes"] {
        let file = home.join(client);
        std::fs::write(&file, format!("#!/bin/sh\necho {client}\ncat\n")).unwrap();
        std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    let say = |text: &str| {
        let out = Command::new(env!("CARGO_BIN_EXE_openrappter")).arg("--say").arg(text)
            .env_clear().env("HOME",&home).env("USERPROFILE",&home).env("OPENRAPPTER_OWN_PORT","9")
            .env("PATH",format!("{}:/usr/bin:/bin",home.display())).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    };
    let connect = |i: usize| {
        say("show my AIs");
        let html = std::fs::read_to_string(app.join("onboarding/pages/last.html")).unwrap();
        let offer: serde_json::Value = serde_json::from_str(html.split_once("const offer = ").unwrap().1.lines().next().unwrap().trim_end_matches(';')).unwrap();
        let command = format!("connect assistant: {} {i}",offer["clients"]["key"].as_str().unwrap());
        assert!(say(&command).contains("new questions"));
        assert!(say(&command).contains("Nothing changed"));
    };
    connect(0);
    assert!(say("Draft a violet poem").contains("claude"));
    assert!(say("Revise that poem").contains("violet"));
    std::fs::write(app.join("onboarding/handoff.txt"), "Recover the blue draft").unwrap();
    let preview = || {
        let html = std::fs::read_to_string(app.join("onboarding/pages/last.html")).unwrap();
        let offer: serde_json::Value = serde_json::from_str(html.split_once("const offer = ").unwrap().1.lines().next().unwrap().trim_end_matches(';')).unwrap();
        assert_eq!(offer["latest"], "Recover the blue draft");
        format!("continue saved chat: {}", offer["resume"].as_str().unwrap())
    };
    say("pick up where I left off");
    let old = preview();
    connect(1);
    assert_ne!(old, preview());
    assert!(say(&old).contains("where you left off"));
    let next = say("Draft a green poem");
    assert!(next.contains("copilot") && !next.contains("violet") && !next.contains("blue"));
    let continued = say(&preview());
    assert!(continued.contains("copilot") && continued.contains("blue") && !continued.contains("violet"));
    connect(2);
    assert!(say("Draft another poem").contains("hermes"));
    std::fs::remove_file(home.join("hermes")).unwrap();
    assert!(say("Draft a red poem").contains("No assistant connected"));
    let file = app.join("onboarding/pages/last.html");
    let html = std::fs::read_to_string(&file).unwrap();
    let offer: serde_json::Value = serde_json::from_str(html.split_once("const offer = ").unwrap().1.lines().next().unwrap().trim_end_matches(';')).unwrap();
    assert_eq!(offer["clients"]["question"], "Draft a red poem");
    assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o077, 0);
    let retry = format!("retry question: {} 1", offer["clients"]["key"].as_str().unwrap());
    assert_eq!(openrappter::settings::get(&app,"relay").unwrap()["name"], "Hermes Agent");
    let answer = say(&retry);
    assert!(answer.contains("copilot") && answer.contains("red poem"));
    assert!(!answer.contains("green") && !answer.contains("blue") && !answer.contains("another poem"));
    assert!(say(&retry).contains("Nothing sent"));
    assert!(!app.join("onboarding/retry.json").exists());
    assert!(say("Make it rhyme").contains("red poem"));
    let client = home.join("copilot");
    std::fs::write(&client, "#!/bin/sh\nexit 1\n").unwrap();
    let failed = |text: &str| {
        assert!(say(text).contains("didn't answer"));
        let record: serde_json::Value = serde_json::from_slice(&std::fs::read(app.join("onboarding/retry.json")).unwrap()).unwrap();
        format!("retry question: {}", record["key"].as_str().unwrap())
    };
    let stale = failed("Write about stars");
    let skipped = failed("Write about snow");
    assert!(say(&format!("{stale} 0")).contains("Nothing sent"));
    assert!(say(&format!("{skipped} cancel")).contains("Nothing sent"));
    assert!(!app.join("onboarding/retry.json").exists());
    let current = failed("Make it shorter");
    std::fs::write(&client, "#!/bin/sh\necho copilot\ncat\n").unwrap();
    let reply = say(&format!("{current} 1"));
    assert!(reply.contains("red poem") && reply.contains("Make it shorter"));
    assert!(!reply.contains("snow") && !reply.contains("stars"));
    assert!(say("disconnect my AI").contains("Disconnected"));
    assert!(openrappter::settings::get(&app,"relay").is_none());
    std::fs::remove_dir_all(home).unwrap();
}

#[test]
fn interrupted_work_beats_a_newer_chat_and_only_the_preview_is_shared_once() {
    use openrappter::companion::{before_ask, Turn};
    let home = fresh("resume");
    let app = home.join(".openrappter");
    let project = home.join(".claude/projects/sample");
    std::fs::create_dir_all(&project).unwrap();
    let log = project.join("build.jsonl");
    let events = r#"{"type":"user","sessionId":"build","timestamp":"2026-01-01","message":{"content":"Finish the build"}}
{"type":"assistant","message":{"content":[{"type":"text","text":"Next: fix the import"},{"type":"tool_use","input":"private log"}]}}
{"type":"assistant","timestamp":"2026-01-02","isApiErrorMessage":true,"message":{"content":"quota reached"}}"#;
    std::fs::write(&log, events).unwrap();
    std::fs::write(project.join("later.jsonl"), r#"{"type":"user","sessionId":"later","timestamp":"2026-03-01","message":{"content":"unrelated"}}
{"type":"assistant","timestamp":"2026-03-02","message":{"content":"done"}}"#).unwrap();
    let page = |name: &str| {
        let html = std::fs::read_to_string(app.join("onboarding/pages").join(name)).unwrap();
        serde_json::from_str::<serde_json::Value>(html.split_once("const offer = ").unwrap().1.lines().next().unwrap().trim_end_matches(';')).unwrap()
    };
    let offer = || {
        welcome(&home, &[]);
        page("1-welcome.html")["id"].as_str().unwrap().to_owned()
    };
    let id = offer();
    std::fs::write(&log, format!("{events}\n")).unwrap();
    assert!(welcome(&home, &["history","keep",&id,"all"]).contains("list changed"));
    assert!(welcome(&home, &["history","keep",&offer()]).contains("no longer current"));
    assert!(!app.join("chats/kept").exists());
    assert!(welcome(&home, &["history","keep",&offer(),"all"]).contains("2 chats saved"));
    let preview = page("1-history.html");
    let note = preview["latest"].as_str().unwrap();
    assert!(note.contains("Finish the build") && note.contains("fix the import"));
    assert!(!note.contains("unrelated") && !note.contains("private log") && !note.contains("quota"));
    let command = format!("continue saved chat: {}", preview["resume"].as_str().unwrap());
    assert!(matches!(before_ask(&app, &command), Turn::Mind(m) if m.ends_with(note)));
    assert!(matches!(before_ask(&app, &command), Turn::Local(_)));
    assert!(welcome(&home, &["history","keep",&offer(),"all"]).contains("0 chats saved"));
    let key = page("1-history.html")["resume"].as_str().unwrap().to_owned();
    assert!(matches!(before_ask(&app, &format!("keep chat local: {key}")), Turn::Local(_)));
    assert!(matches!(before_ask(&app, &format!("continue saved chat: {key}")), Turn::Local(_)));
    let files: Vec<_> = app.join("chats/kept").read_dir().unwrap().flatten().collect();
    assert_eq!(files.len(), 2);
    assert!(files.iter().all(|f| f.file_name().to_string_lossy().ends_with(".brainstem.json")));
    let snapshot: Vec<_> = files.iter().map(|f| std::fs::read(f.path()).unwrap()).collect();
    std::fs::write(&log, events.lines().next().unwrap()).unwrap();
    assert!(welcome(&home, &["history","keep",&offer(),"all"]).contains("0 chats saved"));
    assert_eq!(page("1-history.html")["latest"], note);
    for (file, bytes) in files.iter().zip(snapshot) {
        assert_eq!(std::fs::read(file.path()).unwrap(), bytes);
    }
    std::fs::remove_dir_all(home).unwrap();
}

#[test]
fn discovery_waits_for_one_current_choice_and_only_keeps_selected_chats() {
    let home = fresh("discovery");
    let app = home.join(".openrappter");
    let hermes = home.join(".hermes/profiles/agent-3/sessions");
    let copilot = home.join(".copilot/session-state/sample");
    std::fs::create_dir_all(&hermes).unwrap();
    std::fs::create_dir_all(&copilot).unwrap();
    std::fs::write(hermes.join("one.json"), r#"{"messages":[{"role":"user","content":"private example"}]}"#).unwrap();
    std::fs::write(copilot.join("events.jsonl"), r#"{"type":"user.message","data":{"content":"excluded example"}}"#).unwrap();
    let offer = || {
        welcome(&home, &[]);
        let pages = app.join("onboarding/pages");
        let path = pages.read_dir().unwrap().flatten().map(|e| e.path()).find(|p| p.ends_with("1-welcome.html")).unwrap();
        let html = std::fs::read_to_string(path).unwrap();
        assert!(html.contains("Hermes Agent 3") && html.contains("Copilot CLI"));
        assert!(!html.contains("private example") && !html.contains("type=\"file\""));
        let data: serde_json::Value = serde_json::from_str(html.split_once("const offer = ").unwrap().1.lines().next().unwrap().trim_end_matches(';')).unwrap();
        data["id"].as_str().unwrap().to_owned()
    };
    let id = offer();
    assert!(welcome(&home, &["history","skip",&id]).contains("No chats"));
    assert!(welcome(&home, &["history","keep",&id]).contains("no longer current"));
    let id = offer();
    std::fs::rename(hermes.join("one.json"), hermes.join("two.json")).unwrap();
    assert!(welcome(&home, &["history","keep",&id,"all"]).contains("list changed"));
    let kept = app.join("chats/kept");
    assert!(!kept.exists());
    assert!(welcome(&home, &["history","keep",&offer(),"1"]).contains("1 chat saved"));
    let files: Vec<_> = kept.read_dir().unwrap().flatten().collect();
    assert_eq!(files.len(), 1);
    assert!(std::fs::read_to_string(files[0].path()).unwrap().contains("private example"));
    std::fs::remove_dir_all(home).unwrap();
}

#[test]
fn every_starter_sample_has_a_mistake_the_checker_catches_and_one_helper_ships() {
    for p in packs(&fresh("none")) {
        let s = p.sample.clone().expect("each built-in pack has a sample");
        let r = run(&p, &s.name, &s.text);
        assert!(!r.catches.is_empty(), "{}: nothing caught", p.id);
        assert_ne!(r.solo, r.together, "{}", p.id);
        assert_eq!(r.steps.len(), 4, "{}: read, draft, check, fix", p.id);
    }
}

#[test]
fn the_checks_are_true_about_the_text() {
    let c = check("Revenue grew from 120 to 150, a 20% rise.");
    assert!(c[0].what.contains("25%") && c[0].to.as_deref() == Some("25%"), "{c:?}");
    assert!(check("Sales grew from 100 to 125, a 25% rise.").is_empty());
    assert!(check("We met 400 + 250 = 600 people")[0].what.contains("is 650"));
    assert!(check("We met 400 + 250 = 650 people").is_empty());
    assert!(check("Friday, December 18, 2026 is fine").is_empty());
    assert!(check("Monday, December 18, 2026")[0].what.contains("Friday"));
    assert!(check("10:00 Dentist\n10:00 Team sync")[0].what.contains("10:00"));
    assert!(check("def f(xs):\n    for i in range(len(xs) + 1):\n        print(xs[i])\n    return 1\n")[0].what.contains("one step past"));
    assert!(check("Thanks for the the notes")[0].what.contains("twice"));
    assert!(check("Clean words, nothing to fix here.").is_empty());
}

#[test]
fn two_taps_pick_one_pack_with_a_why_and_an_also() {
    let all = packs(&fresh("pick"));
    for (h, _) in HELPS { for (f, _) in FROMS {
        let r = recommend(&all, Some(h), Some(f), None).unwrap();
        assert!(r.pack.helps.iter().any(|x| x == h), "{h}/{f} -> {}", r.pack.id);
        assert!(r.why.contains(["code", "research", "your day", "sounding like you"][HELPS.iter().position(|x| x.0 == h).unwrap()]) && plain(&r.why) && !r.why.contains("{n}"), "{}", r.why);
        assert!(r.also.is_some_and(|a| a.id != r.pack.id));
    } }
    // No help given: what they pasted decides.
    let r = recommend(&all, None, Some("chatbot"), Some("09:00 Gym\n10:00 Dentist\n")).unwrap();
    assert_eq!(r.pack.id, "day-crew");
}

#[test]
fn just_ask_me_reads_both_answers_from_one_line() {
    assert_eq!(parse_ask("mostly code, I'm coming from Claude Code"), (Some("code"), Some("claude-code")));
    assert_eq!(parse_ask("help me plan my day; I used ChatGPT"), (Some("my-day"), Some("chatbot")));
    assert_eq!(parse_ask("I want it to sound like me. nothing before"), (Some("sound-like-me"), Some("nothing")));
    assert_eq!(parse_ask("research please, copilot cli"), (Some("research"), Some("copilot-cli")));
    assert_eq!(parse_ask("hello"), (None, None));
}

#[test]
fn notes_come_from_markdown_and_json_exports() {
    assert_eq!(notes_from("a.md", "# Me\n- likes tea\n- [ ] call mom\n\nWorks at a\nbakery.\n"), vec!["likes tea", "call mom", "Works at a bakery."]);
    assert_eq!(notes_from("m.json", r#"{"memories":[{"content":"Prefers short answers"},"Lives in Ohio"]}"#), vec!["Prefers short answers", "Lives in Ohio"]);
    assert_eq!(notes_from("k.json", r#"{"name":"Sam","city":"Leeds"}"#), vec!["city: Leeds", "name: Sam"]);
}

#[test]
fn a_fresh_install_picks_watches_hatches_on_its_own_file_and_logs_the_wow_locally() {
    let home = fresh("flow");
    let oh = home.join(".openrappter");
    let mine = home.join("cart.js");
    std::fs::write(&mine, "function sum(xs) {\n  let s = 0;\n  for (let i = 0; i <= xs.length; i++) { s += xs[i]; }\n  return s;\n}\n").unwrap();

    let w = welcome(&home, &[]);
    assert!(w.contains("Saved to:") && plain(&w), "{w}");
    let r = welcome(&home, &["pick", "code", "claude-code", "--file", mine.to_str().unwrap()]);
    assert!(r.contains("Code Crew") && r.contains("Also good"), "{r}");
    let v = welcome(&home, &["watch", "code-crew"]);
    assert!(v.contains("Nothing is hatched") && onboard::hatched(&oh).is_empty(), "{v}");
    let h = welcome(&home, &["hatch", "code-crew"]);
    assert!(h.contains("cart.js") && h.contains("one step past"), "the first task runs on their file: {h}");
    assert_eq!(onboard::hatched(&oh), vec!["code-crew"]);
    let page = std::fs::read_dir(oh.join("onboarding/pages")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with("-hatch.html")).map(|e| std::fs::read_to_string(e.path()).unwrap()).next().unwrap();
    assert!(page.contains("You vs one helper"));
    assert!(page.contains("First wow in") && plain(&page) && !page.contains("http"), "the page names the wow and loads nothing");
    let homes: Vec<_> = std::fs::read_dir(oh.join("synapse/homes")).unwrap().flatten().collect();
    assert_eq!(homes.len(), 3);
    for h in &homes { assert!(openrappter::synapse::parse_card(&std::fs::read_to_string(h.path().join("card.json")).unwrap()).is_ok()); }
    assert!(std::fs::read_to_string(oh.join("synapse/synapse/synapse.log")).unwrap().contains("\"event\":\"chat\""));

    let stats: serde_json::Value = serde_json::from_str(welcome(&home, &["stats", "--json"]).trim()).unwrap();
    assert!(stats["time_to_wow_secs"].as_f64().is_some_and(|t| t < 300.0), "{stats}");
    let ev = events(&oh);
    for e in ["welcome.shown", "picked", "sample.given", "recommended", "preview.watched", "hatched", "first_task.ran", "wow"] {
        assert!(ev.iter().any(|x| x["event"] == e), "missing {e} in the local log");
    }

    // Packs combine, and a swap is reversible.
    welcome(&home, &["add", "research-desk"]);
    assert_eq!(onboard::hatched(&oh), vec!["code-crew", "research-desk"]);
    let s = welcome(&home, &["swap", "day-crew"]);
    assert!(s.contains("put away"), "{s}");
    assert_eq!(onboard::hatched(&oh), vec!["day-crew"]);
    welcome(&home, &["swap", "code-crew"]);
    assert_eq!(onboard::hatched(&oh), vec!["code-crew", "research-desk"], "the whole combined pack comes back");
    let away: Vec<String> = std::fs::read_dir(oh.join("synapse/put-away")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(away, vec!["day-crew"]);
    let _ = std::fs::remove_dir_all(home);
}

#[test]
fn bringing_stuff_shows_a_preview_and_keeps_nothing_without_a_yes() {
    let home = fresh("import");
    let oh = home.join(".openrappter");
    let notes = home.join("export");
    std::fs::create_dir_all(&notes).unwrap();
    std::fs::write(notes.join("me.md"), "# About me\n- Prefers short answers\n- Has a dog named Pip\n").unwrap();
    std::fs::write(notes.join("memory.json"), r#"["Works nights on Tuesdays"]"#).unwrap();
    std::fs::write(notes.join("photo.png"), [0u8; 8]).unwrap();

    let p = welcome(&home, &["import", notes.to_str().unwrap()]);
    assert!(p.contains("Found 3 notes in 2 files") && p.contains("Saved to:"), "{p}");
    assert!(!oh.join("onboarding/imported.jsonl").exists(), "a preview writes nothing");
    assert!(welcome(&home, &["import", "no"]).contains("Nothing was kept"));
    assert!(welcome(&home, &["import", "yes"]).contains("nothing waiting"));
    welcome(&home, &["import", notes.to_str().unwrap()]);
    let y = welcome(&home, &["import", "yes"]);
    assert!(y.contains("Kept 3 notes"), "{y}");
    assert_eq!(std::fs::read_to_string(oh.join("onboarding/imported.jsonl")).unwrap().lines().count(), 3);
    let _ = std::fs::remove_dir_all(home);
}

#[test]
fn the_welcome_shows_by_itself_only_on_the_very_first_launch() {
    let home = fresh("first");
    assert!(first_launch(&home) || home.join("onboarding/welcomed").exists());
    assert!(!first_launch(&home), "never twice");
    let old = fresh("old");
    std::fs::create_dir_all(old.join("chats")).unwrap();
    std::fs::write(old.join("chats/one.json"), "{}").unwrap();
    assert!(!first_launch(&old), "an install that has talked before is not new");
    assert!(!old.join("onboarding").exists());
    let _ = (std::fs::remove_dir_all(home), std::fs::remove_dir_all(old));
}

#[test]
fn ordinary_chat_is_not_taken_by_the_picker() {
    let home = fresh("chat");
    assert!(answer(&home, "write me a poem about rivers").is_none());
    assert!(answer(&home, "what's the welcome like in Paris?").is_none());
    assert_eq!(answer(&home, "Just ask me").as_deref(), Some(ASK_LINE));
    let r = answer(&home, "code mostly, coming from Copilot CLI").unwrap();
    assert!(r.contains("Code Crew"), "{r}");
    assert!(answer(&home, "and now something else").is_none(), "the question is asked once");
    let _ = std::fs::remove_dir_all(home);
}

#[test]
fn a_starter_pack_folder_is_read_and_preferred_over_the_built_in() {
    let home = fresh("folder");
    let dev = home.join("packs/dev");
    std::fs::create_dir_all(dev.join("souls")).unwrap();
    std::fs::write(dev.join("souls/checker.md"), "Re-run the tests yourself.").unwrap();
    std::fs::write(dev.join("pack.json"), r#"{"schema":"openrappter-pack/1.0","id":"dev","name":"Dev Pack","tagline":"t","for":"people coming from a single coding agent like Claude Code","promise":"p",
        "rooms":[{"role":"builder","title":"Builder","soul":"souls/builder.md"},{"role":"checker","title":"Checker","soul":"souls/checker.md"}]}"#).unwrap();
    let all = packs(&home);
    let d = all.iter().find(|p| p.id == "dev").unwrap();
    assert_eq!((d.helps.clone(), d.brainstems[1].soul.as_str()), (vec!["code".to_string()], "Re-run the tests yourself."));
    assert!(d.sample.is_some(), "borrows the built-in sample for its kind of work");
    let r = recommend(&all, Some("code"), Some("claude-code"), None).unwrap();
    assert_eq!((r.pack.id.as_str(), r.also.map(|a| a.id)), ("dev", Some("code-crew".to_string())));
    let _ = std::fs::remove_dir_all(home);
}

#[test]
fn sound_like_me_picks_the_personal_twin_pack_on_disk_over_the_built_in() {
    let home = fresh("twin");
    let tw = home.join("packs/personal-twin");
    std::fs::create_dir_all(&tw).unwrap();
    std::fs::write(tw.join("pack.json"), r#"{"schema":"openrappter-pack/1.0","id":"personal-twin","name":"Personal Twin Pack","tagline":"t","for":"anyone","promise":"p",
        "rooms":[{"role":"twin","title":"Twin","soul":"Write like me."},{"role":"checker","title":"Checker","soul":"Check it."}]}"#).unwrap();
    let all = packs(&home);
    for from in [None, Some("nothing"), Some("chatbot"), Some("personal-agent"), Some("claude-code"), Some("copilot-cli")] {
        let r = recommend(&all, Some("sound-like-me"), from, None).unwrap();
        assert_eq!(r.pack.id, "personal-twin", "from {from:?}");
    }
    let _ = std::fs::remove_dir_all(home);
}
