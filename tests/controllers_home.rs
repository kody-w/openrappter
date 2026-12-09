use openrappter::mind::controllers_home;
use std::fs;

#[test]
fn first_start_makes_the_registry_and_never_overwrites() {
    let root = std::env::temp_dir().join(format!("or-ctl-home-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    assert!(controllers_home(&root));
    let reg = root.join("controllers").join("registry.json");
    let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(&reg).unwrap()).unwrap();
    assert_eq!(v["controllers"].as_object().unwrap().keys().collect::<Vec<_>>(), vec!["kaleidoscope"]);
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
