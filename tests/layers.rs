#![cfg(not(windows))]
use openrappter::layers;
use std::fs;

fn home(n: &str) -> std::path::PathBuf { let t = std::env::temp_dir().join(format!("layers-{n}-{}", std::process::id())); let _ = fs::remove_dir_all(&t); fs::create_dir_all(&t).unwrap(); t }
fn layer(h: &std::path::Path, dir: &str, name: &str, moments: &str, py: &str) {
    let d = h.join(dir); fs::create_dir_all(&d).unwrap();
    fs::write(d.join("layer.json"), format!("{{\"name\":\"{name}\",\"contract\":1,\"run\":\"layer.py\",\"moments\":[{moments}]}}")).unwrap();
    fs::write(d.join("layer.py"), py).unwrap();
}
const ECHO: &str = "import sys,json\nm=sys.argv[1];i=json.load(sys.stdin)\nprint(json.dumps({'tick':{'say':['hi']},'before_ask':{'words':'[ctx] '+i.get('words','')},'after_reply':{'reply':i.get('reply','')+' (seen)'},'hungry':{'text':'offline answer'}}[m]))\n";

#[test]
fn a_layer_joins_every_moment_and_leaving_it_gives_plain_back() {
    let h = home("all");
    assert_eq!(layers::before_ask(&h, "hello"), "hello", "no layers: plain");
    assert!(layers::hungry(&h, "x").is_none());
    layer(&h, "layers/a", "a", "\"tick\",\"before_ask\",\"after_reply\",\"hungry\"", ECHO);
    assert_eq!(layers::tick(&h, &h, 9), vec!["hi".to_string()]);
    assert_eq!(layers::before_ask(&h, "hello"), "[ctx] hello");
    assert_eq!(layers::after_reply(&h, "hello", "ok"), "ok (seen)");
    assert_eq!(layers::hungry(&h, "x").as_deref(), Some("offline answer"));
    fs::remove_dir_all(h.join("layers/a")).unwrap();
    assert_eq!(layers::before_ask(&h, "hello"), "hello"); assert!(layers::tick(&h, &h, 9).is_empty());
}

#[test]
fn broken_slow_wrong_contract_and_escaping_layers_are_skipped() {
    let h = home("bad");
    layer(&h, "layers/crash", "crash", "\"before_ask\"", "raise SystemExit(3)\n");
    layer(&h, "layers/junk", "junk", "\"before_ask\"", "print('not json')\n");
    layer(&h, "layers/slow", "slow", "\"before_ask\"", "import time\ntime.sleep(30)\n");
    let d = h.join("layers/old"); fs::create_dir_all(&d).unwrap();
    fs::write(d.join("layer.json"), r#"{"name":"old","contract":99,"run":"layer.py","moments":["before_ask"]}"#).unwrap();
    let e = h.join("layers/escape"); fs::create_dir_all(&e).unwrap();
    fs::write(e.join("layer.json"), r#"{"name":"escape","contract":1,"run":"../../x.py","moments":["before_ask"]}"#).unwrap();
    let t = std::time::Instant::now();
    assert_eq!(layers::before_ask(&h, "hello"), "hello");
    assert!(t.elapsed().as_secs() < 15, "a slow layer is cut off");
    assert_eq!(layers::found(&h).len(), 3, "wrong contract and escaping run path are not loaded");
}

#[test]
fn a_paid_layer_is_found_at_its_current_version() {
    let h = home("paid");
    layer(&h, "paid-layers/holo/1.0.0", "holo", "\"hungry\"", ECHO);
    assert!(layers::found(&h).is_empty(), "no current pointer, not on");
    fs::write(h.join("paid-layers/holo/current"), "1.0.0").unwrap();
    assert_eq!(layers::hungry(&h, "x").as_deref(), Some("offline answer"));
}
