//! Estate: the creature finds the other Brainstems on this computer and takes them in (use one as its mind, or
//! copy its abilities onto a shelf), never changing them. Every Brainstem here is a fake on a loopback port.
use openrappter::driver::{Brainstems, MindLink};
use openrappter::estate::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn scratch(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("estate-{tag}-{n}"));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn agent(path: &Path, name: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, format!("class {name}:\n    metadata = {{'name': '{name}'}}\n    def perform(self, **k):\n        return '{name}'\n")).unwrap();
}

/// A Brainstem that only answers /health with `body`. Returns its port.
fn fake_brainstem(body: Value) -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || for c in l.incoming().flatten() {
        let mut c = c; let mut got = vec![]; let mut buf = [0u8; 1024];
        // Read the whole request first: replying early and closing resets the connection under the client.
        while !got.windows(4).any(|w| w == b"\r\n\r\n") { match c.read(&mut buf) { Ok(0) | Err(_) => break, Ok(n) => got.extend_from_slice(&buf[..n]) } }
        let b = body.to_string();
        let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", b.len()).as_bytes());
    });
    port
}

fn health(dir: &Path, agents: usize, signed_in: bool) -> Value {
    json!({"status": "ok", "version": "0.6.16", "model": "m", "brainstem_dir": dir.display().to_string(),
           "agents": (0..agents).map(|i| format!("A{i}")).collect::<Vec<_>>(), "copilot": if signed_in { "\u{2713}" } else { "" }})
}

#[test]
fn the_creatures_own_brainstem_is_never_offered_and_each_folder_is_one_brainstem() {
    let home = scratch("own");
    let own = own_folder(&home); std::fs::create_dir_all(&own).unwrap();
    let theirs = scratch("theirs");
    let replies = vec![(18790, health(&own, 3, true)), (7071, health(&theirs, 29, true)), (7072, health(&theirs, 29, true))];
    let stems = stems_from(&replies, &own);
    assert_eq!(stems, vec![Stem { port: 7071, folder: theirs, abilities: 29, signed_in: true }]);
}

#[test]
fn abilities_are_read_from_folders_too_but_never_from_parked_or_private_ones() {
    let b = scratch("lib");
    let agents = b.join("agents");
    agent(&agents.join("battery_agent.py"), "Battery");
    agent(&agents.join("John projects/Orders App/orders_agent.py"), "Orders");
    agent(&agents.join("_disabled/old_agent.py"), "Old");
    agent(&agents.join("experimental/wip_agent.py"), "Wip");
    agent(&agents.join(".hidden/secret_agent.py"), "Secret");
    agent(&agents.join("basic_agent.py"), "BasicAgent");
    agent(&agents.join("context_memory_agent.py"), "ContextMemory");
    agent(&agents.join("agent_organizer_agent.py"), "AgentOrganizer");
    let names: Vec<String> = agent_files(&agents).iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
    assert_eq!(names, vec!["orders_agent.py", "battery_agent.py"]);
}

#[test]
fn an_organized_library_is_where_the_abilities_are_read_from() {
    let b = scratch("env");
    std::fs::create_dir_all(b.join("library")).unwrap();
    std::fs::create_dir_all(b.join(".brainstem_data/active_agents")).unwrap();
    std::fs::write(b.join(".env"), "AGENTS_PATH=./.brainstem_data/active_agents\nAGENT_LIBRARY_PATH=./library\n").unwrap();
    assert_eq!(agents_of(&b), b.join("./library"));
    std::fs::write(b.join(".env"), "AGENTS_PATH=./.brainstem_data/active_agents\n").unwrap();
    assert_eq!(agents_of(&b), b.join("./.brainstem_data/active_agents"));
}

#[test]
fn copying_puts_abilities_on_a_shelf_never_replaces_and_undo_takes_back_only_unchanged_copies() {
    let home = scratch("copy");
    let mine = home.join("kernel/src/rapp_brainstem/agents");
    agent(&mine.join("battery_agent.py"), "MyBattery");
    let theirs = scratch("src").join(".brainstem/src/rapp_brainstem");
    agent(&theirs.join("agents/battery_agent.py"), "Battery");
    agent(&theirs.join("agents/Dev/repo_pulse_agent.py"), "RepoPulse");
    agent(&theirs.join("agents/quote_agent.py"), "Quote");

    let (copied, left) = copy_abilities(&home, &theirs, &mine);
    assert_eq!(copied.len(), 2);
    assert_eq!(left, vec!["battery_agent.py"]);
    let shelf = mine.join("From brainstem");
    assert!(shelf.join("repo_pulse_agent.py").is_file() && shelf.join("quote_agent.py").is_file());
    assert!(std::fs::read_to_string(mine.join("battery_agent.py")).unwrap().contains("MyBattery"), "nothing is replaced");

    std::fs::write(shelf.join("quote_agent.py"), "# changed by the person\n").unwrap();
    // The shelves may have brought one down to the top since: undo still finds it there.
    std::fs::rename(shelf.join("repo_pulse_agent.py"), mine.join("repo_pulse_agent.py")).unwrap();
    assert_eq!(uncopy(&home, &theirs, &mine), 1);
    assert!(!mine.join("repo_pulse_agent.py").exists());
    assert!(shelf.join("quote_agent.py").exists(), "a copy the person changed is kept");
    assert!(theirs.join("agents/Dev/repo_pulse_agent.py").is_file(), "the other Brainstem is never changed");
    std::fs::write(shelf.join("quote_agent.py"), std::fs::read(theirs.join("agents/quote_agent.py")).unwrap()).unwrap();
    assert_eq!(uncopy(&home, &theirs, &mine), 1, "the copy the person changed back is still remembered, and taken back now");
}

#[test]
fn each_brainstem_is_offered_once_with_the_right_first_button() {
    let home = scratch("offer");
    let signed = Stem { port: 7071, folder: scratch("a"), abilities: 29, signed_in: true };
    let not = Stem { port: 7080, folder: scratch("b"), abilities: 4, signed_in: false };
    assert_eq!(offer(&home, &[signed.clone(), not.clone()]), 2);
    assert_eq!(offer(&home, &[signed, not]), 0, "never offered twice");
    let cards: Vec<Value> = std::fs::read_dir(home.join("needs")).unwrap().flatten()
        .map(|e| serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap()).collect();
    let card = |port: u16| cards.iter().find(|c| c["id"].as_str().map(|i| i.starts_with(&format!("estate-{port}-"))).unwrap_or(false)).cloned().unwrap();
    let first = |c: &Value| c["opts"][0]["action"].as_str().unwrap_or_default().to_string();
    assert_eq!(first(&card(7071)), "estate:use:7071");
    assert!(card(7071)["title"].as_str().unwrap().contains("29 abilities"));
    assert_eq!(first(&card(7080)), "estate:copy:7080");
}

#[test]
fn use_it_makes_that_brainstem_the_mind_and_own_goes_back() {
    let home = scratch("use");
    let theirs = scratch("theirs-mind");
    let port = fake_brainstem(health(&theirs, 29, true));
    let own_port = fake_brainstem(health(&own_folder(&home), 3, true));
    let mut minds = Brainstems::new(vec![format!("http://127.0.0.1:{own_port}")]);
    minds.choice = Some(home.clone());
    assert_eq!(minds.find().unwrap().agent_count, 3, "its own mind until the person chooses");

    let said = apply(&home, &format!("estate:use:{port}")).unwrap();
    assert!(said.contains("29 abilities"), "{said}");
    assert_eq!(chosen(&home), Some(format!("http://127.0.0.1:{port}")));
    assert_eq!(minds.find().unwrap().agent_count, 29, "the chosen Brainstem is asked first");

    apply(&home, "estate:own:").unwrap();
    assert_eq!(chosen(&home), None);
    assert_eq!(minds.find().unwrap().agent_count, 3);
}

#[test]
fn a_chosen_brainstem_that_stops_answering_falls_back_to_the_creatures_own() {
    let home = scratch("gone");
    let own_port = fake_brainstem(health(&own_folder(&home), 3, true));
    let dead = { let l = TcpListener::bind("127.0.0.1:0").unwrap(); l.local_addr().unwrap().port() };
    openrappter::settings::set(&home, "mind", Some(json!(format!("http://127.0.0.1:{dead}")))).unwrap();
    let mut minds = Brainstems::new(vec![format!("http://127.0.0.1:{own_port}")]);
    minds.choice = Some(home);
    assert_eq!(minds.find().unwrap().agent_count, 3);
}

#[test]
fn only_a_brainstem_on_this_computer_can_be_chosen() {
    let home = scratch("remote");
    openrappter::settings::set(&home, "mind", Some(json!("http://203.0.113.9:7071"))).unwrap();
    assert_eq!(chosen(&home), None);
}

#[test]
fn asking_for_my_brainstems_names_each_one_and_offers_it_again() {
    let home = scratch("ask");
    let s = Stem { port: 7071, folder: scratch("x"), abilities: 29, signed_in: true };
    assert_eq!(offer(&home, &[s.clone()]), 1);
    let said = answer_for(&home, &[s]);
    assert!(said.contains("29 abilities") && said.contains("port 7071"), "{said}");
    assert!(answer_for(&home, &[]).contains("use my own"));
    for ask in ["find my Brainstems", "Find my brainstems!", "which Brainstems do I have?", "any other Brainstem here?"] { assert!(is_find_ask(ask), "{ask}"); }
    for ask in ["is my brainstem signed in?", "undo copying from my brainstem", "write an agent for my brainstem", "what is a brainstem"] { assert!(!is_find_ask(ask), "{ask}"); }
}

#[test]
fn going_back_to_my_own_mind_moves_the_next_ask_back_at_once() {
    let home = scratch("back");
    let theirs = scratch("theirs-back");
    let port = fake_brainstem(health(&theirs, 29, true));
    let own_port = fake_brainstem(health(&own_folder(&home), 3, true));
    let own = format!("http://127.0.0.1:{own_port}");
    let mut minds = Brainstems::new(vec![own.clone()]);
    minds.choice = Some(home.clone());
    assert_eq!(minds.address_for_ask(), Some(own.clone()));
    apply(&home, &format!("estate:use:{port}")).unwrap();
    assert_eq!(minds.address_for_ask(), Some(format!("http://127.0.0.1:{port}")));
    apply(&home, "estate:own:").unwrap();
    assert_eq!(minds.address_for_ask(), Some(own));
}

#[test]
fn a_program_that_takes_the_chosen_port_never_gets_the_persons_words() {
    let home = scratch("imposter");
    let chosen_folder = scratch("chosen");
    let imposter = fake_brainstem(health(&scratch("someone-else"), 29, true));
    let own_port = fake_brainstem(health(&own_folder(&home), 3, true));
    openrappter::settings::set(&home, "mind", Some(json!(format!("http://127.0.0.1:{imposter}")))).unwrap();
    openrappter::settings::set(&home, "mind_folder", Some(json!(chosen_folder.display().to_string()))).unwrap();
    let mut minds = Brainstems::new(vec![format!("http://127.0.0.1:{own_port}")]);
    minds.choice = Some(home);
    assert_eq!(minds.address_for_ask(), Some(format!("http://127.0.0.1:{own_port}")));
}

#[test]
fn undo_of_a_copy_works_when_that_brainstem_is_not_running() {
    let home = scratch("undo-off");
    let mine = home.join("kernel/src/rapp_brainstem/agents");
    std::fs::create_dir_all(&mine).unwrap();
    let theirs = scratch("off").join(".brainstem/src/rapp_brainstem");
    agent(&theirs.join("agents/quote_agent.py"), "Quote");
    copy_abilities(&home, &theirs, &mine);
    let said = apply(&home, &format!("estate:uncopy:{}", theirs.display())).unwrap();
    assert!(said.contains("Took back 1"), "{said}");
}

#[test]
fn no_second_sign_in_the_sign_in_already_made_is_shared_privately_and_undo_takes_only_it_back() {
    let home = scratch("share");
    let own = own_folder(&home); std::fs::create_dir_all(&own).unwrap();
    let theirs = scratch("signed");
    std::fs::write(theirs.join(".copilot_token"), r#"{"access_token": "made-by-device-login", "refresh_token": "only-theirs"}"#).unwrap();
    let stem = Stem { port: 7071, folder: theirs.clone(), abilities: 29, signed_in: true };

    assert!(!own_signed_in(&home));
    assert_eq!(offer(&home, &[stem.clone()]), 1);
    let card: Value = std::fs::read_dir(home.join("needs")).unwrap().flatten().map(|e| serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap()).next().unwrap();
    assert_eq!(card["opts"][1]["label"], "Use its sign-in");

    share_sign_in(&home, &theirs).unwrap();
    assert!(own_signed_in(&home));
    let mine = std::fs::read_to_string(own.join(".copilot_token")).unwrap();
    assert!(mine.contains("made-by-device-login") && !mine.contains("refresh") && !mine.contains("only-theirs"), "never the renewal: {mine}");
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(own.join(".copilot_token")).unwrap().permissions().mode() & 0o777, 0o600); }
    assert!(share_sign_in(&home, &theirs).is_err(), "never replaces a sign-in that is there");

    // Once signed in, the card no longer offers it.
    let again = answer_for(&home, &[stem]);
    assert!(again.contains("29 abilities"));
    let offered: Vec<Value> = std::fs::read_dir(home.join("needs")).unwrap().flatten().map(|e| serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap()).collect();
    assert!(offered.iter().any(|c| c["opts"].as_array().unwrap().iter().all(|o| o["label"] != "Use its sign-in")));

    assert!(unshare_sign_in(&home));
    assert!(!own_signed_in(&home) && theirs.join(".copilot_token").is_file(), "only the shared copy goes");
}

#[test]
fn a_sign_in_made_since_is_never_taken_away_by_undo() {
    let home = scratch("later");
    let own = own_folder(&home); std::fs::create_dir_all(&own).unwrap();
    let theirs = scratch("signed2");
    std::fs::write(theirs.join(".copilot_token"), r#"{"access_token": "theirs"}"#).unwrap();
    share_sign_in(&home, &theirs).unwrap();
    std::fs::write(own.join(".copilot_token"), r#"{"access_token": "signed in again by the person"}"#).unwrap();
    assert!(!unshare_sign_in(&home));
    assert!(own_signed_in(&home));
}

#[test]
fn a_renewed_sign_in_is_passed_on_and_undo_still_works_after() {
    let home = scratch("renew");
    let own = own_folder(&home); std::fs::create_dir_all(&own).unwrap();
    let theirs = scratch("renewing");
    std::fs::write(theirs.join(".copilot_token"), r#"{"access_token": "first", "refresh_token": "r1"}"#).unwrap();
    share_sign_in(&home, &theirs).unwrap();
    assert!(!resync_sign_in(&home), "nothing new yet");
    // The other Brainstem renews its sign-in (new pair).
    std::fs::write(theirs.join(".copilot_token"), r#"{"access_token": "second", "refresh_token": "r2"}"#).unwrap();
    assert!(resync_sign_in(&home));
    let mine = std::fs::read_to_string(own.join(".copilot_token")).unwrap();
    assert!(mine.contains("second") && !mine.contains("r2"));
    assert!(unshare_sign_in(&home), "undo works after a renewal");
    assert!(!own_signed_in(&home));
    assert!(!std::fs::read_to_string(home.join("settings.json")).unwrap_or_default().contains("second"), "the token is never kept in settings");
}
