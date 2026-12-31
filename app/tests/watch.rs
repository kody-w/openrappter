use openrappter::watch::{check, compare, site, text_of, words, Look};

#[test]
fn reads_only_the_words_of_a_page() {
    let t = text_of("<html><head><title>Shop</title><style>p{color:red}</style><script>var x=1</script></head><body><p>Price: &pound;5 &amp; up</p><div>In   stock</div></body></html>");
    assert_eq!(t, "Shop\nPrice: &pound;5 & up\nIn stock");
}

#[test]
fn the_first_look_and_a_failed_look_are_never_a_change() {
    assert_eq!(compare(None, &Ok("a".into())), Look::First);
    assert_eq!(compare(Some("a"), &Err("it answered 503".into())), Look::Failed("it answered 503".into()));
    assert_eq!(words("https://www.shop.com/x", &Look::First), None);
    assert_eq!(words("https://shop.com", &compare(Some("a\nb"), &Ok("a\nb".into()))), None);
    assert_eq!(words("https://shop.com", &Look::Failed("it answered 503".into())).unwrap(), "I couldn't check shop.com (it answered 503), so I can't say if it changed.");
}

#[test]
fn a_change_says_what_changed() {
    let l = compare(Some("Shop\nIn stock"), &Ok("Shop\nSold out\nBack Friday".into()));
    assert_eq!(l, Look::Changed { new: vec!["Sold out".into(), "Back Friday".into()], gone: 1 });
    assert_eq!(words("https://www.shop.com/a?b", &l).unwrap(), "shop.com changed: \"Sold out\" and 1 more new line.");
    assert_eq!(words("https://shop.com", &compare(Some("a\nb"), &Ok("a".into()))).unwrap(), "shop.com changed: 1 line is gone.");
    assert_eq!(site("http://localhost:8080/p"), "localhost:8080");
}

#[test]
fn a_watch_makes_one_card_only_when_the_page_changes() {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let home = std::env::temp_dir().join(format!("watch-{n}"));
    assert!(openrappter::watch::add(&home, "ftp://x").starts_with("I can only watch web pages"));
    assert!(openrappter::watch::add(&home, "https://shop.com:8443/p").starts_with("Watching shop.com"));
    let page = std::cell::RefCell::new("<p>In stock</p>".to_string());
    let read = |_: &str| -> Result<String, String> { Ok(text_of(&page.borrow())) };
    assert!(check(&home, 1000.0, false, &read).is_empty(), "first look is a baseline");
    assert!(check(&home, 1100.0, false, &read).is_empty(), "not due yet");
    assert!(check(&home, 5000.0, false, &read).is_empty(), "same page");
    *page.borrow_mut() = "<p>Sold out</p>".into();
    assert_eq!(check(&home, 9000.0, false, &read), vec!["shop.com:8443 changed: \"Sold out\"".to_string()]);
    let cards = std::fs::read_dir(home.join("needs")).unwrap().flatten().filter(|e| !e.file_name().to_string_lossy().ends_with(".answer.json")).count();
    assert_eq!(cards, 1, "one note for one change (it settles into the quiet stream by itself)");
    assert!(check(&home, 20000.0, false, &|_: &str| Err("it did not answer".into()))[0].starts_with("I couldn't check shop.com:8443"));
    assert_eq!(std::fs::read_dir(home.join("needs")).unwrap().flatten().filter(|e| !e.file_name().to_string_lossy().ends_with(".answer.json")).count(), 1, "a failed look makes no card");
}

#[test]
fn card_names_are_safe_on_windows() {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000;
    let home = std::env::temp_dir().join(format!("watchw-{n}"));
    openrappter::watch::add(&home, "http://127.0.0.1:8080/");
    let page = std::cell::RefCell::new("a".to_string());
    let read = |_: &str| -> Result<String, String> { Ok(page.borrow().clone()) };
    check(&home, 1.0, true, &read); *page.borrow_mut() = "b".into(); check(&home, 2.0, true, &read);
    for e in std::fs::read_dir(home.join("needs")).unwrap().flatten() { assert!(!e.file_name().to_string_lossy().contains(':'), "{:?}", e.file_name()); }
}
