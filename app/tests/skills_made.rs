//! Code lives in agents/, a SKILL.md in the skills folder: what is made from a skill can never become code, every
//! name makes a working agent, agent files are named the way the Brainstem loads them and never overwritten, and
//! an agent added by the earlier version keeps its one copy.
use openrappter::skills::*;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn temp(tag: &str) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("made-{tag}-{n}"));
    std::fs::create_dir_all(d.join("needs")).unwrap();
    std::fs::write(d.join("nightly.json"), format!("{{\"agents\": {:?}}}", d.join("kernel/src/rapp_brainstem/agents").display().to_string())).unwrap();
    d
}

const WEATHER: &str = "from agents.basic_agent import BasicAgent\n\nclass WeatherAgent(BasicAgent):\n    def __init__(self):\n        self.name = \"Weather\"\n        self.metadata = {\"name\": \"Weather\", \"description\": \"The weather.\", \"parameters\": {\"type\": \"object\", \"properties\": {}}}\n        super().__init__(name=self.name, metadata=self.metadata)\n\n    def perform(self, **kwargs):\n        return \"Sunny.\"\n";

fn print_of(p: &Path) -> String {
    let b = std::fs::read(p).unwrap();
    format!("{:016x}", b.iter().fold(0xcbf29ce484222325u64, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3)))
}

fn run_made(code: &str) -> Option<(bool, String)> {
    let py = openrappter::jobs::python()?;
    let d = temp("run"); let f = d.join("made_agent.py"); std::fs::write(&f, code).unwrap();
    let probe = format!("import importlib.util as u; s=u.spec_from_file_location('m', {:?}); m=u.module_from_spec(s); s.loader.exec_module(m); c=[v for k,v in vars(m).items() if k.endswith('Agent') and k!='BasicAgent'][0](); print(c.name); print(c.perform())", f.display().to_string());
    let out = std::process::Command::new(py).arg("-c").arg(probe).current_dir(&d).output().unwrap();
    Some((out.status.success(), String::from_utf8_lossy(&out.stdout).to_string() + &String::from_utf8_lossy(&out.stderr)))
}

#[test]
fn nothing_in_a_skill_md_can_become_code_and_every_name_makes_a_working_agent() {
    let evil = "x\"\"\";__import__('os').system('echo PWNED');\"\"\"x";
    let cases = [(evil, "Steep."), ("C:\\Users", "Steep \\u0041 \u{2028} \"\"\" ''' done."), ("2fa-helper", "Use the code."), ("\u{8336}", "Tea."), ("", "Plain.")];
    for (slug, body) in cases {
        let (file, code) = instructions_agent(slug, "desc \"\"\" \\ ", body);
        assert!(file.ends_with("_skill_agent.py") && file.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.'), "{file}");
        let Some((ok, said)) = run_made(&code) else { return };
        assert!(ok, "{slug:?} made broken code: {said}");
        assert!(!said.lines().any(|l| l.trim() == "PWNED"), "{slug:?} ran code: {said}");
        assert!(said.contains(body.split(' ').next().unwrap()), "{said}");
    }
    let (a, _) = instructions_agent("make-tea", "", ""); let (b, _) = instructions_agent("make_tea", "", "");
    assert_ne!(a, b, "two skills never share one made file");
}

#[test]
fn an_agent_file_with_any_name_is_loaded_and_never_overwritten() {
    let home = temp("named");
    let agents = openrappter::shelves::agents_dir(&home); std::fs::create_dir_all(&agents).unwrap();
    let src = temp("wsrc").join("weather.py"); std::fs::write(&src, WEATHER).unwrap();
    add(&home, src.to_str().unwrap()).unwrap();
    let placed = agents.join(openrappter::shelves::LEARNED).join("weather_agent.py");
    assert!(placed.is_file(), "named the way the Brainstem loads");
    std::fs::write(&src, "class X:\n    metadata = {}\n    def perform(self, **k):\n        return 'other'\n").unwrap();
    assert!(add(&home, src.to_str().unwrap()).is_err());
    assert!(std::fs::read_to_string(&placed).unwrap().contains("Sunny."), "never replaced");
}

#[test]
fn an_agent_added_by_the_earlier_version_keeps_its_one_copy_on_upgrade() {
    let home = temp("upgrade");
    let agents = openrappter::shelves::agents_dir(&home);
    std::fs::create_dir_all(agents.join(openrappter::shelves::LEARNED)).unwrap();
    let skills = dir(&home); std::fs::create_dir_all(&skills).unwrap();
    // What the earlier version left: the file in skills/, its copy (since brought down to the top), its record.
    std::fs::write(skills.join("weather_agent.py"), WEATHER).unwrap();
    std::fs::write(agents.join("weather_agent.py"), WEATHER).unwrap();
    let pr = print_of(&agents.join("weather_agent.py"));
    std::fs::write(home.join("shelves.json"), format!(r#"{{"_learned": {{"weather_agent.py": {{"src": "{pr}", "copy": "{pr}"}}}}}}"#)).unwrap();
    openrappter::shelves::stock(&home, &agents);
    assert!(agents.join("weather_agent.py").is_file(), "the agent itself stays");
    assert!(!skills.join("weather_agent.py").exists(), "only the second copy goes");
    openrappter::shelves::stock(&home, &agents);
    assert!(agents.join("weather_agent.py").is_file(), "and stays on the next ask");
}

#[test]
fn shelved_agents_are_listed_by_their_own_names() {
    let home = temp("list");
    let agents = openrappter::shelves::agents_dir(&home);
    std::fs::create_dir_all(agents.join("Kept")).unwrap();
    std::fs::write(agents.join("Kept/weather_agent.py"), WEATHER).unwrap();
    if openrappter::jobs::python().is_none() { return; }
    assert!(list(&home).iter().any(|a| a.name == "Weather" && a.path.ends_with("Kept/weather_agent.py")));
}
