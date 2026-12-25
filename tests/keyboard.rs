//! The keyboard stays with the person: one place takes it, for something they asked for. What comes by itself is tried with
//! the real app in scripts/try-menu.sh.

#[test]
fn only_one_place_takes_the_keyboard() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut found = vec![];
    for dir in ["src", "native"] {
        for f in std::fs::read_dir(root.join(dir)).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "rs" || x == "swift")) {
            let (mut inside, name) = (String::new(), f.file_name().unwrap().to_string_lossy().into_owned());
            for l in std::fs::read_to_string(&f).unwrap().lines() {
                if let Some(i) = l.find("fn ").or_else(|| l.find("func ")) { inside = l[i..].split(['(', '<']).next().unwrap_or("").to_string(); }
                let l = l.split("//").next().unwrap_or("");
                if [".activate(", "makeKeyAndOrderFront", "makeKeyWindow", "makeKey(", "activateIgnoringOtherApps", "setFocus(", "set_focus("].iter().any(|w| l.contains(w)) { found.push(format!("{name}: {inside}")); }
            }
        }
    }
    assert_eq!(found, ["mac_face.rs: fn take_keyboard", "mac_face.rs: fn take_keyboard"], "take it through take_keyboard, and only for what the person asked for");
}
