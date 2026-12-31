//! Time limits stop everything a run started, not only the python it ran (layers, saved-chat engine, agent files).
use serde_json::json;
use std::time::{Duration, Instant};

fn dir(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("or-procs-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d
}

#[cfg(unix)]
fn alive(pid: &str) -> bool { std::process::Command::new("kill").arg("-0").arg(pid).status().map(|s| s.success()).unwrap_or(false) }

#[cfg(unix)]
fn wait_gone(pid: &str) -> bool { (0..250).any(|_| { let gone = !alive(pid); if !gone { std::thread::sleep(Duration::from_millis(40)); } gone }) }

#[cfg(unix)]
fn wait_pid(f: &std::path::Path) -> String {
    for _ in 0..1500 { if let Ok(s) = std::fs::read_to_string(f) { if !s.trim().is_empty() { return s.trim().to_string(); } } std::thread::sleep(Duration::from_millis(20)); }
    panic!("no pid written")
}

#[cfg(unix)]
#[test]
fn a_late_layer_takes_its_children_with_it() {
    use openrappter::layers::{ask, Layer};
    let d = dir("late");
    let run = d.join("run.py");
    std::fs::write(&run, "import subprocess,time\np=subprocess.Popen(['sleep','300'])\nopen('kid.pid','w').write(str(p.pid))\ntime.sleep(300)\n").unwrap();
    let l = Layer { name: "late".into(), dir: d.clone(), run, moments: vec!["tick".into()] };
    // Wait for the child to exist, then hit the limit: a slow start on a busy machine is not the late layer.
    let k = d.join("kid.pid");
    let l2 = l.clone();
    let h = std::thread::spawn(move || ask(&l2, "tick", &json!({}), Duration::from_secs(20)));
    let pid = wait_pid(&k);
    assert!(h.join().unwrap().is_none());
    assert!(wait_gone(&pid), "child {pid} still running");
}

#[cfg(unix)]
#[test]
fn a_layer_that_answers_but_leaves_a_child_holding_the_pipe_still_answers_fast() {
    use openrappter::layers::{ask, Layer};
    let d = dir("leave");
    let run = d.join("run.py");
    std::fs::write(&run, "import subprocess,json\np=subprocess.Popen(['sleep','300'])\nopen('kid.pid','w').write(str(p.pid))\nprint(json.dumps({'say':['hi']}),flush=True)\n").unwrap();
    let l = Layer { name: "leave".into(), dir: d.clone(), run, moments: vec!["tick".into()] };
    let t = Instant::now();
    // Waiting on the held pipe would run to the limit and come back empty; the 300 s child is far past it.
    let limit = Duration::from_secs(60);
    let v = ask(&l, "tick", &json!({}), limit);
    assert!(t.elapsed() < limit, "took {:?}", t.elapsed());
    assert_eq!(v.unwrap()["say"][0], "hi");
    let pid = wait_pid(&d.join("kid.pid"));
    assert!(wait_gone(&pid), "child {pid} still running");
}

#[test]
fn shadow_offline_with_a_hanging_engine_returns_quickly() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    std::env::set_var("OPENRAPPTER_ENGINE_SECS", "2");
    let h = dir("shadow");
    std::fs::create_dir_all(h.join("still")).unwrap();
    std::fs::write(h.join("still/engine.py"), "import time\ntime.sleep(300)\n").unwrap();
    let t = Instant::now();
    let _ = openrappter::shadow::offline(&h, "take a nap", "model words");
    // 2 s limit plus room for a loaded machine, far under the 300 s engine.
    assert!(t.elapsed() < Duration::from_secs(2 + 60), "took {:?}", t.elapsed());
}

#[test]
fn a_hanging_agent_file_is_stopped_with_plain_words() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let d = dir("agent");
    let p = d.join("sleepy_agent.py");
    std::fs::write(&p, "import time\nclass SleepyAgent:\n    metadata={'name':'Sleepy'}\n    def perform(self, **k):\n        time.sleep(300)\n        return 'ok'\n").unwrap();
    let t = Instant::now();
    let r = openrappter::jobs::run_agent_file_within(&p, &json!({}), Duration::from_secs(2));
    // 2 s limit plus room for a loaded machine, far under the 300 s agent file.
    assert!(t.elapsed() < Duration::from_secs(2 + 60), "took {:?}", t.elapsed());
    assert_eq!(r.unwrap_err(), "it took too long");
}
