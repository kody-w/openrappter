//! What stands behind the window's page, without the window: `behind_the_page`, with HOME and OPENRAPPTER_OWN_PORT of a copy
//! whose `/chat` runs (`--mind-serve`). A line on standard input is one message of ui/chat.html; a line on standard output is
//! `JS <what the page is told>` or `DID <what the app would do outside its window>`. Nothing is opened, played or sent.
//! tests/ui/real_window.py puts the real page in front of it.
use openrappter::{chat, needs::NeedsQueue, thread_bridge::{handle, new_items, Effect, Sink}};
use serde_json::json;
use std::io::{BufRead, Write};
use std::time::{Duration, Instant};

fn say(kind: &str, words: &str) { let mut o = std::io::stdout().lock(); let _ = writeln!(o, "{kind} {}", words.replace('\n', " ")); let _ = o.flush(); }

fn main() {
    let home = openrappter::record::default_home();
    let (to, lines) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || for l in std::io::stdin().lock().lines().map_while(Result::ok) { if to.send(l).is_err() { break; } });
    let (mut cards, mut seen, mut told, mut jobs, mut looked) = (NeedsQueue::new(None), vec![], json!(null), None, Instant::now());
    let _ = new_items(&home, &mut seen);
    loop {
        let raw = match lines.recv_timeout(Duration::from_millis(200)) {
            Ok(l) => Some(l), Err(std::sync::mpsc::RecvTimeoutError::Timeout) => None, Err(_) => return,
        };
        for e in raw.iter().flat_map(|r| handle(&home, r)) {
            match e {
                Effect::Js(js) => say("JS", &js),
                Effect::Background(job) => { std::thread::spawn(move || { let sink: Sink = Box::new(|js| say("JS", &js)); job(&sink); }); }
                Effect::Answer { need, label } => {
                    let hit = cards.needs.iter().find(|n| n.id == need).cloned().and_then(|n| n.opts.iter().find(|o| o.label == label).cloned().map(|o| (n, o)));
                    if let Some((n, o)) = hit { cards.answer(&n, &o); say("DID", &format!("answered \"{}\" with {}", n.title, o.label)); }
                }
                Effect::Badge(_) => {}
                other => say("DID", &format!("{other:?}")),
            }
        }
        if looked.elapsed() < Duration::from_secs(1) { continue; }
        looked = Instant::now();
        cards.reload();
        let need = cards.top().filter(|n| !n.is_quiet()).map(|n| json!({"id": n.id, "line": n.title, "why": n.ctx, "options": n.opts.iter().map(|o| &o.label).collect::<Vec<_>>()}));
        let now = json!({"type": "need", "need": need});
        if now != told { say("JS", &chat::event_script(&now)); told = now; }
        let n = (openrappter::play::all(&home).iter().filter(|p| p.live()).count(), openrappter::clock::all(&home).len());
        if jobs != Some(n) { say("JS", &chat::event_script(&json!({"type": "jobs", "n": n.0, "planned": n.1}))); jobs = Some(n); }
        for js in new_items(&home, &mut seen).0 { say("JS", &js); }
    }
}
