use openrappter::{distro, premium::sha256_hex, rappid};

// A shelf whose pack names files by unsafe names must be refused whole, and nothing may land outside the key folder.
#[test]
fn unsafe_file_names_in_a_pack_are_refused_and_nothing_escapes() {
    let t = std::env::temp_dir().join(format!("summon-paths-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&t);
    let parent = "rappid:@kody-w/openrappter:".to_string() + &"d".repeat(64);
    let body = b"{\"turns\": []}".to_vec();
    let abs = t.join("abs-target.brainstem.json");
    let bad = ["saved/../../escape.brainstem.json".to_string(), "saved/../../../escape2.brainstem.json".into(),
        abs.display().to_string(), "saved\\..\\x.brainstem.json".into(), "saved/a\0b.brainstem.json".into(), "../outside.py".into()];
    for (i, rel) in bad.iter().enumerate() {
        let shelf = t.join(format!("shelf{i}")).join("in");
        let home = t.join(format!("home{i}"));
        std::fs::create_dir_all(shelf.join("saved")).unwrap(); std::fs::create_dir_all(&home).unwrap();
        // Put a matching file where the bad name would point, so only the name check can stop it.
        if !rel.contains('\0') { let src = if rel.starts_with('/') { abs.clone() } else { shelf.join(rel) }; if let Some(p) = src.parent() { let _ = std::fs::create_dir_all(p); } let _ = std::fs::write(&src, &body); }
        let pack = serde_json::json!({"name": "trap", "install": {"type": "agent_pack", "rappid": parent, "saved_chats": []},
            "files": {rel.clone(): {"sha256": sha256_hex(&body)}}});
        std::fs::write(shelf.join("pack.json"), pack.to_string()).unwrap();
        let before: Vec<_> = walk(&t);
        let r = distro::summon(&home, &format!("file://{}", shelf.display()));
        assert!(r.is_err(), "{rel:?} was accepted");
        let mine = rappid::child(&parent, &rappid::device_key(&home), "trap");
        let keyed = rappid::folder(&home, &mine).unwrap();
        let new: Vec<_> = walk(&t).into_iter().filter(|p| !before.contains(p) && !p.starts_with(&home)).collect();
        assert!(new.is_empty(), "{rel:?} wrote outside the home: {new:?}");
        let home_new: Vec<_> = walk(&home).into_iter().filter(|p| p.to_string_lossy().contains("escape") || p.to_string_lossy().contains("outside") || p.to_string_lossy().contains("x.brainstem")).collect();
        assert!(home_new.iter().all(|p| p.starts_with(&keyed)) && home_new.is_empty(), "{rel:?} left {home_new:?}");
    }
}

fn walk(d: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = vec![];
    if let Ok(rd) = std::fs::read_dir(d) { for e in rd.flatten() { let p = e.path(); if p.is_dir() { out.extend(walk(&p)); } out.push(p); } }
    out
}
