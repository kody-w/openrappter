//! Any of the person's computers can lead, and a yes can come from another one. Each "computer" here is its own folder
//! with its own certificate and port on this one machine; nothing goes on the network.
use openrappter::hive::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn send(f: impl Fn(&str, &str) -> Result<String, String> + Send + Sync + 'static) -> Send_ { Arc::new(f) }
fn names(n: &[&str]) -> Vec<String> { n.iter().map(|s| s.to_string()).collect() }
fn came(o: &[Outcome]) -> Vec<(&str, Came)> { o.iter().map(|o| (o.member.as_str(), o.came.clone())).collect() }
fn ok(s: &str) -> Came { Came::Answer(s.into()) }

#[test]
fn the_four_shapes() {
    let m = names(&["a", "b", "c"]);
    let r = lead(Shape::Pack, &m, &names(&["x"]), send(|m, _| if m == "a" { Err("away".into()) } else { Ok(format!("{m} did it")) })).unwrap();
    assert_eq!(came(&r), [("a", Came::Failed("away".into())), ("b", ok("b did it")), ("c", Came::NotUsed)]);
    let r = lead(Shape::Flock, &m, &names(&["x"]), send(|m, _| Ok(m.into()))).unwrap();
    assert_eq!(came(&r), [("a", ok("a")), ("b", ok("b")), ("c", ok("c"))]);
    let t = Instant::now();
    let r = lead(Shape::Swarm, &m, &names(&["x"]), send(|m, _| { if m != "b" { std::thread::sleep(Duration::from_secs(5)); } Ok(m.into()) })).unwrap();
    assert_eq!(came(&r), [("a", Came::NotUsed), ("b", ok("b")), ("c", Came::NotUsed)]);
    assert!(t.elapsed() < Duration::from_secs(4), "it does not wait for the slow ones");
    // Shared out; b drops its first job, and another member does it.
    let r = lead(Shape::Hive, &m, &names(&["1", "2", "3", "4", "5"]), send(|m, j| if m == "b" { Err("tired".into()) } else { std::thread::sleep(Duration::from_millis(30)); Ok(format!("{j}!")) })).unwrap();
    assert!(r.iter().enumerate().all(|(i, o)| o.came == ok(&format!("{}!", i + 1)) && o.member != "b"), "{r:?}");
    let r = lead(Shape::Hive, &m, &names(&["1", "2"]), send(|_, _| Err("no".into()))).unwrap();
    assert!(r.iter().all(|o| matches!(o.came, Came::Failed(_))), "lost jobs are said, not swallowed");
    assert!(lead(Shape::Flock, &[], &names(&["x"]), send(|_, _| Ok("".into()))).is_err() && lead(Shape::Pack, &m, &names(&["x", "y"]), send(|_, _| Ok("".into()))).is_err());
}

struct One { h: Arc<Hive>, home: PathBuf, ran: Arc<AtomicUsize>, asked: Arc<Mutex<Vec<String>>> }
impl Drop for One { fn drop(&mut self) { self.h.stop(); let _ = std::fs::remove_dir_all(&self.home); } }
fn one(test: &str, name: &str) -> One {
    std::env::set_var("OPENRAPPTER_LAN_ALONE", "1");
    let home = std::env::temp_dir().join(format!("or-hive-{test}-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home); std::fs::create_dir_all(&home).unwrap();
    let (ran, asked) = (Arc::new(AtomicUsize::new(0)), Arc::new(Mutex::new(vec![])));
    let (r, a, n) = (ran.clone(), asked.clone(), name.to_string());
    let h = Hive::load(&home, Arc::new(move |who, job| { r.fetch_add(1, Ordering::SeqCst); a.lock().unwrap().push(who.to_string()); Ok(format!("{n} did: {job}")) })).unwrap();
    h.listen(0).unwrap();
    One { h, home, ran, asked }
}
fn at(o: &One) -> Address { Address { host: "127.0.0.1".into(), port: o.h.port(), id: None } }
fn cards(home: &Path) -> Vec<Value> {
    std::fs::read_dir(home.join("needs")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| { let n = p.to_string_lossy().to_string(); n.ends_with(".json") && !n.ends_with(".answer.json") })
        .filter(|p| !Path::new(&p.to_string_lossy().replace(".json", ".answer.json")).exists())
        .filter_map(|p| serde_json::from_slice(&std::fs::read(p).ok()?).ok()).collect()
}
/// The person presses choice `n` on the first card whose title holds `words`, as the app writes it.
fn press(home: &Path, words: &str, n: usize) {
    let end = Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(c) = cards(home).iter().find(|c| c["title"].as_str().unwrap().contains(words)) {
            let id = c["id"].as_str().unwrap();
            std::fs::write(home.join("needs").join(format!("{id}.answer.json")), json!({"v": 1, "id": id, "choice": n, "label": c["opts"][n - 1]["label"], "by": "app", "answered": 1}).to_string()).unwrap();
            return;
        }
        assert!(Instant::now() < end, "no card \"{words}\" on {}: {:?}", home.display(), cards(home));
        std::thread::sleep(Duration::from_millis(50));
    }
}
/// b joins a; the person says yes on a.
fn yes(_: &str, _: &str) -> Result<(), String> { Ok(()) }
fn together(a: &One, b: &One) {
    std::thread::scope(|s| { let t = s.spawn(|| b.h.join(&at(a), Duration::from_secs(20), &|_| {}, &yes)); press(&a.home, "wants to join", 1); t.join().unwrap().unwrap(); });
}
const WAIT: Duration = Duration::from_secs(25);

#[test]
fn a_machine_joins_after_a_yes_and_then_either_can_lead() {
    let (a, b) = (one("lead", "a"), one("lead", "b"));
    together(&a, &b);
    let (an, bn) = (a.h.name(), b.h.name());
    assert!(bn.starts_with("RAPPTER-") && an != bn, "it got its own call sign: {an} {bn}");
    // a leads b: the person says yes at b.
    std::thread::scope(|s| { let t = s.spawn(|| a.h.send(&bn, "count the files", WAIT)); let end = Instant::now() + WAIT; while cards(&b.home).is_empty() && Instant::now() < end { std::thread::sleep(Duration::from_millis(20)); } std::thread::sleep(Duration::from_millis(400));
        assert!(cards(&a.home).is_empty(), "b's cards show on a, but a is never asked about its own job");
        press(&b.home, "asks this computer", 1); assert_eq!(t.join().unwrap().unwrap(), "b did: count the files"); });
    assert_eq!(*b.asked.lock().unwrap(), std::slice::from_ref(&an), "it knows who asked");
    // b leads a: a no is a no, and nothing ran.
    std::thread::scope(|s| { let t = s.spawn(|| b.h.send(&an, "wipe the disk", WAIT)); press(&a.home, "asks this computer", 2); assert_eq!(t.join().unwrap().unwrap_err(), "the person said no"); });
    assert_eq!(a.ran.load(Ordering::SeqCst), 0);
    // "Always" asks once.
    std::thread::scope(|s| { let t = s.spawn(|| b.h.send(&an, "one", WAIT)); press(&a.home, "asks this computer", 3); t.join().unwrap().unwrap(); });
    assert_eq!(b.h.send(&an, "two", WAIT).unwrap(), "a did: two");
    assert!(cards(&a.home).is_empty() && cards(&b.home).is_empty(), "no card is left behind");
    // Taken out: refused, and it cannot come back by itself.
    unpair(&a.home, &bn).unwrap();
    assert!(b.h.send(&an, "three", WAIT).unwrap_err().contains("does not know this computer"));
    assert_eq!(a.ran.load(Ordering::SeqCst), 2);
    // But the person can let it in again: it knocks, and they are asked again.
    unpair(&b.home, &an).unwrap();
    together(&a, &b);
}

#[test]
fn nobody_is_joined_without_a_yes_here() {
    let (a, b) = (one("agree", "a"), one("agree", "b"));
    let seen = Mutex::new(vec![]);
    let no = |n: &str, code: &str| { seen.lock().unwrap().push((n.to_string(), code.to_string())); Err("not that one".to_string()) };
    assert_eq!(b.h.join(&at(&a), WAIT, &|_| {}, &no).unwrap_err(), "not that one");
    assert_eq!(*seen.lock().unwrap(), [(a.h.name(), openrappter::hive::fingerprint(&a.h.id))]);
    assert!(peers(&b.home).is_empty() && cards(&a.home).is_empty(), "a was not even asked");
}

#[test]
fn a_job_that_may_still_be_done_there_goes_to_nobody_else() {
    let m = names(&["a", "b"]);
    let slow = |_: &str, _: &str| -> Result<String, String> { Err("it has not answered yet; if it asks for a yes, its card is still open".into()) };
    let r = lead(Shape::Pack, &m, &names(&["x"]), send(slow)).unwrap();
    assert!(matches!(r[0].came, Came::Failed(_)) && r[1].came == Came::NotUsed, "{r:?}");
    let asked = Arc::new(AtomicUsize::new(0)); let n = asked.clone();
    lead(Shape::Hive, &m, &names(&["1", "2"]), send(move |a, b| { n.fetch_add(1, Ordering::SeqCst); std::thread::sleep(Duration::from_millis(50)); slow(a, b) })).unwrap();
    assert_eq!(asked.load(Ordering::SeqCst), 2, "each job was given out once");
}

#[test]
fn one_address_cannot_hold_every_place() {
    let a = one("slow", "a");
    let open: Vec<_> = (0..40).map(|_| std::net::TcpStream::connect(("127.0.0.1", a.h.port())).unwrap()).collect();
    std::thread::sleep(Duration::from_millis(300));
    // The ones over sixteen were let go at once; the others only wait.
    let gone = open.iter().filter(|s| { let _ = s.set_read_timeout(Some(Duration::from_millis(20))); matches!(std::io::Read::read(&mut &**s, &mut [0u8; 1]), Ok(0)) || matches!(std::io::Read::read(&mut &**s, &mut [0u8; 1]), Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset) }).count();
    assert_eq!(gone, 24);
}

#[test]
fn a_yes_can_come_from_another_machine() {
    // c and b joined a, so their cards show on a, where the person sits. c leads b.
    let (a, b, c) = (one("yes", "a"), one("yes", "b"), one("yes", "c"));
    together(&a, &b);
    together(&a, &c);
    // b lets c in without a card: a, whom the person let b join, says the person let c in there.
    c.h.join(&at(&b), WAIT, &|_| {}, &yes).unwrap();
    assert!(cards(&b.home).is_empty());
    let bn = b.h.name();
    std::thread::scope(|s| {
        let t = s.spawn(|| c.h.send(&bn, "tidy up", WAIT));
        press(&a.home, &format!("{bn}: {} asks {bn}", c.h.name()), 1);
        assert_eq!(t.join().unwrap().unwrap(), "b did: tidy up");
    });
    let end = Instant::now() + Duration::from_secs(5);
    while !cards(&a.home).is_empty() || !cards(&b.home).is_empty() { assert!(Instant::now() < end, "the cards are gone everywhere"); std::thread::sleep(Duration::from_millis(50)); }
}

#[test]
fn a_long_job_that_needs_the_person_asks_on_the_machine_where_they_sit() {
    let (a, b) = (one("lend", "a"), one("lend", "b"));
    together(&a, &b);
    b.h.lend_cards();
    let ask = |id: &str, source: &str| std::fs::write(b.home.join("needs").join(format!("{id}.json")), json!({"v": 1, "id": id, "title": format!("Sign the form {id}"), "ctx": "For the job: The permit", "source": source, "opts": [{"label": "I did it, go on"}, {"label": "Go on without it"}, {"label": "Stop the job"}]}).to_string()).unwrap();
    std::fs::create_dir_all(b.home.join("needs")).unwrap();
    ask("play-1-2", "play"); ask("other-1", "somebody");
    press(&a.home, &format!("{}: Sign the form play-1-2", b.h.name()), 2);
    let answer = b.home.join("needs/play-1-2.answer.json");
    let end = Instant::now() + Duration::from_secs(20);
    while !answer.exists() { assert!(Instant::now() < end, "the answer comes back"); std::thread::sleep(Duration::from_millis(50)); }
    let v: Value = serde_json::from_slice(&std::fs::read(&answer).unwrap()).unwrap();
    assert_eq!((v["choice"].as_u64(), v["label"].as_str(), v["by"].as_str()), (Some(2), Some("Go on without it"), Some(format!("the person, on {}", a.h.name()).as_str())));
    // Answered here first: the card there goes.
    ask("play-1-3", "play");
    while !cards(&a.home).iter().any(|c| c["title"].as_str().unwrap().contains("play-1-3")) { assert!(Instant::now() < end); std::thread::sleep(Duration::from_millis(50)); }
    press(&b.home, "play-1-3", 1);
    while !cards(&a.home).is_empty() { assert!(Instant::now() < end, "gone there too: {:?}", cards(&a.home)); std::thread::sleep(Duration::from_millis(50)); }
    assert!(b.home.join("needs/other-1.json").exists() && !b.home.join("needs/other-1.answer.json").exists(), "only a job's question goes over");
}

#[test]
fn a_flock_and_a_member_that_is_gone() {
    let (a, b, c) = (one("flock", "a"), one("flock", "b"), one("flock", "c"));
    together(&a, &b); together(&a, &c);
    let me = a.h.id.clone();
    always(&b.home, &me, Some(true)); always(&c.home, &me, Some(true));
    let m: Vec<String> = peers(&a.home).into_iter().map(|p| p.name).collect();
    let go = |shape| { let h = a.h.clone(); lead(shape, &m, &names(&["say hi"]), send(move |m, j| h.send(m, j, WAIT))).unwrap() };
    assert_eq!(came(&go(Shape::Flock)).into_iter().map(|c| c.1).collect::<Vec<_>>(), [ok("b did: say hi"), ok("c did: say hi")]);
    b.h.stop();
    std::thread::sleep(Duration::from_millis(200));
    let r = go(Shape::Pack);
    assert!(matches!(&r[0].came, Came::Failed(w) if w.contains("not reachable")) && r[1].came == ok("c did: say hi"), "the next one does it: {r:?}");
}

#[test]
fn a_member_that_cannot_be_reached_fetches_its_job_itself_and_does_it_once() {
    let (a, b) = (one("pull", "a"), one("pull", "b"));
    together(&a, &b);
    always(&b.home, &a.h.id, Some(true));
    let bn = b.h.name();
    // b's door is shut from outside, but b looks in with a.
    b.h.stop(); std::thread::sleep(Duration::from_millis(200));
    let b2 = Hive::load(&b.home, { let r = b.ran.clone(); Arc::new(move |_, j| { r.fetch_add(1, Ordering::SeqCst); Ok(format!("fetched: {j}")) }) }).unwrap();
    b2.look_in(); std::thread::sleep(Duration::from_millis(500));
    std::thread::scope(|s| { let t = s.spawn(|| a.h.send(&bn, "job", WAIT)); for _ in 0..20 { std::thread::sleep(Duration::from_millis(250)); b2.look_in(); if t.is_finished() { break; } } assert_eq!(t.join().unwrap().unwrap(), "fetched: job"); });
    assert_eq!(b.ran.load(Ordering::SeqCst), 1, "looked in often, done once");
}

#[test]
fn strangers_and_pretenders_get_nothing() {
    let (a, b, x) = (one("bad", "a"), one("bad", "b"), one("bad", "x"));
    together(&a, &b);
    let raw = |home: &Path| -> Value { serde_json::from_slice(&std::fs::read(home.join("peers.json")).unwrap()).unwrap() };
    let token = raw(&b.home)[0]["token_we_use"].as_str().unwrap().to_string();
    let to = Address { id: Some(a.h.id.clone()), ..at(&a) };
    let five = Duration::from_secs(5);
    let job = json!({"task": "hello"});
    assert_eq!(x.h.call(&to, "peer.task", job.clone(), None, five).unwrap_err(), Lost::Refused(403), "a stranger");
    assert_eq!(x.h.call(&to, "peer.task", job.clone(), Some(&token), five).unwrap_err(), Lost::Refused(403), "with a stolen secret, but its own certificate");
    assert_eq!(b.h.call(&to, "peer.task", job.clone(), Some(&"0".repeat(64)), five).unwrap_err(), Lost::Refused(403), "a member with a wrong secret");
    // Another machine at a member's address is not told anything.
    let wrong = Address { id: Some(b.h.id.clone()), ..at(&a) };
    assert!(matches!(x.h.call(&wrong, "peer.task", job, Some(&token), five).unwrap_err(), Lost::Wrong(_)));
    // A stranger that joins under someone else's id, and a second knock while one waits.
    assert_eq!(x.h.call(&to, "peer.join", json!({"id": b.h.id, "name": "x", "port": 1, "token": token}), None, five).unwrap_err(), Lost::Refused(403));
    // A member answers a card it was never shown.
    assert_eq!(b.h.call(&to, "peer.cardResult", json!({"ticket": "00000000-0000-4000-8000-000000000000", "reply": {"choice": 1}}), Some(&token), five).unwrap_err(), Lost::Refused(403));
    assert_eq!(a.ran.load(Ordering::SeqCst), 0);
    assert!(raw(&a.home).as_array().unwrap().len() == 1);
}
