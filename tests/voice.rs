use openrappter::voice::*;

#[test]
fn the_voice_is_asked_only_on_this_computer() {
    assert_eq!(settings(""), Settings::default());
    assert_eq!(Settings::default().base, "http://127.0.0.1:3901");
    let s = settings(r#"{"base": "http://localhost:3900/", "voice": "Kody"}"#);
    assert_eq!((s.base.as_str(), s.voice.as_str(), s.model.as_str()), ("http://localhost:3900", "Kody", "voxcpm2"));
    // Anywhere else is refused and the default on this computer is used.
    for far in ["https://api.elevenlabs.io", "http://example.com:3901", "http://127.0.0.1@evil.example", "http://127.0.0.1.evil.example", "ftp://127.0.0.1"] {
        assert_eq!(settings(&format!(r#"{{"base": "{far}"}}"#)).base, "http://127.0.0.1:3901", "{far}");
    }
}

#[test]
fn words_are_spoken_without_their_marks() {
    assert_eq!(speakable("**Done.** I filed `3` things.\n\n- See [the Record](https://x.test/r) for more."), "Done. I filed 3 things. See the Record for more.");
    assert_eq!(speakable("  \n# Title\n"), "Title");
    let body: serde_json::Value = serde_json::from_str(&request(&Settings::default(), "**Hi**")).unwrap();
    assert_eq!(body, serde_json::json!({"model": "voxcpm2", "voice": "default", "input": "Hi", "response_format": "wav"}));
}

#[test]
fn no_sound_gives_the_real_reason() {
    let mut wav = b"RIFF\0\0\0\0WAVEfmt ".to_vec(); wav.extend([0u8; 40]);
    assert!(is_wav(&wav));
    assert!(!is_wav(br#"{"error": "not here"}"#));
    assert_eq!(reason(b""), "The voice on this computer is not running, so I stayed quiet.");
    assert_eq!(reason(br#"{"error": "no voice named Bob"}"#), "The voice on this computer could not say that: no voice named Bob");
    assert_eq!(reason(br#"{"detail": "engine busy"}"#), "The voice on this computer could not say that: engine busy");
}

#[test]
fn the_voice_is_off_until_it_is_switched_on() {
    let d = std::env::temp_dir().join(format!("or-voice-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    assert!(!is_on(&d));
    std::fs::write(settings_file(&d), "{}").unwrap();
    assert!(is_on(&d));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_late_line_says_how_late() {
    assert_eq!(openrappter::voice::late_words(61.4), "The voice took 61 seconds, so the line was out of date and I dropped it.");
    assert!(openrappter::voice::LATE >= openrappter::narrate::GAP);
}

#[test]
fn the_built_in_voice_is_the_default_and_a_server_only_when_named() {
    assert!(!settings("{}").server && !settings("").server, "nothing named: the computer's own voice");
    assert!(settings(r#"{"base": "http://127.0.0.1:3901"}"#).server);
    assert!(!settings(r#"{"voice": "Kody"}"#).server, "a voice name alone does not start a server");
    assert_eq!(say_built_in("  "), Err("There were no words to say.".to_string()));
}

// The Mac app's VoiceDoubleTests, carried over.
#[test]
fn the_twin_says_the_same_words_lower_and_softer() {
    let t = twin_words("Your disk is fine.");
    assert!(t.ends_with("Your disk is fine."));
    assert!(t.contains("[[pbas -"), "lower"); assert!(t.contains("[[volm 0.55]]"), "softer");
}

#[test]
fn doubling_is_on_unless_turned_off() {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let h = std::env::temp_dir().join(format!("voice-double-{n}"));
    assert!(doubled(&h));
    openrappter::settings::set(&h, "voiceDouble", Some(serde_json::json!(false))).unwrap();
    assert!(!doubled(&h));
}
