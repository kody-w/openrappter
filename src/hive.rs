//! Any of the person's computers can lead the others. Whoever gives the order leads; each member still asks its own
//! person before it runs anything, and that yes can come from another of their computers.
//!
//! The four shapes and the wire are the ones the person's computers already speak (many-machines:typescript/src/lan:
//! formation.ts, peers.ts, client.ts, server.ts, cards.ts, outbox.ts), read from the same files in the same folder, so
//! nothing has to be paired again: HTTPS between two self-made certificates, each pinned by its SHA-256 (that is a
//! machine's id), and one secret per direction. A request without both is refused before it is read.
//!
//! What is new here is only smaller: the inventory, the repositories and the carriers of that version are not in it.
use ring::digest::{digest, SHA256};
use rustls::pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const PORT: u16 = 18791;
const DAY: f64 = 86_400.0;
/// The longest a task waits on a held connection (a person may be asked first).
const DIRECT: Duration = Duration::from_secs(900);
/// How often a member looks in with the others: for one that cannot be reached from outside, its only way in.
const CHECK_IN: Duration = Duration::from_secs(30);

// ---- the four shapes ----

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape { Pack, Flock, Swarm, Hive }
impl Shape {
    pub fn of(word: &str) -> Option<Shape> {
        Some(match word.trim().to_lowercase().as_str() { "pack" => Shape::Pack, "flock" => Shape::Flock, "swarm" => Shape::Swarm, "hive" => Shape::Hive, _ => return None })
    }
    pub fn word(self) -> &'static str { match self { Shape::Pack => "pack", Shape::Flock => "flock", Shape::Swarm => "swarm", Shape::Hive => "hive" } }
    pub fn means(self) -> &'static str {
        match self {
            Shape::Pack => "one member does the job; if it fails, the next one does",
            Shape::Flock => "every member does the same job, and every answer comes back",
            Shape::Swarm => "every member tries the same job, and the first answer wins",
            Shape::Hive => "many jobs, shared out: each member takes the next one when it is done",
        }
    }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Came { Answer(String), Failed(String), NotUsed }
/// The member has the job, or its card is still open: it may yet do it, so nobody else is given the same job.
const OPEN: &str = "not answered yet";
fn may_still(e: &str) -> bool { e.contains(OPEN) }
#[derive(Clone, Debug, PartialEq)]
pub struct Outcome { pub member: String, pub job: String, pub came: Came }
pub type Send_ = Arc<dyn Fn(&str, &str) -> Result<String, String> + Send + Sync>;

pub fn lead(shape: Shape, members: &[String], jobs: &[String], send: Send_) -> Result<Vec<Outcome>, String> {
    if members.is_empty() { return Err("There is no other computer to lead yet.".into()); }
    if jobs.is_empty() { return Err("No job given.".into()); }
    if shape != Shape::Hive && jobs.len() > 1 { return Err(format!("A {} takes one job. A hive shares out several.", shape.word())); }
    let job = &jobs[0];
    let out = |m: &str, j: &str, r: Result<String, String>| Outcome { member: m.into(), job: j.into(), came: match r { Ok(a) => Came::Answer(a), Err(e) => Came::Failed(e) } };
    Ok(match shape {
        Shape::Pack => {
            let mut all: Vec<Outcome> = vec![];
            for m in members {
                if all.last().is_some_and(|o| match &o.came { Came::Answer(_) | Came::NotUsed => true, Came::Failed(e) => may_still(e) }) { all.push(Outcome { member: m.clone(), job: job.clone(), came: Came::NotUsed }); }
                else { all.push(out(m, job, send(m, job))); }
            }
            all
        }
        Shape::Flock => std::thread::scope(|s| members.iter().map(|m| s.spawn(|| out(m, job, send(m, job)))).collect::<Vec<_>>().into_iter().map(|t| t.join().unwrap_or_else(|_| out("", job, Err("stopped".into())))).collect()),
        Shape::Swarm => {
            let (tell, told) = std::sync::mpsc::channel();
            for (i, m) in members.iter().enumerate() {
                let (send, tell, m, job) = (send.clone(), tell.clone(), m.clone(), job.clone());
                std::thread::spawn(move || { let _ = tell.send((i, send(&m, &job))); });
            }
            drop(tell);
            let mut lost: Vec<Option<String>> = vec![None; members.len()];
            let mut won = None;
            for (i, r) in told { match r { Ok(a) => { won = Some((i, a)); break; } Err(e) => lost[i] = Some(e) } }
            // The others cannot be called back; their answers are simply not used.
            members.iter().enumerate().map(|(i, m)| Outcome { member: m.clone(), job: job.clone(), came: match (&won, &lost[i]) {
                (Some((w, a)), _) if *w == i => Came::Answer(a.clone()),
                (_, Some(e)) => Came::Failed(e.clone()),
                _ => Came::NotUsed } }).collect()
        }
        Shape::Hive => {
            // A member that fails a job hands it back and stops; another takes it.
            struct Board { queue: std::collections::VecDeque<usize>, busy: usize, done: Vec<Option<Outcome>> }
            let board = Mutex::new(Board { queue: (0..jobs.len()).collect(), busy: 0, done: vec![None; jobs.len()] });
            std::thread::scope(|s| for m in members {
                let (board, send) = (&board, &send);
                s.spawn(move || loop {
                    let next = { let mut b = board.lock().unwrap(); let n = b.queue.pop_front(); if n.is_some() { b.busy += 1; } else if b.busy == 0 { return; } n };
                    // Nothing waits, but another member may still hand its job back.
                    let Some(i) = next else { std::thread::sleep(Duration::from_millis(20)); continue };
                    let o = out(m, &jobs[i], send(m, &jobs[i]));
                    let mut b = board.lock().unwrap();
                    b.busy -= 1;
                    let (failed, open) = match &o.came { Came::Failed(e) => (true, may_still(e)), _ => (false, false) };
                    b.done[i] = Some(o);
                    if failed { if !open { b.queue.push_back(i); } return; }
                });
            });
            board.into_inner().unwrap().done.into_iter().enumerate().map(|(i, o)| o.unwrap_or_else(|| out("nobody", &jobs[i], Err("no member left to take it".into())))).collect()
        }
    })
}

pub fn report(shape: Shape, alpha: &str, all: &[Outcome]) -> String {
    let mut lines = vec![format!("{alpha} leads a {}.", shape.word())];
    for o in all {
        let job = if shape == Shape::Hive { format!(" \"{}\"", o.job) } else { String::new() };
        lines.push(match &o.came { Came::Answer(a) => format!("{}{job}: {a}", o.member), Came::Failed(e) => format!("{}{job}: did not do it ({e})", o.member), Came::NotUsed => format!("{}: not needed", o.member) });
    }
    lines.join("\n")
}

// ---- small tools ----

fn random<const N: usize>() -> [u8; N] { let mut b = [0u8; N]; ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut b).expect("random numbers"); b }
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
fn secret() -> String { hex(&random::<32>()) }
fn uuid() -> String {
    let mut b = random::<16>(); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex(&b); format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}
fn is_uuid(s: &str) -> bool { s.len() == 36 && s.bytes().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == b'-' } else { c.is_ascii_hexdigit() }) }
fn b64(b: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    b.chunks(3).flat_map(|c| { let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        (0..=c.len()).map(move |i| A[(n >> (18 - 6 * i) & 63) as usize] as char) }).collect()
}
fn id_of(cert: &[u8]) -> String { b64(digest(&SHA256, cert).as_ref()) }
pub fn is_id(s: &str) -> bool { s.len() == 43 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') }
fn is_secret(s: &str) -> bool { s.len() == 64 && s.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')) }
fn is_name(s: &str) -> bool { let n = s.chars().count(); s.trim() == s && (1..=60).contains(&n) && s.chars().all(|c| c.is_alphanumeric() || " ._'-".contains(c)) }
fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0 }
/// The short form two people can compare.
pub fn fingerprint(id: &str) -> String { format!("{}-{}", id.get(..4).unwrap_or(""), id.get(4..8).unwrap_or("")) }
fn ms() -> u64 { (crate::jobs::now() * 1000.0) as u64 }
fn iso() -> String {
    let t = crate::jobs::now() as i64; let (d, s) = (t.div_euclid(86_400), t.rem_euclid(86_400));
    let z = d + 719_468; let era = z.div_euclid(146_097); let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); let mp = (5 * doy + 2) / 153;
    let (day, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{day:02}T{:02}:{:02}:{:02}.000Z", yoe + era * 400 + (m <= 2) as i64, s / 3600, s / 60 % 60, s % 60)
}
fn load(p: &Path) -> Option<Value> { std::fs::read(p).ok().and_then(|b| serde_json::from_slice(&b).ok()) }
fn save(p: &Path, v: &Value) -> Result<(), String> {
    if let Some(d) = p.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    crate::kept::write_private(p, format!("{v:#}").as_bytes()).map_err(|e| e.to_string())
}

// ---- who I am and whom I know (config.json, lan-tls.json, peers.json: the files the older version keeps) ----

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Peer {
    pub id: String, pub name: String, pub host: String, pub port: u16,
    token_for_them_to_use: String, token_we_use: String, pub paired_at: String,
    #[serde(rename = "joinCard", default, skip_serializing_if = "Option::is_none")] join_card: Option<String>,
    #[serde(flatten)] more: Map<String, Value>,
}
/// The mark of a member the others spoke for. Its own word lets nobody in.
const VOUCHED: &str = "vouched-";
impl Peer { fn by_person(&self) -> bool { !self.join_card.as_deref().unwrap_or("").starts_with(VOUCHED) } }

/// What the two sides of a call know when it did not work.
#[derive(Debug, Clone, PartialEq)]
pub enum Lost { Away, Slow, Refused(u16), Wrong(String) }
impl Lost {
    pub fn words(&self) -> String {
        match self { Lost::Away if held_back() => "it is not reachable. This Mac may be holding OpenRappter back from your network: System Settings, Privacy & Security, Local Network".into(),
            Lost::Away => "it is not reachable right now".into(), Lost::Slow => "it has not answered yet; if it asks for a yes, its card is still open".into(),
            Lost::Refused(429) => "it is busy".into(), Lost::Refused(_) => "it refused: it does not know this computer".into(), Lost::Wrong(w) => w.clone() }
    }
}
static HELD_BACK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn held_back() -> bool { HELD_BACK.load(std::sync::atomic::Ordering::Relaxed) }
#[derive(Clone, Debug)]
pub struct Address { pub host: String, pub port: u16, pub id: Option<String> }

/// Runs a job here: who asks, the words.
pub type Run = Arc<dyn Fn(&str, &str) -> Result<String, String> + Send + Sync>;
pub struct Hive {
    home: PathBuf, pub id: String, port: AtomicU16,
    server: Arc<rustls::ServerConfig>, client: Arc<rustls::ClientConfig>, run: Run,
    stopped: AtomicBool, open: Mutex<HashMap<IpAddr, usize>>,
    /// Cards of this machine that were shown on another one: ticket, card, whose screen, how many choices.
    shown: Mutex<HashMap<String, (String, String, usize)>>,
    joins: Mutex<Vec<(Instant, IpAddr)>>,
}

fn config(home: &Path) -> Value { load(&home.join("config.json")).filter(Value::is_object).unwrap_or_else(|| json!({})) }
/// Change the settings file, and only when it can be read: a file with a slip in it is never written over.
fn configure(home: &Path, change: impl FnOnce(&mut Value)) -> Result<(), String> {
    let p = home.join("config.json");
    let mut c = if p.exists() { load(&p).filter(Value::is_object).ok_or("the settings file cannot be read")? } else { json!({}) };
    change(&mut c);
    save(&p, &c)
}
pub fn enabled(home: &Path) -> bool { config(home)["lan"]["enabled"] == true }
pub fn turn(home: &Path, on: bool) -> Result<(), String> { configure(home, |c| { if !c["lan"].is_object() { c["lan"] = json!({}); } c["lan"]["enabled"] = on.into(); }) }
fn port_of(home: &Path) -> u16 { config(home)["lan"]["port"].as_u64().and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0).unwrap_or(PORT) }
pub fn name_of(home: &Path) -> String {
    let c = config(home);
    let set = [&c["callsign"], &c["lan"]["name"]].into_iter().filter_map(Value::as_str).find(|n| is_name(n)).map(String::from);
    set.unwrap_or_else(|| {
        let h = std::process::Command::new("hostname").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().split('.').next().unwrap_or("").to_string()).unwrap_or_default();
        if is_name(&h) { h } else { "OpenRappter".into() } })
}
pub fn peers(home: &Path) -> Vec<Peer> {
    let all: Vec<Peer> = std::fs::read(home.join("peers.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    all.into_iter().filter(|p| is_id(&p.id) && is_name(&p.name) && is_secret(&p.token_we_use) && is_secret(&p.token_for_them_to_use)).collect()
}
static PEERS: Mutex<()> = Mutex::new(());
fn change_peers(home: &Path, change: impl FnOnce(&mut Vec<Peer>)) -> Result<(), String> {
    let _one = PEERS.lock().unwrap_or_else(|e| e.into_inner());
    let f = home.join("peers.json");
    // One that cannot be read is not written over: it holds the pairings.
    if f.exists() && std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Vec<Peer>>(&b).ok()).is_none() { return Err("the list of members cannot be read".into()); }
    let mut all = peers(home);
    change(&mut all);
    save(&f, &json!(all))
}
/// Machines the person said no to, or took out. The others never bring one of these back; pairing it again does.
fn away(home: &Path) -> Vec<String> { load(&home.join("lan").join("turned-away.json")).and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default() }
fn turn_away(home: &Path, id: &str, out: bool) {
    let mut l = away(home); let n = l.len();
    l.retain(|x| x != id);
    if out { l.push(id.into()); } else if l.len() == n { return; }
    let _ = save(&home.join("lan").join("turned-away.json"), &json!(l));
}
pub fn unpair(home: &Path, name: &str) -> Result<String, String> {
    let p = member(home, name)?;
    turn_away(home, &p.id, true);
    always(home, &p.id, Some(false));
    change_peers(home, |all| all.retain(|x| x.id != p.id))?;
    // Its old knock is forgotten too, so that it can knock again and the person be asked again.
    let gate = home.join("lan").join("gate-one.json");
    if let Some(mut g) = load(&gate).filter(|g| g[&p.id].is_object()) { if let Some(o) = g.as_object_mut() { o.remove(&p.id); } save(&gate, &g)?; }
    Ok(p.name)
}
pub fn member(home: &Path, name: &str) -> Result<Peer, String> {
    peers(home).into_iter().find(|p| p.name.eq_ignore_ascii_case(name.trim())).ok_or_else(|| format!("There is no member called {}.", name.trim()))
}
/// Whether this member's jobs run without asking each time (the person pressed "Always" on its card).
pub fn always(home: &Path, id: &str, set: Option<bool>) -> bool {
    let f = home.join("lan").join("always.json");
    let mut l: Vec<String> = load(&f).and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    let is = l.iter().any(|x| x == id);
    match set { Some(on) if on != is => { l.retain(|x| x != id); if on { l.push(id.into()); } let _ = save(&f, &json!(l)); on } _ => is }
}
fn number(name: &str) -> Option<u64> { name.to_uppercase().strip_prefix("RAPPTER-").and_then(|n| n.parse().ok()) }
/// The next free call sign: every machine holds a number, also one still known by its own name.
fn next_name<'a>(known: impl Iterator<Item = &'a str>, at_least: u64) -> String {
    let all: Vec<&str> = known.collect();
    format!("RAPPTER-{}", all.iter().filter_map(|n| number(n)).chain([all.len() as u64, at_least.saturating_sub(1)]).max().unwrap_or(0) + 1)
}

// ---- cards: the person's yes ----

fn needs_dir(home: &Path) -> PathBuf { std::env::var("OPENRAPPTER_NEEDS_DIR").ok().filter(|s| !s.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join("needs")) }
fn put_card(home: &Path, id: &str, title: &str, ctx: &str, opts: &[&str], source: &str, class: &str, expires: f64) -> Result<(), String> {
    save(&needs_dir(home).join(format!("{id}.json")), &json!({"v": 1, "id": id, "title": title, "ctx": ctx, "source": source, "class": class,
        "opts": opts.iter().map(|o| json!({"label": o})).collect::<Vec<_>>(), "created": crate::jobs::now(), "expires": expires}))
}
fn card_answer(home: &Path, id: &str) -> Option<u64> {
    let a = load(&needs_dir(home).join(format!("{id}.answer.json")))?;
    (a["v"] == 1 && a["id"] == id).then(|| a["choice"].as_u64()).flatten()
}
/// The person's yes or no that was given on another of their machines. Only the first answer counts.
fn answer_card(home: &Path, id: &str, choice: usize, by: &str) -> bool {
    let d = needs_dir(home);
    let Some(card) = load(&d.join(format!("{id}.json"))) else { return false };
    if card["expires"].as_f64().is_some_and(|e| e <= crate::jobs::now()) { return false; }
    let Some(label) = choice.checked_sub(1).and_then(|i| card["opts"][i]["label"].as_str()) else { return false };
    let (tmp, at) = (d.join(format!("{id}.{}.tmp", uuid())), d.join(format!("{id}.answer.json")));
    let done = save(&tmp, &json!({"v": 1, "id": id, "choice": choice, "label": label, "by": by, "answered": crate::jobs::now()})).is_ok() && std::fs::hard_link(&tmp, &at).is_ok();
    let _ = std::fs::remove_file(&tmp);
    done
}
fn drop_card(home: &Path, id: &str) { for f in [format!("{id}.json"), format!("{id}.answer.json")] { let _ = std::fs::remove_file(needs_dir(home).join(f)); } }
/// The member that shows this machine's cards to the person (the one it joined; config: needs.relay).
fn screen(home: &Path) -> Option<Peer> {
    let c = config(home);
    let (name, id) = (c["needs"]["relay"].as_str()?, c["needs"]["relayId"].as_str());
    let mut m: Vec<Peer> = peers(home).into_iter().filter(|p| id.map(|i| p.id == i).unwrap_or(p.name.eq_ignore_ascii_case(name))).collect();
    if m.len() == 1 { m.pop() } else { None }
}

// ---- the wire ----

#[derive(Debug)]
struct AnyCert(Arc<rustls::crypto::CryptoProvider>);
type Signed = Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error>;
impl AnyCert {
    fn v12(&self, m: &[u8], c: &CertificateDer, d: &rustls::DigitallySignedStruct) -> Signed { rustls::crypto::verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms) }
    fn v13(&self, m: &[u8], c: &CertificateDer, d: &rustls::DigitallySignedStruct) -> Signed { rustls::crypto::verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms) }
    fn schemes(&self) -> Vec<rustls::SignatureScheme> { self.0.signature_verification_algorithms.supported_schemes() }
}
// Any certificate may knock, but it must prove that it holds its key. Which certificate it is gets checked against the
// pinned id before a word is sent (`call`) or read (`serve_one`).
impl rustls::client::danger::ServerCertVerifier for AnyCert {
    fn verify_server_cert(&self, _: &CertificateDer, _: &[CertificateDer], _: &ServerName, _: &[u8], _: UnixTime) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> { Ok(rustls::client::danger::ServerCertVerified::assertion()) }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer, d: &rustls::DigitallySignedStruct) -> Signed { self.v12(m, c, d) }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer, d: &rustls::DigitallySignedStruct) -> Signed { self.v13(m, c, d) }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> { self.schemes() }
}
impl rustls::server::danger::ClientCertVerifier for AnyCert {
    fn root_hint_subjects(&self) -> &[rustls::DistinguishedName] { &[] }
    fn verify_client_cert(&self, _: &CertificateDer, _: &[CertificateDer], _: UnixTime) -> Result<rustls::server::danger::ClientCertVerified, rustls::Error> { Ok(rustls::server::danger::ClientCertVerified::assertion()) }
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer, d: &rustls::DigitallySignedStruct) -> Signed { self.v12(m, c, d) }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer, d: &rustls::DigitallySignedStruct) -> Signed { self.v13(m, c, d) }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> { self.schemes() }
}

/// One HTTP message: the first line, the headers (names in small letters), the body.
type Message = (String, HashMap<String, String>, Vec<u8>);
fn read_message(s: &mut impl Read, cap: usize) -> Result<Message, Lost> {
    let mut b = Vec::new();
    let mut buf = [0u8; 8192];
    let mut more = |b: &mut Vec<u8>| -> Result<bool, Lost> {
        match s.read(&mut buf) {
            Ok(0) => Ok(false),
            Ok(n) => { b.extend_from_slice(&buf[..n]); if b.len() > cap + 16_384 { Err(Lost::Wrong("its message is too large".into())) } else { Ok(true) } }
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => Ok(false),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => Ok(true),
            Err(_) => Err(Lost::Slow),
        }
    };
    let cut = loop { if let Some(i) = b.windows(4).position(|w| w == b"\r\n\r\n") { break i; }
        if b.len() > 16_384 || !more(&mut b)? { return Err(Lost::Slow); } };
    let head = String::from_utf8_lossy(&b[..cut]).to_string();
    let mut body = b.split_off(cut + 4);
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("").to_string();
    let headers: HashMap<String, String> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string())).collect();
    if headers.get("transfer-encoding").is_some_and(|t| t.eq_ignore_ascii_case("chunked")) {
        loop {
            // Whole once the last, empty piece is there.
            let mut out = Vec::new(); let mut at = 0;
            let done = loop {
                let Some(e) = body[at..].windows(2).position(|w| w == b"\r\n") else { break false };
                let n = usize::from_str_radix(String::from_utf8_lossy(&body[at..at + e]).split(';').next().unwrap_or("").trim(), 16).map_err(|_| Lost::Wrong("its answer makes no sense".into()))?;
                if n == 0 { break true; }
                let from = at + e + 2;
                if n > cap || body.len() < from + n + 2 { break false; }
                out.extend_from_slice(&body[from..from + n]); at = from + n + 2;
            };
            if done { body = out; break; }
            if !more(&mut body)? { return Err(Lost::Slow); }
        }
    } else {
        let n: usize = headers.get("content-length").and_then(|n| n.parse().ok()).unwrap_or(0);
        if n > cap { return Err(Lost::Wrong("its message is too large".into())); }
        while body.len() < n { if !more(&mut body)? { return Err(Lost::Slow); } }
        body.truncate(n);
    }
    Ok((first, headers, body))
}

impl Hive {
    /// This machine as a member: its certificate (made once), its settings. Opens nothing yet.
    pub fn load(home: &Path, run: Run) -> Result<Arc<Hive>, String> {
        let say = |e: &dyn std::fmt::Display| e.to_string();
        let f = home.join("lan-tls.json");
        if !f.exists() {
            let made = rcgen::generate_simple_self_signed(vec!["openrappter".to_string()]).map_err(|e| say(&e))?;
            save(&f, &json!({"cert": made.cert.pem(), "key": made.signing_key.serialize_pem()}))?;
        }
        let t = load(&f).ok_or("this computer's own certificate cannot be read")?;
        let cert = CertificateDer::from_pem_slice(t["cert"].as_str().unwrap_or("").as_bytes()).map_err(|e| say(&e))?;
        let key = || PrivateKeyDer::from_pem_slice(t["key"].as_str().unwrap_or("").as_bytes()).map_err(|e| say(&e));
        let id = id_of(&cert);
        let id_file = home.join("peer-id");
        match std::fs::read_to_string(&id_file) {
            Ok(i) if i.trim() != id => return Err("this computer's certificate does not fit its id".into()),
            Ok(_) => {}
            Err(_) => crate::kept::write_private(&id_file, id.as_bytes()).map_err(|e| say(&e))?,
        }
        let p = Arc::new(rustls::crypto::ring::default_provider());
        let any = Arc::new(AnyCert(p.clone()));
        let server = rustls::ServerConfig::builder_with_provider(p.clone()).with_safe_default_protocol_versions().map_err(|e| say(&e))?
            .with_client_cert_verifier(any.clone()).with_single_cert(vec![cert.clone()], key()?).map_err(|e| say(&e))?;
        let client = rustls::ClientConfig::builder_with_provider(p).with_safe_default_protocol_versions().map_err(|e| say(&e))?
            .dangerous().with_custom_certificate_verifier(any).with_client_auth_cert(vec![cert], key()?).map_err(|e| say(&e))?;
        Ok(Arc::new(Hive { home: home.into(), id, port: AtomicU16::new(port_of(home)), server: Arc::new(server), client: Arc::new(client), run,
            stopped: AtomicBool::new(false), open: Default::default(), shown: Default::default(), joins: Default::default() }))
    }
    pub fn name(&self) -> String { name_of(&self.home) }
    pub fn port(&self) -> u16 { self.port.load(Ordering::SeqCst) }
    pub fn stop(&self) { self.stopped.store(true, Ordering::SeqCst); let _ = TcpStream::connect(("127.0.0.1", self.port())); }
    fn log(&self, line: &str) { crate::logcap::append_line(&self.home.join("logs").join("hive.log"), line, 1 << 20); }

    /// Ask one machine something. Its certificate is checked before a word is sent.
    pub fn call(&self, to: &Address, method: &str, params: Value, bearer: Option<&str>, wait: Duration) -> Result<(String, Value), Lost> {
        let addrs: Vec<_> = (to.host.as_str(), to.port).to_socket_addrs().map_err(|_| Lost::Away)?.collect();
        let mut tcp = addrs.iter().find_map(|a| {
            let got = TcpStream::connect_timeout(a, Duration::from_secs(4));
            // A Mac that has not allowed an app onto the network says "no route" at once, for every address.
            HELD_BACK.store(cfg!(target_os = "macos") && !a.ip().is_loopback() && got.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::HostUnreachable), std::sync::atomic::Ordering::Relaxed);
            got.ok()
        }).ok_or(Lost::Away)?;
        let _ = tcp.set_nodelay(true);
        for f in [TcpStream::set_read_timeout, TcpStream::set_write_timeout] { let _ = f(&tcp, Some(Duration::from_secs(5))); }
        let mut tls = rustls::ClientConnection::new(self.client.clone(), ServerName::try_from("openrappter").expect("a name")).map_err(|e| Lost::Wrong(e.to_string()))?;
        while tls.is_handshaking() { tls.complete_io(&mut tcp).map_err(|_| Lost::Away)?; }
        let id = tls.peer_certificates().and_then(|c| c.first()).map(|c| id_of(c)).ok_or(Lost::Wrong("it did not say who it is".into()))?;
        if id == self.id || to.id.as_ref().is_some_and(|i| *i != id) || (bearer.is_some() && to.id.is_none()) { return Err(Lost::Wrong("another machine answers at its address".into())); }
        let body = json!({"method": method, "params": params}).to_string();
        let auth = bearer.map(|b| format!("Authorization: Bearer {b}\r\n")).unwrap_or_default();
        let _ = tcp.set_read_timeout(Some(wait));
        let mut s = rustls::Stream::new(&mut tls, &mut tcp);
        s.write_all(format!("POST / HTTP/1.1\r\nHost: openrappter\r\nContent-Type: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).and_then(|_| s.flush()).map_err(|_| Lost::Slow)?;
        let (first, _, body) = read_message(&mut s, 4_000_000)?;
        match first.split(' ').nth(1).and_then(|c| c.parse::<u16>().ok()) {
            Some(200) => serde_json::from_slice(&body).map(|v| (id, v)).map_err(|_| Lost::Wrong("its answer makes no sense".into())),
            Some(c) => Err(Lost::Refused(c)),
            None => Err(Lost::Wrong("its answer makes no sense".into())),
        }
    }
    /// Ask a member, at its last address, else where it is found now.
    fn ask(&self, p: &Peer, method: &str, params: Value, wait: Duration) -> Result<Value, Lost> {
        let at = |host: &str, port| Address { host: host.into(), port, id: Some(p.id.clone()) };
        match self.call(&at(&p.host, p.port), method, params.clone(), Some(&p.token_we_use), wait) {
            Ok((_, v)) => Ok(v),
            Err(e @ (Lost::Away | Lost::Wrong(_))) => {
                let Some((host, port)) = lookup(&p.id).filter(|(h, port)| (h.as_str(), *port) != (p.host.as_str(), p.port)) else { return Err(e) };
                let v = self.call(&at(&host, port), method, params, Some(&p.token_we_use), wait)?.1;
                let _ = change_peers(&self.home, |all| for x in all.iter_mut().filter(|x| x.id == p.id) { x.host = host.clone(); x.port = port; });
                Ok(v)
            }
            Err(e) => Err(e),
        }
    }

    // ---- leading ----

    /// Give one member one job and wait for its answer. Asked again in the same words before it answered, it is the
    /// same job: the member runs it once and hands over what it saved.
    pub fn send(&self, name: &str, job: &str, wait: Duration) -> Result<String, String> {
        let p = member(&self.home, name)?;
        let open = self.home.join("lan").join("asked").join(&p.id).join(hex(digest(&SHA256, job.as_bytes()).as_ref()));
        let ttl = 3600.0;
        let claim = load(&open).filter(|v| v["at"].as_f64().is_some_and(|t| crate::jobs::now() - t < ttl)).and_then(|v| v["id"].as_str().map(String::from)).filter(|i| is_uuid(i)).unwrap_or_else(uuid);
        save(&open, &json!({"id": claim, "at": crate::jobs::now()}))?;
        let r = match self.ask(&p, "peer.task", json!({"task": job, "claim": {"id": claim, "ttl": ttl as u64}}), wait.min(DIRECT)) {
            Ok(v) => v["answer"].as_str().map(String::from).ok_or_else(|| "its answer makes no sense".to_string()),
            // It cannot be reached from outside, but it looks in by itself: the job waits for that.
            Err(Lost::Away) if self.looks_in(&p) => self.leave(&p, &claim, job, wait),
            Err(e) => { if e != Lost::Slow { let _ = std::fs::remove_file(&open); } return Err(e.words()); }
        };
        if r.is_ok() || !r.as_ref().is_err_and(|e| may_still(e)) { let _ = std::fs::remove_file(&open); }
        let r = r?;
        // A member that did not do it says so in this form.
        match serde_json::from_str::<Value>(&r).ok().filter(|v| v["status"] == "error") { Some(v) => Err(v["message"].as_str().unwrap_or("it failed").to_string()), None => Ok(r) }
    }
    fn out(&self, p: &Peer) -> PathBuf { self.home.join("lan").join("outbox").join(&p.id) }
    fn looks_in(&self, p: &Peer) -> bool { std::fs::read_to_string(self.out(p).join("seen")).ok().and_then(|t| t.trim().parse::<u64>().ok()).is_some_and(|t| ms().saturating_sub(t) < 3 * CHECK_IN.as_millis() as u64) }
    fn leave(&self, p: &Peer, id: &str, job: &str, wait: Duration) -> Result<String, String> {
        let (q, s) = (self.out(p).join(format!("{id}.queued")), self.out(p).join(format!("{id}.sent")));
        if !s.exists() { save(&q, &json!({"id": id, "created": ms(), "expires": ms() + 3_600_000, "task": job}))?; }
        let end = Instant::now() + wait;
        while Instant::now() < end {
            if let Some(a) = load(&s).and_then(|v| v["answer"].as_str().map(String::from)) { let _ = std::fs::remove_file(&s); return Ok(a); }
            std::thread::sleep(Duration::from_millis(200));
        }
        Err("it has not answered yet; the job waits for it".into())
    }

    /// Every member, and whether it answers now.
    pub fn members(&self) -> Vec<(Peer, Result<Value, Lost>)> {
        let all = peers(&self.home);
        std::thread::scope(|s| all.iter().map(|p| s.spawn(|| self.ask(p, "peer.hello", json!({"name": self.name()}), Duration::from_secs(5)))).collect::<Vec<_>>().into_iter().map(|t| t.join().unwrap_or(Err(Lost::Slow))).collect::<Vec<_>>())
            .into_iter().zip(all.iter().cloned()).map(|(r, p)| (p, r)).collect()
    }

    // ---- joining ----

    /// Join the member at `to`. The person says yes twice: on that machine (or wherever its cards are shown), and here, where
    /// `agree` is asked first, with that machine's name and code. A name can be anybody's; the code cannot.
    pub fn join(&self, to: &Address, wait: Duration, tell: &dyn Fn(&str), agree: &dyn Fn(&str, &str) -> Result<(), String>) -> Result<String, String> {
        let words = |e: Lost| e.words();
        let (id, info) = self.call(to, "peer.joinInfo", json!({}), None, Duration::from_secs(5)).map_err(words)?;
        let member = info["name"].as_str().filter(|n| is_name(n) && info["id"] == id.as_str()).ok_or("that machine did not say who it is")?.to_string();
        if let Some(p) = peers(&self.home).iter().find(|p| p.id == id) { return Ok(format!("Already together with {}.", p.name)); }
        agree(&member, &fingerprint(&id))?;
        let to = Address { id: Some(id.clone()), ..to.clone() };
        let c = config(&self.home);
        let auto = c["callsign"].as_str().is_none() || c["callsignAuto"] == true;
        let known = peers(&self.home);
        let minimum = auto.then(|| next_name(known.iter().map(|p| p.name.as_str()).chain([member.as_str()]), 1));
        tell(&format!("Asking {member} ({}) to let {} ({}) in. The person says yes on a card there; both codes must match it.", fingerprint(&id), self.name(), fingerprint(&self.id)));
        // Kept across tries, so a lost last answer does no harm.
        let f = self.home.join("lan").join(format!("joining-{id}.json"));
        let token = load(&f).and_then(|v| v["token"].as_str().map(String::from)).filter(|t| is_secret(t)).unwrap_or_else(secret);
        save(&f, &json!({"caller": self.id, "notice": uuid(), "token": token, "expires": ms() + (DAY * 1000.0) as u64}))?;
        let (end, mut card, mut pause) = (Instant::now() + wait, None::<String>, 250);
        let got = loop {
            let mut ask = json!({"name": self.name(), "id": self.id, "port": self.port(), "token": token});
            if let Some(m) = &minimum { ask["minimum"] = m.as_str().into(); }
            if let Some(c) = &card { ask["card"] = c.as_str().into(); }
            match self.call(&to, "peer.join", ask, None, Duration::from_secs(5)) {
                Ok((_, v)) if v["status"] == "waiting" => card = v["card"].as_str().map(String::from),
                Ok((_, v)) if v["status"].is_string() => { let _ = std::fs::remove_file(&f); return Err(match v["status"].as_str() { Some("declined") => "The answer was no.", Some("conflict") => "That name is taken there.",
                    Some("busy") => "It is busy with another machine. Try again later.", _ => "Nobody answered the card in time." }.into()) }
                Ok((_, v)) => break v,
                Err(Lost::Away | Lost::Slow) => {}
                Err(e) => return Err(e.words()),
            }
            if Instant::now() >= end { return Err(format!("{member} has not said yes yet. Its card stays open for a day; ask to join again after the yes.")); }
            std::thread::sleep(Duration::from_millis(pause)); pause = (pause * 2).min(5000);
        };
        let theirs = got["token"].as_str().filter(|t| is_secret(t) && got["id"] == id.as_str()).ok_or("its answer makes no sense")?;
        let mine = got["assigned"].as_str().filter(|n| is_name(n) && number(n).is_some()).map(String::from);
        if auto && mine.is_none() { return Err("its answer makes no sense".into()); }
        self.remember(Peer { id: id.clone(), name: member.clone(), host: to.host.clone(), port: to.port, token_for_them_to_use: token, token_we_use: theirs.into(), paired_at: iso(), join_card: None, more: Map::new() })?;
        let _ = std::fs::remove_file(&f);
        configure(&self.home, |c| {
            if let Some(n) = &mine { c["callsign"] = n.as_str().into(); c["callsignAuto"] = true.into(); }
            // Its cards go to the person's screen there, unless they go somewhere already.
            if c["needs"]["relay"].as_str().is_none() { if !c["needs"].is_object() { c["needs"] = json!({}); } c["needs"]["relay"] = member.as_str().into(); c["needs"]["relayId"] = id.as_str().into(); }
        })?;
        Ok(format!("Joined {member} as {}.", self.name()))
    }
    fn remember(&self, p: Peer) -> Result<(), String> {
        turn_away(&self.home, &p.id, false);
        change_peers(&self.home, |all| { all.retain(|x| x.id != p.id); all.push(p); })
    }

    /// A machine knocks. `from`: where it calls from.
    fn knock(&self, v: &Value, from: IpAddr) -> Option<Value> {
        let (id, name, port, token) = (v["id"].as_str()?, v["name"].as_str().filter(|n| is_name(n))?, v["port"].as_u64().and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0)?, v["token"].as_str().filter(|t| is_secret(t))?);
        let minimum = match &v["minimum"] { Value::Null => None, m => Some(number(m.as_str()?)?) };
        let mut joins = self.joins.lock().unwrap_or_else(|e| e.into_inner());   // one at a time
        let f = self.home.join("lan").join("gate-one.json");
        let mut gate: Map<String, Value> = load(&f).and_then(|v| v.as_object().cloned()).unwrap_or_default();
        gate.retain(|_, g| g["first"].as_f64().is_some_and(|t| crate::jobs::now() - t < DAY));
        let offered = || { let all = peers(&self.home); let mine = self.name(); match minimum { Some(m) => next_name(all.iter().filter(|p| p.id != id).map(|p| p.name.as_str()).chain([mine.as_str()]), m), None => name.to_string() } };
        let taken = |n: &str| peers(&self.home).iter().any(|p| p.id != id && p.name.eq_ignore_ascii_case(n)) || self.name().eq_ignore_ascii_case(n);
        let done = |g: &Value, p: &Peer| json!({"name": self.name(), "id": self.id, "port": self.port(), "assigned": if g["auto"] == true { g["offered"].clone() } else { Value::Null }, "token": p.token_for_them_to_use});
        let clean = |mut v: Value| { if v["assigned"].is_null() { v.as_object_mut().unwrap().remove("assigned"); } v };
        let admit = |g: &mut Value, card: String| -> Option<Value> {
            let n = g["offered"].as_str()?.to_string();
            if taken(&n) { g["status"] = "conflict".into(); return Some(json!({"status": "conflict"})); }
            let p = Peer { id: id.into(), name: n, host: from.to_canonical().to_string(), port, token_for_them_to_use: secret(), token_we_use: token.into(), paired_at: iso(), join_card: Some(card), more: Map::new() };
            self.remember(p.clone()).ok()?;
            (g["status"], g["paired"]) = ("paired".into(), p.paired_at.as_str().into());
            Some(clean(done(g, &p)))
        };
        let reply = match gate.get_mut(id) {
            None => {
                if v["card"].is_string() { return Some(json!({"status": "expired"})); }
                joins.retain(|(t, _)| t.elapsed() < Duration::from_secs(3600));
                if gate.values().any(|g| g["status"] == "waiting") || joins.len() >= 5 || joins.iter().filter(|(_, h)| *h == from).count() >= 3 { return Some(json!({"status": "busy"})); }
                joins.push((Instant::now(), from));
                let mut g = json!({"card": format!("join-{}", b64(&random::<32>())), "offered": offered(), "auto": minimum.is_some(), "first": crate::jobs::now(), "status": "waiting"});
                // A machine that a member already knows by the person's own yes is not asked about again.
                let r = match self.spoken_for(id) {
                    Some(who) => { self.log(&format!("{} is in: {who} knows it", g["offered"].as_str().unwrap_or(""))); admit(&mut g, format!("{VOUCHED}{who}"))? }
                    None => {
                        let (card, offered) = (g["card"].as_str()?.to_string(), g["offered"].as_str()?.to_string());
                        let until = crate::jobs::now() + DAY;
                        put_card(&self.home, &card, &format!("{offered} wants to join your computers"), &format!("New: {}\n{}: {}\nBoth codes must be the ones that machine shows.", fingerprint(id), self.name(), fingerprint(&self.id)), &["Allow", "Not now"], "lan", "join", until).ok()?;
                        json!({"status": "waiting", "card": card, "expires": until})
                    }
                };
                gate.insert(id.into(), g);
                r
            }
            Some(g) => {
                let card = g["card"].as_str()?.to_string();
                if v["card"].as_str().is_some_and(|c| c != card) { return Some(json!({"status": "expired"})); }
                match g["status"].as_str()? {
                    "paired" => match peers(&self.home).iter().find(|p| p.id == id && g["paired"] == p.paired_at.as_str() && same(&p.token_we_use, token)) { Some(p) => clean(done(g, p)), None => json!({"status": "expired"}) },
                    "waiting" => match card_answer(&self.home, &card) {
                        Some(1) if g["auto"] == minimum.is_some() => { drop_card(&self.home, &card); admit(g, card)? }
                        Some(_) => { drop_card(&self.home, &card); g["status"] = "declined".into(); turn_away(&self.home, id, true); json!({"status": "declined"}) }
                        None => json!({"status": "waiting", "card": card, "expires": g["first"].as_f64()? + DAY}),
                    },
                    s => json!({"status": s}),
                }
            }
        };
        save(&f, &Value::Object(gate)).ok()?;
        Some(reply)
    }
    /// A member the person let in here says the person let this very certificate in there.
    fn spoken_for(&self, id: &str) -> Option<String> {
        if away(&self.home).iter().any(|x| x == id) { return None; }
        let able: Vec<Peer> = peers(&self.home).into_iter().filter(Peer::by_person).collect();
        std::thread::scope(|s| able.iter().map(|p| s.spawn(|| self.call(&Address { host: p.host.clone(), port: p.port, id: Some(p.id.clone()) }, "peer.vouch", json!({"id": id}), Some(&p.token_we_use), Duration::from_secs(3))
            .ok().filter(|(_, v)| v["known"] == true).map(|_| p.name.clone()))).collect::<Vec<_>>().into_iter().filter_map(|t| t.join().ok().flatten()).next())
    }

    // ---- being a member ----

    /// Open this machine to its members. An error means the port is in use (the older version still runs).
    pub fn listen(self: &Arc<Self>, port: u16) -> std::io::Result<u16> {
        let host = if alone() { "127.0.0.1" } else { "0.0.0.0" };
        let l = TcpListener::bind((host, port))?;
        let port = l.local_addr()?.port();
        self.port.store(port, Ordering::SeqCst);
        let me = self.clone();
        std::thread::spawn(move || for s in l.incoming() {
            if me.stopped.load(Ordering::SeqCst) { return; }
            let Ok(s) = s else { std::thread::sleep(Duration::from_millis(50)); continue };
            let Some(place) = Place::take(&me, &s) else { continue };
            std::thread::spawn(move || { let _ = place.0.serve_one(s); });
        });
        Ok(port)
    }
    /// Look in with every member now and then: jobs left for this machine, cards to show, new addresses.
    pub fn check_in(self: &Arc<Self>) {
        self.lend_cards();
        let me = self.clone();
        std::thread::spawn(move || while !me.stopped.load(Ordering::SeqCst) {
            me.look_in();
            for _ in 0..CHECK_IN.as_millis() / 250 { if me.stopped.load(Ordering::SeqCst) { return; } std::thread::sleep(Duration::from_millis(250)); }
        });
    }
    /// What is long over goes: answers kept in case a job is asked for twice, and notes of cards shown for others.
    fn tidy(&self) {
        let files = |d: PathBuf, more: &str| -> Vec<PathBuf> { std::fs::read_dir(d).into_iter().flatten().flatten().flat_map(|e| std::fs::read_dir(e.path().join(more)).into_iter().flatten().flatten()).map(|e| e.path()).collect() };
        let old = |f: &Path| std::fs::metadata(f).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a.as_secs_f64() > 2.0 * DAY);
        for f in files(self.home.join("lan").join("received"), "") {
            if load(&f).and_then(|v| v["expires"].as_u64()).map_or(old(&f), |e| e + (DAY * 1000.0) as u64 <= ms()) { let _ = std::fs::remove_file(&f); }
        }
        for f in files(self.home.join("lan").join("cards"), "in") {
            if load(&f).and_then(|v| v["until"].as_f64()).map_or(old(&f), |u| u <= crate::jobs::now()) {
                if let Some(id) = load(&f).and_then(|v| v["id"].as_str().map(String::from)).filter(|i| i.strip_prefix("shown-").is_some_and(is_uuid)) { drop_card(&self.home, &id); }
                let _ = std::fs::remove_file(&f);
            }
        }
    }
    pub fn look_in(self: &Arc<Self>) {
        self.tidy();
        for p in peers(&self.home) {
            let me = self.clone();
            std::thread::spawn(move || {
                let Ok(v) = me.ask(&p, "peer.pull", json!({"name": me.name(), "cards": true}), Duration::from_secs(5)) else { return };
                let tasks = if v.is_array() { &v } else { &v["tasks"] };
                for t in tasks.as_array().into_iter().flatten().take(8) {
                    let (Some(id), Some(job), Some(end)) = (t["id"].as_str().filter(|i| is_uuid(i)), t["task"].as_str(), t["expires"].as_u64()) else { continue };
                    let (me, p, id, job, left) = (me.clone(), p.clone(), id.to_string(), job.to_string(), end.saturating_sub(ms()) / 1000);
                    std::thread::spawn(move || {
                        if left == 0 { return; }
                        let Some(mut a) = me.do_once(&p, &id, &job, left.min(86_400)) else { return };
                        if a.len() > 60_000 { a = json!({"status": "error", "message": "The answer was too long to send."}).to_string(); }
                        let _ = me.ask(&p, "peer.result", json!({"id": id, "answer": a}), Duration::from_secs(10));
                    });
                }
                for c in v["cards"].as_array().into_iter().flatten().take(5) {
                    if let Some(r) = me.show(&p, c) { let _ = me.ask(&p, "peer.cardResult", r, Duration::from_secs(5)); }
                }
            });
        }
    }

    fn serve_one(self: &Arc<Self>, tcp: TcpStream) -> Result<(), Lost> {
        let from = tcp.peer_addr().map_err(|_| Lost::Away)?.ip();
        let _ = tcp.set_nodelay(true);
        // The whole request must be here by then, however slowly it drips in.
        let end = std::rc::Rc::new(std::cell::Cell::new(Instant::now() + Duration::from_secs(15)));
        let mut tcp = Until { tcp, end: end.clone() };
        let mut tls = rustls::ServerConnection::new(self.server.clone()).map_err(|_| Lost::Away)?;
        while tls.is_handshaking() { tls.complete_io(&mut tcp).map_err(|_| Lost::Away)?; }
        let caller = tls.peer_certificates().and_then(|c| c.first()).map(|c| id_of(c)).unwrap_or_default();
        let mut s = rustls::Stream::new(&mut tls, &mut tcp);
        let (first, headers, body) = read_message(&mut s, 65_536)?;
        let reply = if !first.starts_with("POST / ") || headers.contains_key("origin") || caller.is_empty() || caller == self.id { None }
            else { serde_json::from_slice::<Value>(&body).ok().and_then(|v| self.answer(&caller, headers.get("authorization").and_then(|a| a.strip_prefix("Bearer ")), from, &v)) };
        end.set(Instant::now() + Duration::from_secs(15));
        let (code, out) = match reply { Some(v) => ("200 OK", v.to_string()), None => ("403 Forbidden", String::new()) };
        s.write_all(format!("HTTP/1.1 {code}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}", out.len()).as_bytes()).map_err(|_| Lost::Away)?;
        s.conn.send_close_notify();
        let _ = s.flush();
        Ok(())
    }

    /// What is asked, and by whom. None: refused.
    fn answer(self: &Arc<Self>, caller: &str, bearer: Option<&str>, from: IpAddr, v: &Value) -> Option<Value> {
        let (method, params) = (v["method"].as_str()?, &v["params"]);
        let peer = || bearer.and_then(|b| peers(&self.home).into_iter().find(|p| p.id == caller && same(&p.token_for_them_to_use, b)));
        match method {
            "peer.joinInfo" => return (bearer.is_none() || peer().is_some()).then(|| json!({"name": self.name(), "id": self.id, "port": self.port(), "joinSeconds": DAY as u64, "version": env!("CARGO_PKG_VERSION")})),
            "peer.join" => return if params["id"] == caller { self.knock(params, from) } else { None },
            _ => {}
        }
        let p = peer()?;
        match method {
            "peer.away" => Some(json!({"ok": true})),
            "peer.reach" => { let t = Instant::now(); let r = self.ask(&p, "peer.joinInfo", json!({}), Duration::from_secs(4));
                Some(match r { Ok(_) => json!({"ok": true, "ms": t.elapsed().as_millis() as u64}), Err(e) => json!({"ok": false, "ms": t.elapsed().as_millis() as u64, "why": match e { Lost::Slow => "slow", Lost::Away => "no answer", _ => "refused" }}) }) }
            "peer.hello" => { self.learn_name(&p, &params["name"]); Some(json!({"name": self.name(), "version": env!("CARGO_PKG_VERSION"), "os": if cfg!(target_os = "macos") { "darwin" } else if cfg!(windows) { "win32" } else { "linux" }, "capabilities": ["peer.task"]})) }
            "peer.vouch" => { let id = params["id"].as_str().filter(|i| is_id(i) && *i != caller)?; Some(json!({"known": peers(&self.home).iter().any(|x| x.id == id && x.by_person())})) }
            "peer.task" => {
                let job = params["task"].as_str().filter(|t| !t.is_empty() && t.len() <= 16_384)?;
                let c = &params["claim"];
                let (id, ttl) = if c.is_object() { (c["id"].as_str().filter(|i| is_uuid(i))?.to_string(), c["ttl"].as_u64().unwrap_or(3600).clamp(1, 86_400)) } else { (uuid(), 600) };
                self.do_once(&p, &id, job, ttl).map(|a| json!({"answer": a}))
            }
            "peer.pull" => {
                self.learn_name(&p, &params["name"]);
                let _ = crate::kept::write_private(&{ let d = self.out(&p); let _ = std::fs::create_dir_all(&d); d.join("seen") }, ms().to_string().as_bytes());
                Some(json!({"tasks": self.waiting(&p), "cards": [], "visits": [], "finds": [], "carries": [], "hello": {"name": self.name()}, "open": []}))
            }
            "peer.result" => {
                let f = self.out(&p).join(format!("{}.sent", params["id"].as_str().filter(|i| is_uuid(i))?));
                let mut t = load(&f)?;
                if t["answer"].is_null() { t["answer"] = params["answer"].as_str()?.into(); save(&f, &t).ok()?; }
                Some(json!({"ok": true}))
            }
            "peer.card" => Some(self.show(&p, params).unwrap_or(Value::Null)),
            "peer.cardResult" => {
                let (id, whose, of) = self.shown.lock().unwrap().get(params["ticket"].as_str()?)?.clone();
                // Only the person's own press counts, not a program that answers in their place.
                let c = params["reply"]["choice"].as_u64().filter(|c| whose == p.id && *c >= 1 && *c as usize <= of && params["reply"]["standIn"] != true)?;
                answer_card(&self.home, &id, c as usize, &format!("the person, on {}", p.name)).then(|| json!({"ok": true}))
            }
            _ => None,
        }
    }
    fn learn_name(&self, p: &Peer, new: &Value) {
        let Some(n) = new.as_str().filter(|n| is_name(n) && *n != p.name) else { return };
        // Cards show this name: nobody takes one that is in use.
        if self.name().eq_ignore_ascii_case(n) || peers(&self.home).iter().any(|x| x.id != p.id && x.name.eq_ignore_ascii_case(n)) { return; }
        let _ = change_peers(&self.home, |all| for x in all.iter_mut().filter(|x| x.id == p.id) { x.name = n.into(); });
    }
    /// Jobs left for a member that looks in.
    fn waiting(&self, p: &Peer) -> Vec<Value> {
        let mut out = vec![];
        for f in std::fs::read_dir(self.out(p)).into_iter().flatten().flatten().map(|e| e.path()) {
            let Some(q) = f.extension().map(|e| e == "queued") else { continue };
            if !q && f.extension().is_none_or(|e| e != "sent") { continue; }
            let Some(v) = load(&f) else { continue };
            if v["expires"].as_u64().is_none_or(|e| e <= ms()) { let _ = std::fs::remove_file(&f); continue; }
            if !v["answer"].is_null() || v["task"].is_null() || (q && std::fs::rename(&f, f.with_extension("sent")).is_err()) { continue; }
            out.push(json!({"id": v["id"], "created": v["created"], "expires": v["expires"], "task": v["task"]}));
            if out.len() == 8 { break; }
        }
        out
    }

    /// Do a member's job, once, however often it is asked for. The person here says yes first.
    fn do_once(self: &Arc<Self>, p: &Peer, id: &str, job: &str, ttl: u64) -> Option<String> {
        let dir = self.home.join("lan").join("received").join(&p.id);
        let f = dir.join(id);
        std::fs::create_dir_all(&dir).ok()?;
        let note = json!({"id": id, "created": ms(), "expires": ms() + (ttl + DIRECT.as_secs()) * 1000});
        let first = std::fs::OpenOptions::new().write(true).create_new(true).open(&f).and_then(|mut o| o.write_all(note.to_string().as_bytes())).is_ok();
        if !first {
            let end = Instant::now() + Duration::from_secs(ttl).min(DIRECT);
            while Instant::now() < end { if let Some(a) = load(&f).and_then(|v| v["answer"].as_str().map(String::from)) { return Some(a); } std::thread::sleep(Duration::from_millis(200)); }
            return None;
        }
        let failed = |w: &str| json!({"status": "error", "message": w}).to_string();
        let a = match self.may(p, job, Duration::from_secs(ttl.min(DIRECT.as_secs() - 300))) {
            Ok(()) => { self.log(&format!("a job for {}", p.name)); (self.run)(&p.name, job).unwrap_or_else(|e| failed(&e)) }
            Err(e) => failed(&e),
        };
        let mut v = note; v["answer"] = a.as_str().into();
        save(&f, &v).ok()?;
        Some(a)
    }
    /// The person's yes for this job: here, or on the machine that shows this one's cards.
    fn may(self: &Arc<Self>, p: &Peer, job: &str, wait: Duration) -> Result<(), String> {
        if always(&self.home, &p.id, None) { return Ok(()); }
        let (id, until) = (format!("task-{}", uuid()), Instant::now() + wait);
        let always_words = format!("Always allow {}", p.name);
        let opts = ["Allow", "Not now", always_words.as_str()];
        put_card(&self.home, &id, &format!("{} asks this computer to do something", p.name), job, &opts, "lan", "peer-task", crate::jobs::now() + wait.as_secs_f64())?;
        // Never on the machine that asks: it would say yes to itself.
        let show = screen(&self.home).filter(|s| s.id != p.id).map(|s| (s, uuid()));
        if let Some((s, t)) = &show { self.shown.lock().unwrap().insert(t.clone(), (id.clone(), s.id.clone(), opts.len())); }
        let offer = |card: Value| if let Some((s, t)) = &show { self.offer(s, t, &id, opts.len(), card) };
        let card = json!({"title": format!("{} asks {} to do something", p.name, self.name()), "ctx": job, "expires": crate::jobs::now() + wait.as_secs_f64(), "class": "peer-task", "opts": opts.iter().map(|o| json!({"label": o})).collect::<Vec<_>>()});
        let mut next = Instant::now();
        let choice = loop {
            if let Some(c) = card_answer(&self.home, &id) { break Some(c); }
            if Instant::now() >= until || self.stopped.load(Ordering::SeqCst) { break None; }
            if Instant::now() >= next { offer(card.clone()); next = Instant::now() + Duration::from_secs(10); continue; }
            std::thread::sleep(Duration::from_millis(200));
        };
        if let Some((_, t)) = &show { self.shown.lock().unwrap().remove(t); offer(Value::Null); }
        drop_card(&self.home, &id);
        match choice {
            Some(1) => Ok(()),
            Some(3) => { always(&self.home, &p.id, Some(true)); Ok(()) }
            Some(_) => Err("the person said no".into()),
            None => Err("nobody answered its card in time".into()),
        }
    }
    /// Lay one of this machine's cards before the person on the machine that shows them, and take the answer if there is one.
    fn offer(&self, s: &Peer, ticket: &str, id: &str, opts: usize, card: Value) {
        if let Ok(r) = self.ask(s, "peer.card", json!({"ticket": ticket, "card": card}), Duration::from_secs(5)) {
            if let Some(c) = r["reply"]["choice"].as_u64().filter(|c| r["ticket"] == ticket && (1..=opts as u64).contains(c) && r["reply"]["standIn"] != true) { answer_card(&self.home, id, c as usize, &format!("the person, on {}", s.name)); }
        }
    }
    /// A long job here that needs the person (play.rs) asks on that machine too. The first answer counts, wherever it is given.
    pub fn lend_cards(self: &Arc<Self>) {
        let me = self.clone();
        let out: Arc<Mutex<std::collections::HashSet<String>>> = Default::default();
        std::thread::spawn(move || while !me.stopped.load(Ordering::SeqCst) {
            let s = if peers(&me.home).is_empty() { None } else { screen(&me.home) };
            for c in s.iter().flat_map(|_| std::fs::read_dir(needs_dir(&me.home)).into_iter().flatten().flatten()).filter(|e| e.file_name().to_string_lossy().starts_with("play-")).filter_map(|e| load(&e.path())) {
                let (Some(id), Some(s)) = (c["id"].as_str().filter(|_| c["source"] == "play").map(String::from), s.clone()) else { continue };
                if !me.asks_still(&id) || !out.lock().unwrap().insert(id.clone()) { continue; }
                let (me, out) = (me.clone(), out.clone());
                std::thread::spawn(move || { me.lend(&s, &id, &c); out.lock().unwrap().remove(&id); });
            }
            for _ in 0..8 { if me.stopped.load(Ordering::SeqCst) { return; } std::thread::sleep(Duration::from_millis(250)); }
        });
    }
    fn asks_still(&self, id: &str) -> bool { let d = needs_dir(&self.home); d.join(format!("{id}.json")).exists() && !d.join(format!("{id}.answer.json")).exists() }
    fn lend(&self, s: &Peer, id: &str, c: &Value) {
        let (ticket, opts) = (uuid(), c["opts"].as_array().cloned().unwrap_or_default());
        self.shown.lock().unwrap().insert(ticket.clone(), (id.to_string(), s.id.clone(), opts.len()));
        let card = json!({"title": c["title"], "ctx": c["ctx"], "expires": crate::jobs::now() + DAY, "class": "play", "opts": opts.iter().map(|o| json!({"label": o["label"]})).collect::<Vec<_>>()});
        let mut next = Instant::now();
        while self.asks_still(id) && !self.stopped.load(Ordering::SeqCst) {
            if Instant::now() >= next { self.offer(s, &ticket, id, opts.len(), card.clone()); next = Instant::now() + Duration::from_secs(10); }
            std::thread::sleep(Duration::from_millis(200));
        }
        self.shown.lock().unwrap().remove(&ticket);
        self.offer(s, &ticket, id, opts.len(), Value::Null);
    }
    /// Show another member's card here. Some: it was answered (or is over).
    fn show(&self, p: &Peer, offer: &Value) -> Option<Value> {
        let ticket = offer["ticket"].as_str().filter(|t| is_uuid(t))?;
        let dir = self.home.join("lan").join("cards").join(&p.id).join("in");
        let f = dir.join(ticket);
        let over = json!({"ticket": ticket, "reply": null});
        let id = load(&f).and_then(|v| v["id"].as_str().map(String::from)).filter(|i| i.strip_prefix("shown-").is_some_and(is_uuid));
        let c = &offer["card"];
        if c.is_null() { if let Some(id) = id { drop_card(&self.home, &id); } let _ = std::fs::remove_file(&f); return Some(over); }
        if let Some(id) = id {
            return match card_answer(&self.home, &id) {
                Some(n) => Some(json!({"ticket": ticket, "reply": {"choice": n, "by": "the person"}})),
                None => (!needs_dir(&self.home).join(format!("{id}.json")).exists()).then_some(over),
            };
        }
        let until = c["expires"].as_f64().unwrap_or(crate::jobs::now() + 300.0).min(crate::jobs::now() + DAY);
        // Five at most from one member: none can bury the person in cards.
        if until <= crate::jobs::now() || std::fs::read_dir(&dir).into_iter().flatten().count() >= 5 { return Some(over); }
        let short = |s: &str, n: usize| s.chars().take(n).collect::<String>();
        let opts: Vec<String> = c["opts"].as_array()?.iter().take(9).filter_map(|o| o["label"].as_str()).map(|s| short(s, 80)).collect();
        if opts.is_empty() || opts.len() != c["opts"].as_array()?.len() { return Some(over); }
        let id = format!("shown-{}", uuid());
        put_card(&self.home, &id, &format!("{}: {}", p.name, short(c["title"].as_str()?, 200)), &short(c["ctx"].as_str().unwrap_or(""), 16_384), &opts.iter().map(String::as_str).collect::<Vec<_>>(), &format!("relay:{}", p.name), c["class"].as_str().unwrap_or("other"), until).ok()?;
        save(&f, &json!({"id": id, "digest": "", "paired": p.paired_at, "sent": true, "until": until})).ok()?;
        None
    }
}

/// One open connection's place: 64 in all, 16 from one address. Given back however it ends.
struct Place(Arc<Hive>, IpAddr);
impl Place { fn take(h: &Arc<Hive>, s: &TcpStream) -> Option<Place> {
    let from = s.peer_addr().ok()?.ip();
    let mut open = h.open.lock().unwrap_or_else(|e| e.into_inner());
    if open.values().sum::<usize>() >= 64 || open.get(&from).is_some_and(|n| *n >= 16) { return None; }
    *open.entry(from).or_default() += 1;
    Some(Place(h.clone(), from))
} }
impl Drop for Place { fn drop(&mut self) {
    let mut open = self.0.open.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(n) = open.get_mut(&self.1) { *n -= 1; if *n == 0 { open.remove(&self.1); } }
} }
/// A connection that is over at `end`, whatever the other side does.
struct Until { tcp: TcpStream, end: std::rc::Rc<std::cell::Cell<Instant>> }
impl Until { fn left(&self) -> std::io::Result<Option<Duration>> {
    let l = self.end.get().saturating_duration_since(Instant::now());
    if l.is_zero() { Err(std::io::ErrorKind::TimedOut.into()) } else { Ok(Some(l.min(Duration::from_secs(10)))) }
} }
impl Read for Until { fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> { self.tcp.set_read_timeout(self.left()?)?; self.tcp.read(b) } }
impl Write for Until {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> { self.tcp.set_write_timeout(self.left()?)?; self.tcp.write(b) }
    fn flush(&mut self) -> std::io::Result<()> { self.tcp.flush() }
}

// ---- being found on the network (Bonjour) ----

/// A proof stays on this computer: it neither announces itself nor listens to the network.
pub fn alone() -> bool { std::env::var("OPENRAPPTER_LAN_ALONE").is_ok_and(|v| v == "1") }
#[cfg(target_os = "macos")]
fn dns_sd(args: &[&str], ms: u64) -> String {
    let Ok(mut c) = std::process::Command::new("/usr/bin/dns-sd").args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn() else { return String::new() };
    std::thread::sleep(Duration::from_millis(ms));
    let _ = c.kill();
    let mut t = String::new();
    if let Some(mut o) = c.stdout.take() { let _ = o.read_to_string(&mut t); }
    let _ = c.wait();
    t
}
#[cfg(target_os = "macos")]
fn lookup(id: &str) -> Option<(String, u16)> {
    if alone() || !is_id(id) { return None; }
    let t = dns_sd(&["-L", &format!("OpenRappter-{id}"), "_openrappter._tcp", "local"], 1200);
    let (host, port) = t.split("can be reached at ").nth(1)?.split_whitespace().next()?.rsplit_once(':')?;
    let ip = (host.trim_end_matches('.'), 1u16).to_socket_addrs().ok()?.find(|a| a.is_ipv4())?.ip().to_string();
    Some((ip, port.parse().ok()?))
}
/// The ids of the members of any pack on this network.
#[cfg(target_os = "macos")]
pub fn around() -> Vec<Address> {
    if alone() { return vec![]; }
    let t = dns_sd(&["-B", "_openrappter._tcp", "local"], 1500);
    let mut ids: Vec<&str> = t.lines().filter(|l| l.contains(" Add ")).filter_map(|l| l.rsplit("OpenRappter-").next()).map(str::trim).filter(|i| is_id(i)).collect();
    ids.sort(); ids.dedup();
    std::thread::scope(|s| ids.iter().map(|i| s.spawn(move || lookup(i).map(|(host, port)| Address { host, port, id: Some(i.to_string()) }))).collect::<Vec<_>>().into_iter().filter_map(|t| t.join().ok().flatten()).collect())
}
#[cfg(not(target_os = "macos"))] fn lookup(_: &str) -> Option<(String, u16)> { None }
#[cfg(not(target_os = "macos"))] pub fn around() -> Vec<Address> { vec![] }

/// Say on the network that this member is here, for as long as this program runs.
#[cfg(target_os = "macos")]
fn announce(id: &str, name: &str, port: u16) {
    use std::ffi::{c_char, c_void, CString};
    #[link(name = "System")]
    extern "C" { fn DNSServiceRegister(r: *mut *mut c_void, flags: u32, interface: u32, name: *const c_char, kind: *const c_char, domain: *const c_char, host: *const c_char, port: u16, len: u16, txt: *const c_void, back: *const c_void, ctx: *const c_void) -> i32; }
    if alone() { return; }
    let txt: Vec<u8> = [format!("name={name}"), format!("id={id}"), format!("version={}", env!("CARGO_PKG_VERSION"))].iter().flat_map(|t| std::iter::once(t.len().min(255) as u8).chain(t.bytes().take(255))).collect();
    let (Ok(n), Ok(k)) = (CString::new(format!("OpenRappter-{id}")), CString::new("_openrappter._tcp")) else { return };
    let mut r = std::ptr::null_mut();
    unsafe { DNSServiceRegister(&mut r, 0, 0, n.as_ptr(), k.as_ptr(), std::ptr::null(), std::ptr::null(), port.to_be(), txt.len() as u16, txt.as_ptr().cast(), std::ptr::null(), std::ptr::null()); }
}
#[cfg(not(target_os = "macos"))] fn announce(_: &str, _: &str, _: u16) {}

/// Do a member's job through this machine's own `/chat`, like any other question.
fn through_chat(who: &str, job: &str) -> Result<String, String> {
    if !crate::one_mind::wake() { return Err("its AI is not running".into()); }
    let c = crate::mind::MindClient::with_timeout(&crate::mind::own_mind_url(), Duration::from_secs(600));
    c.chat(&format!("({who}, another of the person's own computers, asks this one. The person said yes. Answer for this computer, in plain words.)\n{job}"), None, &[]).map(|r| r.text).map_err(|e| format!("{e:?}"))
}

/// While the app runs: be a member as soon as the person turned it on, and take over once the older version is gone.
pub fn keep(home: PathBuf) {
    std::thread::spawn(move || loop {
        if enabled(&home) {
            if let Ok(h) = Hive::load(&home, Arc::new(through_chat)) {
                if let Ok(port) = h.listen(port_of(&home)) {
                    announce(&h.id, &h.name(), port);
                    h.check_in();
                    h.log(&format!("{} is open to its members", h.name()));
                    while enabled(&home) { std::thread::sleep(Duration::from_secs(5)); }
                    h.stop();
                }
            }
        }
        std::thread::sleep(Duration::from_secs(10));
    });
}

// ---- the person's words, by way of the Lead agent ----

/// `--lead <shape> [--to a,b] [--wait seconds] <job>...` and `--pack [on|off|join [address]|remove <name>|ask <name>]`.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let done = |r: Result<String, String>| Some(match r { Ok(t) => { println!("{t}"); 0 } Err(e) => { println!("{e}"); 1 } });
    let me = || Hive::load(home, Arc::new(|_: &str, _: &str| Err("not here".into())));
    if let Some(i) = args.iter().position(|a| a == "--lead") {
        let mut rest: Vec<String> = args[i + 1..].to_vec();
        let mut take = |flag: &str| rest.iter().position(|a| a == flag).and_then(|i| { rest.remove(i); (i < rest.len()).then(|| rest.remove(i)) });
        let (to, wait) = (take("--to"), take("--wait").and_then(|w| w.parse().ok()).unwrap_or(600));
        let Some(shape) = rest.first().and_then(|w| Shape::of(w)) else { return done(Err("Say how: pack, flock, swarm or hive.".into())) };
        return done((|| {
            let h = me()?;
            let known: Vec<String> = peers(home).into_iter().map(|p| p.name).collect();
            let members = match to { Some(t) => t.split(',').map(|n| member(home, n).map(|p| p.name)).collect::<Result<Vec<_>, _>>()?, None => known };
            let name = h.name();
            let all = lead(shape, &members, &rest[1..], Arc::new(move |m, j| h.send(m, j, Duration::from_secs(wait))))?;
            Ok(report(shape, &name, &all))
        })());
    }
    let i = args.iter().position(|a| a == "--pack")?;
    let (what, more) = (args.get(i + 1).map(String::as_str).unwrap_or(""), args.get(i + 2).map(String::as_str));
    done(match (what, more) {
        ("on", _) => turn(home, true).map(|_| "This computer now works with your other ones. It opens to them while OpenRappter is open.".into()),
        ("off", _) => turn(home, false).map(|_| "This computer works alone now. Nobody was forgotten.".into()),
        ("remove", Some(n)) => unpair(home, n).map(|n| format!("{n} is out.")),
        ("ask", Some(n)) => member(home, n).map(|p| { always(home, &p.id, Some(false)); format!("{} asks each time again.", p.name) }),
        ("join", at) => (|| {
            turn(home, true)?;
            let h = me()?;
            let tell = |t: &str| eprintln!("{t}");
            let wait = Duration::from_secs(600);
            let code = args.iter().position(|a| a == "--code").and_then(|i| args.get(i + 1)).cloned();
            let first = match at.filter(|a| !a.starts_with("--")) {
                Some(a) => { let (host, port) = a.rsplit_once(':').and_then(|(h, p)| p.parse().ok().map(|p| (h.to_string(), p))).unwrap_or((a.to_string(), PORT)); Address { host, port, id: None } }
                // Anybody on this network can call itself an OpenRappter: which one is meant is the person's to say.
                None => {
                    let new: Vec<String> = around().into_iter().filter(|a| a.id.as_deref() != Some(h.id.as_str()) && !peers(home).iter().any(|p| Some(p.id.as_str()) == a.id.as_deref()))
                        .map(|a| format!("  openrappter --pack join {}:{} --code {}", a.host, a.port, fingerprint(a.id.as_deref().unwrap_or("")))).collect();
                    if new.is_empty() { return Err("I see no other OpenRappter on this network.".into()); }
                    return Ok(format!("I see these on this network. Join only one whose code is the one that computer itself shows (openrappter --pack, first line):\n{}", new.join("\n")));
                }
            };
            let agree = |name: &str, its: &str| -> Result<(), String> {
                use std::io::IsTerminal;
                if let Some(c) = &code { return if c.eq_ignore_ascii_case(its) { Ok(()) } else { Err(format!("{name} shows the code {its}, not {c}. I did not join it.")) }; }
                if !std::io::stdin().is_terminal() { return Err(format!("{name} says its code is {its}. If that is the code it shows itself (openrappter --pack, first line), say: openrappter --pack join {}:{} --code {its}", first.host, first.port)); }
                eprint!("{name} says its code is {its}. Does that computer show the same one? (y/n) ");
                let mut a = String::new(); let _ = std::io::stdin().read_line(&mut a);
                if a.trim().eq_ignore_ascii_case("y") || a.trim().eq_ignore_ascii_case("yes") { Ok(()) } else { Err("I did not join it.".into()) }
            };
            let mut said = vec![h.join(&first, wait, &tell, &agree)?];
            // The rest of them: the one just joined speaks for this machine there, so nobody is asked again.
            for a in around() {
                let Some(id) = a.id.clone().filter(|i| *i != h.id && !peers(home).iter().any(|p| p.id == *i)) else { continue };
                if peers(home).iter().filter(|p| p.by_person()).any(|p| h.ask(p, "peer.vouch", json!({"id": id}), Duration::from_secs(3)).is_ok_and(|v| v["known"] == true)) { if let Ok(t) = h.join(&a, Duration::from_secs(20), &tell, &|_, _| Ok(())) { said.push(t); } }
            }
            Ok(said.join("\n"))
        })(),
        ("", _) => me().map(|h| {
            let mut out = vec![format!("{} ({}): this computer{}", h.name(), fingerprint(&h.id), if enabled(home) { "" } else { ", working alone" })];
            for (p, r) in h.members() { out.push(match r { Ok(v) => format!("{}: here (OpenRappter {})", p.name, v["version"].as_str().unwrap_or("?")), Err(e) => format!("{}: {}", p.name, e.words()) }); }
            out.join("\n")
        }),
        _ => Err("Say on, off, join, remove <name> or ask <name>.".into()),
    })
}
