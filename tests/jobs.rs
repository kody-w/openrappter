//! Errands and the night shift: job states, cards, Undo, Keep and the borrowed-mind slot.
use openrappter::creature::*;
use openrappter::driver::MindLink;
use openrappter::jobs::*;
use openrappter::nightly;
use serde_json::json;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn temp(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("jobs-{tag}-{n}"));
    std::fs::create_dir_all(d.join("needs")).unwrap();
    d
}

/// A pretend mind that "makes" a file and says where it saved it.
struct Maker(PathBuf);
impl MindLink for Maker {
    fn find(&self) -> Result<MindHealth, CreatureFailure> { Ok(MindHealth::new("ok", "1", "pretend", 1)) }
    fn chat(&self, _: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> {
        std::fs::write(&self.0, "summary").unwrap();
        Ok(MindReply { text: format!("Saved: {}\nI made the summary.", self.0.display()), senses: BTreeMap::new(), session_id: Some("s".into()), raw: String::new(), agent_logs: String::new() })
    }
}
struct Gone(CreatureFailure);
impl MindLink for Gone {
    fn find(&self) -> Result<MindHealth, CreatureFailure> { Err(self.0.clone()) }
    fn chat(&self, _: &str, _: Option<&str>, _: &[BTreeMap<String, String>]) -> Result<MindReply, CreatureFailure> { Err(self.0.clone()) }
}

fn card_at(home: &Path, id: &str) -> serde_json::Value { serde_json::from_slice(&std::fs::read(home.join("needs").join(format!("job-{id}.json"))).unwrap()).unwrap() }

#[test]
fn an_errand_goes_queued_working_done_and_leaves_a_proud_card() {
    let home = temp("done"); let out = home.join("made.md");
    let boxed = JobBox::new(&home);
    let job = boxed.add("make a summary", None);
    assert_eq!(boxed.get(&job.id).unwrap().state, JobState::Queued);
    assert_eq!(boxed.next_queued().unwrap().id, job.id);
    let done = run(&boxed, &home.join("needs"), &Maker(out.clone()), job);
    assert_eq!(done.state, JobState::Done);
    assert_eq!(done.outputs, vec![out.display().to_string()]);
    assert_eq!(done.line, "I made the summary.");
    let card = card_at(&home, &done.id);
    let labels: Vec<&str> = card["opts"].as_array().unwrap().iter().map(|o| o["label"].as_str().unwrap()).collect();
    assert_eq!(labels, vec!["Open", "Undo", "Thanks"]);
    assert!(card["steer"].as_str().unwrap().starts_with("jobs:steer:"), "the card takes a steer line");
    assert_eq!(mood(&home).unwrap().0, Mood::Proud, "proud while the card waits");
    assert!(boxed.next_queued().is_none());
}

#[test]
fn undo_puts_what_a_job_made_aside_and_deletes_nothing() {
    let home = temp("undo"); let out = home.join("made.md");
    let boxed = JobBox::new(&home);
    let done = run(&boxed, &home.join("needs"), &Maker(out.clone()), boxed.add("x", None));
    let line = apply(&home, &format!("jobs:undo:{}", done.id), "Undo").unwrap();
    assert!(line.contains("1 file"), "{line}");
    assert!(!out.exists());
    assert_eq!(std::fs::read_to_string(home.join("jobs/undone").join(&done.id).join("made.md")).unwrap(), "summary");
    assert!(apply(&home, &format!("jobs:undo:{}", done.id), "Undo").unwrap().contains("already"));
}

#[test]
fn a_failed_job_needs_you_with_one_plain_line_and_try_again_requeues_it() {
    let home = temp("fail"); let boxed = JobBox::new(&home);
    let job = run(&boxed, &home.join("needs"), &Gone(CreatureFailure::ToolsMissing), boxed.add("x", None));
    assert_eq!(job.state, JobState::Failed);
    let card = card_at(&home, &job.id);
    assert_eq!(card["opts"][0]["label"], "Try again");
    assert!(!card["title"].as_str().unwrap().is_empty());
    apply(&home, &format!("jobs:retry:{}", job.id), "Try again");
    assert_eq!(boxed.get(&job.id).unwrap().state, JobState::Queued);
}

#[test]
fn with_no_mind_a_job_waits_as_a_file_instead_of_failing() {
    let home = temp("wait"); let boxed = JobBox::new(&home);
    let job = run(&boxed, &home.join("needs"), &Gone(CreatureFailure::Unavailable), boxed.add("x", None));
    assert_eq!(job.state, JobState::Queued);
    assert!(!home.join("needs").join(format!("job-{}.json", job.id)).exists(), "no card for a waiting job");
    assert!(boxed.next_queued().is_none(), "the Brainstem mind does not spin on it");
    assert_eq!(boxed.waiting().unwrap().id, job.id, "any mind can take it");
}

#[test]
fn a_steer_line_queues_a_follow_up_in_the_same_talk() {
    let home = temp("steer"); let boxed = JobBox::new(&home);
    let done = run(&boxed, &home.join("needs"), &Maker(home.join("a.md")), boxed.add("summarise x", None));
    apply(&home, &format!("jobs:steer:{}", done.id), "make it shorter");
    let next = boxed.next_queued().unwrap();
    assert!(next.words.contains("make it shorter") && next.words.contains("summarise x"));
    assert_eq!(next.session.as_deref(), Some("s"));
}

#[test]
fn outputs_and_result_lines_come_from_the_reply() {
    assert_eq!(result_line("**Done:** I saved it.\n"), "Done: I saved it.");
    assert_eq!(result_line(""), "Done.");
    assert!(outputs_in("Saved: /no/such/file.md", 0.0).is_empty());
}

#[test]
fn the_night_window_is_once_a_night_between_one_and_five() {
    assert!(nightly::due(true, &None, "2026-12-05", 2));
    assert!(!nightly::due(false, &None, "2026-12-05", 2), "off until turned on");
    assert!(!nightly::due(true, &None, "2026-12-05", 14));
    assert!(!nightly::due(true, &Some("2026-12-05".into()), "2026-12-05", 3), "once a night");
}

#[test]
fn the_creature_shows_its_mood_when_not_talking() {
    let mut c = CreatureStateMachine::new();
    c.send(CreatureEvent::Mood(Some((Mood::Busy, "Busy on its own: x".into()))));
    assert_eq!(c.presentation.mood.as_ref().unwrap().0, Mood::Busy);
    assert_eq!(c.presentation.line, "Busy on its own: x");
    c.send(CreatureEvent::Mood(None));
    assert!(c.presentation.mood.is_none());
}

// ---- With Python on this computer: the agent files themselves, run alone ----

fn hashes(dir: &Path) -> Vec<String> {
    let mut v = vec![];
    fn walk(d: &Path, base: &Path, v: &mut Vec<String>) {
        for e in std::fs::read_dir(d).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() { v.push(format!("dir {}", p.strip_prefix(base).unwrap().display())); walk(&p, base, v); }
            else { v.push(format!("{} {:?}", p.strip_prefix(base).unwrap().display(), std::fs::read(&p).unwrap())); }
        }
    }
    walk(dir, dir, &mut v); v.sort(); v
}

#[test]
fn tidy_writes_a_receipt_and_undo_puts_back_every_byte() {
    if python().is_none() { let _ = std::io::Write::write_all(&mut std::io::stderr(), b"NOT TRIED: no Python\n"); return; }
    let home = temp("tidy"); let folder = home.join("Downloads"); std::fs::create_dir_all(folder.join("kept dir")).unwrap();
    for (n, b) in [("a.pdf", "1"), ("b.png", "22"), ("c.zip", "333"), ("d.unknown", "4"), ("kept dir/in.txt", "5"), (".hidden", "6"), ("e.crdownload", "7")] { std::fs::write(folder.join(n), b).unwrap(); }
    let before = hashes(&folder);
    let r = run_agent(&home, "tidy_agent.py", &json!({"action": "tidy", "folder": folder, "receipts": home.join("receipts"), "min_age_minutes": 0})).unwrap();
    assert_eq!(r["filed"], 4, "{r}");
    let receipt: serde_json::Value = serde_json::from_slice(&std::fs::read(r["receipt"].as_str().unwrap()).unwrap()).unwrap();
    assert_eq!(receipt["moves"].as_array().unwrap().len(), 4, "one line per move");
    assert!(folder.join(".hidden").exists() && folder.join("e.crdownload").exists() && folder.join("kept dir/in.txt").exists());
    assert_ne!(hashes(&folder), before);
    let u = run_agent(&home, "tidy_agent.py", &json!({"action": "undo", "receipt": r["receipt"]})).unwrap();
    assert_eq!(u["put_back"], 4);
    assert_eq!(hashes(&folder), before, "byte for byte");
}

#[test]
fn undo_never_overwrites_a_file_that_came_back_in_the_meantime() {
    if python().is_none() { return; }
    let home = temp("tidy2"); let folder = home.join("F"); std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("a.pdf"), "old").unwrap();
    let r = run_agent(&home, "tidy_agent.py", &json!({"action": "tidy", "folder": folder, "receipts": home.join("r"), "min_age_minutes": 0})).unwrap();
    std::fs::write(folder.join("a.pdf"), "new").unwrap();
    let u = run_agent(&home, "tidy_agent.py", &json!({"action": "undo", "receipt": r["receipt"]})).unwrap();
    assert_eq!(u["put_back"], 0);
    assert_eq!(std::fs::read_to_string(folder.join("a.pdf")).unwrap(), "new");
}

#[test]
fn a_borrowed_mind_runs_an_agent_through_the_slot_and_finishes_the_job() {
    if python().is_none() { return; }
    let home = temp("slot"); let boxed = JobBox::new(&home); let out = home.join("out.md");
    let job = boxed.add("write hello into a file", None);
    let next = next_for_mind(&home).unwrap();
    assert_eq!(next["id"], job.id.as_str());
    assert!(next["agents"].as_array().unwrap().iter().any(|a| a["name"] == "Files"));
    let no_draft = |_: &Path, _: &Job, _: &str| -> Result<String, String> { Err("no".into()) };
    let call = json!({"tool_calls": [{"function": {"name": "Files", "arguments": {"action": "write", "path": out, "content": "hello"}}}]});
    let r = answer_from_mind(&home, &job.id, &call.to_string(), &no_draft).unwrap();
    assert!(r["answers"][0]["answered"].as_str().unwrap().starts_with("Saved:"));
    let r = answer_from_mind(&home, &job.id, "I wrote hello into a file.", &no_draft).unwrap();
    assert_eq!(r["state"], "done");
    assert_eq!(r["outputs"][0], out.display().to_string());
    assert_eq!(std::fs::read_to_string(&out).unwrap(), "hello");
    assert!(answer_from_mind(&home, &job.id, "again", &no_draft).is_err(), "a finished job stays finished");
}

