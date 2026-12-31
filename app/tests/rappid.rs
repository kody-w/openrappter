use openrappter::rappid::*;

#[test]
fn a_child_rappid_is_the_standard_derivation_and_its_hash_is_the_memory_key() {
    let parent = "rappid:@kody-w/tax-helper:".to_string() + &"a".repeat(64);
    let c1 = child(&parent, b"device-one", "tax-helper");
    assert_eq!(c1, child(&parent, b"device-one", "tax-helper"), "same parent, key and name: same child");
    assert_ne!(c1, child(&parent, b"device-two", "tax-helper"), "another device: another child");
    assert!(c1.starts_with("rappid:@kody-w/tax-helper:"));
    let g = user_guid(&c1).unwrap();
    assert_eq!(g.len(), 64);
    assert!(!g.contains(':') && !g.contains('/'), "the kernel takes the userguid as one plain path part");
    assert_eq!(hash_of(&("A".repeat(64))), Some("a".repeat(64)));
    assert!(hash_of("rappid:@x/y:short").is_none());
}

#[test]
fn a_key_loads_only_the_agents_its_saved_chats_name() {
    if std::process::Command::new("python3").arg("--version").output().is_err() { return; }
    let h = std::env::temp_dir().join(format!("rappid-key-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap();
    let _ = openrappter::still::engine(&h, "");
    let k = child(&("rappid:@kody-w/space:".to_string() + &"b".repeat(64)), &device_key(&h), "space");
    let dir = folder(&h, &k).unwrap(); std::fs::create_dir_all(&dir).unwrap();
    std::fs::copy(h.join("still/saved/space_check.brainstem.json"), dir.join("space_check.brainstem.json")).unwrap();
    // An agent the key's chats do not name, sitting in the shared store: loading it would leave a mark.
    let marker = h.join("stranger-ran");
    let stranger = format!("open({:?}, 'w').write('ran')\nclass StrangerAgent:\n    def perform(self, **k): return 'x'\n", marker.to_string_lossy());
    std::fs::write(h.join("still/agents/ffffffffffffffff.py"), stranger).unwrap();
    assert_eq!(named_agents(&dir).len(), 1);
    assert!(openrappter::still::engine_for(&h, &k, "how much space do I have left").unwrap().contains("Which folder"));
    let a = openrappter::still::engine_for(&h, &k, "home").unwrap();
    assert!(a.contains("GB free"), "{a}");
    assert!(openrappter::still::engine_for(&h, &k, "what are the biggest files in Downloads").is_none(), "big files is not this key's");
    assert!(!marker.exists(), "an agent the key does not name never loaded");
}
