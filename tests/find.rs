use openrappter::find::*;
use serde_json::json;

fn brainstem() -> Plug { parse_plug(BUILT_IN[4]).unwrap() }

#[test]
fn every_built_in_plug_reads() {
    let names: Vec<String> = BUILT_IN.iter().map(|t| parse_plug(t).unwrap().name).collect();
    assert_eq!(names, ["Claude Code", "Codex CLI", "GitHub Copilot CLI", "Ollama", "RAPP Brainstem"]);
}

#[test]
fn a_plug_must_say_how_to_find_it() {
    assert!(parse_plug(r#"{"name":"X","what":"y"}"#).is_err());
    assert!(parse_plug(r#"{"name":"","what":"y","detect":{"commands":["x"]}}"#).is_err());
    assert!(parse_plug(r#"{"name":"X","what":"y","detect":{"health":{"ports":[1,2,3]}}}"#).is_err());
    assert!(parse_plug("not json").is_err());
    let p = parse_plug(r#"{"name":"X","what":"y","detect":{"commands":["x"]}}"#).unwrap();
    assert!(p.signed_in.is_none());
}

#[test]
fn ports_are_one_or_a_range() {
    let h = brainstem().detect.health.unwrap();
    assert_eq!(h.port_list().len(), 1000);
    assert_eq!(parse_plug(BUILT_IN[3]).unwrap().detect.health.unwrap().port_list(), vec![11434]);
}

#[test]
fn a_user_plug_with_the_same_name_replaces_the_built_in_one() {
    let built: Vec<Plug> = BUILT_IN.iter().map(|t| parse_plug(t).unwrap()).collect();
    let mine = parse_plug(r#"{"name":"ollama","what":"mine","detect":{"commands":["ollama"]}}"#).unwrap();
    let extra = parse_plug(r#"{"name":"LM Studio","what":"models","detect":{"apps":["/Applications/LM Studio.app"]}}"#).unwrap();
    let all = merge(built, vec![mine, extra]);
    assert_eq!(all.len(), 6);
    assert_eq!(all[3].what, "mine");
    assert_eq!(all[5].name, "LM Studio");
}

#[test]
fn user_plug_files_load_and_bad_ones_are_named() {
    let d = std::env::temp_dir().join(format!("find-plugs-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("a.json"), r#"{"name":"A","what":"a","detect":{"processes":["a"]}}"#).unwrap();
    std::fs::write(d.join("b.json"), "{").unwrap();
    std::fs::write(d.join("notes.txt"), "ignored").unwrap();
    let (plugs, skipped) = load(&d);
    assert_eq!(plugs.len(), 6);
    assert_eq!(skipped.len(), 1);
    assert!(skipped[0].contains("b.json"));
    std::fs::remove_dir_all(&d).ok();
}

#[test]
fn ports_from_one_folder_are_one_brainstem() {
    let h = brainstem().detect.health.unwrap();
    let r = |dir: Option<&str>| match dir { Some(d) => json!({"status":"ok","agents":[],"brainstem_dir":d}), None => json!({"status":"ok","agents":[]}) };
    let replies = vec![(7090, r(Some("/a"))), (7071, r(Some("/a"))), (7105, r(Some("/b"))), (7200, r(None)), (7201, r(None)),
        (7130, json!({"status":"ok","home":"x"}))];   // answers, but is not a Brainstem
    let g = group(&h, &replies);
    assert_eq!(g.len(), 4);
    assert_eq!(g[0].ports, vec![7071, 7090]);
    assert_eq!(g[0].folder.as_deref(), Some("/a"));
    assert_eq!(g[1].ports, vec![7105]);
    assert_eq!(g[2].folder, None);
}

#[test]
fn state_words() {
    let p = parse_plug(BUILT_IN[0]).unwrap();
    let cmd = Some("/bin/claude".to_string());
    assert!(judge(&p, &Seen::default()).is_empty());
    let s = |signed_in, process| Seen { command: cmd.clone(), signed_in, process, ..Default::default() };
    assert_eq!(judge(&p, &s(Some(true), false))[0].state, State::Ready);
    let f = &judge(&p, &s(Some(false), false))[0];
    assert_eq!(f.state, State::NotSignedIn);
    assert_eq!(line(f), "Claude Code: installed but not signed in (/bin/claude)");
    let q = parse_plug(BUILT_IN[2]).unwrap();
    assert_eq!(judge(&q, &s(None, true))[0].state, State::Running);
    assert_eq!(judge(&q, &s(None, false))[0].state, State::Installed);
    let o = parse_plug(BUILT_IN[3]).unwrap();
    let f = &judge(&o, &s(None, false))[0];
    assert_eq!(f.state, State::NotRunning);
    assert_eq!(f.why, "installed, not running (/bin/claude)");
}

#[test]
fn each_brainstem_is_its_own_line() {
    let seen = Seen { answering: vec![Group { ports: vec![7071, 7074, 7090], folder: Some("/x".into()) }, Group { ports: vec![7105], folder: None }], ..Default::default() };
    let f = judge(&brainstem(), &seen);
    assert_eq!(f.len(), 2);
    assert_eq!(f[0].why, "answering on ports 7071, 7074 and 7090, from /x");
    assert_eq!(f[1].why, "answering on port 7105");
    assert!(f.iter().all(|x| x.state == State::Ready));
}

#[test]
fn headline_counts() {
    assert_eq!(headline(0), "I didn't find any AIs on this computer.");
    assert_eq!(headline(1), "I found 1 AI on this computer.");
    assert_eq!(headline(9), "I found 9 AIs on this computer.");
}

#[test]
fn which_finds_only_programs() {
    let d = std::env::temp_dir().join(format!("find-which-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("plain"), "x").unwrap();
    assert!(which("plain", &[d.clone()]).is_none() || cfg!(not(unix)));
    assert!(which("sh", &["/bin".into()]).is_some() || cfg!(not(unix)));
    std::fs::remove_dir_all(&d).ok();
}

fn found(name: &str, state: State, ports: Vec<u16>) -> Found { Found { name: name.into(), what: String::new(), state, why: "x".into(), ports, folder: None, started_by: vec![] } }

#[test]
fn the_card_says_each_kind_once_with_no_paths_or_ports() {
    let plugs: Vec<Plug> = BUILT_IN.iter().map(|t| parse_plug(t).unwrap()).collect();
    let mut f = vec![found("Claude Code", State::Ready, vec![]), found("Ollama", State::NotRunning, vec![])];
    for p in [7071, 7105, 7120, 7141, 7195] { f.push(found("RAPP Brainstem", State::Ready, vec![p])); }
    let lines = summary(&f, &plugs);
    assert_eq!(lines, ["Claude Code: ready", "Ollama: installed, not running", "5 Brainstems, all answering"]);
    assert!(lines.iter().all(|l| !l.contains('/') && !l.chars().any(|c| c.is_ascii_digit()) || l.starts_with("5 ")));
    let mixed = vec![found("Codex CLI", State::Ready, vec![]), found("Codex CLI", State::NotSignedIn, vec![]), found("Codex CLI", State::Ready, vec![])];
    assert_eq!(summary(&mixed, &plugs), ["3 Codex CLIs: 2 ready, 1 not signed in"]);
}

#[test]
fn copilot_sign_in_is_read_from_its_settings_file() {
    let p = parse_plug(BUILT_IN[2]).unwrap();
    assert_eq!(p.signed_in.unwrap().has.as_deref(), Some("loggedInUsers"));
    assert!(file_says_signed_in("// managed\n{\n \"loggedInUsers\": [{\"login\": \"a\"}]\n}", "loggedInUsers"));
    assert!(!file_says_signed_in("{\"loggedInUsers\": []}", "loggedInUsers"));
    assert!(!file_says_signed_in("{}", "loggedInUsers"));
    assert!(!file_says_signed_in("not json", "loggedInUsers"));
}

#[test]
fn the_record_groups_each_kind_like_the_card() {
    let plugs: Vec<Plug> = BUILT_IN.iter().map(|t| parse_plug(t).unwrap()).collect();
    let mut f = vec![found("Claude Code", State::Ready, vec![]), found("Codex CLI", State::Ready, vec![]),
        found("GitHub Copilot CLI", State::Ready, vec![]), found("Ollama", State::NotRunning, vec![])];
    for p in [7071, 7105, 7120, 7141, 7195] { f.push(found("RAPP Brainstem", State::Ready, vec![p])); }
    let (text, refs) = record_words(&f, &plugs);
    assert_eq!(text, "Found 9 AIs: Claude Code, Codex CLI, GitHub Copilot CLI, Ollama, 5 Brainstems");
    assert_eq!(refs, ["Claude Code", "Codex CLI", "GitHub Copilot CLI", "Ollama", "RAPP Brainstem"]);
    assert_eq!(record_words(&[], &plugs).0, "Found 0 AIs");
    assert_eq!(record_words(&f[..1], &plugs).0, "Found 1 AI: Claude Code");
}
