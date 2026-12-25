//! Long jobs with a deck of their own (src/play.rs), through the real `/chat` door and Synapse, against the stand-in kernel.
use openrappter::minds::Mind;
use openrappter::one_mind::{self, Door, Setup};
use openrappter::play::{self, Play};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

struct Rig { home: PathBuf, from: PathBuf, door: Arc<Door> }
impl Drop for Rig { fn drop(&mut self) { self.door.stop(); let _ = std::fs::remove_dir_all(self.home.parent().unwrap()); } }
fn door(home: &Path, from: &Path, seats: usize) -> Arc<Door> { door_with(home, from, seats, vec![Mind::own_sign_in()]) }
fn door_with(home: &Path, from: &Path, seats: usize, minds: Vec<Mind>) -> Arc<Door> {
    let d = one_mind::open(&Setup { home: home.into(), brainstem: from.into(), python: if cfg!(windows) { "python" } else { "python3" }.into(), max_wakes: seats, wait_ms: 30_000, minds: Some(minds) }).unwrap();
    play::tend(&d);
    d
}
fn rig(name: &str, seats: usize) -> Rig {
    let base = std::env::temp_dir().join(format!("play-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let (home, from) = (base.join("home"), base.join("global"));
    std::fs::create_dir_all(&home).unwrap();
    openrappter::synapse::copy_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fake_kernel"), &from).unwrap();
    std::fs::write(from.join(".copilot_token"), r#"{"access_token":"tok-1"}"#).unwrap();
    let door = door(&home, &from, seats);
    Rig { home, from, door }
}
fn until(what: &str, f: impl Fn() -> bool) { let t = Instant::now(); while !f() { assert!(t.elapsed() < Duration::from_secs(45), "never: {what}"); std::thread::sleep(Duration::from_millis(50)); } }
fn now(r: &Rig, p: &Play) -> Play { play::get(&r.home, &p.id).unwrap() }
fn over(r: &Rig, p: &Play) -> Play { until(&format!("the end of {}", p.words), || !now(r, p).live()); now(r, p) }
fn agent(name: &str) -> String { format!("class Ability:\n    def __init__(self):\n        self.name = '{name}'\n        self.metadata = {{'name': '{name}', 'description': 'Tells the tides.', 'parameters': {{'type': 'object', 'properties': {{}}}}}}\n    def perform(self, **k): return 'x'\n") }

#[test]
fn a_job_plays_itself_to_the_end_with_the_cards_it_chose() {
    let r = rig("end", 4);
    std::fs::write(r.home.join("mind/agents/tides_agent.py"), agent("Tides")).unwrap();
    std::fs::write(r.home.join("mind/agents/other_agent.py"), agent("Other")).unwrap();
    let p = play::start(&r.home, "count 3 tides", None).unwrap();
    let e = over(&r, &p);
    assert_eq!((e.state.as_str(), e.turns), ("done", 3), "{e:?}");
    assert!(e.line.contains("Tides") && !e.line.contains("Other") && !e.line.contains("long_job"), "only its own hand is loaded, and it cannot start more jobs: {}", e.line);
    assert_eq!(openrappter::transcript::said_before(&openrappter::herd::talks(&r.home, &e.home), &p.id, 99).len(), 6, "the whole talk is kept");
    let forme = openrappter::chat::inbox(&r.home);
    assert_eq!((forme.len(), forme[0]["title"].as_str()), (1, Some("count 3 tides")), "it waits under \"for you\"");
    assert!(forme[0]["draft"].as_str().unwrap().contains("Tides"));
    assert!(!r.home.join("mind/decks").join(&p.id).exists() && !r.home.join("mind/homes").join(&e.home).exists() && r.home.join("mind/let-go").join(&e.home).is_dir(), "its hand goes back; its home is put aside whole");
    assert!(r.home.join("mind/agents/tides_agent.py").is_file());
}

/// A job that says it did something while none of its abilities ran is asked once more, with what really happened.
#[test]
fn a_job_is_held_to_what_really_ran() {
    let r = rig("claim", 3);
    std::fs::write(r.home.join("mind/agents/tides_agent.py"), agent("Tides")).unwrap();
    let e = over(&r, &play::start(&r.home, "claim the tides", None).unwrap());
    assert_eq!((e.state.as_str(), e.turns, e.line.contains("it is so"), e.ran), ("done", 2, true, false), "{e:?}");
    let e = over(&r, &play::start(&r.home, "claim it", None).unwrap());
    assert_eq!((e.state.as_str(), e.turns), ("done", 1), "with no cards in hand there was nothing to run");
}

#[test]
fn jobs_run_side_by_side_and_the_person_never_waits_for_them() {
    let r = rig("many", 3);
    let all: Vec<Play> = (0..5).map(|_| play::start(&r.home, "count 4", None).unwrap()).collect();
    until("all of them at work", || all.iter().all(|p| now(&r, p).turns >= 1));
    assert_eq!(openrappter::herd::raptrs(&r.home).len(), 1, "jobs are not raptrs of the herd");
    let mut worst = Duration::ZERO;
    while all.iter().any(|p| now(&r, p).live()) {
        let t = Instant::now();
        let (code, a) = r.door.say(json!({"user_input": "hello"}));
        assert_eq!((code, a["response"].as_str()), (200, Some("you said hello")));
        worst = worst.max(t.elapsed());
    }
    assert!(worst < Duration::from_secs(3), "the person waited {worst:?}");
    assert!(all.iter().all(|p| now(&r, p).state == "done"));
    let kept = std::fs::read_to_string(r.home.join("mind/synapse/allow.json")).unwrap_or_default();
    assert!(all.iter().all(|p| !kept.contains(&now(&r, p).home)), "a finished job keeps no door open");
    let log = std::fs::read_to_string(r.home.join("mind/synapse/synapse.log")).unwrap_or_default();
    let hosts: std::collections::HashSet<i64> = log.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter(|v| v["event"] == "chat").filter_map(|v| v["pid"].as_i64()).collect();
    assert!(hosts.len() >= 20, "every turn had a host of its own: {}", hosts.len());
}

#[test]
fn a_job_goes_on_where_it_was_after_the_app_was_closed() {
    let mut r = rig("again", 3);
    let p = play::start(&r.home, "count 6", None).unwrap();
    until("two turns", || now(&r, &p).turns >= 2);
    r.door.stop();
    std::thread::sleep(Duration::from_millis(1500));
    let had = now(&r, &p);
    assert!(had.live() && had.turns < 6, "{had:?}");
    r.door = door(&r.home, &r.from, 3);
    let e = over(&r, &p);
    assert_eq!((e.state.as_str(), e.turns, &e.home), ("done", 6, &had.home));
    assert_eq!(openrappter::transcript::said_before(&openrappter::herd::talks(&r.home, &e.home), &p.id, 99).len(), 12, "no turn was lost or played twice");
}

#[test]
fn it_asks_when_only_the_person_can_and_goes_on_with_the_answer() {
    let mut r = rig("asks", 3);
    let p = play::start(&r.home, "ask me", None).unwrap();
    until("its card", || now(&r, &p).state == "asks");
    let card = r.home.join("needs").join(format!("{}-1.json", p.id));
    let c: Value = serde_json::from_slice(&std::fs::read(&card).unwrap()).unwrap();
    assert_eq!(c["title"], "the red key");
    assert!(c["opts"].as_array().unwrap().iter().all(|o| o["rec"].is_null()), "it is never answered for the person");
    assert_eq!(c["opts"][0]["label"], "I did it, go on");
    // The app closes and opens while the card waits: the same card, not a second one.
    r.door.stop();
    std::thread::sleep(Duration::from_millis(1500));
    r.door = door(&r.home, &r.from, 3);
    std::thread::sleep(Duration::from_millis(2500));
    assert_eq!((now(&r, &p).state.as_str(), std::fs::read_dir(r.home.join("needs")).unwrap().count()), ("asks", 1));
    std::fs::write(r.home.join("needs").join(format!("{}-1.answer.json", p.id)), json!({"id": "x", "label": "It is in the blue box", "answered": 1.0}).to_string()).unwrap();
    let e = over(&r, &p);
    assert_eq!((e.state.as_str(), e.line.contains("It is in the blue box")), ("done", true), "{e:?}");
}

#[test]
fn a_job_hears_what_the_person_says_to_it() {
    let r = rig("told", 3);
    let talk = |p: &Play| openrappter::transcript::said_before(&openrappter::herd::talks(&r.home, &p.home), &p.id, 99);
    let p = play::start(&r.home, "count 8", None).unwrap();
    until("its first turn", || now(&r, &p).turns >= 1);
    assert_eq!(play::handle(&r.home, &json!({"t": "tell-job", "key": p.id, "words": " Leave out the third quote. "}))["ok"], true);
    let e = over(&r, &p);
    let heard = talk(&e).iter().filter(|t| t.0 == "user" && t.1.contains("- Leave out the third quote.")).count();
    assert_eq!((e.state.as_str(), heard, &e.told), ("done", 1, &vec!["Leave out the third quote.".to_string()]), "once, and kept");
    assert!(!play::tell(&r.home, "../x", "x") && !play::tell(&r.home, &p.id, " "));
    // A job that waits for the person takes their words for the answer, and its card goes.
    let p = play::start(&r.home, "ask me", None).unwrap();
    until("its card", || now(&r, &p).state == "asks");
    assert!(play::tell(&r.home, &p.id, "It answered: the shed."));
    let e = over(&r, &p);
    assert_eq!((e.state.as_str(), std::fs::read_dir(r.home.join("needs")).unwrap().count()), ("done", 0), "{e:?}");
    assert!(talk(&e).iter().any(|t| t.0 == "user" && t.1.contains("You had asked for: the red key.") && t.1.contains("- It answered: the shed.")));
    assert!(std::fs::read_dir(r.home.join("mind/plays")).unwrap().flatten().all(|f| f.path().extension().is_some_and(|x| x == "json" || x == "md")), "only the job and what came of it stay");
}

#[test]
fn a_finished_job_is_taken_further_with_all_it_knew() {
    let r = rig("further", 3);
    let p = play::start(&r.home, "count 2", None).unwrap();
    let first = over(&r, &p);
    let waits = openrappter::chat::inbox(&r.home);
    assert_eq!((waits.len(), &waits[0]["job"]), (1, &json!(p.id)));
    assert!(play::tell(&r.home, &p.id, "Now do the garden too."));
    assert!(now(&r, &p).live() && openrappter::chat::inbox(&r.home).is_empty(), "what it made waits no more: it is at it again");
    let e = over(&r, &p);
    assert_eq!((e.state.as_str(), &e.home, e.turns, e.from, &e.told), ("done", &first.home, 3, 2, &vec!["Now do the garden too.".to_string()]));
    let talk = openrappter::transcript::said_before(&openrappter::herd::talks(&r.home, &e.home), &p.id, 99);
    assert_eq!(talk.len(), 6, "one talk, going on");
    assert!(talk[4].1.contains("- Now do the garden too.") && openrappter::chat::inbox(&r.home).len() == 1);
    // One that was stopped, too.
    let p = play::start(&r.home, "forever", None).unwrap();
    until("it began", || now(&r, &p).line == "Beginning");
    assert!(play::stop(&r.home, &p.id)); over(&r, &p);
    until("its stop sign went", || !r.home.join(format!("mind/plays/{}.stop", p.id)).exists());
    assert!(play::tell(&r.home, &p.id, "go on after all") && now(&r, &p).live());
}

#[test]
fn a_raptr_takes_a_job_with_what_it_is_and_remembers() {
    let r = rig("rex", 3);
    let rex = one_mind::hatch(&r.home, "\n\nYou are Rex, for business.\n").unwrap();
    let at = r.home.join("mind/homes").join(&rex);
    std::fs::write(at.join("raptr.json"), r#"{"name": "Rex"}"#).unwrap();
    std::fs::write(at.join("memory/notes.txt"), "the client is Ada\n").unwrap();
    std::fs::write(at.join("agents/tides_agent.py"), agent("Tides")).unwrap();
    let p = play::start_as(&r.home, "forever about the tides", None, &rex).unwrap();
    until("its first step", || now(&r, &p).line == "Beginning");
    let own = r.home.join("mind/homes").join(now(&r, &p).home);
    assert_ne!(own, at, "it works beside its raptr, which can be talked to meanwhile");
    assert_eq!(std::fs::read_to_string(own.join("memory/notes.txt")).unwrap(), "the client is Ada\n");
    assert!(std::fs::read_to_string(own.join("soul.md")).unwrap().contains("You are Rex, for business."));
    assert!(r.home.join("mind/decks").join(&p.id).join("tides_agent.py").is_file(), "its raptr's own card is in the hand");
    assert_eq!(play::handle(&r.home, &json!({"t": "jobs"}))["jobs"][0]["by"], "Rex");
    assert!(play::stop(&r.home, &p.id)); over(&r, &p);
    let told = openrappter::transcript::said_before(&openrappter::herd::talks(&r.home, &rex), openrappter::chat::WINDOW, 9);
    assert!(told.len() == 1 && told[0].0 == "assistant" && told[0].1.contains("forever about the tides"), "its raptr knows what came of it: {told:?}");
    assert!(at.is_dir() && at.join("memory/notes.txt").is_file(), "the raptr stays as it was");
}

/// A question gets a yes, not "I did it".
#[test]
fn a_question_of_a_job_is_answered_with_yes() {
    let r = rig("question", 3);
    let p = play::start(&r.home, "may I ask", None).unwrap();
    until("its card", || now(&r, &p).state == "asks");
    let c: Value = serde_json::from_slice(&std::fs::read(r.home.join("needs").join(format!("{}-1.json", p.id))).unwrap()).unwrap();
    assert_eq!((c["title"].as_str(), c["opts"][0]["label"].as_str(), c["opts"][2]["label"].as_str()), (Some("Shall I paint it green?"), Some("Yes, go on"), Some("Stop the job")));
}

/// What a job notes for its own next time is not on the person's card, and it finds it again.
#[test]
fn a_note_for_the_next_time_is_not_for_the_person() {
    let r = rig("next", 3);
    let p = play::start(&r.home, "leave a note for the next time", None).unwrap(); let e = over(&r, &p);
    let card = std::fs::read_to_string(r.home.join("mind/plays").join(format!("{}.md", p.id))).unwrap();
    assert!(e.line.starts_with("3 errands are open.") && card.trim() == "3 errands are open.\n\nStep 1.", "{} {card}", e.line);
    assert_eq!(play::came_of(&r.home, &p.id).unwrap(), "3 errands are open.\n\nStep 1.\n**FOR NEXT TIME:**\nlook at the dentist");
}

/// "Tell me every morning which errands are open": the list is in the memory of the person's own first dino, and its job has it too.
#[test]
fn a_job_of_the_first_dino_knows_what_it_was_told_to_remember() {
    let r = rig("errands", 3);
    let at = r.home.join("mind/homes").join(r.door.me());
    std::fs::create_dir_all(at.join("memory/shared_memories")).unwrap(); std::fs::write(at.join("memory/shared_memories/memory.json"), r#"{"1": {"message": "Errands: book dentist"}}"#).unwrap();
    let p = play::start(&r.home, "forever about the errands", None).unwrap();
    until("its first step", || now(&r, &p).line == "Beginning");
    let own = r.home.join("mind/homes").join(now(&r, &p).home);
    assert!(own != at && std::fs::read_to_string(own.join("memory/shared_memories/memory.json")).unwrap().contains("book dentist"));
    assert!(play::stop(&r.home, &p.id)); over(&r, &p);
}

/// "Tell me when it changes": a job on a clock that found nothing new leaves the person in peace, and knows it the next time.
#[test]
fn a_job_on_a_clock_with_nothing_new_is_quiet() {
    let r = rig("quiet", 2);
    let c = openrappter::clock::plan(&r.home, "watch the gutter price", None, "", &openrappter::clock::When { time: "08:00", days: "every day", date: "" }, &openrappter::clock::now()).unwrap();
    let e = over(&r, &openrappter::clock::run(&r.home, &c.id).unwrap());
    assert!(e.state == "done" && e.quiet && e.line.starts_with("still 40 euros"), "{e:?}");
    assert!(openrappter::chat::inbox(&r.home).is_empty() && !openrappter::clock::shown(&r.home)[0]["quiet"].is_null());
    let next = openrappter::clock::run(&r.home, &c.id).unwrap();
    assert!(next.words.contains("What came of it the last time") && next.words.contains("still 40 euros"), "{}", next.words);
    over(&r, &next);
    // One that the person began now is told, whatever it says.
    let e = over(&r, &play::start(&r.home, "watch the price", None).unwrap());
    assert!(!e.quiet && openrappter::chat::inbox(&r.home).len() == 1, "{e:?}");
}

#[test]
fn a_job_can_be_stopped_in_the_middle_of_a_turn() {
    let r = rig("stop", 3);
    let p = play::start(&r.home, "forever", None).unwrap();
    until("it began", || now(&r, &p).line == "Beginning");
    std::thread::sleep(Duration::from_millis(800));
    let t = Instant::now();
    // As the window does it: it sees the job, and presses Stop.
    let seen = play::handle(&r.home, &json!({"t": "jobs"}));
    let j = &seen["jobs"][0];
    assert!(j["key"] == p.id.as_str() && j["job"] == "forever" && ["typing", "reading", "resting", "looking"].contains(&j["is"].as_str().unwrap()), "{seen}");
    assert_eq!(play::handle(&r.home, &json!({"t": "stop-job", "key": "../x"}))["ok"], false);
    assert_eq!(play::handle(&r.home, &json!({"t": "stop-job", "key": p.id}))["ok"], true);
    assert_eq!(over(&r, &p).state, "stopped");
    assert_eq!(play::handle(&r.home, &json!({"t": "jobs"}))["jobs"].as_array().unwrap().len(), 0);
    assert!(t.elapsed() < Duration::from_secs(8), "the turn under way was called off: {:?}", t.elapsed());
    assert!(openrappter::chat::inbox(&r.home).is_empty() && !play::stop(&r.home, &p.id));
}

#[test]
fn a_named_deck_is_what_lies_in_its_folder_when_the_call_comes_in() {
    let r = rig("deck", 3);
    let d = r.home.join("mind/decks/sea");
    std::fs::create_dir_all(&d).unwrap();
    let loaded = |deck: Value| { let (c, a) = r.door.say(json!({"user_input": "agents", "deck": deck})); (c, a["response"].as_str().unwrap_or("").to_string()) };
    std::fs::write(r.home.join("mind/agents/shared_agent.py"), agent("Shared")).unwrap();
    assert!(loaded(Value::Null).1.contains("Shared"));
    std::fs::write(d.join("tides_agent.py"), agent("Tides")).unwrap();
    let with = loaded(json!("sea")).1;
    assert!(with.contains("Tides") && !with.contains("Shared"), "{with}");
    std::fs::remove_file(d.join("tides_agent.py")).unwrap();
    assert!(!loaded(json!("sea")).1.contains("Tides"));
    for bad in [json!("../agents"), json!("nope"), json!(""), json!(7), json!("/etc")] { assert_eq!(loaded(bad.clone()).0, 404, "{bad}"); }
    std::fs::write(d.join("tides_agent.py"), agent("Tides")).unwrap();
    assert_eq!(play::decks(&r.home)["sea"], ["tides_agent.py"]);
    assert!(play::start(&r.home, "count 1", Some("nope")).is_err() && play::start(&r.home, "  ", None).is_err());
    let e = over(&r, &play::start(&r.home, "count 1", Some("sea")).unwrap());
    assert!(e.line.contains("Tides"), "{e:?}");
    assert!(d.join("tides_agent.py").is_file(), "a named deck stays");
}

#[test]
fn how_a_reply_says_the_job_stands() {
    use play::Word::*;
    for (said, body, word, rest) in [
        ("Did it.\nJOB: CONTINUE", "Did it.", Continue, ""), ("Later.\n**JOB: WAIT 60**", "Later.", Wait, "60"), ("JOB: DONE All sorted.", "", Done, "All sorted."),
        ("x\nJOB: NEEDS your yes", "x", Needs, "your yes"), ("no line at all", "no line at all", None, ""), ("x JOB: maybe", "x JOB: maybe", None, ""), ("a\nJOB: done: 3 files\nmore", "a", Done, "3 files\nmore"),
    ] { assert_eq!(play::how(said), (body.to_string(), word, rest.to_string()), "{said}"); }
    let talk: Vec<std::collections::BTreeMap<String, String>> = (0..60).map(|i| [("role".to_string(), "user".to_string()), ("content".to_string(), i.to_string())].into()).collect();
    let v = play::sent_along(&talk);
    assert_eq!((v.as_array().unwrap().len(), &v[0]["content"], &v[1]["content"], &v[2]["content"], &v[25]["content"]), (26, &json!("0"), &json!("1"), &json!("36"), &json!("59")));
}

/// The small AI on this computer makes up what it cannot do, so a long job waits for a bigger one, and says so.
#[test]
fn a_job_is_never_given_to_the_small_ai_on_this_computer() {
    let mut r = rig("small", 3);
    r.door.stop();
    let here = Mind { name: "this-computer".into(), label: "Here".into(), argv: Some(vec!["/no/such/program".into()]), here: true, ..Mind::own_sign_in() };
    std::fs::remove_file(r.from.join(".copilot_token")).unwrap();
    let _ = std::fs::remove_file(r.home.join("mind/kernel/.copilot_token"));
    r.door = door_with(&r.home, &r.from, 3, vec![Mind::own_sign_in(), here]);
    let p = play::start(&r.home, "count 2", None).unwrap();
    until("it says what it waits for", || now(&r, &p).line.starts_with("Waiting until you sign me in"));
    assert!(now(&r, &p).live() && now(&r, &p).turns == 0);
    assert!(play::stop(&r.home, &p.id));
    assert_eq!(over(&r, &p).state, "stopped");
}

/// Rappter asks Rex: by name, through the real program, and it stays in Rex's own talk. Nobody but Rappter can.
#[test]
fn one_raptr_asks_another_and_it_stays_with_that_one() {
    let r = rig("herd", 3);
    one_mind::serve(&r.door, 0).unwrap();
    let rex = openrappter::herd::hatch(&r.home, "Rex", "business").unwrap()["key"].as_str().unwrap().to_string();
    let file = |g: &str| r.home.join("mind/homes").join(g).join("agents/herd_agent.py");
    assert!(file(r.door.me()).is_file() && !file(&rex).exists(), "only the person's own raptr has it");
    let ask = |name: &str, words: &str| {
        use std::io::Write;
        let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_openrappter")).args(["--herd-ask", name]).env("OPENRAPPTER_HOME", &r.home).env("OPENRAPPTER_NO_SIDE_EFFECTS", "1")
            .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn().unwrap();
        c.stdin.take().unwrap().write_all(words.as_bytes()).unwrap();
        let o = c.wait_with_output().unwrap();
        (o.status.code().unwrap(), String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    assert_eq!(ask("rex", "hello"), (0, "you said (Rappter asks this for the person:) hello".into()));
    let v = openrappter::herd::open(&r.home, &rex);
    assert_eq!((v["turns"].as_array().unwrap().len(), &v["turns"][0]["by"], &v["turns"][0]["content"]), (2, &json!("Rappter"), &json!("hello")), "it stands in Rex's own talk, and says who asked");
    let (code, said) = ask("Nobody", "hello");
    assert!(code == 1 && said.contains("no dino called Nobody") && said.contains("The others are Rex."), "{said}");
    // The ability knows who is there by itself, each time it is loaded.
    let look = "import sys, json, importlib.util as u\nclass B:\n    def __init__(self, name=None, metadata=None): pass\nimport types\nm = types.ModuleType('basic_agent'); m.BasicAgent = B; sys.modules['basic_agent'] = m\ns = u.spec_from_file_location('h', sys.argv[1]); h = u.module_from_spec(s); s.loader.exec_module(h)\nprint(json.dumps(h.HerdAgent().metadata))";
    let o = std::process::Command::new(if cfg!(windows) { "python" } else { "python3" }).args(["-c", look]).arg(file(r.door.me())).output().unwrap();
    let m: Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|e| panic!("{e}: {}", String::from_utf8_lossy(&o.stderr)));
    assert_eq!(m["parameters"]["properties"]["asks"]["items"]["properties"]["dino"]["enum"], json!(["Rex"]));
    assert!(m["description"].as_str().unwrap().contains("Rex: business"), "{m}");
}

/// What it read on the web stands with the result, each page once, and only such a page can be opened from the window.
#[test]
fn a_finished_job_shows_the_pages_it_read() {
    let r = rig("pages", 3);
    let e = over(&r, &play::start(&r.home, "count 3 pages", None).unwrap());
    let urls = |v: &Value| v.as_array().unwrap().iter().map(|p| p["url"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!((e.state.as_str(), urls(&json!(e.pages))), ("done", vec!["https://page.example/1".to_string(), "https://page.example/2".to_string()]));
    assert!(!openrappter::chat::was_shown("https://page.example/1"));
    assert_eq!(urls(&openrappter::chat::inbox(&r.home)[0]["pages"]).len(), 2);
    assert!(openrappter::chat::was_shown("https://page.example/1") && !openrappter::chat::was_shown("https://page.example/3"));
    // What it drew is kept with the job, checked, and stands with the finished work; the code of it is nowhere in the words.
    let item = openrappter::chat::inbox(&r.home).remove(0);
    let sha = item["page"]["sha"].as_str().expect("the page it drew");
    assert!(openrappter::ui_page::framed(&r.home, sha).unwrap().contains("<p>3 pages</p>") && !item["draft"].as_str().unwrap().contains('<'), "{item}");
}
