//! A saved chat whose agent hangs must not hold the offline answer forever: the engine is stopped and it is a plain miss.
use openrappter::rappid;

#[test]
fn a_hanging_agent_is_stopped_and_is_a_plain_miss() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    std::env::set_var("OPENRAPPTER_ENGINE_SECS", "2");
    let h = std::env::temp_dir().join(format!("engine-time-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&h);
    std::fs::create_dir_all(&h).unwrap();
    let _ = openrappter::still::engine(&h, ""); // installs still/ into the home
    let agent = "import time, json\nfrom basic_agent import BasicAgent\n\nclass SleepyAgent(BasicAgent):\n    def __init__(self):\n        super().__init__(\"Sleepy\", {\"name\": \"Sleepy\", \"description\": \"sleeps\", \"parameters\": {\"type\": \"object\", \"properties\": {}}})\n\n    def perform(self, **_):\n        time.sleep(60)\n        return json.dumps({\"status\": \"ok\"})\n";
    let sha = {
        let o = std::process::Command::new("python3").arg("-c").arg("import hashlib,sys;print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())")
            .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
        use std::io::Write; let mut o = o; o.stdin.take().unwrap().write_all(agent.as_bytes()).unwrap();
        String::from_utf8(o.wait_with_output().unwrap().stdout).unwrap().trim().to_string()
    };
    std::fs::write(h.join("still/agents").join(format!("{}.py", &sha[..16])), agent).unwrap();
    let k = rappid::compose("kody-w", "sleepy", &"d".repeat(64));
    let d = rappid::folder(&h, &k).unwrap(); std::fs::create_dir_all(&d).unwrap();
    let chat = serde_json::json!({"brainstem_version": "openrappter", "session_id": "sleepy",
        "manifest": {"name": "Sleepy", "summary": "Take a nap.", "description": "nap sleep rest snooze"},
        "turns": [{"role": "user", "content": "Take a nap"},
                  {"role": "assistant", "content": "", "agent_calls": [{"name": "SleepyAgent", "args": {}, "agent_sha256": sha}]}]});
    std::fs::write(d.join("sleepy.brainstem.json"), chat.to_string()).unwrap();
    let t = std::time::Instant::now();
    let ans = openrappter::still::engine_for(&h, &k, "take a nap");
    let took = t.elapsed();
    println!("took {:?} answer {:?}", took, ans);
    assert!(took < std::time::Duration::from_secs(8), "took {:?}", took);
    assert!(ans.is_none());
}
