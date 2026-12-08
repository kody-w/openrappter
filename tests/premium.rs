// Paid parts are Mac-only for now (the Windows keychain is not built), and these tests build packs with `zip`.
#![cfg(not(windows))]
//! Unlock more (premium.rs), against a local fake GitHub: no network in any of these.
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

#[derive(Default)]
struct FakeVault(RefCell<Option<String>>);
impl Vault for FakeVault {
    fn get(&self) -> Option<String> { self.0.borrow().clone() }
    fn put(&self, t: &str) -> Result<(), String> { *self.0.borrow_mut() = Some(t.into()); Ok(()) }
    fn forget(&self) { *self.0.borrow_mut() = None; }
}

const REPO: &str = "https://api.github.com/repos/airaptr/openrappter-keeper";

fn github_with_pack(net: &FakeNet, access: u16, z: &[u8], m: &[u8]) {
    net.on(REPO, access, b"{}");
    net.on(&format!("{REPO}/releases/latest"), 200, br#"{"assets":[{"id":11,"name":"paid-manifest.json"},{"id":12,"name":"openrappter-paid.zip"}]}"#);
    net.on(&format!("{REPO}/releases/assets/11"), 200, m);
    net.on(&format!("{REPO}/releases/assets/12"), 200, z);
}

#[test]
fn sha256_matches_known_values() {
    assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    let long = vec![b'a'; 1000];
    assert_eq!(sha256_hex(&long), "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
}

#[test]
fn access_status_maps_to_paid_free_or_nothing() {
    assert_eq!(access_from_status(200), Access::Paid);
    assert_eq!(access_from_status(404), Access::Free);
    assert_eq!(access_from_status(403), Access::Free);
    assert_eq!(access_from_status(401), Access::SignedOut);
    assert_eq!(access_from_status(500), Access::Unknown);
    assert_eq!(access_from_status(0), Access::Unknown);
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
fn losing_access_removes_only_the_paid_folder() {
    let d = tmp("revoke");
    std::fs::create_dir_all(d.join("record")).unwrap();
    std::fs::write(d.join("record/today.jsonl"), "mine\n").unwrap();
    std::fs::write(d.join("settings.json"), "{}").unwrap();
    let home = PaidHome::new(&d.join("paid"));
    let (z, m) = make_pack(&d, "1.0.0", "one\n");
    let vault = FakeVault::default(); vault.put("ghu_abcdefghijklmnop").unwrap();

    let net = FakeNet::default(); github_with_pack(&net, 200, &z, &m);
    assert_eq!(refresh(&net, &home, &vault, 1000.0), Outcome::Unlocked("1.0.0".into()));
    assert!(net.seen.borrow().iter().all(|(_, t)| t.as_deref() == Some("ghu_abcdefghijklmnop")), "every GitHub ask carries the sign-in");
    assert_eq!(refresh(&net, &home, &vault, 2000.0), Outcome::Current("1.0.0".into()));

    // GitHub busy: nothing changes.
    let busy = FakeNet::default(); busy.on(REPO, 502, b"");
    assert!(matches!(refresh(&busy, &home, &vault, 3000.0), Outcome::Unchanged(_)));
    assert_eq!(home.current().as_deref(), Some("1.0.0"));

    // 404: the pack goes, the person's own things stay.
    let gone = FakeNet::default(); gone.on(REPO, 404, b"{}");
    assert_eq!(refresh(&gone, &home, &vault, 4000.0), Outcome::Off);
    assert!(home.current().is_none() && !home.root.join("1.0.0").exists());
    assert_eq!(std::fs::read_to_string(d.join("record/today.jsonl")).unwrap(), "mine\n");
    assert!(d.join("settings.json").is_file());
    assert_eq!(words(&Outcome::Off).0, "Paid parts are off. Everything else still works.");

    // 401: the sign-in is forgotten too.
    let net = FakeNet::default(); github_with_pack(&net, 200, &z, &m);
    refresh(&net, &home, &vault, 5000.0);
    let out = FakeNet::default(); out.on(REPO, 401, b"{}");
    assert_eq!(refresh(&out, &home, &vault, 6000.0), Outcome::Off);
    assert!(vault.get().is_none());
    // Never removes a folder that isn't called paid.
    assert!(PaidHome::new(&d).remove_all().is_err());
    assert!(d.join("record").is_dir());
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn recheck_runs_once_a_day() {
    let d = tmp("daily");
    let home = PaidHome::new(&d.join("paid"));
    let vault = FakeVault::default(); vault.put("ghu_abcdefghijklmnop").unwrap();
    let net = FakeNet::default(); net.on(REPO, 404, b"{}");
    assert!(recheck_if_due(&net, &home, &vault, 100.0).is_none(), "never unlocked here: no check at all");
    home.mark_checked(100.0);
    assert!(recheck_if_due(&net, &home, &vault, 100.0 + 3600.0).is_none());
    assert_eq!(recheck_if_due(&net, &home, &vault, 100.0 + RECHECK_SECS).unwrap(), Outcome::NoAccess);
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
fn unlock_end_to_end_against_the_fake() {
    let d = tmp("unlock");
    let home = PaidHome::new(&d.join("paid"));
    let (z, m) = make_pack(&d, "1.0.0", "one\n");
    let net = FakeNet::default();
    net.on("https://github.com/login/device/code", 200, br#"{"device_code":"dc1","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","interval":1}"#);
    net.on("https://github.com/login/oauth/access_token", 200, br#"{"access_token":"ghu_abcdefghijklmnop"}"#);
    github_with_pack(&net, 200, &z, &m);
    let vault = FakeVault::default();
    let said = RefCell::new(vec![]);
    // The pack's entry is python3 -m keeper collect; this fake pack's keeper exits at once, harmlessly.
    unlock(&net, &vault, &home, Some("Iv1.x".into()), &|_| {}, &|s| said.borrow_mut().push(match s { Step::Code(c) => code_words(&c), Step::Done(o) => words(&o).0, Step::NotOpen => NOT_OPEN_YET.into() }));
    stop_pack();
    let said = said.into_inner();
    assert!(said[0].contains("WDJB-MJHT"), "{said:?}");
    assert_eq!(said[1], UNLOCKED);
    assert_eq!(vault.get().as_deref(), Some("ghu_abcdefghijklmnop"));
    assert_eq!(home.current().as_deref(), Some("1.0.0"));

    let none = RefCell::new(vec![]);
    unlock(&FakeNet::default(), &vault, &home, None, &|_| {}, &|s| none.borrow_mut().push(matches!(s, Step::NotOpen)));
    assert_eq!(none.into_inner(), vec![true]);
    let _ = std::fs::remove_dir_all(d);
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

#[test]
fn client_id_comes_from_the_build_or_the_environment() {
    std::env::set_var("OPENRAPPTER_UNLOCK_CLIENT_ID", "Iv1.test");
    assert_eq!(client_id().as_deref(), Some("Iv1.test"));
    std::env::set_var("OPENRAPPTER_UNLOCK_CLIENT_ID", " ");
    assert_eq!(client_id(), option_env!("OPENRAPPTER_UNLOCK_CLIENT_ID").map(str::to_string).filter(|s| !s.trim().is_empty()));
    std::env::remove_var("OPENRAPPTER_UNLOCK_CLIENT_ID");
}

#[test]
fn card_words_are_plain() {
    let plain = |s: &str| !s.split(|c: char| !c.is_alphanumeric()).any(|w| w == "AI" || w == "AIs");
    for o in [Outcome::Unlocked("1".into()), Outcome::NoAccess, Outcome::Off, Outcome::Unchanged("x".into())] { let (a, b) = words(&o); assert!(plain(&a) && plain(&b)); }
    assert!(plain(NOT_OPEN_YET) && plain(TITLE));
    assert!(token_ok("ghu_abcdefghijklmnop") && !token_ok("ghu abc def ghi") && !token_ok("short"));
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
fn layer_repos_named_by_the_base_pack_follow_each_persons_access() {
    let t = tmp("layers");
    let (bz, bm) = pack_of(&t, "1.0.0", &[("layers.json", r#"{"layers":[{"name":"holo","repo":"airaptr/layer-holo"},{"name":"wise","repo":"airaptr/layer-wise"},{"name":"../bad","repo":"x/y"}]}"#)]);
    let (hz, hm) = pack_of(&t, "2.0.0", &[("layer.json", r#"{"name":"holo","contract":1,"run":"layer.py","moments":["hungry"]}"#), ("layer.py", "print('{}')")]);
    let net = FakeNet::default();
    github_with_pack(&net, 200, &bz, &bm);
    serve(&net, "airaptr/layer-holo", 200, &hz, &hm);
    net.on("https://api.github.com/repos/airaptr/layer-wise", 404, b"{}");
    let vault = FakeVault::default(); vault.put("tok_abcdefghijk").unwrap();
    let home = PaidHome::new(&t.join("paid"));
    assert!(matches!(refresh(&net, &home, &vault, 1.0), Outcome::Unlocked(_)));
    assert!(t.join("paid-layers/holo/2.0.0/layer.py").exists(), "the layer they have access to is on");
    assert!(!t.join("paid-layers/wise/current").exists(), "the one they don't is not");
    assert!(!t.join("paid-layers/../bad").exists() && !t.join("bad").exists(), "a bad name is never used");
    assert_eq!(openrappter::layers::found(&t).len(), 1);
    // Access to the layer repo taken away: that layer comes off, the base stays.
    net.on("https://api.github.com/repos/airaptr/layer-holo", 404, b"{}");
    net.routes.borrow_mut().get_mut("https://api.github.com/repos/airaptr/layer-holo").unwrap().remove(0);
    let o = refresh(&net, &home, &vault, 2.0);
    let left: Vec<String> = std::fs::read_dir(t.join("paid-layers/holo")).map(|d| d.filter_map(Result::ok).map(|e| e.file_name().to_string_lossy().to_string()).collect()).unwrap_or_default();
    assert!(openrappter::layers::found(&t).is_empty() && home.current().is_some(), "{o:?} left {left:?}");
    // Base access gone: everything off, plain OpenRappter.
    net.routes.borrow_mut().insert(REPO.into(), vec![(404, b"{}".to_vec())]);
    refresh(&net, &home, &vault, 3.0);
    assert!(home.current().is_none() && !t.join("paid-layers/holo").exists());
}

#[test]
fn a_chosen_rar_stack_brings_its_layers_for_people_with_access_and_dropping_it_takes_them_off() {
    let t = tmp("stack");
    let (hz, hm) = pack_of(&t, "1.0.0", &[("layer.json", r#"{"name":"holo","contract":1,"run":"layer.py","moments":["hungry"]}"#), ("layer.py", "print('{}')")]);
    let net = FakeNet::default();
    net.on(&format!("{RAR_STACKS}/homeowner/pack.json"), 200, br#"{"schema":"rapp-rar-stack/1.2","name":"homeowner","display_name":"Homeowner","install":{"type":"openrappter_layers","layers":[{"name":"holo","repo":"airaptr/layer-holo"},{"name":"wise","repo":"airaptr/layer-wise"}]}}"#);
    net.on(&format!("{RAR_STACKS}/agents-only/pack.json"), 200, br#"{"schema":"rapp-rar-stack/1.2","name":"agents-only","install":{"type":"agent_pack"}}"#);
    net.on(&format!("{RAR_STACKS}/nope/pack.json"), 404, b"");
    serve(&net, "airaptr/layer-holo", 200, &hz, &hm);
    net.on("https://api.github.com/repos/airaptr/layer-wise", 404, b"{}");
    net.on(REPO, 404, b"{}"); // no base pack needed for a stack
    let vault = FakeVault::default(); vault.put("tok_abcdefghijk").unwrap();
    let home = PaidHome::new(&t.join("paid"));
    let dir = stacks_dir(&home);
    assert!(choose_stack(&net, &dir, "nope").is_err());
    assert!(choose_stack(&net, &dir, "agents-only").is_err(), "a stack that isn't for OpenRappter is refused");
    assert!(choose_stack(&net, &dir, "../x").is_err());
    assert_eq!(choose_stack(&net, &dir, "homeowner").unwrap(), "Homeowner");
    refresh(&net, &home, &vault, 1.0);
    let on: Vec<String> = openrappter::layers::found(&t).into_iter().map(|l| l.name).collect();
    assert_eq!(on, vec!["holo".to_string()], "only the layer this person has access to");
    // Signed out: everything off.
    vault.forget(); refresh(&net, &home, &vault, 2.0);
    assert!(openrappter::layers::found(&t).is_empty());
    vault.put("tok_abcdefghijk").unwrap(); refresh(&net, &home, &vault, 3.0);
    assert_eq!(openrappter::layers::found(&t).len(), 1);
    // Dropping the stack takes its layers off.
    assert!(drop_stack(&dir, "homeowner")); refresh(&net, &home, &vault, 4.0);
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
    net.on(REPO, 404, b"{}");
    let vault = FakeVault::default(); vault.put("tok_abcdefghijk").unwrap();
    let home = PaidHome::new(&t.join("paid")); let dir = stacks_dir(&home);
    choose_stack(&net, &dir, "homeowner").unwrap(); choose_stack(&net, &dir, "student").unwrap();
    refresh(&net, &home, &vault, 1.0);
    let names = || { let mut v: Vec<String> = openrappter::layers::found(&t).into_iter().map(|l| l.name).collect(); v.sort(); v };
    assert_eq!(names(), vec!["garden", "holo", "wise"], "both stacks' layers are on together");
    drop_stack(&dir, "homeowner"); refresh(&net, &home, &vault, 2.0);
    assert_eq!(names(), vec!["holo", "wise"], "the shared layer stays because the other stack still wants it");
}
