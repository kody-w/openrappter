//! The shared voice (tell.rs): every default output a person reads is plain words, with no raw JSON and no room ids,
//! and `--record` and `--welcome stats` count the person's wins for the week. Homes live under the target folder.
use openrappter::record::{log_in, Event};
use std::path::{Path, PathBuf};
use std::process::Command;

const ROOM: &str = "cceb6877-c2ef-4f31-9c9f-0495e74a847b";

fn fresh(tag: &str) -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let h = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("tell-{tag}-{n}"));
    std::fs::create_dir_all(&h).unwrap();
    h
}

fn run(home: &Path, args: &[&str]) -> String {
    let mut c = Command::new(env!("CARGO_BIN_EXE_openrappter"));
    c.args(args).env_clear().env("HOME", home).env("USERPROFILE", home).env("OPENRAPPTER_HOME", home.join(".openrappter")).env("OPENRAPPTER_OWN_PORT", "9")
        .stdin(std::process::Stdio::null());
    if let Ok(v) = std::env::var("PATH") { c.env("PATH", v); }
    let o = c.output().unwrap();
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn has_uuid(s: &str) -> bool { s.split(|c: char| !(c.is_ascii_hexdigit() || c == '-')).any(openrappter::tell::is_uuid) }

/// A person who ran packs: a plan with 3 of 4 tasks ticked inside a room folder, and a draft approved in the inbox.
fn seeded(tag: &str) -> PathBuf {
    let home = fresh(tag);
    let oh = home.join(".openrappter");
    let room = oh.join("synapse/homes").join(ROOM);
    std::fs::create_dir_all(&room).unwrap();
    std::fs::create_dir_all(oh.join("synapse/packs")).unwrap();
    std::fs::write(oh.join("synapse/packs/daily-ops.json"), format!("{{\"rooms\": {{\"planner\": \"{ROOM}\"}}}}")).unwrap();
    let plan = room.join("plan-2026-12-17.md");
    std::fs::write(&plan, "# Plan\n- [x] call plumber\n- [x] pay rent\n* [X] buy milk\n- [ ] book vet\n").unwrap();
    let draft = room.join("reply.md");
    std::fs::write(&draft, "Dear Jordan,\n").unwrap();
    let (p, d) = (plan.display().to_string(), draft.display().to_string());
    log_in(&oh, &Event::new("Daily Ops Pack", "pack", "ran Daily Ops Pack on ~/todo.txt").refs(&[p])).unwrap();
    log_in(&oh, &Event::new("Personal Twin Pack", "pack", "drafted a reply").refs(&[d.clone()])).unwrap();
    log_in(&oh, &Event::new("you", "approved", "Approved: the reply").refs(&[d])).unwrap();
    std::fs::create_dir_all(oh.join("onboarding")).unwrap();
    std::fs::write(oh.join("onboarding/log.jsonl"), "{\"t\":1,\"event\":\"pack.run\",\"pack\":\"daily-ops\"}\n").unwrap();
    home
}

#[test]
fn default_output_is_plain_words_with_no_json_and_no_room_ids() {
    let home = seeded("plain");
    let _ = run(&home, &["--feedback", "on"]);
    let _ = run(&home, &["--feedback", "note", "it worked"]);
    for args in [&["--record"][..], &["--doing"], &["--welcome", "stats"], &["inbox"], &["--shelf"], &["--skills"], &["--feedback", "show"], &["--help"]] {
        let out = run(&home, args);
        for l in out.lines() {
            let t = l.trim_start();
            assert!(!(t.starts_with('{') || (t.starts_with('[') && t.contains('"'))), "{args:?} printed raw JSON: {l}");
        }
        assert!(!has_uuid(&out), "{args:?} showed a room id: {out}");
    }
    assert!(run(&home, &["--record", "--json"]).trim_start().starts_with('{'), "--json still gives JSON");
}

#[test]
fn record_and_stats_count_the_weeks_wins() {
    let home = seeded("wins");
    let want = "This week: 1 plan, 1 draft, 1 approved, 3 tasks done.";
    let rec = run(&home, &["--record"]);
    assert!(rec.contains(want), "{rec}");
    let st = run(&home, &["--welcome", "stats"]);
    assert!(st.contains(want), "{st}");
    let j: serde_json::Value = serde_json::from_str(run(&home, &["--welcome", "stats", "--json"]).trim()).unwrap();
    assert_eq!(j["week"]["tasks_done"], 3);
}

#[test]
fn the_inbox_holds_only_finished_work_one_item_per_set_of_files() {
    let home = fresh("inbox");
    let oh = home.join(".openrappter");
    let f = |n: &str| { let p = home.join(n); std::fs::write(&p, "x\n").unwrap(); p.display().to_string() };
    log_in(&oh, &Event::new("Daily Ops Pack", "plan", "ran Daily Ops Pack on ~/a.txt").refs(&[f("plan-1.md")])).unwrap();
    log_in(&oh, &Event::new("Daily Ops Pack", "plan", "ran Daily Ops Pack on ~/a.txt").refs(&[f("plan-1.md")])).unwrap();
    log_in(&oh, &Event::new("Research Pack", "pack", "ran Research Pack on ~/s, not finished").refs(&[f("r.md")])).unwrap();
    log_in(&oh, &Event::new("Test run:", "pack", "Done: all 1 things you asked for.").refs(&[f("t.md")])).unwrap();
    log_in(&oh, &Event::new("Fact check:", "draft", "Done: 0 of 1 things you asked for.").refs(&[f("c.md")])).unwrap();
    log_in(&oh, &Event::new("Fact check:", "pack", "I checked 3 claims in brief.md against src: 0 verified, 0 contradicted, 3 not in your sources.").refs(&[f("c2.md")])).unwrap();
    log_in(&oh, &Event::new("Fact check:", "pack", "I can check budget.txt, but I need your sources: name a folder of notes.").refs(&[f("c3.md")])).unwrap();
    let out = run(&home, &["inbox"]);
    assert!(out.contains("1 draft or plan") && out.contains("plan-1.md"), "the same run on the same files twice is one item: {out}");
    assert!(!out.contains("::") && !out.contains("Research") && !out.contains("Test run") && !out.contains("Fact check"), "{out}");
    assert!(run(&home, &["inbox", "approve", "1"]).contains("Nothing else is waiting"));
    assert!(run(&home, &["inbox"]).contains("inbox is empty"), "an older run came back after the newest was approved");
    for n in ["p-a.md", "p-b.md", "p-c.md"] { log_in(&oh, &Event::new("Plans", "pack", "made a plan").refs(&[f(n)])).unwrap(); }
    assert!(run(&home, &["inbox"]).contains("3 drafts and plans"), "three plans from one helper on three files are three items");
}

#[test]
fn work_asked_for_later_waits_in_the_inbox_whatever_it_is() {
    let home = fresh("later");
    let oh = home.join(".openrappter");
    let empty = run(&home, &["inbox"]);
    assert!(empty.contains("inbox is empty") && !empty.contains("pack list") && empty.contains("for later"), "{empty}");
    let f = |n: &str| { let p = home.join(n); std::fs::write(&p, "x\n").unwrap(); p.display().to_string() };
    log_in(&oh, &Event::new("Test run", "later", "Done: all 1 things you asked for.").refs(&[f("t.md")])).unwrap();
    log_in(&oh, &Event::new("Fact check", "later", "I checked 3 claims: 0 verified, 0 contradicted.").refs(&[f("c.md")])).unwrap();
    let out = run(&home, &["inbox"]);
    assert!(out.contains("2 drafts and plans") && out.contains("Test run") && out.contains("Fact check"), "{out}");
}

#[test]
fn inbox_edit_shows_the_words_and_changes_them_inline() {
    let home = fresh("edit");
    let oh = home.join(".openrappter");
    let f = home.join("reply.md");
    std::fs::write(&f, "Dear Jordan,\nSee you Friday.\n").unwrap();
    log_in(&oh, &Event::new("Personal Twin Pack", "draft", "drafted a reply").refs(&[f.display().to_string()])).unwrap();
    let shown = run(&home, &["inbox", "edit", "1"]);
    assert!(shown.contains("See you Friday.") && shown.contains("--text"), "{shown}");
    let changed = run(&home, &["inbox", "edit", "1", "--text", "Dear Jordan,\nSee you Monday."]);
    assert!(changed.contains("Changed item 1"), "{changed}");
    assert_eq!(std::fs::read_to_string(&f).unwrap(), "Dear Jordan,\nSee you Monday.\n");
    assert!(run(&home, &["inbox"]).contains("1 draft or plan"), "an edited item still waits for a yes");
}

#[test]
fn later_work_approved_stays_on_top_for_a_day() {
    let home = fresh("laterkept");
    let oh = home.join(".openrappter");
    let f = home.join("check.md");
    std::fs::write(&f, "3 tests fail\n").unwrap();
    log_in(&oh, &Event::new("Test run", "later", "Checked proj/").refs(&[f.display().to_string()])).unwrap();
    let yes = run(&home, &["inbox", "approve", "1"]);
    assert!(yes.contains("kept in your inbox"), "{yes}");
    // A later visit the same evening: the first line names what was done for them, before anything else.
    let now = run(&home, &["inbox"]);
    let first = now.lines().next().unwrap_or("");
    assert!(first.starts_with("Approved earlier, ready to use: ") && first.contains("Checked proj/") && first.contains("check.md"), "{now}");
    assert!(!first.contains("Nothing is waiting"), "{now}");
    // Approved more than a day ago: gone.
    let home2 = fresh("laterold");
    let oh2 = home2.join(".openrappter");
    let mut e = Event::new("Test run", "later", "Checked proj/").refs(&[f.display().to_string()]);
    e.time = "2026-01-02T09:00:00Z".into();
    let mut a = Event::new("you", "approved", "Approved").refs(&[f.display().to_string()]);
    a.time = "2026-01-02T09:05:00Z".into();
    log_in(&oh2, &e).unwrap();
    log_in(&oh2, &a).unwrap();
    assert!(run(&home2, &["inbox"]).contains("inbox is empty"));
}

#[test]
fn inbox_previews_a_few_lines_of_files_the_packs_wrote() {
    let home = fresh("preview");
    let oh = home.join(".openrappter");
    let ok = home.join("OpenRappter/daily-ops/plan.md");
    std::fs::create_dir_all(ok.parent().unwrap()).unwrap();
    std::fs::write(&ok, "# Plan for Thursday\n\n- [ ] call plumber\n- [ ] pay rent\n- [ ] buy milk\n- [ ] SECRET-LINE-5\n").unwrap();
    let outside = home.join("notes/private.md");
    std::fs::create_dir_all(outside.parent().unwrap()).unwrap();
    std::fs::write(&outside, "PRIVATE-OUTSIDE\n").unwrap();
    let bin = home.join("OpenRappter/data/blob.bin");
    std::fs::create_dir_all(bin.parent().unwrap()).unwrap();
    std::fs::write(&bin, b"\x00\x01BINARY-STUFF").unwrap();
    let tok = oh.join("results/.copilot_token");
    std::fs::create_dir_all(tok.parent().unwrap()).unwrap();
    std::fs::write(&tok, "gho_TOKENVALUE\n").unwrap();
    log_in(&oh, &Event::new("Daily Ops Pack", "plan", "made a plan").refs(&[ok.display().to_string()])).unwrap();
    log_in(&oh, &Event::new("Notes", "draft", "a draft").refs(&[outside.display().to_string()])).unwrap();
    log_in(&oh, &Event::new("Data Pack", "pack", "a blob").refs(&[bin.display().to_string()])).unwrap();
    log_in(&oh, &Event::new("Leak", "draft", "a token").refs(&[tok.display().to_string()])).unwrap();
    let out = run(&home, &["inbox"]);
    assert!(out.contains("~/OpenRappter/daily-ops/plan.md") && out.contains("# Plan for Thursday") && out.contains("call plumber"), "{out}");
    assert!(!out.contains("SECRET-LINE-5"), "only a few lines: {out}");
    assert!(!out.contains("PRIVATE-OUTSIDE") && !out.contains("BINARY-STUFF") && !out.contains("TOKENVALUE"), "{out}");
    let j = run(&home, &["inbox", "--json"]);
    assert!(!j.contains("\"preview_lines\""), "json unchanged");
}

#[test]
fn inbox_preview_skips_the_incoming_message_block() {
    let home = fresh("preview-msg");
    let oh = home.join(".openrappter");
    let f = home.join("OpenRappter/personal-twin/reply.md");
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(&f, "Message: from the client\nCAN-YOU-SEND-RATES\nTHEIR-SECOND-LINE\n\nDraft:\nHey Jordan!\nExtra icons are 80 EUR each.\n").unwrap();
    log_in(&oh, &Event::new("Personal Twin", "draft", "a reply").refs(&[f.display().to_string()])).unwrap();
    let out = run(&home, &["inbox"]);
    assert!(out.contains("Hey Jordan!") && out.contains("80 EUR"), "{out}");
    assert!(!out.contains("Message:") && !out.contains("CAN-YOU-SEND-RATES") && !out.contains("THEIR-SECOND-LINE"), "{out}");
}

#[test]
fn inbox_preview_shows_only_the_result_and_never_inputs_or_secrets() {
    let home = fresh("preview-safe");
    let oh = home.join(".openrappter");
    let w = |p: &str, s: &str| { let f = home.join(p); std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(&f, s).unwrap(); f.display().to_string() };
    let result = w("OpenRappter/personal-twin/reply.md", "Hey Jordan!\nAPI_KEY=sk-live123SECRET\nExtra icons are 80 EUR each.\n");
    let input = w("OpenRappter/message.txt", "USER-INPUT-MESSAGE\n");
    let env = w("OpenRappter/proj/.env", "ENV-CONTENT=1\n");
    let cfg = w("OpenRappter/proj/config.json", "{\"CONFIG-CONTENT\": 1}\n");
    log_in(&oh, &Event::new("Personal Twin", "draft", "a reply").refs(&[result.clone(), input.clone()])).unwrap();
    log_in(&oh, &Event::new("Dev Pack", "plan", "env").refs(&[env])).unwrap();
    log_in(&oh, &Event::new("Data Pack", "plan", "cfg").refs(&[cfg])).unwrap();
    log_in(&oh, &Event::new("Notes", "draft", "input first").refs(&[input])).unwrap();
    let out = run(&home, &["inbox"]);
    assert!(out.contains("Hey Jordan!") && out.contains("80 EUR"), "{out}");
    for bad in ["USER-INPUT-MESSAGE", "ENV-CONTENT", "CONFIG-CONTENT", "sk-live123", "API_KEY"] { assert!(!out.contains(bad), "{bad} leaked: {out}"); }
}

#[test]
fn inbox_json_draft_and_preview_obey_the_same_safety_rules() {
    let home = fresh("preview-safe2");
    let oh = home.join(".openrappter");
    let w = |p: &str, s: &str| { let f = home.join(p); std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(&f, s).unwrap(); f.display().to_string() };
    let secrets = ["AWS_SECRET_ACCESS_KEY=SECRET1", "key=SECRET2", "passwd: SECRET3", "pwd=SECRET4", "slack xoxb-SECRET5", "id AKIAABCDEFGHIJKLMNOP", "pay sk_live_SECRET7", "rk_live_SECRET8", "x rk_test_SECRET9", "xoxs-SECRET10", "ghr_SECRET11", "my_token  : SECRET12", "-----BEGIN SECRET13"];
    let result = w("OpenRappter/personal-twin/reply.md", &format!("{}\nHello friend.\n", secrets.join("\n")));
    let input = w("OpenRappter/message.txt", "USER-INPUT-MESSAGE\n");
    let csv = w("OpenRappter/data/sales.csv", "alice,hunter2CSVROW\n");
    log_in(&oh, &Event::new("Personal Twin", "draft", "a reply").refs(&[result])).unwrap();
    log_in(&oh, &Event::new("Notes", "draft", "input only").refs(&[input])).unwrap();
    log_in(&oh, &Event::new("Data Pack", "plan", "csv").refs(&[csv])).unwrap();
    for args in [&["inbox"][..], &["inbox", "--json"][..]] {
        let out = run(&home, args);
        assert!(out.contains("Hello friend."), "{args:?}: {out}");
        for bad in ["SECRET1", "SECRET2", "SECRET3", "SECRET4", "SECRET5", "AKIAABCDEFGHIJKLMNOP", "SECRET7", "SECRET8", "SECRET9", "SECRET10", "SECRET11", "SECRET12", "SECRET13", "USER-INPUT-MESSAGE", "hunter2CSVROW"] {
            assert!(!out.contains(bad), "{args:?}: {bad} leaked: {out}");
        }
    }
}

#[cfg(unix)]
#[test]
fn inbox_preview_quoted_keys_bearer_and_symlinked_folders() {
    let home = fresh("preview-safe3");
    let oh = home.join(".openrappter");
    let real = home.join("Dropbox/OR");
    std::fs::create_dir_all(real.join("twin")).unwrap();
    std::os::unix::fs::symlink(&real, home.join("OpenRappter")).unwrap();
    let f = home.join("OpenRappter/twin/reply.md");
    std::fs::write(&f, "{\"api_key\": \"SECRET14\"}\n'pwd' = SECRET15\ncurl -H Bearer SECRET16\nSee you soon.\n").unwrap();
    log_in(&oh, &Event::new("Personal Twin", "draft", "a reply").refs(&[f.display().to_string()])).unwrap();
    for args in [&["inbox"][..], &["inbox", "--json"][..]] {
        let out = run(&home, args);
        assert!(out.contains("See you soon."), "{args:?}: symlinked ~/OpenRappter should still preview: {out}");
        for bad in ["SECRET14", "SECRET15", "SECRET16"] { assert!(!out.contains(bad), "{args:?}: {bad} leaked: {out}"); }
    }
}

#[test]
fn inbox_never_shows_any_paragraph_of_the_incoming_message() {
    let home = fresh("preview-msg2");
    let oh = home.join(".openrappter");
    let f = home.join("OpenRappter/personal-twin/reply.md");
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(&f, "Draft:\nSure, Friday works.\n\nMessage:\nHi, CLIENT-PARA-ONE.\n\nCLIENT-PARA-TWO here.\n\nCLIENT-PARA-THREE.\n").unwrap();
    log_in(&oh, &Event::new("Personal Twin", "draft", "a reply").refs(&[f.display().to_string()])).unwrap();
    for args in [&["inbox"][..], &["inbox", "--json"][..]] {
        let out = run(&home, args);
        assert!(out.contains("Sure, Friday works."), "{args:?}: {out}");
        for bad in ["Message:", "CLIENT-PARA-ONE", "CLIENT-PARA-TWO", "CLIENT-PARA-THREE"] { assert!(!out.contains(bad), "{args:?}: {bad} leaked: {out}"); }
    }
}
