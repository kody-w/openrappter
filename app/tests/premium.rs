// These tests build packs with `zip`.
#![cfg(not(windows))]
//! Public packs, against a local fake GitHub: no network in any of these.
use openrappter::premium::*;
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("premium-{name}-{}-{}", std::process::id(), openrappter::jobs::now() as u64));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A pack folder with `keeper/__init__.py` and `keeper/__main__.py`, its zip, and its manifest.
fn make_pack(at: &Path, version: &str, body: &str) -> (Vec<u8>, Vec<u8>) {
    let src = at.join(format!("src-{version}"));
    std::fs::create_dir_all(src.join("keeper")).unwrap();
    std::fs::write(src.join("keeper/__init__.py"), "").unwrap();
    std::fs::write(src.join("keeper/__main__.py"), body).unwrap();
    let zip = at.join(format!("{version}.zip"));
    let ok = std::process::Command::new("zip").arg("-q").arg("-r").arg(&zip).arg("keeper").current_dir(&src).status().unwrap();
    assert!(ok.success(), "zip is needed for these tests");
    let z = std::fs::read(&zip).unwrap();
    let m = serde_json::json!({"schema": "openrappter-paid/1", "version": version, "entry": ["python3", "-m", "keeper", "collect"],
        "zip_sha256": sha256_hex(&z),
        "files": [{"path": "keeper/__init__.py", "sha256": sha256_hex(b"")}, {"path": "keeper/__main__.py", "sha256": sha256_hex(body.as_bytes())}]});
    (z, serde_json::to_vec(&m).unwrap())
}

#[derive(Default)]
struct FakeNet { routes: RefCell<HashMap<String, Vec<(u16, Vec<u8>)>>>, seen: RefCell<Vec<(String, Option<String>)>> }
impl FakeNet {
    fn on(&self, url: &str, code: u16, body: &[u8]) { self.routes.borrow_mut().entry(url.into()).or_default().push((code, body.to_vec())); }
    fn take(&self, url: &str) -> Result<(u16, Vec<u8>), String> {
        let mut r = self.routes.borrow_mut();
        let q = r.get_mut(url).ok_or(format!("unexpected {url}"))?;
        Ok(if q.len() > 1 { q.remove(0) } else { q[0].clone() })
    }
}
impl Net for FakeNet {
    fn get(&self, url: &str, _accept: &str, token: Option<&str>) -> Result<(u16, Vec<u8>), String> { self.seen.borrow_mut().push((url.into(), token.map(str::to_string))); self.take(url) }
    fn post_form(&self, url: &str, _form: &[(&str, &str)]) -> Result<(u16, Vec<u8>), String> { self.seen.borrow_mut().push((url.into(), None)); self.take(url) }
}

#[test]
fn sha256_matches_known_values() {
    assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    let long = vec![b'a'; 1000];
    assert_eq!(sha256_hex(&long), "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
}

#[test]
fn manifest_parses_and_refuses_anything_odd() {
    let good = br#"{"schema":"openrappter-paid/1","version":"0.1.0","entry":["python3","-m","keeper","collect"],"files":[{"path":"keeper/a.py","sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}]}"#;
    let m = parse_manifest(good).unwrap();
    assert_eq!(m.version, "0.1.0");
    assert_eq!(m.files.len(), 1);
    let h = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    for (why, bad) in [
        ("climbs out", format!(r#"{{"version":"1","entry":["python3"],"files":[{{"path":"../x","sha256":"{h}"}}]}}"#)),
        ("absolute", format!(r#"{{"version":"1","entry":["python3"],"files":[{{"path":"/etc/x","sha256":"{h}"}}]}}"#)),
        ("twice", format!(r#"{{"version":"1","entry":["python3"],"files":[{{"path":"a","sha256":"{h}"}},{{"path":"a","sha256":"{h}"}}]}}"#)),
        ("short hash", r#"{"version":"1","entry":["python3"],"files":[{"path":"a","sha256":"abc"}]}"#.to_string()),
        ("other program", format!(r#"{{"version":"1","entry":["sh","-c","x"],"files":[{{"path":"a","sha256":"{h}"}}]}}"#)),
        ("odd version", format!(r#"{{"version":"../1","entry":["python3"],"files":[{{"path":"a","sha256":"{h}"}}]}}"#)),
        ("no files", r#"{"version":"1","entry":["python3"],"files":[]}"#.to_string()),
        ("other schema", format!(r#"{{"schema":"x/9","version":"1","entry":["python3"],"files":[{{"path":"a","sha256":"{h}"}}]}}"#)),
        ("not json", "nope".to_string()),
    ] { assert!(parse_manifest(bad.as_bytes()).is_err(), "should refuse: {why}"); }
}

#[test]
fn one_changed_byte_refuses_the_whole_pack() {
    let d = tmp("verify");
    let (_, m) = make_pack(&d, "1.0.0", "print('hi')\n");
    let m = parse_manifest(&m).unwrap();
    let dir = d.join("src-1.0.0");
    assert!(verify_dir(&dir, &m).is_ok());
    std::fs::write(dir.join("keeper/__main__.py"), "print('hI')\n").unwrap();
    assert!(verify_dir(&dir, &m).unwrap_err().contains("fingerprint"));
    std::fs::write(dir.join("keeper/__main__.py"), "print('hi')\n").unwrap();
    std::fs::write(dir.join("keeper/extra.py"), "").unwrap();
    assert!(verify_dir(&dir, &m).unwrap_err().contains("doesn't list"));
    std::fs::remove_file(dir.join("keeper/extra.py")).unwrap();
    std::fs::remove_file(dir.join("keeper/__init__.py")).unwrap();
    assert!(verify_dir(&dir, &m).unwrap_err().contains("missing"));
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn install_is_all_or_nothing_and_undo_is_one_step() {
    let d = tmp("install");
    let home = PaidHome::new(&d.join("paid"));
    let (z1, m1) = make_pack(&d, "1.0.0", "one\n");
    assert_eq!(install_pack(&home, &z1, &m1).unwrap(), "1.0.0");
    assert_eq!(home.current().as_deref(), Some("1.0.0"));
    assert!(home.current_dir().unwrap().join("keeper/__main__.py").is_file());

    // A zip with one byte changed is refused, and what was in place stays in place.
    let (z2, m2) = make_pack(&d, "2.0.0", "two\n");
    let mut bad = z2.clone(); let n = bad.len() / 2; bad[n] ^= 1;
    assert!(install_pack(&home, &bad, &m2).is_err());
    assert_eq!(home.current().as_deref(), Some("1.0.0"));
    assert!(!home.root.join("2.0.0").exists());
    // The same with the zip's own fingerprint left out: the per-file check still refuses a changed file.
    let mut lax: serde_json::Value = serde_json::from_slice(&m2).unwrap();
    lax.as_object_mut().unwrap().remove("zip_sha256");
    lax["files"][1]["sha256"] = serde_json::json!(sha256_hex(b"not two\n"));
    assert!(install_pack(&home, &z2, &serde_json::to_vec(&lax).unwrap()).unwrap_err().contains("fingerprint"));
    assert_eq!(home.current().as_deref(), Some("1.0.0"));
    let left: Vec<_> = std::fs::read_dir(&home.root).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.starts_with("staging")).collect();
    assert!(left.is_empty(), "staging left behind: {left:?}");

    // A good new pack switches; the old one is kept for Undo; a third one prunes the first.
    assert_eq!(install_pack(&home, &z2, &m2).unwrap(), "2.0.0");
    assert_eq!((home.current().as_deref(), home.previous().as_deref()), (Some("2.0.0"), Some("1.0.0")));
    assert_eq!(home.undo().unwrap(), "1.0.0");
    assert_eq!((home.current().as_deref(), home.previous().as_deref()), (Some("1.0.0"), Some("2.0.0")));
    home.switch("2.0.0").unwrap();
    let (z3, m3) = make_pack(&d, "3.0.0", "three\n");
    install_pack(&home, &z3, &m3).unwrap();
    assert_eq!((home.current().as_deref(), home.previous().as_deref()), (Some("3.0.0"), Some("2.0.0")));
    assert!(!home.root.join("1.0.0").exists() && !home.root.join("1.0.0.manifest.json").exists());
    assert!(!home.root.join("current.tmp").exists());
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn device_flow_waits_slows_and_signs_in() {
    let net = FakeNet::default();
    net.on("https://github.com/login/device/code", 200, br#"{"device_code":"dc1","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}"#);
    net.on("https://github.com/login/oauth/access_token", 200, br#"{"error":"authorization_pending"}"#);
    net.on("https://github.com/login/oauth/access_token", 200, br#"{"error":"slow_down"}"#);
    net.on("https://github.com/login/oauth/access_token", 200, br#"{"access_token":"ghu_abcdefghijklmnop","token_type":"bearer"}"#);
    let d = request_code(&net, "Iv1.x").unwrap();
    assert_eq!(d.user_code, "WDJB-MJHT");
    assert!(code_words(&d).contains("WDJB-MJHT"));
    let waits = RefCell::new(vec![]);
    assert_eq!(wait_for_token(&net, "Iv1.x", &d, &|s| waits.borrow_mut().push(s)).unwrap(), "ghu_abcdefghijklmnop");
    assert_eq!(*waits.borrow(), vec![5, 5, 10]);

    assert_eq!(parse_poll(br#"{"error":"access_denied"}"#), Poll::Denied);
    assert_eq!(parse_poll(br#"{"error":"expired_token"}"#), Poll::Expired);
    assert!(matches!(parse_poll(br#"{"access_token":"bad token; rm"}"#), Poll::Failed(_)));
    assert!(parse_device_code(br#"{"device_code":"a","user_code":"b","verification_uri":"https://evil.example/"}"#).is_err());
}

#[test]
fn entry_runs_gently_with_the_pack_on_its_path() {
    let d = tmp("entry");
    let home = PaidHome::new(&d.join("paid"));
    let (z, m) = make_pack(&d, "1.0.0", "one\n");
    install_pack(&home, &z, &m).unwrap();
    let man = home.manifest("1.0.0").unwrap();
    let argv = entry_argv(&man).unwrap();
    if !cfg!(windows) { assert_eq!(&argv[..3], ["nice", "-n", "10"]); }
    assert_eq!(&argv[argv.len() - 4..], ["python3", "-m", "keeper", "collect"]);
    let c = entry_command(&home).unwrap();
    let path = c.get_envs().find(|(k, _)| *k == "PYTHONPATH").and_then(|(_, v)| v).unwrap();
    assert_eq!(Path::new(path), home.root.join("1.0.0"));
    // A pack changed on disk after it was checked is not started.
    std::fs::write(home.root.join("1.0.0/keeper/__main__.py"), "changed\n").unwrap();
    assert!(entry_command(&home).is_none());
    let _ = std::fs::remove_dir_all(d);
}

/// The proof against a real pack built by the private repo's scripts/build-pack.sh. Reads
/// OPENRAPPTER_PACK_ZIP and OPENRAPPTER_PACK_MANIFEST; OPENRAPPTER_PACK_EXPECT is "accept" or "refuse".
#[test]
#[ignore]
fn pack_from_env() {
    let (Ok(z), Ok(m), Ok(expect)) = (std::env::var("OPENRAPPTER_PACK_ZIP"), std::env::var("OPENRAPPTER_PACK_MANIFEST"), std::env::var("OPENRAPPTER_PACK_EXPECT")) else { panic!("set OPENRAPPTER_PACK_ZIP, OPENRAPPTER_PACK_MANIFEST, OPENRAPPTER_PACK_EXPECT") };
    let d = tmp("real");
    let home = PaidHome::new(&d.join("paid"));
    let r = install_pack(&home, &std::fs::read(z).unwrap(), &std::fs::read(m).unwrap());
    println!("verifier said: {r:?}");
    match expect.as_str() {
        "accept" => { assert!(r.is_ok()); let man = home.manifest(&home.current().unwrap()).unwrap(); println!("files checked: {}", man.files.len()); assert!(entry_command(&home).is_some()); }
        _ => { assert!(r.is_err()); assert!(home.current().is_none()); }
    }
    let _ = std::fs::remove_dir_all(d);
}

/// A pack made of any files: (path, text).
fn pack_of(at: &Path, version: &str, files: &[(&str, &str)]) -> (Vec<u8>, Vec<u8>) {
    let src = at.join(format!("files-{version}"));
    for (p, t) in files { let f = src.join(p); std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(f, t).unwrap(); }
    let zip = at.join(format!("files-{version}.zip"));
    assert!(std::process::Command::new("zip").arg("-q").arg("-r").arg(&zip).arg(".").current_dir(&src).status().unwrap().success());
    let z = std::fs::read(&zip).unwrap();
    let list: Vec<_> = files.iter().map(|(p, t)| serde_json::json!({"path": p, "sha256": sha256_hex(t.as_bytes())})).collect();
    (z.clone(), serde_json::to_vec(&serde_json::json!({"schema": "openrappter-paid/1", "version": version, "entry": ["python3", "-c", "pass"], "zip_sha256": sha256_hex(&z), "files": list})).unwrap())
}
fn serve(net: &FakeNet, repo: &str, access: u16, z: &[u8], m: &[u8]) {
    let r = format!("https://api.github.com/repos/{repo}");
    net.on(&r, access, b"{}");
    net.on(&format!("{r}/releases/latest"), 200, br#"{"assets":[{"id":21,"name":"paid-manifest.json"},{"id":22,"name":"openrappter-paid.zip"}]}"#);
    net.on(&format!("{r}/releases/assets/21"), 200, m);
    net.on(&format!("{r}/releases/assets/22"), 200, z);
}

#[test]
fn public_layers_need_no_sign_in_and_survive_a_missing_release() {
    let t = tmp("stack");
    let (hz, hm) = pack_of(&t, "1.0.0", &[("layer.json", r#"{"name":"holo","contract":1,"run":"layer.py","moments":["hungry"]}"#), ("layer.py", "print('{}')")]);
    let net = FakeNet::default();
    net.on(&format!("{RAR_STACKS}/homeowner/pack.json"), 200, br#"{"schema":"rapp-rar-stack/1.2","name":"homeowner","display_name":"Homeowner","install":{"type":"openrappter_layers","layers":[{"name":"holo","repo":"airaptr/layer-holo"},{"name":"wise","repo":"airaptr/layer-wise"}]}}"#);
    net.on(&format!("{RAR_STACKS}/agents-only/pack.json"), 200, br#"{"schema":"rapp-rar-stack/1.2","name":"agents-only","install":{"type":"agent_pack"}}"#);
    net.on(&format!("{RAR_STACKS}/nope/pack.json"), 404, b"");
    serve(&net, "airaptr/layer-holo", 200, &hz, &hm);
    net.on("https://api.github.com/repos/airaptr/layer-wise", 404, b"{}");
    let home = PaidHome::new(&t.join("paid"));
    let dir = stacks_dir(&home);
    assert!(choose_stack(&net, &dir, "nope").is_err());
    assert!(choose_stack(&net, &dir, "agents-only").is_err(), "a stack that isn't for OpenRappter is refused");
    assert!(choose_stack(&net, &dir, "../x").is_err());
    assert_eq!(choose_stack(&net, &dir, "homeowner").unwrap(), "Homeowner");
    refresh_layers(&net, &home, 1.0);
    let on: Vec<String> = openrappter::layers::found(&t).into_iter().map(|l| l.name).collect();
    assert_eq!(on, vec!["holo".to_string()], "only the published layer");
    assert!(net.seen.borrow().iter().all(|(url, token)| token.is_none() && !url.contains("/login/")));
    net.routes.borrow_mut().insert("https://api.github.com/repos/airaptr/layer-holo/releases/latest".into(), vec![(404, vec![])]);
    refresh_layers(&net, &home, 2.0);
    assert_eq!(openrappter::layers::found(&t).len(), 1);
    // Dropping the stack takes its layers off.
    assert!(drop_stack(&dir, "homeowner")); refresh_layers(&net, &home, 4.0);
    assert!(openrappter::layers::found(&t).is_empty());
}

#[test]
fn two_chosen_stacks_layer_on_together_and_a_shared_layer_stays_while_either_wants_it() {
    let t = tmp("two-stacks");
    let mk = |n: &str, v: &str| pack_of(&t, v, &[("layer.json", &format!(r#"{{"name":"{n}","contract":1,"run":"layer.py","moments":["hungry"]}}"#)), ("layer.py", "print('{}')")]);
    let (az, am) = mk("holo", "1.0.0"); let (bz, bm) = mk("wise", "2.0.0"); let (cz, cm) = mk("garden", "3.0.0");
    let net = FakeNet::default();
    net.on(&format!("{RAR_STACKS}/homeowner/pack.json"), 200, br#"{"schema":"rapp-rar-stack/1.2","name":"homeowner","install":{"type":"openrappter_layers","layers":[{"name":"holo","repo":"o/holo"},{"name":"garden","repo":"o/garden"}]}}"#);
    net.on(&format!("{RAR_STACKS}/student/pack.json"), 200, br#"{"schema":"rapp-rar-stack/1.2","name":"student","install":{"type":"openrappter_layers","layers":[{"name":"holo","repo":"o/holo"},{"name":"wise","repo":"o/wise"}]}}"#);
    serve(&net, "o/holo", 200, &az, &am); serve(&net, "o/wise", 200, &bz, &bm); serve(&net, "o/garden", 200, &cz, &cm);
    let home = PaidHome::new(&t.join("paid")); let dir = stacks_dir(&home);
    choose_stack(&net, &dir, "homeowner").unwrap(); choose_stack(&net, &dir, "student").unwrap();
    refresh_layers(&net, &home, 1.0);
    let names = || { let mut v: Vec<String> = openrappter::layers::found(&t).into_iter().map(|l| l.name).collect(); v.sort(); v };
    assert_eq!(names(), vec!["garden", "holo", "wise"], "both stacks' layers are on together");
    drop_stack(&dir, "homeowner"); refresh_layers(&net, &home, 2.0);
    assert_eq!(names(), vec!["holo", "wise"], "the shared layer stays because the other stack still wants it");
}
