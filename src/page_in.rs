//! `openrappter --page-in`: the words of a page that a program draws, for the Web ability (`agents/web_agent.py`), when the
//! plain page has next to none. The address comes on standard input, what a person would see goes out as JSON.
//!
//! The page runs in the Mac's own web view (native/Page.swift), never shown, with nothing kept and no sign-in, in this
//! process, which ends with it. Its programs are strangers, so all it sends goes through a gate here: each address is looked
//! up here, and only one that is out on the web is connected to. What the system would take past the gate, straight to this
//! computer, the view itself refuses. This computer and the home network are out of its reach.
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::{atomic::{AtomicU64, Ordering}, Arc};
use std::time::Duration;

pub const FLAG: &str = "--page-in";
/// How long a page may take, and how much of that goes to asking it for the rest: the first time, and when it is read further.
const LONGEST: [(f64, f64); 2] = [(25.0, 10.0), (50.0, 40.0)];
/// So long a page that was read is still there for its next part, so that nobody waits for the same words twice.
const KEPT: Duration = Duration::from_secs(600);
/// Asks the page for the rest: down to its end, "Show more", the "Next" of a list, and nothing else.
pub const MORE: &str = include_str!("../native/page_more.js");
/// All that one page may bring in, and how many connections it may have at once.
const MOST: u64 = 60 * 1024 * 1024;
const AT_ONCE: u64 = 80;

/// Out on the web: not this computer, not its own network, not an address with a meaning of its own.
pub fn on_the_web(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => v4(a),
        IpAddr::V6(a) => if let Some(b) = a.to_ipv4_mapped() { v4(b) } else { v6(a) },
    }
}
fn v4(a: Ipv4Addr) -> bool {
    let [x, y, z, _] = a.octets();
    !(a.is_private() || a.is_loopback() || a.is_link_local() || a.is_multicast() || a.is_documentation() || x == 0 || x >= 240
        || (x == 100 && (64..128).contains(&y)) || (x == 192 && y == 0 && z == 0) || (x == 198 && (y == 18 || y == 19)) || (x == 192 && y == 88 && z == 99))
}
/// Only the part of it that is given out for the web (2000::/3), without the ways back into the older addresses.
fn v6(a: Ipv6Addr) -> bool {
    let s = a.segments();
    s[0] & 0xe000 == 0x2000 && !(s[0] == 0x2001 && s[1] < 0x0200) && !(s[0] == 0x2001 && s[1] == 0x0db8) && s[0] != 0x2002 && s[0] != 0x3fff
}

/// The place a `CONNECT host:port` leads to, when every address of that host is out on the web.
fn place(ask: &str, fine: fn(IpAddr) -> bool) -> Option<SocketAddr> {
    let to = ask.strip_prefix("CONNECT ")?.split(' ').next()?;
    let (host, port) = to.rsplit_once(':')?;
    let port: u16 = port.parse().ok().filter(|p| [80, 443].contains(p))?;
    let all: Vec<SocketAddr> = (host.trim_matches(['[', ']']), port).to_socket_addrs().ok()?.collect();
    if all.iter().any(|a| !fine(a.ip())) { return None; }
    all.iter().find(|a| a.is_ipv4()).or(all.first()).copied()
}
fn pass(mut from: TcpStream, mut to: TcpStream, all: &AtomicU64) {
    let mut b = [0u8; 16 * 1024];
    while let Ok(n) = from.read(&mut b) {
        if n == 0 || all.fetch_add(n as u64, Ordering::Relaxed) > MOST || to.write_all(&b[..n]).is_err() { break; }
    }
    let _ = (to.shutdown(Shutdown::Write), from.shutdown(Shutdown::Read));
}
fn one(mut c: TcpStream, all: &Arc<AtomicU64>, fine: fn(IpAddr) -> bool) -> Option<()> {
    let slow = Some(Duration::from_secs(20));
    c.set_read_timeout(slow).ok()?;
    let (mut head, mut b) = (vec![], [0u8; 1]);
    while !head.ends_with(b"\r\n\r\n") { if head.len() > 8000 || c.read(&mut b).ok()? == 0 { return None; } head.push(b[0]); }
    // The address that was looked at is the one that is connected to: there is no second look.
    let out = place(&String::from_utf8_lossy(&head), fine).and_then(|a| TcpStream::connect_timeout(&a, Duration::from_secs(10)).ok());
    let Some(out) = out else { let _ = c.write_all(b"HTTP/1.1 403 Not there\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); return None };
    out.set_read_timeout(slow).ok()?;
    c.write_all(b"HTTP/1.1 200 OK\r\n\r\n").ok()?;
    let (c2, out2, sum) = (c.try_clone().ok()?, out.try_clone().ok()?, all.clone());
    std::thread::spawn(move || pass(c2, out2, &sum));
    pass(out, c, all);
    Some(())
}
/// The gate, on a port of its own for as long as this process lives.
fn gate(fine: fn(IpAddr) -> bool) -> std::io::Result<u16> {
    let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = l.local_addr()?.port();
    std::thread::spawn(move || {
        let (all, now) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicU64::new(0)));
        for c in l.incoming().flatten() {
            if now.load(Ordering::Relaxed) >= AT_ONCE { continue; }
            now.fetch_add(1, Ordering::Relaxed);
            let (all, now) = (all.clone(), now.clone());
            std::thread::spawn(move || { one(c, &all, fine); now.fetch_sub(1, Ordering::Relaxed); });
        }
    });
    Ok(port)
}

/// What stood on the page each time, as one page. When it only grew ("Show more"), as it is now. When something made way for
/// something else ("Next"), both parts whole: nothing is cut out as "the same", for that may be the price of another thing.
/// Up to three lines that gave way while it grew ("10 of 80") are still told.
fn as_one(all: &str, further: bool) -> Option<String> {
    let mut all: Vec<serde_json::Value> = serde_json::from_str(all).ok()?;
    let left = all.pop_if(|v| v["more"].is_string()).map(|v| if v["more"] == "busy" { "the page still said that it was loading, so it may have more" } else { "the page has more than this; it was not read to its end" });
    let lines = |v: &serde_json::Value| -> Vec<String> { v["text"].as_str().unwrap_or("").lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect() };
    let mut out = all.first()?.clone();
    let (mut parts, mut gave) = (vec![lines(&out)], Vec::<String>::new());
    for v in &all[1..] {
        let (new, last) = (lines(v), parts.last_mut()?);
        // What stood there still stands there, in the same order.
        let mut at = new.iter();
        let gone: Vec<String> = last.iter().filter(|l| { let mut on = at.clone(); let there = on.any(|n| n == *l); if there { at = on; } !there }).cloned().collect();
        if gone.len() <= 3 && new.len() > last.len() { *last = new; gave.extend(gone); } else { parts.push(new); }
        let more: Vec<serde_json::Value> = v["links"].as_array().into_iter().flatten().filter(|l| !out["links"].as_array().is_some_and(|o| o.contains(l))).cloned().collect();
        if let Some(o) = out["links"].as_array_mut() { o.extend(more); o.truncate(600); }
    }
    let mut text = parts.iter().map(|p| p.join("\n")).collect::<Vec<_>>().join("\n[the next part of the list]\n");
    if !gave.is_empty() { text += &format!("\n[stood here before: {}]", gave.join(" / ")); }
    if let Some(l) = left { text += &format!("\n[{l}{}]", if further { "" } else { ": read it with `further`" }); }
    out["text"] = text.into();
    Some(out.to_string())
}

/// The words of this page if they were read a moment ago. What is older is thrown away here.
fn kept(at: &std::path::Path, name: &str) -> Option<String> {
    for f in std::fs::read_dir(at).ok()?.flatten() {
        if f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_none_or(|t| t > KEPT) { let _ = std::fs::remove_file(f.path()); }
    }
    std::fs::read_to_string(at.join(name)).ok()
}

pub fn cli(home: &std::path::Path, args: &[String]) -> Option<i32> {
    args.iter().position(|a| a == FLAG)?;
    let mut url = String::new();
    let _ = std::io::stdin().take(2000).read_to_string(&mut url);
    let (url, further) = url.trim().split_once('\n').map_or((url.trim(), false), |(u, w)| (u.trim(), w.trim() == "further"));
    if !(url.starts_with("https://") || url.starts_with("http://")) || url.contains(char::is_whitespace) { return Some(1); }
    let (at, name) = (home.join("mind").join("pages"), format!("{}.json", crate::premium::sha256_hex(format!("{further} {url}").as_bytes())));
    if let Some(s) = kept(&at, &name) { println!("{s}"); return Some(0); }
    let (longest, asking) = LONGEST[further as usize];
    let Some(s) = gate(on_the_web).ok().and_then(|p| crate::senses::page_in(url, p, longest, asking)) else { return Some(1) };
    let s = as_one(&s, further).unwrap_or(s);
    if std::fs::create_dir_all(&at).is_ok() { let _ = crate::kept::write_private(&at.join(&name), s.as_bytes()); }
    println!("{s}");
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_web_is_on_the_web() {
        for no in ["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.100.1.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:192.168.1.1", "64:ff9b::a00:1", "2002:a00:1::1", "2001::1", "ff02::1"] { assert!(!on_the_web(no.parse().unwrap()), "{no}"); }
        for yes in ["1.1.1.1", "93.184.216.34", "2606:4700::1111", "2001:4860:4860::8888", "::ffff:1.1.1.1"] { assert!(on_the_web(yes.parse().unwrap()), "{yes}"); }
        for no in ["CONNECT localhost:443 HTTP/1.1", "CONNECT 127.0.0.1:80 HTTP/1.1", "CONNECT [::1]:443 HTTP/1.1", "CONNECT 1.1.1.1:22 HTTP/1.1", "CONNECT 0x7f000001:443 HTTP/1.1", "CONNECT 2130706433:80 HTTP/1.1", "GET http://1.1.1.1/ HTTP/1.1", "CONNECT", ""] { assert_eq!(place(no, on_the_web), None, "{no}"); }
        assert_eq!(place("CONNECT 1.1.1.1:443 HTTP/1.1", on_the_web), Some("1.1.1.1:443".parse().unwrap()));
    }
    #[test]
    fn a_page_read_a_moment_ago_is_there_for_its_next_part() {
        let d = std::env::temp_dir().join(format!("orp-pages-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        for f in ["new", "old"] { std::fs::write(d.join(f), f).unwrap(); }
        std::fs::File::options().write(true).open(d.join("old")).unwrap().set_modified(std::time::SystemTime::now() - KEPT - Duration::from_secs(5)).unwrap();
        assert_eq!((kept(&d, "new"), kept(&d, "old"), d.join("old").exists(), kept(&d.join("no"), "x")), (Some("new".into()), None, false, None));
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn what_was_seen_is_one_page() {
        let page = |rows: &[&str]| serde_json::json!({"url": "u", "title": "t", "text": format!("Shop\n{}\nFooter", rows.join("\n")), "links": [[rows[0], "https://x.example/".to_string() + rows[0]]]});
        let one = |all: &[serde_json::Value]| -> serde_json::Value { serde_json::from_str(&as_one(&serde_json::to_string(all).unwrap(), false).unwrap()).unwrap() };
        assert_eq!(one(&[page(&["A", "$5"])])["text"], "Shop\nA\n$5\nFooter");
        // "Show more": it grew, and two things at one price stay two.
        assert_eq!(one(&[page(&["A", "$5", "more"]), page(&["A", "$5", "B", "$5", "more"]), page(&["A", "$5", "B", "$5", "C", "$9"])])["text"], "Shop\nA\n$5\nB\n$5\nC\n$9\nFooter\n[stood here before: more]");
        // A long page on which only one thing made way: it is not lost.
        let v = one(&[page(&["a", "b", "c", "d", "e", "f", "A", "$5"]), page(&["a", "b", "c", "d", "e", "f", "B", "$5"])]);
        assert!(v["text"].as_str().unwrap().contains("f\nA\n$5") && v["text"].as_str().unwrap().contains("f\nB\n$5"), "{v}");
        // "Next": each part whole, with its own prices and links. In the last one more is shown.
        let v = one(&[page(&["A", "$5"]), page(&["B", "$5"]), page(&["C", "$7"]), page(&["C", "$7", "D", "$7"])]);
        assert_eq!(v["text"], "Shop\nA\n$5\nFooter\n[the next part of the list]\nShop\nB\n$5\nFooter\n[the next part of the list]\nShop\nC\n$7\nD\n$7\nFooter");
        assert_eq!(v["links"].as_array().unwrap().len(), 3);
        assert!(one(&[page(&["A"]), serde_json::json!({"more": "yes"})])["text"].as_str().unwrap().ends_with("Footer\n[the page has more than this; it was not read to its end: read it with `further`]"));
        let busy = format!("[{},{}]", page(&["A"]), r#"{"more":"busy"}"#);
        assert!(as_one(&busy, false).unwrap().contains("was loading, so it may have more: read it with `further`]") && as_one(&busy, true).unwrap().contains("may have more]"));
        assert!(as_one("[]", false).is_none() && as_one("x", false).is_none());
    }
    #[test]
    fn the_gate_leads_nowhere_near() {
        let ask = |gate: u16, line: &str| { let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, gate)).unwrap(); c.write_all(format!("{line}\r\nHost: x\r\n\r\n").as_bytes()).unwrap(); let mut b = [0u8; 12]; c.read_exact(&mut b).unwrap(); String::from_utf8_lossy(&b).into_owned() };
        let g = gate(on_the_web).unwrap();
        for near in [format!("CONNECT 127.0.0.1:{g} HTTP/1.1"), "CONNECT localhost:80 HTTP/1.1".into(), "GET http://localhost/ HTTP/1.1".into()] { assert_eq!(ask(g, &near), "HTTP/1.1 403", "{near}"); }
    }
}
