use openrappter::distro::chant_to_stack;

fn reg() -> serde_json::Value {
    serde_json::json!({"stack_packs": [
        {"name": "garden", "_incantation": "seven green owls sing over quiet rivers"},
        {"name": "forge", "_incantation": "iron bells wake under amber stone halls"}
    ]})
}

#[test]
fn chants_that_slip_still_find_their_stack() {
    let r = reg();
    assert_eq!(chant_to_stack(&r, "seven green owls sing over quiet rivers").as_deref(), Some("garden"));
    assert_eq!(chant_to_stack(&r, "seven green owls sing over quiet rivets").as_deref(), Some("garden"));
    assert_eq!(chant_to_stack(&r, "iron bels wake under amber stone halls").as_deref(), Some("forge"));
    assert_eq!(chant_to_stack(&r, "Summon iron bells wake under amber stone halls").as_deref(), Some("forge"));
    assert_eq!(chant_to_stack(&r, "seven green owls sing over quiet rivers, please").as_deref(), Some("garden"));
    assert_eq!(chant_to_stack(&r, "summon seven green owls sing over quiet rivers please").as_deref(), Some("garden"));
}

#[test]
fn a_chant_two_words_off_finds_nothing() {
    let r = reg();
    assert_eq!(chant_to_stack(&r, "seven grean owls sing over quiet rivets"), None);
    assert_eq!(chant_to_stack(&r, "iron bells wake under amber stone"), None);
    assert_eq!(chant_to_stack(&r, "please seven green owls sing over quiet rivers summon"), None);
}
