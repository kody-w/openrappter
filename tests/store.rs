use openrappter::store;
use std::fs;

#[test]
fn plays_and_stops_a_store_app() {
    let t = std::env::temp_dir().join(format!("store-{}", std::process::id()));
    let app = t.join("csv_surgeon"); let agents = t.join("k/src/rapp_brainstem/agents");
    fs::create_dir_all(&app).unwrap(); fs::create_dir_all(&agents).unwrap();
    fs::write(app.join("agent.py"), "class CsvSurgeonAgent: pass\n").unwrap();
    let to = store::play(&t.join("k"), &app).unwrap();
    assert_eq!(to, agents.join("csv_surgeon_agent.py"));
    assert_eq!(fs::read_to_string(&to).unwrap(), "class CsvSurgeonAgent: pass\n");
    assert!(store::stop(&t.join("k"), &app)); assert!(!to.exists());
    assert!(store::play(&t.join("k"), &t.join("none")).is_err());
    let _ = fs::remove_dir_all(&t);
}
