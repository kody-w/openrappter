//! One real talk to a Brainstem: `ask_mind <address> <words>`. Prints how the Brainstem is and what it said.
use openrappter::mind::MindClient;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mind = MindClient::with_timeout(a.get(1).map(String::as_str).unwrap_or("http://127.0.0.1:7071"), std::time::Duration::from_secs(180));
    match mind.health() { Ok(h) => println!("mind: {} version {} with {} agents", h.status, h.version, h.agent_count), Err(e) => { println!("no mind: {e:?}"); return } }
    match mind.chat(a.get(2).map(String::as_str).unwrap_or("Say hello in five words."), None, &[]) { Ok(r) => println!("said: {}", r.text), Err(e) => println!("no answer: {e:?}") }
}
