//! Summon from RAR. RAR's distros page shows every stack as a pack with a summon card (chant, QR code, "Summon it").
//! The browser is paired once with this Mac; after that "Summon it" opens `http://127.0.0.1:<port>/s/stack/<name>?k=<key>`
//! (or `/s/<seed>`), the same addresses RAR's own summon sidecar answers. OpenRappter answers them itself: it chooses
//! that stack, and the stack's layers come on for this person where their GitHub access allows. Loopback only; every
//! request needs the pairing key.
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};

pub const PORT: u16 = 7391;
pub const RAR: &str = "https://kody-w.github.io/RAR";

pub fn port() -> u16 { std::env::var("OPENRAPPTER_SUMMON_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(PORT) }

/// The pairing key: made once, kept in the OpenRappter folder. Delete the file to un-pair every browser.
pub fn key(home: &Path) -> String {
    let f = home.join("summon.key");
    if let Ok(k) = std::fs::read_to_string(&f) { let k = k.trim().to_string(); if k.len() >= 32 { return k; } }
    let mut b = [0u8; 16];
    if let Ok(mut r) = std::fs::File::open("/dev/urandom") { let _ = std::io::Read::read_exact(&mut r, &mut b); }
    let k: String = b.iter().map(|x| format!("{x:02x}")).collect();
    let _ = std::fs::create_dir_all(home);
    let _ = std::fs::write(&f, &k);
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600)); }
    k
}

/// The link that pairs a browser with this Mac (RAR's summon page keeps it).
pub fn pair_link(port: u16, key: &str) -> String { format!("{RAR}/s.html#pair=http://127.0.0.1:{port}&k={key}") }

#[derive(Debug, PartialEq)]
pub enum Route { Stack(String), Seed(String), Refused, NotFound }

/// Pure: what a request line asks for.
pub fn route(request_line: &str, key: &str) -> Route {
    let mut parts = request_line.split_whitespace();
    if parts.next() != Some("GET") { return Route::NotFound; }
    let target = parts.next().unwrap_or("");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let given = query.split('&').find_map(|kv| kv.strip_prefix("k=")).unwrap_or("");
    let plain = |s: &str| !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let asked = if let Some(n) = path.strip_prefix("/s/stack/") { if plain(n) { Route::Stack(n.to_string()) } else { return Route::NotFound } }
        else if let Some(s) = path.strip_prefix("/s/") { if !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()) && s.len() <= 24 { Route::Seed(s.to_string()) } else { return Route::NotFound } }
        else { return Route::NotFound };
    if key.len() < 32 || given.len() != key.len() || !given.bytes().zip(key.bytes()).fold(true, |ok, (a, b)| ok & (a == b)) { return Route::Refused; }
    asked
}

/// The stack a seed names, from RAR's registry.
pub fn stack_of_seed(registry: &serde_json::Value, seed: &str) -> Option<String> {
    registry["stack_packs"].as_array()?.iter().find(|p| p["_seed"].to_string().trim_matches('"') == seed)
        .and_then(|p| p["name"].as_str()).map(str::to_string)
}

fn page(title: &str, line: &str) -> String {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>{t}</title>\
<body style='font:17px -apple-system,sans-serif;max-width:32em;margin:3em auto;padding:0 1em'><h1>{t}</h1><p>{l}</p>\
<p><a href='{RAR}/distros.html'>Back to the packs</a></p>", t = esc(title), l = esc(line))
}

/// Summon one stack: choose it, check access now, say what came on.
#[cfg(target_os = "macos")]
pub fn summon_stack(name: &str) -> (String, String) {
    use crate::premium as p;
    let home = p::PaidHome::of_this_device();
    match p::choose_stack(&p::Curl, &p::stacks_dir(&home), name) {
        Err(e) => ("Couldn't summon that".into(), e),
        Ok(d) => {
            let _ = p::refresh(&p::Curl, &home, &p::Keychain, crate::jobs::now());
            let on: Vec<String> = crate::layers::found(&crate::record::default_home()).into_iter().map(|l| l.name).collect();
            (format!("OpenRappter is set up for {d}"), if on.is_empty() {
                "Nothing new came on: this set-up's parts need access you don't have yet. Ask whoever gave you the set-up.".into()
            } else { format!("On now: {}.", on.join(", ")) })
        }
    }
}
#[cfg(not(target_os = "macos"))]
pub fn summon_stack(_name: &str) -> (String, String) { ("Not on this computer yet".into(), "Summoning works on a Mac for now.".into()) }

/// Answer summon requests on this Mac only. Runs until the app quits.
pub fn serve(home: PathBuf, port: u16) -> std::io::Result<()> {
    let l = TcpListener::bind(("127.0.0.1", port))?;
    let key = key(&home);
    for s in l.incoming().flatten() {
        let mut s = s;
        let _ = s.set_read_timeout(Some(std::time::Duration::from_secs(5)));
        let mut line = String::new();
        if BufReader::new(&s).read_line(&mut line).is_err() { continue; }
        let (code, title, said) = match route(&line, &key) {
            Route::Refused => (403, "Not paired".to_string(), "Pair this browser from OpenRappter's menu (Summon from RAR) first.".to_string()),
            Route::NotFound => (404, "Not here".into(), "OpenRappter only answers summons.".into()),
            Route::Stack(n) => { let (t, l) = summon_stack(&n); (200, t, l) }
            Route::Seed(seed) => {
                use crate::premium::Net;
                let reg = crate::premium::Curl.get(&format!("{RAR}/registry.json"), "application/json", None).ok()
                    .filter(|(c, _)| *c == 200).and_then(|(_, b)| serde_json::from_slice::<serde_json::Value>(&b).ok());
                match reg.as_ref().and_then(|r| stack_of_seed(r, &seed)) {
                    Some(n) => { let (t, l) = summon_stack(&n); (200, t, l) }
                    None => (404, "Not a set-up".into(), "That card isn't a set-up OpenRappter can summon.".into()),
                }
            }
        };
        let body = page(&title, &said);
        let _ = write!(s, "HTTP/1.1 {code} OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    }
    Ok(())
}
