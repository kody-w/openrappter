//! The built-ins answer through the app with no account and no mind, one yes at a time.
use openrappter::{builtins::answer, mind::controllers_home};
use std::fs;

#[test]
fn built_ins_answer_with_no_account_and_one_yes_at_a_time() {
    let home = std::env::temp_dir().join(format!("or-builtins-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    let oh = home.join(".openrappter");
    std::env::set_var("HOME", &home); std::env::set_var("USERPROFILE", &home); std::env::set_var("OPENRAPPTER_OWN_PORT", "1");
    assert!(controllers_home(&oh));
    let pics = home.join("Pictures").join("Shoot"); fs::create_dir_all(&pics).unwrap();
    for i in 0..30 { fs::write(pics.join(format!("IMG_{i}.jpg")), vec![0u8; 50_000]).unwrap(); }
    let room = answer(&oh, "How much free space do I have?").unwrap();
    assert!(room.contains("gigabytes free"), "{room}");
    assert!(answer(&oh, "yes").is_none() || !oh.join("controllers/tidy/fit.json").exists(), "a yes with nothing offered changes nothing");
    let offer = answer(&oh, "I'm a photographer and my disk fills with huge photo files. Adapt tidy for that.").unwrap();
    assert!(offer.contains("Say yes"), "{offer}");
    let tried = answer(&oh, "yes").unwrap();
    assert!(tried.ends_with("Keep it?"), "{tried}");
    assert!(!oh.join("controllers/tidy/fit.json").exists(), "nothing is kept before the yes");
    let kept = answer(&oh, "yes, keep it").unwrap();
    assert!(kept.starts_with("I kept it") && oh.join("controllers/tidy/fit.json").exists(), "{kept}");
    let undone = answer(&oh, "Undo the change you made to tidy.").unwrap();
    assert!(undone.contains("back the way it came") && !oh.join("controllers/tidy/fit.json").exists(), "{undone}");
    assert!(answer(&oh, "Is this plain: You have 3 gigabytes free.").unwrap() == "That line is plain.");
    for now in ["Tell me if I have enough free space for a 20 GB game", "Remind me how much free space I have", "Tell me once more how much free space I have"] { assert!(answer(&oh, now).unwrap().contains("gigabytes free"), "{now}"); }
    for from_now_on in ["Keep an eye on my disk space.", "watch my disk", "Tell me when there is less than 5 GB disk space left", "Notify me when disk space is low", "Check my disk space every day", "Monitor my disk space"] {
        assert!(answer(&oh, from_now_on).is_none(), "one look is no answer to: {from_now_on}");
    }
    assert!(answer(&oh, "Tell me a joke about cats").is_none(), "anything else goes to the mind");
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn a_kept_fact_is_recalled_with_no_model_and_nothing_else_is_guessed() {
    let d = std::env::temp_dir().join(format!("or-recall-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
    let book = openrappter::factbook::FactBook::new("test", &d);
    assert!(book.add("my favorite color is green"));
    assert_eq!(openrappter::factbook::recall(&book, "What is my favorite color?").as_deref(), Some("Your favorite color is green."));
    assert!(openrappter::factbook::recall(&book, "What is my favorite food?").is_none(), "no kept fact: no guess");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_open_port_that_is_not_a_mind_is_not_a_model() {
    // Tested on the address itself (never by setting a process-wide variable, which raced the other tests).
    use std::io::{Read, Write};
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap(); let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || { for s in l.incoming().flatten().take(1) { let mut s = s; let mut b = [0u8; 256]; let _ = s.read(&mut b); let _ = s.write_all(b"hello"); } });
    assert!(!openrappter::builtins::answers_health(&format!("http://127.0.0.1:{port}")), "something listening that is not a mind must not count as a model");
}

#[test]
fn the_app_does_simple_arithmetic_itself() {
    assert_eq!(openrappter::builtins::arithmetic("what is 17 times 23?").as_deref(), Some("17 times 23 is 391."));
    assert_eq!(openrappter::builtins::arithmetic("12 + 30").as_deref(), Some("12 plus 30 is 42."));
    assert!(openrappter::builtins::arithmetic("what is love").is_none());
}
