//! Summon from RAR (summon.rs): which requests are answered, with what.
use openrappter::summon::*;
const K: &str = "0123456789abcdef0123456789abcdef";

#[test]
fn a_paired_summon_names_a_stack_or_a_seed() {
    assert_eq!(route(&format!("GET /s/stack/openrappter-homeowner?k={K} HTTP/1.1"), K), Route::Stack("openrappter-homeowner".into()));
    assert_eq!(route(&format!("GET /s/8029801085247946752?k={K} HTTP/1.1"), K), Route::Seed("8029801085247946752".into()));
}

#[test]
fn without_the_key_or_with_odd_paths_nothing_happens() {
    assert_eq!(route("GET /s/stack/openrappter-homeowner HTTP/1.1", K), Route::Refused);
    assert_eq!(route("GET /s/stack/openrappter-homeowner?k=0123456789abcdef0123456789abcdee HTTP/1.1", K), Route::Refused);
    assert_eq!(route(&format!("GET /s/stack/../etc?k={K} HTTP/1.1"), K), Route::NotFound);
    assert_eq!(route(&format!("POST /s/stack/x?k={K} HTTP/1.1"), K), Route::NotFound);
    assert_eq!(route(&format!("GET /agents?k={K} HTTP/1.1"), K), Route::NotFound);
    assert_eq!(route("GET /s/stack/x?k= HTTP/1.1", ""), Route::Refused, "no key made yet: refuse");
}

#[test]
fn a_seed_finds_its_stack_and_the_pair_link_points_at_rar() {
    let reg = serde_json::json!({"stack_packs": [{"name": "a", "_seed": 1}, {"name": "openrappter-homeowner", "_seed": 8029801085247946752u64}]});
    assert_eq!(stack_of_seed(&reg, "8029801085247946752").as_deref(), Some("openrappter-homeowner"));
    assert_eq!(stack_of_seed(&reg, "9"), None);
    assert_eq!(pair_link(7391, K), format!("https://kody-w.github.io/RAR/s.html#pair=http://127.0.0.1:7391&k={K}"));
}

#[test]
fn the_key_is_made_once_and_kept() {
    let d = std::env::temp_dir().join(format!("summon-key-{}", std::process::id()));
    let a = key(&d); let b = key(&d);
    assert_eq!(a.len(), 32); assert_eq!(a, b);
}
