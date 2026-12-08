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
    assert!(fb.preamble().contains("- I like tea.")); assert!(fb.preamble().contains("trust the check"));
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
