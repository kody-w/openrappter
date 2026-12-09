//! Layer pipes: a big answer is not lost, and a big input never outlives the time limit.
use openrappter::layers::{ask, Layer};
use serde_json::json;
use std::time::{Duration, Instant};

fn layer(tag: &str, code: &str) -> Layer {
    let dir = std::env::temp_dir().join(format!("or-pipes-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let run = dir.join("run.py");
    std::fs::write(&run, code).unwrap();
    Layer { name: tag.into(), dir, run, moments: vec!["tick".into()] }
}

#[test]
fn big_answer_comes_back_fast() {
    let l = layer("big", "import sys,json\nsys.stdin.read()\nprint(json.dumps({'say':['x'*200000]}))\n");
    let t = Instant::now();
    let v = ask(&l, "tick", &json!({}), Duration::from_secs(5));
    assert!(t.elapsed() < Duration::from_secs(1), "took {:?}", t.elapsed());
    assert_eq!(v.unwrap()["say"][0].as_str().unwrap().len(), 200000);
}

#[test]
fn big_input_to_deaf_layer_obeys_limit() {
    let l = layer("deaf", "import time\ntime.sleep(60)\n");
    let t = Instant::now();
    let v = ask(&l, "tick", &json!({"words": "y".repeat(300_000)}), Duration::from_secs(1));
    assert!(v.is_none());
    assert!(t.elapsed() < Duration::from_secs(3), "took {:?}", t.elapsed());
}
