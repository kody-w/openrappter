use openrappter::mind::controllers_home;
use std::fs;

#[test]
fn first_start_makes_the_registry_and_never_overwrites() {
    let root = std::env::temp_dir().join(format!("or-ctl-home-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    assert!(controllers_home(&root));
    let reg = root.join("controllers").join("registry.json");
    let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(&reg).unwrap()).unwrap();
    let mut names: Vec<_> = v["controllers"].as_object().unwrap().keys().cloned().collect(); names.sort();
    assert_eq!(names, vec!["ask", "decide", "ergonomics", "find", "kaleidoscope", "lungs", "memory-watch", "record", "relay", "set-one-up", "switch", "teach", "teach-me", "tidy", "usage-left"]);
    assert_eq!(v["controllers"]["lungs"]["alias_of"], "tidy");
    fs::write(&reg, "{\"controllers\": {\"mine\": {}}}").unwrap();
    assert!(controllers_home(&root));
    assert!(fs::read_to_string(&reg).unwrap().contains("mine"));
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn the_shelf_builds_controllers_the_same_way() {
    let home = std::env::temp_dir().join(format!("or-ctl-shelf-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home); fs::create_dir_all(&home).unwrap();
    let test = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/controller_shelf_test.py");
    let out = std::process::Command::new("python3").arg(test).env("HOME", &home).env("USERPROFILE", &home).output().expect("python3");
    let _ = fs::remove_dir_all(&home);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}

#[test]
fn every_openrappter_comes_with_the_kaleidoscope() {
    let home = std::env::temp_dir().join(format!("or-ctl-kal-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    let oh = home.join(".openrappter");
    // a folder the person already has is never touched
    fs::create_dir_all(oh.join("controllers").join("mine")).unwrap();
    fs::write(oh.join("controllers").join("mine").join("note.txt"), "keep").unwrap();
    assert!(controllers_home(&oh));
    assert_eq!(fs::read_to_string(oh.join("controllers/mine/note.txt")).unwrap(), "keep");
    // a second start changes nothing that is there
    fs::write(oh.join("controllers/kaleidoscope/index.html"), "edited").unwrap();
    assert!(controllers_home(&oh));
    assert_eq!(fs::read_to_string(oh.join("controllers/kaleidoscope/index.html")).unwrap(), "edited");
    fs::write(oh.join("controllers/kaleidoscope/index.html"), openrappter::seed::KALEIDOSCOPE.iter().find(|(n, _)| *n == "index.html").unwrap().1).unwrap();
    let test = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/kaleidoscope_test.py");
    let out = std::process::Command::new("python3").arg(test).env("HOME", &home).env("USERPROFILE", &home).output().expect("python3");
    let _ = fs::remove_dir_all(&home);
    assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
}

#[test]
fn every_openrappter_comes_with_the_five_built_ins_and_their_tests_pass() {
    let home = std::env::temp_dir().join(format!("or-ctl-five-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    let oh = home.join(".openrappter");
    assert!(controllers_home(&oh));
    let c = oh.join("controllers");
    assert!(c.join("teach").join("shelf.py").is_file(), "teach carries the app's own shelf");
    let mut failed = vec![];
    for name in ["find", "tidy", "record", "switch", "teach"] {
        let dir = c.join(name);
        let mut tests: Vec<_> = fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("test_") && n.ends_with(".py")).collect();
        tests.sort();
        assert!(!tests.is_empty(), "{name} has tests");
        for t in tests {
            let th = home.join(format!("h-{name}-{t}"));
            let _ = fs::create_dir_all(&th);
            let out = std::process::Command::new("python3").arg(&t).current_dir(&dir)
                .env("HOME", &th).env("USERPROFILE", &th).env("PYTHONDONTWRITEBYTECODE", "1").env_remove("OPENRAPPTER_MIND").output().expect("python3");
            if !out.status.success() { failed.push(format!("{name}/{t}: {}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr))); }
        }
    }
    // the chat route: a mind asked to teach a job goes through teach (plan first, then yes), and undo goes to teach
    let shelf0 = concat!(env!("CARGO_MANIFEST_DIR"), "/agents/controller_shelf_agent.py");
    let route = format!("import importlib.util as u,json,os;s=u.spec_from_file_location('s',r'{shelf0}');m=u.module_from_spec(s);s.loader.exec_module(m);a=m.ControllerShelfAgent()\n\
p=json.loads(a.perform(action='teach',text='every Friday, sum my receipts'));assert p['state']=='plan',p\n\
y=json.loads(a.perform(action='teach',text='every Friday, sum my receipts',yes='yes'));assert y['ok'] and y['badge'].startswith('Checked by running it'),y\n\
w=json.loads(a.perform(action='adapt',name='tidy',text='I am a photographer'));assert w['state']=='tests_for_yes',w\n\
k=json.loads(a.perform(action='keep',name='tidy'));assert not k['ok'],k\n\
z=json.loads(a.perform(action='undo',name='tidy'));assert z['ok'],z\n\
d=json.dumps(a.metadata);assert 'teach' in d and 'builders only' in d\nprint('route ok')");
    let rh = home.join("route-home"); let _ = fs::create_dir_all(&rh);
    assert!(controllers_home(&rh.join(".openrappter")));
    let out = std::process::Command::new("python3").arg("-c").arg(route).env("HOME", &rh).env("USERPROFILE", &rh).env("PYTHONDONTWRITEBYTECODE", "1").env_remove("OPENRAPPTER_MIND").env("OPENRAPPTER_OWN_PORT", "1").output().expect("python3");
    assert!(out.status.success(), "route: {}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    // the shelf sees all five in the standard shape
    let shelf = concat!(env!("CARGO_MANIFEST_DIR"), "/agents/controller_shelf_agent.py");
    let code = format!("import importlib.util as u,json;s=u.spec_from_file_location('s',r'{shelf}');m=u.module_from_spec(s);s.loader.exec_module(m);r=json.loads(m.ControllerShelfAgent().perform(action='shape_check'));print(r);assert r['same_shape']");
    let out = std::process::Command::new("python3").arg("-c").arg(code).env("HOME", &home).env("USERPROFILE", &home).output().expect("python3");
    let _ = fs::remove_dir_all(&home);
    assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}

#[test]
fn every_file_of_the_five_is_carried_by_the_app() {
    // A file added to a controller but not to the app's seed list never reaches a new install (it happened: budget.py).
    let skip = ["offers.json", "state.json", "choice.json", "usage_left.json", "fit.json", "craft.jsonl", "guard.json", "notebook.json"];
    for (name, _, files) in openrappter::seed::BUILT_INS {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("controllers").join(name);
        let mut on_disk = vec![];
        let mut stack = vec![dir.clone()];
        while let Some(d) = stack.pop() {
            for e in fs::read_dir(&d).unwrap().flatten() {
                let p = e.path(); let n = e.file_name().to_string_lossy().to_string();
                if p.is_dir() { if n != "__pycache__" { stack.push(p); } continue; }
                if n.ends_with(".pyc") || n.ends_with(".log") || skip.contains(&n.as_str()) { continue; }
                on_disk.push(p.strip_prefix(&dir).unwrap().to_string_lossy().replace('\\', "/"));
            }
        }
        for f in on_disk { assert!(files.iter().any(|(r, _)| *r == f), "{name}/{f} is not carried by the app (add it to src/seed.rs)"); }
    }
}
