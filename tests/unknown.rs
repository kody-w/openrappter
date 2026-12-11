use openrappter::unknown::{check, closest, stray, KNOWN};

fn args(v: &[&str]) -> Vec<String> { std::iter::once("openrappter").chain(v.iter().copied()).map(String::from).collect() }

#[test]
fn every_word_the_code_reads_is_known() {
    fn walk(d: &std::path::Path, out: &mut Vec<String>) {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out); } else if p.extension().is_some_and(|x| x == "rs") && p.file_name().unwrap() != "unknown.rs" {
                let t = std::fs::read_to_string(&p).unwrap();
                for piece in t.split("\"--").skip(1) {
                    let w: String = piece.chars().take_while(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-').collect();
                    if !w.is_empty() && piece[w.len()..].starts_with('"') && w.chars().next().unwrap().is_ascii_lowercase() { out.push(format!("--{w}")); }
                }
            }
        }
    }
    let mut found = Vec::new();
    walk(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut found);
    assert!(found.len() > 40, "the walk found too few words: {}", found.len());
    let missing: Vec<&String> = found.iter().filter(|w| !KNOWN.contains(&w.as_str())).collect();
    assert!(missing.is_empty(), "words the code reads but the list forgot: {missing:?}");
}

#[test]
fn an_unknown_word_does_nothing_and_says_so() {
    let (code, words) = check(&args(&["--helpp"])).unwrap();
    assert_eq!(code, 2);
    assert!(words.starts_with("I don't know \"--helpp\", so I did nothing."), "{words}");
    assert_eq!(check(&args(&["--help"])).unwrap().0, 0);
    assert_eq!(check(&args(&["-h"])).unwrap().0, 0);
}

#[test]
fn known_words_and_plain_starts_carry_on() {
    assert!(check(&args(&[])).is_none());
    assert!(check(&args(&["--find"])).is_none());
    assert!(check(&args(&["--box", "/tmp/x/needs"])).is_none());
    assert!(check(&args(&["--say", "what are my AI tools doing"])).is_none());
    assert!(check(&args(&["--record-lines", "24h"])).is_none());
}

#[test]
fn a_mix_nobody_handles_never_opens_the_creature() {
    assert!(stray(&args(&[])).is_none());
    assert!(stray(&args(&["--box", "/tmp/x/needs"])).is_none());
    assert!(stray(&args(&["--serve", "--box", "/tmp/x/needs"])).is_none());
    assert!(stray(&args(&["--send", "--waiting"])).unwrap().starts_with("I couldn't do anything with \"--send --waiting\", so I did nothing."));
}

#[test]
fn a_typo_gets_the_word_it_most_likely_meant() {
    let (_, words) = check(&args(&["--hepl"])).unwrap();
    assert!(words.starts_with("I don't know \"--hepl\", so I did nothing. Did you mean --help?"), "{words}");
    assert_eq!(closest("--skils"), Some("--skills"));
    assert_eq!(closest("--uninstal"), Some("--uninstall"));
    assert_eq!(closest("--frobnicate"), None, "nothing close: no guess");
    assert_eq!(closest("--sx"), None, "two words equally close: no guess");
}
