//! Ask as the app's window does and press what the answer brings, for trials with a real AI: `as_the_window <home>`, then on
//! standard input one line for each question: {"words": "...", "files": ["/..."], "key": "a raptr's home, or nothing"}.
//! It prints the answer, each button under it and what that button would open. Nothing is opened, moved or sent.
use openrappter::thread_bridge::{handle, Effect, Sink};
use serde_json::{json, Value};
use std::io::BufRead;
use std::sync::{Arc, Mutex};

/// What the page would get back for one message, and what the app would do.
fn send(home: &std::path::Path, m: Value) -> (Vec<Value>, Vec<String>) {
    let (got, mut does) = (Arc::new(Mutex::new(vec![])), vec![]);
    let to = got.clone();
    let sink: Sink = Box::new(move |s: String| {
        if let Some(v) = s.split_once("rappter.reply(").and_then(|(_, r)| serde_json::from_str(r.strip_suffix(')')?).ok()) { to.lock().unwrap().push(v); }
    });
    for e in handle(home, &m.to_string()) {
        match e { Effect::Background(work) => work(&sink), Effect::Js(s) => sink(s), other => does.push(format!("{other:?}")) }
    }
    let got = got.lock().unwrap().clone();
    (got, does)
}

fn main() {
    let home = std::path::PathBuf::from(std::env::args().nth(1).expect("as_the_window <home>"));
    for line in std::io::stdin().lock().lines().map_while(Result::ok).filter(|l| !l.trim().is_empty()) {
        let mut m: Value = serde_json::from_str(&line).expect("one question in a line of JSON");
        m["id"] = json!("w"); m["t"] = json!(if m["key"].is_string() { "ask-raptr" } else { "desk" });
        println!("ME: {}", m["words"].as_str().unwrap_or(""));
        for r in send(&home, m).0 {
            println!("RAPPTER: {}", r["sentence"].as_str().unwrap_or(""));
            for b in r["read"].as_array().into_iter().flatten() {
                let (back, does) = send(&home, json!({"t": "open-read", "id": "w", "path": b["path"]}));
                let does = if does.is_empty() { format!("NOTHING {back:?}") } else { does.join(", ") };
                println!("  BUTTON {}: {} -> {}", if b["made"] == true { "Made" } else { "From" }, b["name"].as_str().unwrap_or(""), does.chars().take(300).collect::<String>());
            }
            for k in ["page", "filing", "pages", "fix"] { if !r[k].is_null() { println!("  ALSO {k}: {}", r[k].to_string().chars().take(200).collect::<String>()); } }
        }
        println!("--");
        let _ = std::io::Write::flush(&mut std::io::stdout());
    }
}
