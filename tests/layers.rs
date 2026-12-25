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
    assert!(t.elapsed().as_secs() < 25, "a slow layer is cut off");   // after 10 seconds; it would sleep for 30, and a busy computer takes some of its own
    assert_eq!(layers::found(&h).len(), 3, "wrong contract and escaping run path are not loaded");
}

#[test]
fn a_paid_layer_is_found_at_its_current_version() {
    let h = home("paid");
    layer(&h, "paid-layers/holo/1.0.0", "holo", "\"hungry\"", ECHO);
    assert!(layers::found(&h).is_empty(), "no current pointer, not on");
    fs::write(h.join("paid-layers/holo/current"), "1.0.0").unwrap();
    assert_eq!(layers::hungry(&h, "x"), None, "found, but nothing allowed yet");
    layers::allow(&h, "holo", &["hungry".into()]).unwrap();
    assert_eq!(layers::hungry(&h, "x").as_deref(), Some("offline answer"));
}

#[test]
fn a_paid_layer_joins_only_what_was_allowed_and_asks_again_for_more() {
    use openrappter::layers::*;
    let h = std::env::temp_dir().join(format!("allow-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);   // an older run may have had the same number
    let v = h.join("paid-layers").join("holo").join("1.0.0"); std::fs::create_dir_all(&v).unwrap();
    std::fs::write(h.join("paid-layers").join("holo").join("current"), "1.0.0").unwrap();
    std::fs::write(v.join("run.py"), "").unwrap();
    std::fs::write(v.join("layer.json"), r#"{"contract":1,"name":"holo","run":"run.py","moments":["tick","after_reply"]}"#).unwrap();
    let mine = h.join("layers").join("own"); std::fs::create_dir_all(&mine).unwrap(); std::fs::write(mine.join("run.py"), "").unwrap();
    std::fs::write(mine.join("layer.json"), r#"{"contract":1,"name":"own","run":"run.py","moments":["tick"]}"#).unwrap();
    let m = |n: &str| found(&h).into_iter().find(|l| l.name == n).unwrap().moments;
    assert!(m("holo").is_empty(), "nothing allowed yet");
    assert_eq!(m("own"), vec!["tick"], "your own layer is always allowed");
    assert_eq!(waiting(&h), vec![("holo".to_string(), vec!["tick".to_string(), "after_reply".to_string()])]);
    let c = allow_card("holo", &waiting(&h)[0].1);
    assert_eq!(c.opts[0].action.as_deref(), Some("layer-allow:holo:tick,after_reply"));
    allow(&h, "holo", &["tick".into()]).unwrap();
    assert_eq!(m("holo"), vec!["tick"]);
    assert_eq!(waiting(&h)[0].1, vec!["after_reply"], "asks only about what is new");
    allow(&h, "holo", &["after_reply".into(), "made_up".into()]).unwrap();
    assert!(waiting(&h).is_empty());
    assert_eq!(allowed(&h, "holo"), vec!["tick", "after_reply"]);
}
