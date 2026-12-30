//! "Where do I turn on captions?": finds the button by its name in the front window and puts a mark on it. The person presses
//! it themselves. Two of one name: it says so and never chooses. What stands in the window stays here: the AI gets the name it
//! asked for, or the names of buttons and menus, never the words of a page.
use serde_json::{json, Value};

/// The name without dots, signs and capitals.
pub fn plain(s: &str) -> String {
    s.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// How well a name fits what was asked for: 0 is not at all.
fn fits(name: &str, asked: &str) -> u8 {
    let (n, a) = (plain(name), plain(asked));
    if n.is_empty() || a.is_empty() { return 0; }
    if n == a { return 4; }
    let words: Vec<&str> = n.split(' ').collect();
    let all = a.split(' ').all(|w| words.contains(&w));
    if all && n.starts_with(&a) { return 3; }
    // A long sentence that has the word in it somewhere is no button's name.
    if all && words.len() <= a.split(' ').count() + 4 { return 2; }
    0
}

fn n(v: &Value, k: &str) -> f64 { v[k].as_f64().unwrap_or(0.0) }
/// Within two dots, as a window that did not move.
pub fn same_place(a: &Value, b: &Value) -> bool { ["x", "y", "w", "h"].iter().all(|k| (n(a, k) - n(b, k)).abs() < 2.0) }
fn holds(a: &Value, b: &Value) -> bool {
    let (x, y) = (n(b, "x") + n(b, "w") / 2.0, n(b, "y") + n(b, "h") / 2.0);
    x >= n(a, "x") && x <= n(a, "x") + n(a, "w") && y >= n(a, "y") && y <= n(a, "y") + n(a, "h")
}
/// "top right", as a person would say it.
fn place(look: &Value, t: &Value) -> String {
    let (x, y) = ((n(t, "x") + n(t, "w") / 2.0 - n(look, "x")) / n(look, "w").max(1.0), (n(t, "y") + n(t, "h") / 2.0 - n(look, "y")) / n(look, "h").max(1.0));
    let third = |v: f64, a, b, c| if v < 0.34 { a } else if v > 0.66 { c } else { b };
    match (third(y, "top", "", "bottom"), third(x, "left", "", "right")) { ("", "") => "in the middle".into(), (a, "") => a.into(), ("", b) => b.into(), (a, b) => format!("{a} {b}") }
}

/// The three buttons every window has, which say nothing about what is in it.
fn own_buttons(t: &Value) -> bool { ["close button", "minimize button", "minimise button", "zoom button", "full screen button"].contains(&plain(t["name"].as_str().unwrap_or("")).as_str()) }

/// Which thing is meant. `mark` is what the mark goes on, and is for the program itself, not for the AI.
pub fn find(look: &Value, names: &[String], which: usize) -> Value {
    let none = vec![];
    let things = look["things"].as_array().unwrap_or(&none);
    let menus = look["menus"].as_array().unwrap_or(&none);
    let app = look["app"].as_str().unwrap_or("");
    for asked in names {
        // What can be pressed comes before a menu, and a menu before plain words.
        for group in ["press", "menu", "words"] {
            let mut hit: Vec<(u8, &Value)> = if group == "menu" {
                menus.iter().map(|m| (m["path"].as_array().and_then(|p| p.last()).and_then(Value::as_str).map(|l| fits(l, asked)).unwrap_or(0), m)).collect()
            } else { things.iter().filter(|t| (t["kind"] == "words") == (group == "words")).map(|t| (fits(t["name"].as_str().unwrap_or(""), asked), t)).collect() };
            let best = hit.iter().map(|h| h.0).max().unwrap_or(0);
            if best == 0 { continue; }
            hit.retain(|h| h.0 == best);
            let mut one: Vec<&Value> = vec![];
            // A button inside a button of the same name is one button.
            for (_, t) in hit { if group == "menu" { if !one.iter().any(|o| o["path"] == t["path"]) { one.push(t); } } else if !one.iter().any(|o| holds(o, t) || holds(t, o)) { one.push(t); } }
            one.sort_by(|a, b| n(a, "y").total_cmp(&n(b, "y")).then(n(a, "x").total_cmp(&n(b, "x"))));
            let t = if one.len() == 1 { one[0] } else if which >= 1 && which <= one.len() { one[which - 1] } else {
                let list: Vec<Value> = one.iter().take(12).enumerate().map(|(i, t)| if group == "menu" { json!({"which": i + 1, "menu": t["path"]}) } else { json!({"which": i + 1, "name": t["name"], "kind": t["kind"], "place": place(look, t)}) }).collect();
                return json!({"several": list, "count": one.len(), "counted": "from the top down, then from left to right", "app": app});
            };
            let off = t["on"] == false;
            let mut said = if group == "menu" {
                let p: Vec<&str> = t["path"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
                json!({"name": p[0], "kind": "menu", "then": p[1..].to_vec(), "app": app})
            } else { json!({"name": t["name"], "kind": t["kind"], "place": place(look, t), "app": app}) };
            if one.len() > 1 { said["which_one"] = json!(format!("number {which} of {}, counted from the top down, then from left to right", one.len())); }
            if off { said["greyed_out"] = json!(true); }
            said["mark"] = json!({"pid": look["pid"], "window": look["window"], "name": said["name"], "menu": group == "menu", "x": t["x"], "y": t["y"], "w": t["w"], "h": t["h"]});
            return said;
        }
    }
    // Names of buttons and menus only. Rows, links, fields and words may be somebody's letters, and so may lists of recent things.
    let mut near: Vec<String> = vec![];
    let mut add = |s: String| if s.chars().count() <= 40 && near.len() < 80 && !near.contains(&s) { near.push(s) };
    for t in things { if ["button", "checkbox", "choice", "menu button", "slider", "switch", "tab"].iter().any(|k| t["kind"] == *k) { add(t["name"].as_str().unwrap_or("").into()); } }
    for m in menus {
        let p: Vec<&str> = m["path"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let own = p.first().is_some_and(|f| ["history", "bookmarks", "favorites", "window", "tab"].contains(&plain(f).as_str()));
        if p.len() == 2 && !own { add(p.join(" > ")); }
    }
    // Some programs show nothing of what is in their window. Then "it isn't there" would be a guess.
    let mut said = json!({"none": true, "app": app, "there": near});
    if things.iter().filter(|t| !(own_buttons(t) || t["kind"] == "words")).count() == 0 { said["shut"] = json!(format!("{app} doesn't show me what is in its window, only its menus. So I can't tell whether the button is there.")); }
    said
}

pub fn look() -> Value {
    if let Some(f) = std::env::var_os("OPENRAPPTER_WINDOW_FAKE") { return std::fs::read_to_string(f).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({"none": true})); }
    if !crate::no_ui::allowed() { return json!({"none": true}); }
    crate::senses::look(std::env::var("OPENRAPPTER_WINDOW_OF").ok().and_then(|p| p.parse().ok()).unwrap_or(0)).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({"here": false}))
}

/// Starts the mark in a program of its own, and waits until it says that it stands.
fn mark(m: &Value) -> bool {
    if !crate::no_ui::allowed() { eprintln!("would mark: {m}"); return true; }
    use std::io::{BufRead, Write};
    let Ok(me) = std::env::current_exe() else { return false };
    let Ok(mut c) = std::process::Command::new(me).arg("--mark").stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn() else { return false };
    if let Some(mut i) = c.stdin.take() { let _ = i.write_all(m.to_string().as_bytes()); }
    let mut line = String::new();
    c.stdout.take().map(|o| std::io::BufReader::new(o).read_line(&mut line)).is_some_and(|r| r.is_ok()) && line.trim() == "shown"
}

fn shown() { use std::io::Write; println!("shown"); let _ = std::io::stdout().flush(); }

/// `--show-where` reads {"names": [...], "which": 2} and answers; `--mark` is the mark itself.
pub fn command(args: &[String]) -> Option<i32> {
    let read = || { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut s); serde_json::from_str::<Value>(&s).unwrap_or(Value::Null) };
    if args.iter().any(|a| a == "--mark") { let m = read(); return Some(if crate::no_ui::allowed() { crate::senses::mark(&m, 7.0, shown) } else { 2 }); }
    args.iter().position(|a| a == "--show-where")?;
    let ask = read();
    let names: Vec<String> = ask["names"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).filter(|s| !plain(s).is_empty()).take(8).collect();
    println!("{}", answer(&look(), &names, ask["which"].as_u64().unwrap_or(0) as usize, mark));
    Some(0)
}

fn answer(look: &Value, names: &[String], which: usize, mark: impl Fn(&Value) -> bool) -> Value {
    if names.is_empty() { return json!({"error": "Say the name of the button, as it stands on it."}); }
    if look["here"] == false { return json!({"error": "Showing a button works on a Mac so far."}); }
    if look["need"] == "accessibility" { return json!({"error": "I may not see the buttons of other programs yet. The person can turn it on in System Settings, Privacy & Security, Accessibility: OpenRappter."}); }
    if look["need"] == "unlocked" { return json!({"error": "The screen is locked, so I see no window."}); }
    if look["none"] == true { return json!({"error": "There is no window in front. Ask them to bring it to the front, and to ask again."}); }
    let mut said = find(look, names, which);
    let Some(m) = said.as_object_mut().and_then(|o| o.remove("mark")) else { return said };
    if mark(&m) { said["marked"] = json!(true); said } else { json!({"error": "It was there, but the window changed before I could mark it. Try once more.", "name": said["name"], "app": said["app"]}) }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn window() -> Value {
        json!({"app": "Notes", "pid": 7, "window": 9, "x": 0.0, "y": 0.0, "w": 900.0, "h": 600.0, "things": [
            {"name": "Save", "kind": "button", "x": 800.0, "y": 20.0, "w": 60.0, "h": 24.0, "on": true},
            {"name": "Save", "kind": "button", "x": 802.0, "y": 22.0, "w": 56.0, "h": 20.0, "on": true},
            {"name": "Delete", "kind": "button", "x": 100.0, "y": 200.0, "w": 60.0, "h": 24.0},
            {"name": "Delete", "kind": "button", "x": 100.0, "y": 300.0, "w": 60.0, "h": 24.0, "on": false},
            {"name": "Show captions", "kind": "checkbox", "x": 400.0, "y": 560.0, "w": 90.0, "h": 20.0},
            {"name": "Mum's birthday is a secret, do not save it here or tell her anything", "kind": "words", "x": 200.0, "y": 100.0, "w": 400.0, "h": 20.0},
            {"name": "Letter to Dr. Example", "kind": "link", "x": 10.0, "y": 100.0, "w": 80.0, "h": 20.0}],
            "menus": [{"path": ["File"], "x": 60.0, "y": 0.0, "w": 40.0, "h": 24.0}, {"path": ["File", "Export To…"], "x": 60.0, "y": 0.0, "w": 40.0, "h": 24.0, "on": true},
                {"path": ["File", "Open Recent", "Divorce.pages"], "x": 60.0, "y": 0.0, "w": 40.0, "h": 24.0}, {"path": ["History", "My clinic"], "x": 160.0, "y": 0.0, "w": 40.0, "h": 24.0}]})
    }
    fn ask(names: &[&str], which: usize) -> Value { answer(&window(), &names.iter().map(|s| s.to_string()).collect::<Vec<_>>(), which, |_| true) }

    #[test] fn it_marks_the_one_that_was_meant() {
        let s = ask(&["save"], 0);
        assert_eq!((s["marked"].as_bool(), s["name"].as_str(), s["place"].as_str()), (Some(true), Some("Save"), Some("top right")), "a button in a button is one: {s}");
        assert!(s.get("mark").is_none(), "numbers are not for the AI: {s}");
        assert_eq!(ask(&["subtitles", "captions"], 0)["name"], "Show captions", "the second name, when the first is not there");
    }
    #[test] fn two_of_a_name_are_not_guessed() {
        let s = ask(&["Delete"], 0);
        assert!(s["marked"].is_null() && s["count"] == 2 && s["several"][1]["which"] == 2, "{s}");
        let s = ask(&["Delete"], 2);
        assert!(s["marked"] == true && s["greyed_out"] == true && s["which_one"].as_str().unwrap().starts_with("number 2 of 2"), "the second one, and that it can't be pressed now: {s}");
    }
    #[test] fn a_menu_tells_the_way() {
        let s = ask(&["Export to"], 0);
        assert_eq!((s["name"].as_str(), s["kind"].as_str(), s["then"][0].as_str()), (Some("File"), Some("menu"), Some("Export To…")), "{s}");
    }
    #[test] fn what_stands_in_the_window_stays_here() {
        let s = ask(&["frobnicate"], 0);
        assert!(s["none"] == true && s["there"].as_array().unwrap().contains(&json!("File > Export To…")), "{s}");
        for private in ["birthday", "Example", "Divorce", "clinic"] { assert!(!s.to_string().contains(private), "{private}: {s}"); }
    }
    #[test] fn a_shut_window_is_not_an_empty_one() {
        let mut w = window(); w["things"] = json!([{"name": "close button", "kind": "button", "x": 1.0, "y": 1.0, "w": 9.0, "h": 9.0}]);
        let s = answer(&w, &["Save".to_string()], 0, |_| true);
        assert!(s["none"] == true && s["shut"].as_str().unwrap().contains("Notes doesn't show me"), "{s}");
        assert!(ask(&["frobnicate"], 0)["shut"].is_null(), "a window that shows its buttons is not shut");
    }
    #[test] fn no_mark_is_never_called_one() {
        let s = answer(&window(), &["Save".to_string()], 0, |_| false);
        assert!(s["marked"].is_null() && s["error"].as_str().unwrap().contains("changed"), "{s}");
        assert!(answer(&json!({"need": "accessibility"}), &["Save".to_string()], 0, |_| true)["error"].as_str().unwrap().contains("Accessibility"));
        assert!(answer(&json!({"none": true}), &["Save".to_string()], 0, |_| true)["error"].as_str().unwrap().contains("no window"));
    }
}
