//! The Mac app's NotebookTests.swift, carried over, plus the fact book it reads.
use openrappter::factbook::{self, FactBook};
use openrappter::notebook::{self, Notebook};
use serde_json::Value;

fn temp(tag: &str) -> std::path::PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    std::env::temp_dir().join(format!("nb-{tag}-{n}"))
}

#[test]
fn the_facts_book_shows_on_the_same_page() {
    let dir = temp("a");
    let fb = FactBook::new("m", &dir); fb.add("I like tea.");
    let nb = Notebook::new(notebook::file(&dir), Some(fb.clone()));
    assert_eq!(nb.lines().iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["I like tea."]);
    nb.fix("fact:I like tea.", "I like coffee.").unwrap(); assert_eq!(fb.facts(), ["I like coffee."]);
    nb.add("My dog is Rex.").unwrap(); assert_eq!(fb.facts(), ["I like coffee.", "My dog is Rex."]);
    nb.forget("fact:I like coffee.").unwrap(); assert_eq!(fb.facts(), ["My dog is Rex."]);
}

#[test]
fn it_speaks_to_the_owner() {
    assert_eq!(notebook::to_you("The user's favorite color is orange."), "Your favorite color is orange.");
    assert_eq!(notebook::to_you("The user is a builder."), "You are a builder.");
    for (kept, shown) in [("The person lives in Denver.", "You live in Denver."), ("The person never drinks coffee and likes tea.", "You never drink coffee and like tea."),
        ("The person's name is Sam Lee, and their landlord is Mr. Ortiz.", "Your name is Sam Lee, and your landlord is Mr. Ortiz."), ("The person has two kids and studies law.", "You have two kids and study law."),
        ("The person teaches math and carries keys.", "You teach math and carries keys."), ("The dentist is Dr. Bee.", "The dentist is Dr. Bee.")] { assert_eq!(notebook::to_you(kept), shown); }
}

#[test]
fn read_fix_forget_add_keep_the_brainstem_shape() {
    let dir = temp("b");
    let f = notebook::file(&dir);
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(&f, r#"{"a":{"message":"Favorite color is blue.","date":"2026-11-27","time":"10:00:00","theme":"preference"}}"#).unwrap();
    let nb = Notebook::new(f.clone(), None);
    assert_eq!(nb.lines().iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["Favorite color is blue."]);
    nb.fix("a", "Favorite color is orange.").unwrap();
    assert_eq!(nb.lines()[0].text, "Favorite color is orange."); assert!(nb.lines()[0].fixed);
    let o: Value = serde_json::from_slice(&std::fs::read(&f).unwrap()).unwrap();
    assert_eq!(o["a"]["theme"], "preference", "the rest of the memory is kept as it was");
    assert!(std::path::Path::new(&format!("{}.before-fix", f.display())).exists(), "one undo copy");
    nb.add("Has ADHD and likes short answers.").unwrap();
    assert_eq!(nb.lines().len(), 2);
    nb.forget("a").unwrap(); assert_eq!(nb.lines().iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["Has ADHD and likes short answers."]);
    let id = nb.lines()[0].id.clone();
    nb.fix(&id, "  ").unwrap(); assert!(nb.lines().is_empty(), "emptying a line forgets it");
}

#[test]
fn the_fact_book_adds_forgets_and_tells_the_mind() {
    let dir = temp("c");
    let fb = FactBook::new("127.0.0.1-18790", &dir);
    assert_eq!(fb.preamble(), "");
    assert!(fb.add("My dog is Rex.")); assert!(fb.add("my dog is rex.")); assert!(!fb.add("   "));
    assert_eq!(fb.facts(), ["my dog is rex."], "the same fact is kept once");
    fb.add("I like tea.");
    assert!(fb.preamble().contains("- I like tea.")); assert!(fb.preamble().contains("these win"));
    assert_eq!(fb.forget("DOG"), 1); assert_eq!(fb.facts(), ["I like tea."]);
    assert_eq!(fb.forget(""), 0);
    for i in 0..(factbook::LIMIT + 5) { fb.add(&format!("fact {i}")); }
    assert_eq!(fb.facts().len(), factbook::LIMIT);
    assert_eq!(factbook::mind_name("http://127.0.0.1:18790/"), "127.0.0.1-18790");
    assert_eq!(FactBook::new("127.0.0.1-18790", &dir).path.file_name().unwrap(), "127-0-0-1-18790.txt");
}

#[test]
fn remember_and_forget_in_plain_words() {
    let fb = FactBook::new("m", &temp("d"));
    assert_eq!(factbook::from_words(&fb, "Remember that my sister is Ana.").as_deref(), Some("I'll remember that."));
    assert_eq!(fb.facts(), ["my sister is Ana"]);
    assert_eq!(factbook::from_words(&fb, "forget that sister").as_deref(), Some("Forgotten."));
    assert_eq!(factbook::from_words(&fb, "what's the weather"), None);
}

#[cfg(unix)]
#[test]
fn a_book_that_cannot_be_read_is_never_overwritten() {
    let dir = temp("e"); std::fs::create_dir_all(&dir).unwrap();
    let fb = FactBook::new("m", &dir);
    std::fs::write(&fb.path, [0xff, 0xfe, 0x00, 0xc3]).unwrap();   // not text
    assert!(!fb.add("anything"));
    assert_eq!(std::fs::read(&fb.path).unwrap(), [0xff, 0xfe, 0x00, 0xc3]);
}

#[test]
fn forgotten_is_gone_everywhere_and_can_be_put_back_at_once() {
    let f = notebook::of_home(&temp("d")); let dir = f.parent().unwrap().to_owned();
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(&f, r#"{"a":{"message":"The person lives in Denver.","theme":"fact"},"b":{"message":"The person drinks tea."}}"#).unwrap();
    std::fs::write(dir.join("replaced.json"), r#"{"x":{"message":"the person drinks TEA"},"y":{"message":"The person lives in Boston."}}"#).unwrap();
    let nb = Notebook::new(f.clone(), None);
    // Changed in their own words: the page shows those, and the AI is told whose "you" it is.
    nb.fix("b", "You drink tea.").unwrap();
    assert!(nb.lines().iter().any(|l| l.text == "You drink tea.")); assert!(std::fs::read_to_string(&f).unwrap().contains("Written by the person"));
    nb.fix("b", "The person drinks tea.").unwrap();
    let was = nb.whole("b"); nb.forget("b").unwrap(); nb.forget("nothing").unwrap();
    let all = || std::fs::read_dir(&dir).unwrap().flatten().map(|e| std::fs::read_to_string(e.path()).unwrap().to_lowercase()).collect::<String>();
    assert!(!all().contains("tea") && all().contains("boston") && all().contains("denver"), "{}", all());
    let marks = |n: &str| serde_json::from_str::<Value>(&std::fs::read_to_string(dir.join(n)).unwrap()).unwrap().as_object().unwrap().clone();
    assert_eq!(marks("forgotten.json").len(), 1);
    nb.put_back("b", was).unwrap(); assert!(nb.lines().iter().any(|l| l.text == "You drink tea.")); assert!(marks("forgotten.json").is_empty());
    assert!(nb.put_back("b", Value::Null).is_err());
}

#[test]
fn what_is_forgotten_is_marked_the_same_on_both_sides() {
    let words = "The person's roofers: O\u{2019}Neil roofing, the Garc\u{ed}a sisters, insured bills_paid 2027, \u{dc}bung as es ings red";
    let py = std::process::Command::new(if cfg!(windows) { "python" } else { "python3" }).env("PYTHONDONTWRITEBYTECODE", "1").env("PYTHONIOENCODING", "utf-8").env("W", words)
        .args(["-c", &format!("import sys,os,json; sys.path.insert(0, {:?}); import gate; print(json.dumps(gate.marks(os.environ['W'])))", concat!(env!("CARGO_MANIFEST_DIR"), "/synapse"))]).output().unwrap();
    assert_eq!(serde_json::from_slice::<Vec<String>>(&py.stdout).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&py.stderr))), notebook::marks(words));
}
