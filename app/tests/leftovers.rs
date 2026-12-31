//! Coding-tool leftovers: only safe items are offered, each says why, and the person's keep choice holds.
use openrappter::space::{ai_leftovers_after, kept};
use std::{fs, process::Command};

fn git(dir: &std::path::Path, args: &[&str]) -> bool { Command::new("git").arg("-C").arg(dir).args(args).output().map(|o| o.status.success()).unwrap_or(false) }

#[test]
fn only_safe_leftovers_are_offered_each_with_a_reason() {
    let root = std::env::temp_dir().join(format!("or-leftovers-{}", std::process::id())); let _ = fs::remove_dir_all(&root);
    let temp = root.join("tmp"); fs::create_dir_all(&temp).unwrap();
    let mk = |n: &str| { let d = temp.join(n); fs::create_dir_all(&d).unwrap(); fs::write(d.join("f.txt"), vec![b'x'; 2_000_000]).unwrap(); d };
    mk("claude-scratch-1");                                   // safe: plain scratch from a coding tool
    mk("notes-from-me");                                      // not a coding tool's: never offered
    let kept_d = mk("codex-keepme"); fs::write(kept_d.join(".openrappter-keep"), "").unwrap();   // the person said keep
    let dirty = mk("codex-dirty");                            // git work not saved: never offered
    let has_git = git(&dirty, &["init", "-q"]);
    let clean = mk("claude-clone");                           // git, committed and already upstream: safe
    if has_git {
        let bare = root.join("upstream.git"); assert!(Command::new("git").args(["init", "-q", "--bare"]).arg(&bare).status().unwrap().success());
        for (k, v) in [("user.email", "t@example.invalid"), ("user.name", "t")] { git(&clean, &["init", "-q"]); git(&clean, &["config", k, v]); }
        assert!(git(&clean, &["add", "."]) && git(&clean, &["commit", "-qm", "x"]));
        assert!(git(&clean, &["remote", "add", "origin", &bare.to_string_lossy()]) && git(&clean, &["push", "-q", "-u", "origin", "HEAD"]));
    }
    let r = ai_leftovers_after(&root, std::slice::from_ref(&temp), 0);
    let names: Vec<String> = r["items"].as_array().unwrap().iter().map(|i| std::path::Path::new(i["path"].as_str().unwrap()).file_name().unwrap().to_string_lossy().to_string()).collect();
    assert!(names.contains(&"claude-scratch-1".to_string()), "{names:?}");
    assert!(!names.iter().any(|n| n == "notes-from-me" || n == "codex-keepme"), "{names:?}");
    if has_git {
        assert!(!names.contains(&"codex-dirty".to_string()), "unsaved git work is never offered: {names:?}");
        assert!(names.contains(&"claude-clone".to_string()), "{names:?}");
        let why = r["items"].as_array().unwrap().iter().find(|i| i["path"].as_str().unwrap().ends_with("claude-clone")).unwrap()["why"].as_str().unwrap().to_string();
        assert!(why.contains("Claude Code") && why.contains("already on GitHub"), "{why}");
    }
    assert!(r["items"].as_array().unwrap().iter().all(|i| i["why"].as_str().map(|w| w.starts_with('A') && w.ends_with('.')).unwrap_or(false)));
    assert!(kept(&root, &kept_d));
    // made just now: with the usual quiet days, nothing is offered at all
    assert!(openrappter::space::ai_leftovers(&root, &[temp]).get("items").unwrap().as_array().unwrap().is_empty());
    let _ = fs::remove_dir_all(&root);
}
