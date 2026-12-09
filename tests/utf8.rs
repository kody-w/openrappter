//! Python children run in UTF-8 mode everywhere (Windows defaults to cp1252): `-X utf8` survives `-I`, the env does not.

fn py_ok() -> bool { std::process::Command::new("python3").arg("--version").output().is_ok() }

#[test]
fn every_python_child_goes_through_the_utf8_helper() {
    let mut bad = vec![];
    for e in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap() {
        let p = e.unwrap().path();
        if p.extension().and_then(|x| x.to_str()) != Some("rs") { continue; }
        for (i, l) in std::fs::read_to_string(&p).unwrap().lines().enumerate() {
            let c = l.replace(' ', "");
            for pat in ["Command::new(crate::layers::python())", "Command::new(python())", "Command::new(py)", "Command::new(&py)"] {
                if c.contains(pat) { bad.push(format!("{}:{}", p.display(), i + 1)); }
            }
        }
    }
    assert!(bad.is_empty(), "python run without openrappter::layers::py_cmd: {bad:?}");
    let c = openrappter::layers::py_cmd("python3");
    let args: Vec<String> = c.get_args().map(|a| a.to_string_lossy().to_string()).collect();
    assert_eq!(args, ["-X", "utf8", "-I", "-B"]);   // -B: no bytecode cache left in the person's home (Apple's Python puts one in ~/Library/Caches)
    let env: Vec<(String, String)> = c.get_envs().map(|(k, v)| (k.to_string_lossy().to_string(), v.map(|v| v.to_string_lossy().to_string()).unwrap_or_default())).collect();
    assert!(env.contains(&("PYTHONUTF8".into(), "1".into())) && env.contains(&("PYTHONIOENCODING".into(), "utf-8".into())), "{env:?}");
}

#[test]
fn an_agent_answering_a_check_mark_comes_back_whole() {
    if !py_ok() { return; }
    let d = std::env::temp_dir().join(format!("utf8-agent-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
    let f = d.join("tick_agent.py");
    std::fs::write(&f, "from basic_agent import BasicAgent\nclass TickAgent(BasicAgent):\n    def __init__(self):\n        super().__init__('Tick', {'name': 'Tick'})\n    def perform(self, **_):\n        return '\u{2713} done \u{e9}'\n").unwrap();
    let got = openrappter::jobs::run_agent_file(&f, &serde_json::json!({})).unwrap();
    assert_eq!(got, serde_json::Value::String("\u{2713} done \u{e9}".into()));
}

#[test]
fn a_saved_chat_with_accents_in_its_name_and_words_still_answers() {
    if !py_ok() { return; }
    let h = std::env::temp_dir().join(format!("utf8-still-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let _ = openrappter::still::engine(&h, "");
    let saved = h.join("still/saved");
    let mut v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(saved.join("space_check.brainstem.json")).unwrap()).unwrap();
    std::fs::remove_file(saved.join("space_check.brainstem.json")).unwrap();
    std::fs::remove_file(saved.join("big_files.brainstem.json")).unwrap();
    v["manifest"]["name"] = "Caf\u{e9} \u{c1}nswer \u{2713}".into();
    v["manifest"]["description"] = "caf\u{e9} \u{e1}nswer platz frei disque libre espace \u{2713}".into();
    v["turns"][0]["content"] = "Caf\u{e9} \u{c1}nswer: wie viel Platz ist frei? \u{2713}".into();
    std::fs::write(saved.join("caf\u{e9}_\u{e1}nswer.brainstem.json"), v.to_string()).unwrap();
    let q = openrappter::still::engine(&h, "caf\u{e9} \u{e1}nswer wie viel platz ist frei").expect("an answer");
    assert!(q.contains("Which folder"), "{q}");
}
