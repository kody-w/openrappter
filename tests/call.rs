//! `--call`: one agent's perform() with no model, kept in today's chat with its fingerprint.
use serde_json::json;

#[test]
fn a_call_runs_the_named_agent_and_is_kept_with_its_fingerprint() {
    let home = std::env::temp_dir().join(format!("orp-call-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    let dir = home.join("controllers").join("echo");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("echo_agent.py"), "class EchoAgent:\n    def __init__(self):\n        self.name = 'Echo'\n        self.metadata = {'name': 'Echo', 'description': 'echo', 'parameters': {'type': 'object', 'properties': {}}}\n    def perform(self, **kw):\n        if kw.get('action') == 'boom': raise ValueError('boom')\n        return 'heard ' + kw.get('word', '') + ' as ' + kw.get('user_guid', 'shared')\n").unwrap();
    let ok = openrappter::call::run(&home, &json!({"agent": "Echo", "action": "say", "parameters": {"word": "hi"}, "user_guid": "g1"})).unwrap();
    assert_eq!(ok["response"], "heard hi as g1");
    assert_eq!(ok["sha256"].as_str().unwrap().len(), 64);
    let bad = openrappter::call::run(&home, &json!({"agent": "Echo", "action": "boom"})).unwrap_err();
    assert_eq!(bad["status"], "error");
    assert!(openrappter::call::run(&home, &json!({"agent": "Nobody"})).is_err());
    let (day, _) = openrappter::driver::stamp_for_tests();
    let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(home.join("chats").join(format!("openrappter-{day}.json"))).unwrap()).unwrap();
    let t = doc["turns"].as_array().unwrap();
    assert_eq!(t[0]["content"], "call Echo.say");
    assert!(t[1]["agent_logs"].as_str().unwrap().contains("\"outcome\":\"returned\""));
    assert!(t[3]["agent_logs"].as_str().unwrap().contains("\"outcome\":\"raised\""));
    let _ = std::fs::remove_dir_all(&home);
}
