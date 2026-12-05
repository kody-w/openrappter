use openrappter::doors::*;
use serde_json::Value;
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn taking_stock_counts_folders_and_names_none() {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let d = std::env::temp_dir().join(format!("dv-{n}")); let place = d.join("projects");
    for f in ["one", "two", "three", ".hidden"] { std::fs::create_dir_all(place.join(f)).unwrap(); }
    std::fs::write(place.join("a-file.txt"), "x").unwrap();
    let s = DoorServer::new(DoorAllowList::new(d.join("a.json")), Record::in_dir(&d));
    openrappter::device::install(&s);
    let call = |j: String| -> Value { serde_json::from_slice(&s.handle(j.as_bytes(), 0, "test")).unwrap() };
    let req = serde_json::json!({"door": "device.about", "caller": "Wildhaven", "args": {"where": place}}).to_string();
    assert_eq!(call(req.clone())["ok"], false, "nobody said yes, so the door stays shut");
    s.set_approve(|_, _| DoorDecision::Once);
    let r = call(req);
    assert_eq!(r["ok"], true, "{r}"); assert_eq!(r["result"]["folders"], 3);
    assert!(!r.to_string().contains("three"), "names never leave: {r}");
    assert_eq!(openrappter::doors::words::verb("device.about"), "take stock of this computer");
}
