use openrappter::page_window::{key_for, place, remember, remembered, Step, Windows, DEFAULT_H, DEFAULT_W, MIN_W};

#[test]
fn one_window_per_page_and_a_newer_copy_updates_it() {
    let mut w = Windows::default();
    let k = key_for("aaa", Some("desktop.html"));
    assert_eq!(k, key_for("bbb", Some("desktop.html")), "a shown file is the same page by its name");
    assert_ne!(key_for("aaa", None), key_for("bbb", None), "an answer's page is the same page by its fingerprint");
    assert_eq!(w.press(&k, "aaa", "desktop.html"), Step::Open);
    assert_eq!(w.press(&k, "aaa", "desktop.html"), Step::Focus);
    assert_eq!(w.list.len(), 1);
    assert!(w.refreshed(&k, "bbb"));
    assert!(!w.refreshed(&k, "bbb"), "the same copy again loads nothing");
    assert!(!w.refreshed("file:other.html", "ccc"), "a page with no window opens none");
    assert_eq!(w.get(&k).unwrap().sha, "bbb");
    w.closed(&k);
    assert_eq!(w.press(&k, "bbb", "desktop.html"), Step::Open, "after its close button, a press opens it again");
}

#[test]
fn a_window_opens_where_it_was_and_always_on_the_screen() {
    let screen = [0.0, 0.0, 1440.0, 875.0];
    let f = place(None, screen);
    assert_eq!((f[2], f[3]), (DEFAULT_W, DEFAULT_H));
    assert_eq!(place(Some([100.0, 50.0, 700.0, 500.0]), screen), [100.0, 50.0, 700.0, 500.0]);
    let off = place(Some([5000.0, -400.0, 3000.0, 10.0]), screen);
    assert!(off[2] <= 1440.0 && off[2] >= MIN_W && off[3] >= 240.0);
    assert!(off[0] >= 0.0 && off[0] + off[2] <= 1440.0 && off[1] >= 0.0 && off[1] + off[3] <= 875.0);
    assert_eq!(place(Some([f64::NAN, 0.0, 1.0, 1.0]), screen), f, "a broken memory is a fresh window");

    let home = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("orp-pagewin-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    assert_eq!(remembered(&home, "file:desktop.html"), None);
    assert!(remember(&home, "file:desktop.html", [10.0, 20.0, 800.0, 600.0]));
    assert!(remember(&home, "page:aaa", [1.0, 2.0, 3.0, 4.0]));
    assert_eq!(remembered(&home, "file:desktop.html"), Some([10.0, 20.0, 800.0, 600.0]));
    assert_eq!(remembered(&home, "page:aaa"), Some([1.0, 2.0, 3.0, 4.0]));
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn the_shell_can_ask_for_a_window_and_a_window_shell_has_no_second_control() {
    use openrappter::ui_page::{parse, Msg};
    assert_eq!(parse(r#"{"t":"popout"}"#), Some(Msg::PopOut));
    let part = serde_json::json!({"kind": "page", "look": {"form": "plain"}, "asked": "", "answer": "", "allowed": false});
    assert!(openrappter::ui_page::window(part.clone()).contains(r#""window":true"#));
    assert!(!openrappter::ui_page::card(&[part], false).contains(r#""window":true"#));
}
