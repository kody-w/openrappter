//! The frame: one generic screen that shows any HTML page with a JSON data payload. A new screen is a new HTML file,
//! not new Rust. Pages speak the rapplication cartridge protocol (RAPP_Store SPEC §9, `rapp-cartridge/1.0`)
//! unchanged: the app posts `rapp:cartridge` (the data rides in `context.data`); the page posts back
//! `rapp:get_cartridge` or `rapp:invoke {id, args: {action, ...}}`, and the app answers `rapp:invoke:result`.
//! Only actions on the page's allow-list run. Pages get no network and no files: a strict content policy goes in
//! front of every page, and it is loaded with no base address.
//!
//! Pages are files. The factory set ships inside the app (`ui/<name>.html`); a copy at `~/.openrappter/ui/<name>.html`
//! wins when present, so the look can change per person over time. "Back to factory" moves that copy aside (one
//! step, undoable); nothing is deleted.
//!
//! Pages follow html-anything (clockless-org/html-anything, MIT-0), the ideas only: each page is one self-contained
//! .html (inline CSS and JS, no network), picked by its source kind and a named style system, which it names in
//! `<meta name="frame-source">` and `<meta name="frame-style">`, and it is checked before it is shown: the static
//! check below, then in the web view itself (it renders, no script errors, it shows exactly the data). The view stays
//! hidden until that check passes.
//!
//! The seal: every item a page shows carries `data-item="<key>"`. After each cartridge the frame reads those keys in
//! page order and the app checks them against the keys the data said to show. A page may change the look; it may
//! never drop, add or reorder an item. A page that breaks the seal is not used: the factory page is shown instead.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// The pages that ship in the app.
pub const FACTORY: &[(&str, &str)] = &[("history", include_str!("../ui/history.html"))];

pub fn factory(name: &str) -> Option<&'static str> { FACTORY.iter().find(|(n, _)| *n == name).map(|(_, h)| *h) }
fn user_path(home: &Path, name: &str) -> PathBuf { home.join("ui").join(format!("{name}.html")) }
fn aside_path(home: &Path, name: &str) -> PathBuf { home.join("ui").join(format!("{name}.html.before-factory")) }

/// The page to show: the person's copy when there is one (true), else the factory page (false).
pub fn page(home: &Path, name: &str) -> Option<(String, bool)> {
    if name.contains(['/', '\\', '.']) { return None; }
    match std::fs::read_to_string(user_path(home, name)) {
        Ok(h) if !h.trim().is_empty() => Some((h, true)),
        _ => factory(name).map(|h| (h.to_string(), false)),
    }
}

/// Back to factory: the person's copy moves aside (one step). True when there was a copy to move.
pub fn back_to_factory(home: &Path, name: &str) -> std::io::Result<bool> {
    let p = user_path(home, name);
    if !p.exists() { return Ok(false); }
    std::fs::rename(&p, aside_path(home, name))?; Ok(true)
}
/// Undo "back to factory": the copy moved aside comes back. True when there was one.
pub fn undo_factory(home: &Path, name: &str) -> std::io::Result<bool> {
    let a = aside_path(home, name);
    if !a.exists() { return Ok(false); }
    std::fs::rename(&a, user_path(home, name))?; Ok(true)
}

/// No network, no files: only the page's own inline script and style, and data: pictures.
pub const POLICY: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";

/// The bridge every page gets, before its own script runs. Messages the page posts to itself (a top-level page's
/// `window.parent` is itself) of the two cartridge kinds go to the app; after each cartridge the shown keys go too.
pub const BRIDGE: &str = r#"(function(){
  var send = function(m){ try { window.webkit.messageHandlers.rapp.postMessage(JSON.stringify(m)); } catch(e){} };
  window.addEventListener('error', function(e){ send({type: 'rapp:frame:error', message: String(e.message || 'error')}); });
  var ce = console.error; console.error = function(){ send({type: 'rapp:frame:error', message: Array.prototype.join.call(arguments, ' ')}); try { ce.apply(console, arguments); } catch(e){} };
  window.addEventListener('message', function(ev){
    var d = ev.data; if (!d || typeof d.type !== 'string') return;
    if (d.type === 'rapp:get_cartridge') send({type: d.type});
    else if (d.type === 'rapp:invoke') send({type: d.type, id: String(d.id || ''), args: d.args || {}});
    else if (d.type === 'rapp:cartridge') setTimeout(function(){
      var keys = Array.prototype.map.call(document.querySelectorAll('[data-item]'), function(e){ return e.getAttribute('data-item'); });
      send({type: 'rapp:frame:shown', items: keys});
      // The bottom of what the page shows (not the body, which may fill the view and so never shrink).
      var h = 0, all = document.body ? document.body.querySelectorAll('*') : [];
      for (var i = 0; i < all.length; i++) { var r = all[i].getBoundingClientRect(); if (r.height > 0 && r.bottom > h) h = r.bottom; }
      if (h > 0) send({type: 'rapp:frame:size', h: Math.ceil(h + (window.scrollY || 0)) + 12});
    }, 50);
  });
})();"#;

/// The page as loaded: the content policy first (a page's own policy can only narrow it), then the page.
pub fn wrap(html: &str) -> String {
    format!("<meta http-equiv=\"Content-Security-Policy\" content=\"{POLICY}\">\n{html}")
}

/// The `rapp-cartridge/1.0` envelope for page `name` with its data.
pub fn cartridge(name: &str, data: &Value) -> Value {
    json!({"type": "rapp:cartridge", "schema": "rapp-cartridge/1.0",
        "rapp": {"id": format!("openrappter/{name}"), "name": name},
        "context": {"user": null, "tether": {"active": false, "base": null}, "data": data},
        "capabilities": {"can_invoke_agent": true, "can_proxy_fetch": false, "can_post_chat": false}})
}

/// The reply to an invoke.
pub fn result(id: &str, ok: bool) -> Value {
    if ok { json!({"type": "rapp:invoke:result", "id": id, "result": {"ok": true}}) } else { json!({"type": "rapp:invoke:result", "id": id, "error": "not_allowed"}) }
}

/// Script that hands `msg` to the page.
pub fn post_script(msg: &Value) -> String { format!("window.postMessage({msg}, '*');") }

#[derive(Debug, PartialEq)]
pub enum Msg { Error(String), GetCartridge, Invoke { id: String, action: String, args: Value }, Refused { id: String }, Shown(Vec<String>), Size(f64) }

/// Read one message from a page. Invokes whose action is not on `allowed` come back Refused; anything else unknown is None.
pub fn parse(raw: &str, allowed: &[&str]) -> Option<Msg> {
    let v: Value = serde_json::from_str(raw).ok()?;
    match v["type"].as_str()? {
        "rapp:get_cartridge" => Some(Msg::GetCartridge),
        "rapp:invoke" => {
            let id = v["id"].as_str().unwrap_or("").to_string();
            match v["args"]["action"].as_str() {
                Some(a) if allowed.contains(&a) => Some(Msg::Invoke { id, action: a.into(), args: v["args"].clone() }),
                _ => Some(Msg::Refused { id }),
            }
        }
        "rapp:frame:error" => Some(Msg::Error(v["message"].as_str().unwrap_or("").to_string())),
        "rapp:frame:size" => v["h"].as_f64().filter(|h| h.is_finite()).map(|h| Msg::Size(h.clamp(60.0, 4000.0))),
        "rapp:frame:shown" => Some(Msg::Shown(v["items"].as_array()?.iter().filter_map(|x| x.as_str().map(String::from)).collect())),
        _ => None,
    }
}

/// The static check, before a page is loaded: one self-contained file. No outside script, style, picture, frame or
/// font; no network calls. Err names the first thing found.
pub fn self_contained(html: &str) -> Result<(), String> {
    let low = html.to_lowercase();
    for bad in ["<script src", "<link", "@import", "<iframe", "<object", "<embed", "fetch(", "xmlhttprequest", "websocket", "eventsource", "src=\"http", "src='http", "src=\"//", "url(http", "url(//", "sendbeacon"] {
        if low.contains(bad) { return Err(format!("not self-contained: {bad}")); }
    }
    if !low.contains("data-item") { return Err("shows no items (no data-item)".into()); }
    Ok(())
}

/// What a page says it is: `<meta name="frame-source" content="...">` (or frame-style).
pub fn meta(html: &str, name: &str) -> Option<String> {
    let at = html.find(&format!("name=\"{name}\""))?;
    let rest = &html[at..html[at..].find('>').map(|e| at + e)?];
    let c = rest.find("content=\"")? + 9;
    Some(rest[c..].split('"').next()?.to_string())
}

/// The seal: the page showed exactly the items the data named, in the same order.
pub fn sealed(expected: &[String], shown: &[String]) -> bool { expected == shown }

#[cfg(test)]
mod tests {
    use super::*;
    fn s(v: &[&str]) -> Vec<String> { v.iter().map(|x| x.to_string()).collect() }

    #[test]
    fn person_copy_wins_and_back_to_factory_is_one_undoable_step() {
        let h = std::env::temp_dir().join(format!("frame-test-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        assert_eq!(page(&h, "history").unwrap().1, false);
        std::fs::create_dir_all(h.join("ui")).unwrap(); std::fs::write(h.join("ui/history.html"), "<p>mine</p>").unwrap();
        assert_eq!(page(&h, "history").unwrap(), ("<p>mine</p>".to_string(), true));
        assert!(back_to_factory(&h, "history").unwrap());
        assert_eq!(page(&h, "history").unwrap().1, false);
        assert!(undo_factory(&h, "history").unwrap());
        assert_eq!(page(&h, "history").unwrap().1, true);
        assert!(page(&h, "../x").is_none() && page(&h, "nope").is_none());
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn only_allowed_actions_run() {
        let ok = parse(r#"{"type":"rapp:invoke","id":"1","args":{"action":"open_ask","n":4}}"#, &["open_ask"]).unwrap();
        assert_eq!(ok, Msg::Invoke { id: "1".into(), action: "open_ask".into(), args: json!({"action": "open_ask", "n": 4}) });
        assert_eq!(parse(r#"{"type":"rapp:invoke","id":"2","args":{"action":"delete_all"}}"#, &["open_ask"]), Some(Msg::Refused { id: "2".into() }));
        assert_eq!(parse(r#"{"type":"rapp:fetch","url":"x"}"#, &["open_ask"]), None);
        assert_eq!(parse(r#"{"type":"rapp:get_cartridge"}"#, &[]), Some(Msg::GetCartridge));
        assert_eq!(parse(r#"{"type":"rapp:frame:error","message":"x is not defined"}"#, &[]), Some(Msg::Error("x is not defined".into())));
        assert_eq!(parse(r#"{"type":"rapp:frame:shown","items":["3","1"]}"#, &[]), Some(Msg::Shown(s(&["3", "1"]))));
        assert_eq!(parse(r#"{"type":"rapp:frame:size","h":99999}"#, &[]), Some(Msg::Size(4000.0)));
    }

    #[test]
    fn seal_refuses_dropped_invented_or_reordered_items() {
        let want = s(&["9", "7", "2"]);
        assert!(sealed(&want, &s(&["9", "7", "2"])));
        assert!(!sealed(&want, &s(&["9", "2"])));
        assert!(!sealed(&want, &s(&["9", "7", "2", "5"])));
        assert!(!sealed(&want, &s(&["7", "9", "2"])));
    }

    #[test]
    fn cartridge_matches_the_store_contract_and_pages_get_no_network() {
        let c = cartridge("history", &json!({"rows": []}));
        assert_eq!(c["type"], "rapp:cartridge"); assert_eq!(c["schema"], "rapp-cartridge/1.0");
        assert_eq!(c["context"]["data"]["rows"], json!([])); assert_eq!(c["capabilities"]["can_proxy_fetch"], false);
        assert!(wrap("<p>x</p>").starts_with("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';"));
        // The factory page reads the cartridge, marks every item for the seal, and posts only cartridge messages.
        let f = factory("history").unwrap();
        assert!(f.contains("rapp:cartridge") && f.contains("data-item") && f.contains("rapp:invoke"));
        assert_eq!(self_contained(f), Ok(()));
        assert_eq!(meta(f, "frame-source").as_deref(), Some("ai-chat-export"));
        assert_eq!(meta(f, "frame-style").as_deref(), Some("timeline-story"));
        assert!(self_contained("<p data-item=1></p><script src=\"https://x/y.js\"></script>").is_err());
        assert!(self_contained("<p data-item=1></p><script>fetch('/x')</script>").is_err());
        assert!(self_contained("<p>nothing</p>").is_err());
        assert!(!f.contains("fetch(") && !f.contains("XMLHttpRequest") && !f.contains("http://") && !f.contains("https://"));
    }
}
