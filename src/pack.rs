//! The Pack view: one local page that shows every Brainstem on this Synapse as a tile, lit while it works, with a
//! live feed of what the pack is doing, each Brainstem's book, and a Listen mode that reads the feed aloud.
//!
//! Everything here is read from the Synapse's own public files: `homes/<guid>/card.json` (and the first line of
//! `soul.md` as a title), `synapse/synapse.log` (one JSON event per line) and each home's book
//! (`synapse/books/<guid>.json` unless the card says otherwise). Nothing is written.
//!
//! A pack engine (`pack_engine.rs`) can add a "verified" badge to tiles and events to the feed. The open engine adds
//! neither, so the view looks the same with or without the open engine.
use crate::pack_engine::{Claim, Outcome, PackEngine};
use crate::synapse::{book_path, parse_card, Card};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The page, served as-is; it fetches `/api/pack` and `/api/book/<guid>`.
pub const PAGE: &str = include_str!("../ui/pack.html");
/// A Brainstem counts as active for this many seconds after its last event.
pub const ACTIVE_SECS: u64 = 90;
/// How much of the end of synapse.log is read.
pub const LOG_TAIL_BYTES: u64 = 256 * 1024;
/// The most feed items sent to the page.
pub const FEED_MAX: usize = 200;
/// The person's own port; the Pack view never takes it.
pub const RESERVED_PORT: u16 = 7071;

/// One line of synapse.log, shaped for people.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FeedItem {
    pub t: u64,
    pub event: String,
    pub home: Option<String>,
    pub text: String,
    /// Worth saying aloud in important-only mode.
    pub important: bool,
    /// Shown in the feed at all (housekeeping is hidden).
    pub shown: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Tile {
    pub guid: String,
    pub title: String,
    pub short: String,
    pub lane: String,
    pub last_t: Option<u64>,
    pub active: bool,
    pub chats: u64,
    pub badges: Vec<String>,
    pub has_book: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PackState {
    pub now: u64,
    pub engine: Option<String>,
    pub tiles: Vec<Tile>,
    pub feed: Vec<FeedItem>,
}

/// Badges for one tile. The open engine adds none; any other engine is asked to verify the Brainstem's book and a
/// "verified" badge is shown only when it says so.
pub fn engine_badges(engine: &mut dyn PackEngine, guid: &str, evidence: Vec<String>) -> Vec<String> {
    if is_open(engine) { return Vec::new(); }
    let claim = Claim { brainstem: guid.to_string(), text: "this Brainstem's book is its own record".into(), evidence };
    if engine.verify(&claim).outcome == Outcome::Verified { vec!["verified".into()] } else { Vec::new() }
}

pub fn is_open(engine: &dyn PackEngine) -> bool { engine.name() == "open" }

/// Events an engine reports, as feed items (always worth hearing). The open engine reports none here.
pub fn engine_feed(engine: &mut dyn PackEngine, now: u64, names: &BTreeMap<String, String>) -> Vec<FeedItem> {
    if is_open(engine) { return Vec::new(); }
    engine.events().into_iter().take(FEED_MAX).map(|e| {
        let who = names.get(&e.brainstem).cloned().unwrap_or_else(|| if e.brainstem.is_empty() { "The pack".into() } else { short_guid(&e.brainstem) });
        let what = if e.text.trim().is_empty() { e.kind.replace(['.', '_'], " ") } else { e.text.clone() };
        FeedItem { t: now, event: format!("engine.{}", clip(&e.kind, 24)), home: Some(e.brainstem).filter(|b| !b.is_empty()),
            text: clip(&format!("{who}: {what}"), 160), important: true, shown: true }
    }).collect()
}

/// At most `n` characters, single line.
pub fn clip(s: &str, n: usize) -> String {
    let one: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= n { one } else { format!("{}…", one.chars().take(n.saturating_sub(1)).collect::<String>()) }
}

/// The first 8 characters of a GUID, which is how people tell them apart at a glance.
pub fn short_guid(g: &str) -> String { g.chars().take(8).collect() }

/// A title from soul.md: the first non-empty line, without markdown heading marks.
pub fn soul_title(soul: &str) -> Option<String> {
    let line = soul.lines().map(str::trim).find(|l| !l.is_empty())?;
    let t = line.trim_start_matches('#').trim();
    if t.is_empty() { None } else { Some(clip(t, 48)) }
}

/// One synapse.log line as a feed item; None for lines that are not JSON events.
pub fn parse_log_line(line: &str, names: &BTreeMap<String, String>) -> Option<FeedItem> {
    let v: Value = serde_json::from_str(line.trim()).ok()?;
    let event = v.get("event")?.as_str()?.to_string();
    let t = v.get("t").and_then(Value::as_u64).unwrap_or(0);
    let home = v.get("home").and_then(Value::as_str).map(str::to_string);
    let who = home.as_ref().map(|h| names.get(h).cloned().unwrap_or_else(|| short_guid(h))).unwrap_or_else(|| "The pack".into());
    let why = v.get("why").or_else(|| v.get("error")).map(|x| match x { Value::String(s) => clip(s, 80), o => clip(&o.to_string(), 80) });
    let (text, important, shown) = match event.as_str() {
        "chat" => (format!("{who} answered"), false, true),
        "refused" | "refused.busy" => (format!("{who} was turned away{}", why.map(|w| format!(": {w}")).unwrap_or_default()), true, true),
        "card.bad" => (format!("{who} has a card that cannot be read{}", why.map(|w| format!(": {w}")).unwrap_or_default()), true, true),
        "undo" => (format!("{who} was rolled back"), true, true),
        "wake" => ("The pack woke up".into(), true, true),
        "sleep" => ("The pack went to sleep".into(), true, true),
        "cleaned.expired_home" => (format!("{who} expired and was put away"), true, true),
        "spare.failed" => (format!("A helper failed to start{}", why.map(|w| format!(": {w}")).unwrap_or_default()), true, true),
        e if e.starts_with("cleaned.") || e.starts_with("spare.") || e.starts_with("zygote.") || e == "wake.nobody_waiting" =>
            (format!("{who}: {e}"), false, false),
        e => (format!("{who}: {}", e.replace(['.', '_'], " ")), false, true),
    };
    Some(FeedItem { t, event, home, text, important, shown })
}

/// The text Listen mode says for an item, or None if it should stay quiet. Repeats of a Brainstem answering are
/// folded by the page; this only decides the words.
pub fn spoken(item: &FeedItem, important_only: bool) -> Option<String> {
    if !item.shown || (important_only && !item.important) { return None; }
    Some(clip(&item.text, 140))
}

/// The last `max` bytes of a file, starting at a whole line.
pub fn read_tail(path: &Path, max: u64) -> String {
    let Ok(mut f) = std::fs::File::open(path) else { return String::new() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(max);
    let _ = f.seek(SeekFrom::Start(start));
    let mut buf = Vec::new();
    let _ = f.read_to_end(&mut buf);
    let s = String::from_utf8_lossy(&buf).into_owned();
    if start > 0 { s.split_once('\n').map(|(_, r)| r.to_string()).unwrap_or_default() } else { s }
}

/// Every readable card under `homes/`, with its title.
pub fn read_homes(root: &Path) -> Vec<(Card, String)> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(root.join("homes")) else { return out };
    for e in rd.flatten() {
        let Ok(t) = std::fs::read_to_string(e.path().join("card.json")) else { continue };
        let Ok(card) = parse_card(&t) else { continue };
        let title = std::fs::read_to_string(e.path().join("soul.md")).ok().and_then(|s| soul_title(&s))
            .unwrap_or_else(|| short_guid(&card.name));
        out.push((card, title));
    }
    out.sort_by(|a, b| a.0.name.cmp(&b.0.name));
    out
}

/// Builds the whole picture from the log text and the homes. `extra` are engine events kept by the caller, oldest first.
pub fn build_state(homes: &[(Card, String)], log: &str, now: u64, engine: &mut dyn PackEngine, extra: &[FeedItem],
                   book: impl Fn(&Card) -> Option<PathBuf>) -> PackState {
    let names = names_of(homes);
    let items: Vec<FeedItem> = log.lines().filter_map(|l| parse_log_line(l, &names)).collect();
    let mut last: BTreeMap<&str, u64> = BTreeMap::new();
    let mut chats: BTreeMap<&str, u64> = BTreeMap::new();
    for i in &items {
        if let Some(h) = &i.home {
            let e = last.entry(h.as_str()).or_insert(0);
            *e = (*e).max(i.t);
            if i.event == "chat" { *chats.entry(h.as_str()).or_insert(0) += 1; }
        }
    }
    let tiles = homes.iter().map(|(c, title)| {
        let book = book(c);
        let last_t = last.get(c.name.as_str()).copied();
        Tile {
            guid: c.name.clone(),
            title: title.clone(),
            short: short_guid(&c.name),
            lane: format!("{:?}", c.lane).to_lowercase(),
            last_t,
            active: last_t.is_some_and(|t| now.saturating_sub(t) <= ACTIVE_SECS),
            chats: chats.get(c.name.as_str()).copied().unwrap_or(0),
            badges: engine_badges(engine, &c.name, book.iter().map(|p| p.display().to_string()).collect()),
            has_book: book.is_some(),
        }
    }).collect();
    let mut feed: Vec<FeedItem> = items.into_iter().filter(|i| i.shown).collect();
    feed.extend(extra.iter().cloned());
    feed.sort_by_key(|i| i.t);
    let cut = feed.len().saturating_sub(FEED_MAX);
    feed.drain(..cut);
    feed.reverse();
    PackState { now, engine: if is_open(engine) { None } else { Some(clip(&engine.name(), 40)) }, tiles, feed }
}

pub fn names_of(homes: &[(Card, String)]) -> BTreeMap<String, String> {
    homes.iter().map(|(c, t)| (c.name.clone(), t.clone())).collect()
}

/// The page's view of one Synapse folder, with the engine's new events added to `kept` (the last FEED_MAX are kept).
pub fn state_for(root: &Path, engine: &mut dyn PackEngine, kept: &mut Vec<FeedItem>) -> PackState {
    let state = root.join("synapse");
    let homes = read_homes(root);
    let now = crate::synapse::now_secs();
    kept.extend(engine_feed(engine, now, &names_of(&homes)));
    let cut = kept.len().saturating_sub(FEED_MAX);
    kept.drain(..cut);
    let log = read_tail(&state.join("synapse.log"), LOG_TAIL_BYTES);
    build_state(&homes, &log, now, engine, kept, |c| Some(book_path(c, &state)).filter(|p| p.is_file()))
}

/// A GUID-shaped home name: letters, digits and '-' only, so it can never leave the homes folder.
pub fn safe_home(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// The book for one home, only if that home has a card here.
pub fn book_for(root: &Path, home: &str) -> Option<PathBuf> {
    if !safe_home(home) { return None; }
    let (card, _) = read_homes(root).into_iter().find(|(c, _)| c.name == home)?;
    Some(book_path(&card, &root.join("synapse")))
}

/// One entry of a book shaped as a single line: when, what, and its data in short.
pub fn book_line(e: &Value) -> String {
    let ts = e.get("ts").and_then(Value::as_str).unwrap_or("");
    let kind = e.get("type").and_then(Value::as_str).unwrap_or("entry");
    let data = e.get("data").map(|d| match d {
        Value::Object(m) => m.iter().map(|(k, v)| format!("{k}={}", match v { Value::String(s) => clip(s, 40), o => clip(&o.to_string(), 40) }))
            .collect::<Vec<_>>().join(" "),
        Value::Null => String::new(),
        o => clip(&o.to_string(), 80),
    }).unwrap_or_default();
    clip(&format!("{} {kind} {data}", ts.get(11..19).unwrap_or(ts)), 200)
}

/// Port choice: anything but the person's own port.
pub fn check_port(p: u16) -> Result<u16, String> {
    if p == RESERVED_PORT { Err(format!("port {RESERVED_PORT} is reserved; pick another")) } else { Ok(p) }
}

type Reply = (&'static str, &'static str, Vec<u8>);

/// Serves the Pack view on 127.0.0.1 only, until the process is stopped. `engine` comes from `pack_engine::load`.
/// Each connection is read on its own thread, so a browser's idle spare connections never hold up the page; this
/// thread keeps the engine and answers one request at a time.
pub fn serve(root: &Path, port: u16, engine: Box<dyn PackEngine>) -> Result<(), String> {
    let port = check_port(port)?;
    let l = std::net::TcpListener::bind(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    let addr = l.local_addr().map_err(|e| e.to_string())?;
    println!("Pack view: http://{addr}/");
    serve_listener(l, root, engine)
}

/// `serve` on a listener the caller already bound (the Pack app binds port 0 and opens its window on the address).
pub fn serve_listener(l: std::net::TcpListener, root: &Path, mut engine: Box<dyn PackEngine>) -> Result<(), String> {
    use std::io::Write;
    use std::sync::mpsc;
    let (tx, rx) = mpsc::channel::<(String, mpsc::Sender<Reply>)>();
    std::thread::spawn(move || {
        for c in l.incoming().flatten() {
            let tx = tx.clone();
            std::thread::spawn(move || {
                let mut c = c;
                let _ = c.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap_or(0);
                if n == 0 { return; }
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("/").split('?').next().unwrap_or("/").to_string();
                // Writes come only from the page itself: a POST with a custom header (which a foreign page can't send
                // without a CORS preflight this server never answers).
                let post = req.starts_with("POST ") && req.lines().any(|l| l.trim().eq_ignore_ascii_case("x-pack: 1"));
                let path = if post { format!("POST {path}") } else { path };
                let (rtx, rrx) = mpsc::channel();
                if tx.send((path, rtx)).is_err() { return; }
                let Ok((status, ctype, body)) = rrx.recv() else { return };
                let _ = write!(c, "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", body.len());
                let _ = c.write_all(&body);
            });
        }
    });
    let mut kept = Vec::new();
    for (path, reply) in rx {
        let _ = reply.send(route(root, &path, engine.as_mut(), &mut kept));
    }
    Ok(())
}

pub fn route(root: &Path, path: &str, engine: &mut dyn PackEngine, kept: &mut Vec<FeedItem>) -> Reply {
    const JSON: &str = "application/json";
    if path == "/" { return ("200 OK", "text/html; charset=utf-8", PAGE.as_bytes().to_vec()); }
    if path == "/api/packs" { return ("200 OK", JSON, serde_json::to_vec(&packs_dir().map(|d| list_packs(&d)).unwrap_or_default()).unwrap_or_default()); }
    if path == "/api/update" {
        let v = std::fs::read_to_string(update_file()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(Value::Null);
        return ("200 OK", JSON, v.to_string().into_bytes());
    }
    if let Some(m) = path.strip_prefix("POST /api/mark/") {
        // The first run's milestones (picker shown, first answer shown), kept on this Mac only, for timing.
        if !matches!(m, "picker" | "answer") { return ("404 Not Found", JSON, b"{}".to_vec()); }
        let f = crate::record::default_home().join("pack/firstrun.log");
        let _ = std::fs::create_dir_all(f.parent().unwrap_or(root));
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
        use std::io::Write;
        if let Ok(mut w) = std::fs::OpenOptions::new().create(true).append(true).open(&f) { let _ = writeln!(w, "{t:.3} {m}"); }
        return ("200 OK", JSON, b"{}".to_vec());
    }
    if let Some(id) = path.strip_prefix("POST /api/try/") {
        let Some(dir) = packs_dir() else { return ("404 Not Found", JSON, b"{\"error\":\"no starter packs in this build\"}".to_vec()) };
        if !list_packs(&dir).iter().any(|p| p.id == id) { return ("404 Not Found", JSON, b"{\"error\":\"no such pack\"}".to_vec()) }
        return ("200 OK", JSON, try_pack(&dir, root, id).to_string().into_bytes());
    }
    if path == "/api/improve" || path.starts_with("POST /api/improve/") {
        let Some(dir) = packs_dir() else { return ("404 Not Found", JSON, b"{\"error\":\"no improve loop in this build\"}".to_vec()) };
        let args: Vec<String> = match path.strip_prefix("POST /api/improve/").map(|r| r.split_once('/')) {
            None => vec!["status".into()],
            Some(Some((v @ ("approve" | "reject"), card))) if card.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') => vec![v.into(), card.into()],
            Some(_) => return ("404 Not Found", JSON, b"{}".to_vec()),
        };
        let (ok, out) = improve(&dir, root, &args);
        return (if ok { "200 OK" } else { "409 Conflict" }, JSON, out.into_bytes());
    }
    if path == "/improve" {
        let html = std::fs::read(root.join("improve/report.html")).unwrap_or_else(|_| b"<p>No generation yet. Run: openrappter --improve run</p>".to_vec());
        return ("200 OK", "text/html; charset=utf-8", html);
    }
    if path == "/api/pack" { return ("200 OK", JSON, serde_json::to_vec(&state_for(root, engine, kept)).unwrap_or_default()); }
    if let Some(h) = path.strip_prefix("/api/book/") {
        let Some(p) = book_for(root, h) else { return ("404 Not Found", JSON, b"{\"error\":\"no such Brainstem\"}".to_vec()) };
        let entries: Vec<Value> = std::fs::read_to_string(&p).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_array().cloned()).unwrap_or_default();
        let tail = &entries[entries.len().saturating_sub(300)..];
        let lines: Vec<String> = tail.iter().rev().map(book_line).collect();
        let body = serde_json::json!({"home": h, "file": p.file_name().map(|f| f.to_string_lossy().into_owned()), "count": entries.len(), "lines": lines});
        return ("200 OK", JSON, body.to_string().into_bytes());
    }
    ("404 Not Found", "text/plain", b"not found".to_vec())
}

/// One starter pack, as the picker shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StarterPack { pub id: String, pub name: String, pub promise: String, pub r#for: String, pub rooms: Vec<String> }

/// Where the starter packs are: `OPENRAPPTER_PACKS`, else `Contents/Resources/packs` beside the running app.
pub fn packs_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("OPENRAPPTER_PACKS") { return Some(PathBuf::from(d)).filter(|d| d.join("pack.py").is_file()); }
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.parent()?.join("Resources/packs")).filter(|d| d.join("pack.py").is_file())
}

/// Every `<dir>/<id>/pack.json` that reads, by id.
pub fn list_packs(dir: &Path) -> Vec<StarterPack> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let id = e.file_name().to_string_lossy().into_owned();
        if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { continue; }
        let Some(m) = std::fs::read_to_string(e.path().join("pack.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
        let s = |k: &str| m.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let rooms = m.get("rooms").and_then(Value::as_array).map(|r| r.iter().filter_map(|x| x.get("title").and_then(Value::as_str).map(String::from)).collect()).unwrap_or_default();
        out.push(StarterPack { name: s("name"), promise: s("promise"), r#for: s("for"), rooms, id });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// The Python that runs the packs: the app's own (kernel/bundle-*), else `python3` on PATH.
pub fn python_for(packs: &Path) -> PathBuf {
    let kernel = packs.parent().map(|r| r.join("kernel")).unwrap_or_default();
    std::fs::read_dir(&kernel).into_iter().flatten().flatten()
        .map(|e| e.path().join("python/bin/python3"))
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("python3"))
}

/// Installs a starter pack into `root` and runs its first run; the reply carries what it said and how long it took.
pub fn try_pack(dir: &Path, root: &Path, id: &str) -> Value {
    let t0 = std::time::Instant::now();
    let out = std::process::Command::new(python_for(dir)).arg(dir.join("pack.py")).args(["try", id, "--root"]).arg(root).output();
    let secs = t0.elapsed().as_secs_f64();
    match out {
        Ok(o) => serde_json::json!({"ok": o.status.success(), "pack": id, "secs": secs,
            "out": String::from_utf8_lossy(&o.stdout), "err": clip(&String::from_utf8_lossy(&o.stderr), 4000)}),
        Err(e) => serde_json::json!({"ok": false, "pack": id, "secs": secs, "out": "", "err": format!("could not start Python: {e}")}),
    }
}

/// Runs the frame-level improvement loop (`packs/improve/improve.py`) on `root`; (succeeded, what it printed).
pub fn improve(dir: &Path, root: &Path, args: &[String]) -> (bool, String) {
    let out = std::process::Command::new(python_for(dir)).arg(dir.join("improve/improve.py")).args(args).arg("--root").arg(root).output();
    match out {
        Ok(o) => (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), clip(&String::from_utf8_lossy(&o.stderr), 4000))),
        Err(e) => (false, serde_json::json!({"error": format!("could not start Python: {e}")}).to_string()),
    }
}

/// `openrappter --improve [init|run|status|approve CARD|reject CARD|rollback|schedule --every 6h|tick] [...]`.
pub fn improve_cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--improve")?;
    let Some(dir) = packs_dir() else { eprintln!("This build has no starter packs (set OPENRAPPTER_PACKS to a packs folder)."); return Some(1) };
    let mut rest: Vec<String> = args[i + 1..].to_vec();
    if rest.is_empty() { rest.push("run".into()); }
    let (ok, out) = improve(&dir, &crate::onboard::pack_root(home), &rest);
    println!("{}", out.trim_end());
    Some(if ok { 0 } else { 1 })
}

/// Where the update check (off unless turned on) leaves what it found.
pub fn update_file() -> PathBuf { crate::record::default_home().join("pack/update.json") }
