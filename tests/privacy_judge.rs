//! The privacy judge: scores the stripper on fixed cases. Prints "shown N of M, sealed N of M"; it never fails the
//! build (it is a measurement), but the score may only go up (ratchet in tests/privacy/floor.json).
fn strip_ask(text: &str) -> String {
    let mut v = serde_json::json!({"turns": [{"role": "user", "content": text}]});
    openrappter::distro::generic(&mut v);
    v["turns"][0]["content"].as_str().unwrap_or("").to_string()
}

fn score(cases: &serde_json::Value) -> (usize, usize) {
    let all = cases.as_array().unwrap();
    let ok = all.iter().filter(|c| {
        let out = strip_ask(c["text"].as_str().unwrap());
        c["must_remove"].as_array().unwrap().iter().all(|r| !out.contains(r.as_str().unwrap()))
            && c["must_keep"].as_array().unwrap().iter().all(|k| out.contains(k.as_str().unwrap()))
    }).count();
    (ok, all.len())
}

#[test]
fn privacy_score_never_goes_down() {
    let cases: serde_json::Value = serde_json::from_str(include_str!("privacy/cases.json")).unwrap();
    let (s, sn) = score(&cases["shown"]); let (z, zn) = score(&cases["sealed"]);
    println!("privacy judge: shown {s} of {sn}, sealed {z} of {zn}");
    let floor: serde_json::Value = std::fs::read_to_string("tests/privacy/floor.json").ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    assert!(s as i64 >= floor["shown"].as_i64().unwrap_or(0) && z as i64 >= floor["sealed"].as_i64().unwrap_or(0), "privacy got worse");
}
