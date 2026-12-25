//! Presses one button in the window in front, by its name, without the mouse (deck card "The First Press").
//!
//! Its guards come with it or not at all. Only a few buttons that are known to do no harm are pressed without a word; for
//! every other one the person sees a card in the chat, with what it would act on, and says yes there. No AI can say it for
//! them. Right before the press it looks again: another title, another row picked, another button in that place, and the yes
//! no longer counts. Escape ends a row of presses. A press is never repeated because nothing seemed to happen.
//! The card waits as `<home>/mind/presses/press-<n>.json`.
use crate::show_where::{find, look, plain, same_place};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Nobody can finish a list of harmless buttons, so this one is short. "Close" can throw away work and "Next" can be the last
/// step of a checkout: they ask.
const HARMLESS: &[&str] = &["next page", "previous page", "show more", "show less", "play", "pause", "zoom in", "zoom out", "nächste seite", "vorherige seite", "mehr anzeigen", "weniger anzeigen", "abspielen", "wiedergabe"];
/// Where the person's keys, permissions and money sign-ins are, only they press.
const NOT_MINE: &[&str] = &["system settings", "systemeinstellungen", "system preferences", "keychain access", "schlüsselbundverwaltung", "passwords", "passwörter", "securityagent", "coreautha", "usernotificationcenter", "installer", "installationsprogramm", "1password", "bitwarden"];
const LOCKED: &str = "The screen is locked, so I see no window and press nothing.";
const PRESSABLE: &[&str] = &["button", "checkbox", "choice", "switch", "tab", "link", "arrow"];
const MOST: u64 = 20;
/// A card nobody answered in this time is about a window of long ago.
const WAITS: f64 = 600.0;

fn harmless(t: &Value) -> bool { t["kind"] == "button" && HARMLESS.contains(&plain(t["name"].as_str().unwrap_or("")).as_str()) }

/// What the yes is for: the button, and all around it that gives it its meaning.
fn facts(look: &Value, t: &Value) -> Value {
    let same = look["things"].as_array().into_iter().flatten().filter(|o| o["name"] == t["name"] && o["kind"] == t["kind"]).count();
    json!({"pid": look["pid"], "window": look["window"], "app": look["app"], "title": look["title"], "picked": look["picked"], "same": same, "name": t["name"], "kind": t["kind"], "x": t["x"], "y": t["y"], "w": t["w"], "h": t["h"]})
}
/// Is it still the thing that was shown on the card?
fn unchanged(was: &Value, look: &Value) -> bool {
    look["things"].as_array().into_iter().flatten().any(|t| {
        let now = facts(look, t);
        ["pid", "window", "title", "picked", "same", "name", "kind"].iter().all(|k| was[*k] == now[*k]) && same_place(was, &now) && t["on"] != false
    })
}

fn dir(home: &Path) -> PathBuf { home.join("mind").join("presses") }
fn is_id(id: &str) -> bool { id.strip_prefix("press-").is_some_and(|n| !n.is_empty() && n.len() < 40 && n.bytes().all(|b| b.is_ascii_digit())) }
fn get(home: &Path, id: &str) -> Option<Value> { if !is_id(id) { return None; } serde_json::from_slice(&std::fs::read(dir(home).join(format!("{id}.json"))).ok()?).ok() }
fn save(home: &Path, v: &Value) -> bool {
    let Some(id) = v["id"].as_str().filter(|i| is_id(i)) else { return false };
    std::fs::create_dir_all(dir(home)).is_ok() && crate::kept::write_private(&dir(home).join(format!("{id}.json")), v.to_string().as_bytes()).is_ok()
}
/// Only one question stands at a time. What was answered or grew old is not kept: it names what was in somebody's window.
fn ask(home: &Path, what: Value, again: bool) -> Option<Value> {
    for e in std::fs::read_dir(dir(home)).into_iter().flatten().flatten() { let _ = std::fs::remove_file(e.path()); }
    let now = crate::jobs::now();
    let v = json!({"id": format!("press-{}", (now * 1000.0) as u64), "at": now, "what": what, "again": again, "shown": false});
    save(home, &v).then_some(v)
}
/// The card, for the person only: the AI never learns the window's title or what is picked in it.
fn card(v: &Value) -> Value {
    let w = &v["what"]; let s = |k: &str| w[k].as_str().unwrap_or("").to_string();
    let picked: Vec<&str> = w["picked"].as_array().into_iter().flatten().filter_map(Value::as_str).take(4).collect();
    json!({"key": v["id"], "name": s("name"), "app": s("app"), "title": s("title"), "picked": picked})
}
fn open(home: &Path) -> Option<Value> {
    std::fs::read_dir(dir(home)).into_iter().flatten().flatten().find_map(|e| {
        let v = get(home, e.file_name().to_str()?.strip_suffix(".json")?)?;
        if crate::jobs::now() - v["at"].as_f64().unwrap_or(0.0) < WAITS { return Some(v); }
        let _ = std::fs::remove_file(e.path()); None   // nobody answered: what was in that window is not kept
    })
}
/// What was asked in this turn, for under the answer: once.
pub fn fresh(home: &Path) -> Option<Value> { let mut v = open(home).filter(|v| v["shown"] == false)?; v["shown"] = json!(true); save(home, &v); Some(card(&v)) }
/// A question that never stood under an answer (it was asked by voice): it waits with the rest.
pub fn waiting(home: &Path) -> Option<Value> { open(home).filter(|v| v["shown"] == false).map(|v| card(&v)) }

/// The hands: how it looks, how it presses (0 done, 1 not sure, 2 changed, 3 refused), and a pause that says whether Escape came.
pub struct Hands<'a> { pub look: &'a mut dyn FnMut() -> Value, pub press: &'a mut dyn FnMut(&Value) -> i32, pub escape: &'a mut dyn FnMut() -> bool }

fn seen(look: &Value) -> Value { json!([look["window"], look["title"], look["things"], look["picked"]]) }

/// Presses it, as often as was asked, looking again before each.
fn row(first: &Value, times: u64, h: &mut Hands) -> Value {
    let (mut was, mut did) = (first.clone(), 0);
    let end = |did: u64, why: &str| json!({"pressed": did, "of": times, "stopped": why});
    while did < times {
        if (h.escape)() { return end(did, "The person pressed Escape."); }
        let now = (h.look)();
        if !unchanged(&was, &now) { return end(did, "The window changed, so I pressed no more."); }
        match (h.press)(&was) { 0 | 1 => did += 1, 2 => return end(did, "The window changed, so I pressed no more."), _ => return end(did, "That program doesn't let me press it.") }
        if (h.escape)() && did < times { return end(did, "The person pressed Escape."); }
        let after = (h.look)();
        if seen(&after) == seen(&now) {
            return if did == times { json!({"pressed": did, "of": times, "nothing_seen": true}) } else { end(did, "Nothing I can see changed, so I didn't press again.") };
        }
        // A next page has a title of its own. The program, the window and the button have to be the same.
        if did < times {
            let same = after["things"].as_array().into_iter().flatten().find(|t| t["name"] == was["name"] && t["kind"] == was["kind"] && t["on"] != false);
            match same { Some(t) if after["pid"] == was["pid"] && after["window"] == was["window"] => was = facts(&after, t), _ => return end(did, "The button isn't there any more.") }
        }
    }
    json!({"pressed": did, "of": times})
}

/// Pressed is pressed: it stands in the Record, and in the list of what was done (did.rs), without a way back.
fn wrote(home: &Path, r: &Value, name: &str, app: &str) {
    let n = r["pressed"].as_u64().unwrap_or(0);
    if n > 0 { let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", crate::did::PRESSED, &format!("Pressed \"{name}\" in {app}{}", if n > 1 { format!(", {n} times") } else { String::new() }))); }
}

fn cannot(look: &Value) -> Option<Value> {
    if look["here"] == false { return Some(json!({"error": "Pressing a button works on a Mac so far."})); }
    if look["need"] == "accessibility" { return Some(json!({"error": "I may not press anything in other programs yet. The person can turn it on in System Settings, Privacy & Security, Accessibility: OpenRappter."})); }
    if look["need"] == "unlocked" { return Some(json!({"error": LOCKED})); }
    if look["none"] == true { return Some(json!({"error": "There is no window in front. Ask them to bring it to the front, and to ask again."})); }
    let app = plain(look["app"].as_str().unwrap_or(""));
    NOT_MINE.contains(&app.as_str()).then(|| json!({"error": "In there only the person presses: it is where their permissions and passwords are. You can show them where it is."}))
}

/// What the ability asks for: pressed when it is harmless, else a card for the person.
fn wish(home: &Path, names: &[String], which: usize, times: u64, h: &mut Hands) -> Value {
    if names.is_empty() { return json!({"error": "Say the name of the button, as it stands on it."}); }
    let now = (h.look)();
    if let Some(e) = cannot(&now) { return e; }
    let mut said = find(&now, names, which);
    let Some(m) = said.as_object_mut().and_then(|o| o.remove("mark")) else { return said };
    let Some(t) = now["things"].as_array().into_iter().flatten().find(|t| t["name"] == m["name"] && t["kind"] == said["kind"] && same_place(t, &m)).filter(|t| PRESSABLE.iter().any(|k| t["kind"] == *k)) else {
        return json!({"error": "That is no button I can press. You can show them where it is.", "name": said["name"], "kind": said["kind"], "then": said["then"]});
    };
    if t["on"] == false { return json!({"error": "It is greyed out, so it can't be pressed now.", "name": said["name"]}); }
    let what = facts(&now, t);
    if harmless(t) {
        let mut r = row(&what, times.clamp(1, MOST), h);
        r["name"] = said["name"].clone(); r["app"] = said["app"].clone();
        wrote(home, &r, r["name"].as_str().unwrap_or(""), r["app"].as_str().unwrap_or(""));
        return r;
    }
    match ask(home, what, false) {
        Some(_) => json!({"asked": true, "name": said["name"], "app": said["app"], "note": "Nothing is pressed yet. The person sees a card in the chat window and says yes or no there; you can't. Say in one line what you would press, not that it is done."}),
        None => json!({"error": "I could not write my question down, so I pressed nothing."}),
    }
}

/// The person's word on the card.
fn answered(home: &Path, id: &str, yes: bool, h: &mut Hands) -> Value {
    let Some(v) = get(home, id) else { return json!({"ok": true, "sentence": "That question is too old now. Nothing was pressed."}) };
    let _ = std::fs::remove_file(dir(home).join(format!("{id}.json")));   // it holds for one press, whatever comes of it
    if !yes { return json!({"ok": true, "sentence": "Nothing was pressed."}); }
    if crate::jobs::now() - v["at"].as_f64().unwrap_or(0.0) >= WAITS { return json!({"ok": true, "sentence": "That question is too old now. Nothing was pressed."}); }
    let was = &v["what"]; let (name, app) = (was["name"].as_str().unwrap_or(""), was["app"].as_str().unwrap_or(""));
    let now = (h.look)();
    if now["need"] == "unlocked" { return json!({"ok": true, "sentence": LOCKED}); }
    if cannot(&now).is_none() && unchanged(was, &now) {
        let r = row(was, 1, h); wrote(home, &r, name, app);
        if r["pressed"] == 1 { return json!({"ok": true, "pressed": true, "sentence": if r["nothing_seen"] == true { format!("Pressed \"{name}\" in {app}, once. I can't see that anything changed.") } else { format!("Pressed \"{name}\" in {app}.") }}); }
        return json!({"ok": true, "sentence": format!("Nothing was pressed. {}", r["stopped"].as_str().unwrap_or(""))});
    }
    // Once more, with what is there now. After that it stops: nobody is asked for ever.
    if v["again"] != true && cannot(&now).is_none() && now["pid"] == was["pid"] {
        let same: Vec<&Value> = now["things"].as_array().into_iter().flatten().filter(|t| t["name"] == was["name"] && t["kind"] == was["kind"] && t["on"] != false).collect();
        if let [t] = same[..] { if let Some(mut a) = ask(home, facts(&now, t), true) {
            a["shown"] = json!(true); save(home, &a);
            return json!({"ok": true, "sentence": "The window changed since I asked, so I pressed nothing.", "press": card(&a)});
        } }
    }
    json!({"ok": true, "sentence": "The window changed since I asked, so I pressed nothing. Ask me again when it is as you want it."})
}

fn with_hands<T>(f: impl FnOnce(&mut Hands) -> T) -> T {
    let pretend = std::env::var_os("OPENRAPPTER_WINDOW_FAKE").is_some() || !crate::no_ui::allowed();
    let mut press = |m: &Value| if pretend { eprintln!("would press: {}", m["name"]); 0 } else { crate::senses::press(m) };
    // Seven tenths of a second for the window to follow, with an eye on Escape.
    let mut escape = || (0..35).any(|_| { std::thread::sleep(std::time::Duration::from_millis(20)); !pretend && crate::senses::escape() });
    f(&mut Hands { look: &mut look, press: &mut press, escape: &mut escape })
}

/// The window's words, `press-yes` and `press-no`. They come from there and from nowhere else.
pub fn handle(home: &Path, m: &Value) -> Value {
    let v = with_hands(|h| answered(home, m["key"].as_str().unwrap_or(""), m["t"] == "press-yes", h));
    if let Some(s) = v["sentence"].as_str() { crate::transcript::add(home, crate::chat::WINDOW, s); }
    v
}

/// `openrappter --press` reads {"names": [...], "which": 2, "times": 3}: for the PressButton ability.
pub fn command(home: &Path, args: &[String]) -> Option<i32> {
    args.iter().position(|a| a == "--press")?;
    let ask: Value = std::io::read_to_string(std::io::stdin()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let names: Vec<String> = ask["names"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).filter(|s| !plain(s).is_empty()).take(8).collect();
    // A long job, another program or another computer presses nothing on their screen.
    let here = std::env::var("OPENRAPPTER_HERE").is_ok_and(|h| h == "1") && crate::play::who_here(home).1.is_empty();
    let said = if !here { json!({"error": "I press buttons only while the person is talking to me here. Nothing was pressed."}) }
        else { with_hands(|h| wish(home, &names, ask["which"].as_u64().unwrap_or(0) as usize, ask["times"].as_u64().unwrap_or(1), h)) };
    println!("{said}");
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    fn b(name: &str, x: f64) -> Value { json!({"name": name, "kind": "button", "x": x, "y": 10.0, "w": 60.0, "h": 20.0, "on": true}) }
    fn shop(title: &str, picked: &[&str], names: &[&str]) -> Value {
        json!({"app": "Shop", "pid": 7, "window": 9, "x": 0.0, "y": 0.0, "w": 900.0, "h": 600.0, "title": title, "picked": picked, "menus": [{"path": ["File", "Pay later"], "x": 1.0, "y": 0.0, "w": 9.0, "h": 9.0}],
            "things": names.iter().enumerate().map(|(i, n)| b(n, 100.0 * i as f64)).collect::<Vec<_>>()})
    }
    fn home(name: &str) -> PathBuf { let h = std::env::temp_dir().join(format!("press-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); h }
    /// Looks at each window in turn, the last one for ever; what was pressed; Escape at the so-manieth pause.
    fn play<T>(looks: Vec<Value>, escape_at: usize, f: impl FnOnce(&mut Hands) -> T) -> (T, Vec<String>) {
        let (n, pauses, did) = (RefCell::new(0), RefCell::new(0), RefCell::new(vec![]));
        let r = f(&mut Hands { look: &mut || { let mut n = n.borrow_mut(); *n += 1; looks[(*n - 1).min(looks.len() - 1)].clone() },
            press: &mut |m| { did.borrow_mut().push(m["name"].as_str().unwrap().to_string()); 0 },
            escape: &mut || { *pauses.borrow_mut() += 1; *pauses.borrow() == escape_at } });
        (r, did.into_inner())
    }
    fn names(n: &str) -> Vec<String> { vec![n.to_string()] }

    #[test] fn only_the_harmless_one_is_pressed_without_a_card() {
        let h = home("card"); let w = shop("Checkout", &["Invoice 12"], &["Pay", "OK", "Kaufen", "image", "Next page", "Close", "Next", "Done"]);
        for n in ["Pay", "OK", "Kaufen", "image", "Close", "Done"] {
            let (r, did) = play(vec![w.clone()], 0, |x| wish(&h, &names(n), 0, 1, x));
            assert!(r["asked"] == true && did.is_empty(), "{n}: {r}");
            assert!(!r.to_string().contains("Checkout") && !r.to_string().contains("Invoice"), "the AI learns nothing of the window: {r}");
            let c = fresh(&h).unwrap(); assert_eq!((c["name"].as_str(), c["title"].as_str(), c["picked"][0].as_str()), (Some(n), Some("Checkout"), Some("Invoice 12")));
            assert!(fresh(&h).is_none(), "it stands there once");
        }
        let (r, did) = play(vec![w.clone(), w.clone(), shop("Page 2", &[], &["Next page"])], 0, |x| wish(&h, &names("next page"), 0, 1, x));
        assert!(r["pressed"] == 1 && did == ["Next page"], "{r}");
        let _ = std::fs::remove_dir_all(h);
    }
    #[test] fn a_yes_holds_only_for_what_was_on_the_card() {
        let w = shop("Checkout", &["Invoice 12"], &["Pay", "Delete"]);
        for (n, now) in [("title", shop("Another", &["Invoice 12"], &["Pay", "Delete"])), ("row", shop("Checkout", &["Invoice 13"], &["Pay", "Delete"])), ("swap", shop("Checkout", &["Invoice 12"], &["Delete", "Pay"])),
            ("two", shop("Checkout", &["Invoice 12"], &["Pay", "Pay"])), ("gone", shop("Checkout", &["Invoice 12"], &["Buy", "Delete"])), ("other", { let mut o = w.clone(); o["window"] = json!(10); o })] {
            let h = home(n); play(vec![w.clone()], 0, |x| wish(&h, &names("Pay"), 0, 1, x)); let c = fresh(&h).unwrap();
            let (r, did) = play(vec![now.clone()], 0, |x| answered(&h, c["key"].as_str().unwrap(), true, x));
            assert!(did.is_empty() && r["sentence"].as_str().unwrap().contains("pressed nothing"), "{n}: {r}");
            // It asks once more when the button is still there, and then no more.
            if let Some(k) = r["press"]["key"].as_str() {
                let (r, did) = play(vec![w.clone()], 0, |x| answered(&h, k, true, x));
                assert!(did.is_empty() && r["press"].is_null(), "{n}: {r}");
            } else { assert!(["two", "gone"].contains(&n), "{n}: {r}"); }
            let _ = std::fs::remove_dir_all(h);
        }
    }
    #[test] fn a_yes_presses_once_and_a_no_never() {
        let h = home("yes"); let w = shop("Checkout", &[], &["Pay"]);
        play(vec![w.clone()], 0, |x| wish(&h, &names("Pay"), 0, 5, x)); let k = fresh(&h).unwrap()["key"].as_str().unwrap().to_string();
        let (r, did) = play(vec![w.clone()], 0, |x| answered(&h, &k, true, x));
        assert_eq!((did.len(), r["sentence"].as_str()), (1, Some("Pressed \"Pay\" in Shop, once. I can't see that anything changed.")));
        let (r, did) = play(vec![w.clone()], 0, |x| answered(&h, &k, true, x));
        assert!(did.is_empty() && r["sentence"].as_str().unwrap().contains("too old"), "a yes counts once: {r}");
        play(vec![w.clone()], 0, |x| wish(&h, &names("Pay"), 0, 1, x)); let k = fresh(&h).unwrap()["key"].as_str().unwrap().to_string();
        assert!(play(vec![w], 0, |x| answered(&h, &k, false, x)).1.is_empty());
        assert!(!h.join("mind/presses").read_dir().unwrap().any(|_| true), "nothing of the window is kept");
        let mut old = ask(&h, json!({"name": "Pay", "title": "Checkout"}), false).unwrap(); old["at"] = json!(crate::jobs::now() - WAITS - 1.0); save(&h, &old);
        assert!(waiting(&h).is_none() && !h.join("mind/presses").read_dir().unwrap().any(|_| true), "nor of a question that nobody answered");
        assert!(play(vec![Value::Null], 0, |x| answered(&h, "../../x", true, x)).1.is_empty());
        let _ = std::fs::remove_dir_all(h);
    }
    #[test] fn escape_ends_a_row_and_it_says_how_far_it_came() {
        let h = home("esc"); let page = |n: usize| shop(&format!("Page {n}"), &[], &["Next page"]);
        // Before each press and after each: the fourth pause is the one after the second press.
        let looks = vec![page(1), page(1), page(2), page(2), page(3), page(3), page(4)];
        let (r, did) = play(looks.clone(), 4, |x| wish(&h, &names("Next page"), 0, 5, x));
        assert_eq!((did.len(), r["pressed"].as_u64(), r["of"].as_u64(), r["stopped"].as_str()), (2, Some(2), Some(5), Some("The person pressed Escape.")));
        let (r, did) = play(vec![page(1)], 0, |x| wish(&h, &names("Next page"), 0, 5, x));
        assert!(did.len() == 1 && r["stopped"].as_str().unwrap().contains("didn't press again"), "nothing happened, so no second time: {r}");
        let _ = std::fs::remove_dir_all(h);
    }
    #[test] fn some_places_are_only_the_person_s() {
        let h = home("own"); let mut w = shop("Privacy", &[], &["Allow"]); w["app"] = json!("System Settings");
        let (r, did) = play(vec![w], 0, |x| wish(&h, &names("Allow"), 0, 1, x));
        assert!(did.is_empty() && r["error"].as_str().unwrap().contains("only the person") && fresh(&h).is_none(), "{r}");
        let (r, did) = play(vec![json!({"need": "unlocked"})], 0, |x| wish(&h, &names("Pay"), 0, 1, x));
        assert!(did.is_empty() && r["error"] == LOCKED, "{r}");
        let (r, _) = play(vec![shop("a", &[], &["Pay"])], 0, |x| wish(&h, &names("Pay later"), 0, 1, x));
        assert!(r["error"].as_str().unwrap().contains("no button"), "a menu is shown, not pressed: {r}");
        let (r, _) = play(vec![shop("a", &[], &["Delete", "Delete"])], 0, |x| wish(&h, &names("Delete"), 0, 1, x));
        assert!(r["count"] == 2 && r["asked"].is_null(), "two of a name: which one? {r}");
        let _ = std::fs::remove_dir_all(h);
    }
    /// By hand only, in a test window of one's own: OPENRAPPTER_WINDOW_OF=<pid> cargo test --lib press::tests::with_real_hands -- --ignored --nocapture
    #[test] #[ignore] fn with_real_hands() {
        assert!(std::env::var_os("OPENRAPPTER_WINDOW_OF").is_some() && crate::no_ui::allowed(), "only in a window of one's own");
        let h = home("real"); let say = |w: &str, v: &Value| println!("{w}: {v}");
        let asked = |n: &str| { let r = with_hands(|x| wish(&h, &names(n), 0, 3, x)); say(n, &r); fresh(&h) };
        assert!(asked("Next page").is_none());
        for (n, yes) in [("Pay", true), ("Nothing", true), ("Remove", false), ("Pay", true)] {
            let Some(c) = asked(n) else { continue }; say("card", &c);
            // The window changes by itself between the last card and its yes, when it is told to.
            if n == "Pay" { std::thread::sleep(std::time::Duration::from_millis(1500)); }
            say(if yes { "yes" } else { "no" }, &with_hands(|x| answered(&h, c["key"].as_str().unwrap(), yes, x)));
        }
        let _ = std::fs::remove_dir_all(h);
    }
}
