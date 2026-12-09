//! The privacy judge (the score lives in the app: openrappter --privacy-score). The score may only go up.
#[test]
fn privacy_score_never_goes_down() {
    let ((s, sn), (z, zn)) = openrappter::distro::privacy_score();
    println!("privacy judge: shown {s} of {sn}, sealed {z} of {zn}");
    let floor: serde_json::Value = serde_json::from_str(include_str!("privacy/floor.json")).unwrap();
    assert!(s as i64 >= floor["shown"].as_i64().unwrap() && z as i64 >= floor["sealed"].as_i64().unwrap(), "privacy got worse");
}
