//! It knows how far its voice came when the person cut it off.
use openrappter::voice;
use std::time::Duration;

#[test]
fn the_words_heard_until_it_was_cut_off() {
    // In a test it makes no sound: it takes as long as the words would (2.8 in a second).
    let home = std::env::temp_dir().join(format!("voice-cut-{}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    let words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen";
    let t = std::thread::spawn({ let h = home.clone(); move || voice::say_until(&h, words) });
    std::thread::sleep(Duration::from_millis(2000));
    voice::stop();
    let heard = t.join().unwrap().unwrap().expect("it was cut off");
    assert!(words.starts_with(&heard) && (3..=8).contains(&heard.split_whitespace().count()), "{heard}");
    assert_eq!(voice::say_until(&home, "all of it"), Ok(None), "said to its end");
    assert_eq!((voice::heard_of("a b c d", 0.0), voice::heard_of("a b c d", 0.6), voice::heard_of("a b c d", 0.99)), (Some("".into()), Some("a b".into()), None));
    let mut wav = b"RIFF....WAVEfmt ................".to_vec(); wav[28..32].copy_from_slice(&1000u32.to_le_bytes()); wav.resize(44 + 2500, 0);
    assert_eq!(voice::wav_seconds(&wav), Some(2.5));
    let _ = std::fs::remove_dir_all(home);
}
