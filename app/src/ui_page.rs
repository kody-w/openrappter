//! Pages in the card: any single-file HTML the rappter shows the person (docs/pages.md).
//!
//! Where a page comes from: the mind's reply (`|||UI|||` then one HTML document), an agent's output (the same
//! mark, read from `agent_logs` so the model never has to repeat it), or a file the person shows it
//! (`openrappter --show <file.html>`). Every page is one file and is checked as `rapp-html/1` (kody-w/rapp-1,
//! protocols/rapp-html/1/SPEC.md) by the pinned reference reader before anything is shown (SPEC section 5, "Host
//! duties"): a plain page, a container of parts, an application page (section 13), or refused whole.
//!
//! A page the rappter makes is kept as an in-place application that uses no outside site, so every answer is one file
//! the person can keep, pass on and open anywhere. Pages are kept by fingerprint (`<home>/ui/answers/<sha256>.html`)
//! with the reader's verdict beside them, and found again from the answer they came with.
//!
//! The page runs in a sandboxed frame inside the card's shell (ui/shell.html): its own opaque origin, no network
//! unless it is an application whose declared sites the person allowed, and no way to the app except asking the shell.
//! The shell is the only thing that talks to the app, through a short list of messages (`parse`).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// The mark that starts a page in a reply or in an agent's output.
pub const MARK: &str = "|||UI|||";
/// The largest page kept, in bytes.
pub const MAX: usize = 512 * 1024;
/// The shell every page is shown in.
pub const SHELL: &str = include_str!("../ui/shell.html");
/// The tray's face (TRAY.md): draws the card's own parts inside the shell, through the narrow handle the shell gives it.
pub const FACE: &str = include_str!("../ui/tray.html");

/// The shell with its face in place, put together once.
fn shell_with_face() -> &'static str {
    static S: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    S.get_or_init(|| SHELL.replacen("<!--__FACE__-->", FACE, 1))
}
/// The pinned reference reader (kody-w/rapp-1 at vendor/rapp-1/PIN.txt) and this host's own check beside it.
const TOOL: &[(&str, &str)] = &[
    ("rapp_html.py", include_str!("../vendor/rapp-1/rapp_html.py")),
    ("rapp.py", include_str!("../vendor/rapp-1/rapp.py")),
    ("protocols/rapp-html/1/view.html", include_str!("../vendor/rapp-1/protocols/rapp-html/1/view.html")),
    ("protocols/rapp-html/1/orientation.txt", include_str!("../vendor/rapp-1/protocols/rapp-html/1/orientation.txt")),
    ("host_check.py", include_str!("../ui/host_check.py")),
];

/// One page from words: what follows the mark, without a code fence, cut after the last `</html>`. None when it is
/// not a page (no tag at all) or is too big.
pub fn clean(text: &str) -> Option<String> {
    let mut t = text.trim();
    if let Some(rest) = t.strip_prefix("```") {
        t = rest.trim_start_matches(|c: char| c.is_ascii_alphanumeric()).trim_start();
        if let Some(end) = t.rfind("```") { t = t[..end].trim_end(); }
    }
    let low = t.to_ascii_lowercase();
    let t = match low.rfind("</html>") { Some(i) => &t[..i + 7], None => t };
    let t = t.trim();
    (t.starts_with('<') && t.contains('>') && t.len() <= MAX).then(|| t.to_string())
}

/// The page a turn carries: from the reply's own `ui` part first, else from an agent's output.
pub fn extract(reply_ui: Option<&str>, agent_logs: &str) -> Option<String> {
    if let Some(p) = reply_ui.and_then(clean) { return Some(p); }
    let at = agent_logs.rfind(MARK)?;
    let rest = &agent_logs[at + MARK.len()..];
    // The page runs to the next mark (another sense) or to the end of the logs.
    let end = rest.find("|||").unwrap_or(rest.len());
    clean(&rest[..end])
}

pub fn answers(home: &Path) -> PathBuf { home.join("ui").join("answers") }
fn by_answer(home: &Path, answer: &str) -> PathBuf { answers(home).join("by-answer").join(crate::premium::sha256_hex(answer.trim().as_bytes())) }
pub fn is_sha(s: &str) -> bool { s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) }
pub fn page_path(home: &Path, sha: &str) -> Option<PathBuf> { is_sha(sha).then(|| answers(home).join(format!("{sha}.html"))) }

/// The pinned tool, written out under the home (rewritten if it was changed).
fn tool(home: &Path) -> Result<PathBuf, String> {
    let dir = home.join("ui").join(".tools").join("rapp-1");
    for (name, text) in TOOL {
        let p = dir.join(name);
        if let Some(up) = p.parent() { std::fs::create_dir_all(up).map_err(|e| e.to_string())?; }
        if std::fs::read_to_string(&p).ok().as_deref() != Some(*text) { std::fs::write(&p, text).map_err(|e| e.to_string())?; }
    }
    Ok(dir.join("host_check.py"))
}

/// Run this host's check: isolated Python, the pinned folder only, at most 60 seconds. Its one JSON answer.
fn helper(home: &Path, args: &[&std::ffi::OsStr]) -> Result<Value, String> {
    let py = crate::jobs::python().ok_or("Python 3 is not on this computer, so the page cannot be checked.")?;
    let script = tool(home)?;
    let mut c = crate::layers::py_cmd(py);
    c.env("PYTHONDONTWRITEBYTECODE", "1").arg(&script).args(args).current_dir(script.parent().unwrap_or(home));
    let out = crate::procs::run_within(&mut c, std::time::Duration::from_secs(60)).ok_or("the check took too long")?;
    serde_json::from_slice::<Value>(&out.stdout).map_err(|_| {
        let why = String::from_utf8_lossy(&out.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("the check gave no answer").trim().to_string();
        format!("the check failed: {why}")
    })
}

/// What a file is, by the reference reader: `form` is plain, container, app or refused.
pub fn look_file(home: &Path, file: &Path) -> Value {
    helper(home, &[std::ffi::OsStr::new("look"), file.as_os_str()]).unwrap_or_else(|why| json!({"form": "refused", "why": why}))
}

/// The verdict kept beside a page, else checked now and kept.
pub fn look(home: &Path, sha: &str) -> Value {
    let Some(page) = page_path(home, sha) else { return json!({"form": "refused", "why": "not a page"}) };
    let kept = page.with_extension("look.json");
    if let Some(v) = std::fs::read(&kept).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
        if v["fingerprint"].as_str() == Some(sha) { return v; }
    }
    let v = look_file(home, &page);
    if v["fingerprint"].as_str() == Some(sha) { let _ = std::fs::write(&kept, v.to_string()); }
    v
}

/// The words a page is named by: the first line of its answer, short.
pub fn title_of(answer: &str) -> String {
    let l = answer.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("An answer");
    let plain: String = l.chars().filter(|c| !matches!(c, '*' | '_' | '`' | '#')).collect();
    let first = plain.split_inclusive(['.', '!', '?']).next().unwrap_or(&plain).trim().trim_end_matches('.');
    let t: String = first.chars().take(60).collect();
    if t.is_empty() { "An answer".into() } else { t }
}

/// Keep one page exactly as given and return its fingerprint. A page kept before is not written again.
pub fn keep(home: &Path, bytes: &[u8]) -> Option<String> {
    let sha = crate::premium::sha256_hex(bytes);
    let dir = answers(home);
    std::fs::create_dir_all(&dir).ok()?;
    let to = dir.join(format!("{sha}.html"));
    if !to.exists() {
        let tmp = dir.join(format!(".{sha}.{}.part", std::process::id()));
        std::fs::write(&tmp, bytes).ok()?;
        std::fs::rename(&tmp, &to).ok()?;
    }
    Some(sha)
}

/// A page the rappter made, kept with the answer it came with. A plain page becomes an in-place application that
/// uses no outside site (one file to keep and pass on); a page that already is a container is kept as it is.
pub fn remember(home: &Path, answer: &str, html: &str) -> Option<String> {
    if crate::worlds::check_page(html).is_err() { return None; }
    let mut bytes = html.as_bytes().to_vec();
    if !html.contains("id=\"rapp-html-manifest\"") && !html.contains("<!--rapp-html/1 in-place: begin-->") {
        let dir = answers(home); std::fs::create_dir_all(&dir).ok()?;
        let n = format!("{}-{}", std::process::id(), crate::premium::sha256_hex(html.as_bytes()));
        let (from, to) = (dir.join(format!(".in-{n}.html")), dir.join(format!(".out-{n}.html")));
        if std::fs::write(&from, html).is_ok() {
            let made = helper(home, &[std::ffi::OsStr::new("produce"), from.as_os_str(), to.as_os_str(), std::ffi::OsStr::new(&title_of(answer))]);
            if made.map(|v| v["ok"] == json!(true)).unwrap_or(false) { if let Ok(b) = std::fs::read(&to) { bytes = b; } }
        }
        let _ = std::fs::remove_file(&from); let _ = std::fs::remove_file(&to);
    }
    let sha = keep(home, &bytes)?;
    let idx = by_answer(home, answer);
    if let Some(up) = idx.parent() { let _ = std::fs::create_dir_all(up); }
    let _ = std::fs::write(&idx, &sha);
    let _ = look(home, &sha);
    screen_frame(home, &sha, &title_of(answer));
    Some(sha)
}

/// The tray's record (TRAY.md, "The tray is the only screen"): every page put on the tray's screen is one line in the
/// Record, pointing at the kept page by its fingerprint, so "what did I just see?" replays exactly that page. Only
/// pages that passed both doors (glance, worlds) get here; nothing outside OpenRappter's own window is ever recorded.
pub fn screen_frame(home: &Path, sha: &str, title: &str) {
    let page = answers(home).join(format!("{sha}.html")).display().to_string();
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "screen", &format!("Showed you a page: {}", title.trim())).refs(&[page]));
}

/// A page as it was drawn, kept once: the same drawing is known again without a new check.
pub fn kept(home: &Path, words: &str, html: &str) -> Option<String> {
    let known = by_answer(home, html);
    if let Some(sha) = for_answer(home, html) { return Some(sha); }
    let sha = remember(home, words, html)?;
    let _ = std::fs::write(&known, &sha);
    Some(sha)
}

/// What the talk shows of one reply: its words without any mark, and the page that came with it (`{"sha", "title"}`).
pub fn in_talk(home: &Path, reply: &str, agent_logs: &str) -> (String, Option<Value>) {
    let (words, senses) = crate::mind::parse_senses(reply);
    let page = extract(senses.get("ui").map(String::as_str), agent_logs).and_then(|h| kept(home, &words, &h)).map(|sha| json!({"sha": sha, "title": title_of(&words)}));
    let words = if words.is_empty() && page.is_some() { "Here it is.".into() } else { words };
    (words, page)
}

/// A reply without the page in it. Unlike `parse_senses`, what stands after the page stays.
pub fn without_page(reply: &str) -> String {
    let Some(at) = reply.find(MARK) else { return reply.trim().to_string() };
    let rest = &reply[at + MARK.len()..];
    let after = rest.to_ascii_lowercase().rfind("</html>").map_or("", |i| rest[i + 7..].trim_start().trim_start_matches("```"));
    format!("{}\n{}", reply[..at].trim_end(), after.trim_start()).trim().to_string()
}

/// Runs inside the page's own frame, before the page: tells how high it is, hands Escape back, and gives it a
/// localStorage (a frame of its own has none), which is kept with the page.
const IN_FRAME: &str = r#"<script>(function(){var last=0,n=0;function say(m){parent.postMessage(m,"*")}
function tell(){var b=document.body;if(!b||n>60)return;var h=0,k=b.children;for(var i=0;i<k.length;i++){var r=k[i].getBoundingClientRect();if(r.bottom>h)h=r.bottom}
h=Math.ceil(h+(window.scrollY||0));if(h<20||h===innerHeight||Math.abs(h-last)<2)return;last=h;n++;say({rappter:"size",h:h+16})}
addEventListener("load",function(){tell();if(window.ResizeObserver)new ResizeObserver(tell).observe(document.body)});setTimeout(tell,300);
addEventListener("keydown",function(e){if(e.key==="Escape")say({rappter:"leave"})});
function mk(d,keep){var t=null;function save(){if(!keep)return;clearTimeout(t);t=setTimeout(function(){say({rappter:"keep",content:JSON.stringify(d)})},300)}
return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v);save()},removeItem:function(k){delete d[String(k)];save()},
clear:function(){for(var k in d)delete d[k];save()},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
try{Object.defineProperty(window,"localStorage",{value:mk(__SAVED__,true),configurable:true})}catch(e){}
try{Object.defineProperty(window,"sessionStorage",{value:mk({},false),configurable:true})}catch(e){}})()</script>"#;
const SAVED: &str = "localStorage.json";

/// A kept page made ready for a frame of its own in the talk: only a page that passed its check, with nothing from
/// outside, and what it saved before. None for a file that is not one page, or was refused.
pub fn framed(home: &Path, sha: &str) -> Option<String> {
    if !page_path(home, sha)?.is_file() { return None; }
    let look = look(home, sha);
    let html = String::from_utf8(b64_decode(look["page_b64"].as_str()?)?).ok()?;
    let saved = workspace(home, &workspace_key(&look, sha)?, "read", &json!({"name": SAVED}));
    let saved = saved["content"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(Value::is_object).unwrap_or(json!({}));
    let first = format!("<meta http-equiv=\"Content-Security-Policy\" content=\"{}\"><style>:where(html){{background:Canvas;color:CanvasText}}:where(body){{font-family:-apple-system,system-ui,sans-serif}}</style>{}", csp(&[]), IN_FRAME.replace("__SAVED__", &saved.to_string().replace('<', "\\u003c")));
    let body = html.trim_start();
    let cut = if body.get(..9).is_some_and(|d| d.eq_ignore_ascii_case("<!doctype")) { body.find('>').map_or(0, |i| i + 1) } else { 0 };
    Some(format!("{}{first}{}", &body[..cut], &body[cut..]))
}

/// Where the window finds a page: an address only this app answers, so the page has its own closed rules (`framed`)
/// and the window keeps its own, which allow no script but the window's.
pub const PLACE: &str = "drawn://localhost/";
pub fn place_of(home: &Path, sha: &str) -> Option<String> {
    (page_path(home, sha)?.is_file() && look(home, sha)["page_b64"].is_string()).then(|| format!("{PLACE}{sha}"))
}
/// The window itself and the pages in its frames; nothing else ever loads there.
pub fn window_may_load(url: &str) -> bool { url == "tauri://localhost/chat.html" || url.strip_prefix(PLACE).is_some_and(is_sha) }

/// What a page in the talk saved.
pub fn save_in_talk(home: &Path, sha: &str, content: &str) -> bool {
    if !page_path(home, sha).is_some_and(|p| p.is_file()) || !serde_json::from_str::<Value>(content).is_ok_and(|v| v.is_object()) { return false; }
    workspace_key(&look(home, sha), sha).is_some_and(|k| workspace(home, &k, "write", &json!({"name": SAVED, "content": content}))["ok"] == true)
}

/// The page that came with an answer, if one did.
pub fn for_answer(home: &Path, answer: &str) -> Option<String> {
    if answer.trim().is_empty() { return None; }
    let sha = std::fs::read_to_string(by_answer(home, answer)).ok()?.trim().to_string();
    page_path(home, &sha).filter(|p| p.exists()).map(|_| sha)
}

// ---- Allowing an application's declared sites ----

fn grants_file(home: &Path) -> PathBuf { home.join("ui").join("sites-allowed.json") }

/// True when the person allowed exactly these sites (and peers) for exactly this application page.
pub fn granted(home: &Path, page_hash: &str, sites: &[String], peers: bool) -> bool {
    let g = std::fs::read(grants_file(home)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or_default();
    g[page_hash] == json!({"sites": sites, "peers": peers})
}

/// The person allowed these sites for this application page. A changed page has a new hash and asks again.
pub fn grant(home: &Path, page_hash: &str, sites: &[String], peers: bool) -> bool {
    let f = grants_file(home);
    let mut g = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
    g[page_hash] = json!({"sites": sites, "peers": peers});
    f.parent().map(std::fs::create_dir_all);
    std::fs::write(&f, serde_json::to_vec_pretty(&g).unwrap_or_default()).is_ok()
}

// ---- The shell ----

/// A site as the reader gives it (`host` or `host:port`, lowercase, checked by the grammar of SPEC 13.3).
fn site_ok(s: &str) -> bool {
    let (host, port) = s.split_once(':').map(|(h, p)| (h, Some(p))).unwrap_or((s, None));
    !host.is_empty() && s.len() <= 255 && host.split('.').all(|l| !l.is_empty() && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
        && port.map(|p| !p.is_empty() && p.len() <= 5 && !p.starts_with('0') && p.bytes().all(|b| b.is_ascii_digit()) && p.parse::<u32>().map(|n| n <= 65535).unwrap_or(false)).unwrap_or(true)
}

/// The content policy for the shell and every page in it: nothing from outside, unless the person allowed an
/// application's declared sites, and then exactly those.
pub fn csp(sites: &[String]) -> String {
    let ok: Vec<&String> = sites.iter().filter(|s| site_ok(s)).collect();
    let web: String = ok.iter().map(|s| format!(" https://{s}")).collect();
    let sockets: String = ok.iter().map(|s| format!(" wss://{s}")).collect();
    format!("default-src 'none'; script-src 'unsafe-inline'{web}; style-src 'unsafe-inline'{web}; img-src data: blob:{web}; \
media-src data: blob:{web}; font-src data:{web}; connect-src{conn}; frame-src 'none'; form-action 'none'; base-uri 'none'",
        conn = if ok.is_empty() { " 'none'".to_string() } else { format!("{web}{sockets}") })
}

/// The page part of a card: the checked page (or parts), the answer it came with, and whether its sites are allowed.
pub fn page_part(look: &Value, asked: &str, answer: &str, allowed: bool) -> Value {
    json!({"kind": "page", "look": look, "asked": asked, "answer": answer, "allowed": allowed})
}

/// The sites a card's page may reach: an application's declared sites, once the person allowed them; else none.
fn card_sites(parts: &[Value]) -> Vec<String> {
    parts.iter().find(|p| p["kind"] == "page" && p["allowed"] == json!(true))
        .and_then(|p| p["look"]["network"].as_array())
        .map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// The whole card as one HTML document: its parts in order (labels, buttons, boxes, fields, a page), under one
/// content policy. `focus`: the person opened it, so its typing field may take the keyboard.
pub fn card(parts: &[Value], focus: bool) -> String {
    let sites = card_sites(parts);
    let data = json!({"parts": parts, "focus": focus, "csp": csp(&sites), "rec": crate::trace::on()});
    // Inside a script element: `<` never appears raw, so no text in the data can end the element.
    let text = data.to_string().replace('<', "\\u003c").replace('>', "\\u003e").replace('&', "\\u0026");
    shell_with_face().replacen("__CSP__", &csp(&sites), 1).replacen("/*__DATA__*/{}", &text, 1)
}

/// The shell with one page in it (a card that is only that page).
pub fn shell(look: &Value, asked: &str, answer: &str, allowed: bool) -> String { card(&[page_part(look, asked, answer, allowed)], false) }

/// The shell for a page in its own window: the page alone, filling the window (no "Bigger", no "Open in a window").
pub fn window(mut part: Value) -> String {
    part["window"] = json!(true);
    card(&[part], false)
}

/// What makes two cards the same drawing (focus aside), so an unchanged card is never reloaded.
/// What a page keeps (its localStorage) is not part of it: a page that saves is never reloaded for saving.
/// Nor are the words being typed in the box: they came from the card itself, and a page in it is not reloaded for them.
pub fn card_key(parts: &[Value]) -> String {
    let drawn: Vec<Value> = parts.iter().map(|p| { let mut p = p.clone(); if let Some(o) = p.as_object_mut() { o.remove("storage"); if o.get("draft") == Some(&json!(true)) { o.remove("value"); } } p }).collect();
    crate::premium::sha256_hex(Value::from(drawn).to_string().as_bytes())
}

/// One message from the shell. Anything else is ignored.
#[derive(Debug, PartialEq)]
pub enum Msg {
    /// The shell drew itself and is this tall.
    Size(f64),
    /// Ask this, as if the person typed it (a page's `ui/message`, or the shell's own Ask again).
    Ask(String),
    /// Ask the mind and give the answer back to the page under `id` (a page's `rapp:chat`).
    Chat { id: String, message: String },
    /// Run one tool for the page through the mind (`tools/call`, `rapp:invoke`); the answer goes back under `id`.
    Tool { id: String, name: String, args: Value },
    /// Open a web page in the browser (https only, by `driver::open_for`).
    Link(String),
    /// The person allowed the application's declared sites.
    Allow,
    /// Keep the page: show it in the Finder.
    Reveal,
    /// A page's own files: list, read, write or delete one (bounded; see `workspace`).
    Workspace { id: String, op: String, msg: Value },
    /// The person pressed "Add to my abilities" in the shell (trusted UI, after the check): add exactly these bytes.
    Add,
    /// A script error in the shell or the page.
    Error(String),
    /// The person pressed a button (or ticked a box) on the card: the same tag the native card uses.
    Press(isize),
    /// The person pressed Return in a field on the card: its tag and words.
    Type { tag: isize, text: String },
    /// What is typed so far, kept so a redraw never loses it.
    Draft(String),
    /// A card's page chose one of that card's own options, with a short note (which items, say).
    Choose { label: String, note: String },
    /// Escape: close the card, as the native card does.
    Close,
    /// The person pressed "Open in a window": the card's page in a window of its own (page_window.rs).
    PopOut,
    /// The card recorder (trace.rs): something the shell or its page saw while recording.
    Trace,
}

/// Read one message from the shell. Sizes are bounded; words are capped so a page cannot flood the mind.
pub fn parse(raw: &str) -> Option<Msg> {
    let v: Value = serde_json::from_str(raw).ok()?;
    let s = |k: &str, max: usize| v[k].as_str().map(|t| t.chars().take(max).collect::<String>());
    match v["t"].as_str()? {
        "size" => v["h"].as_f64().filter(|h| h.is_finite()).map(|h| Msg::Size(h.clamp(40.0, 4000.0))),
        "ask" => s("text", 2000).filter(|t| !t.trim().is_empty()).map(Msg::Ask),
        "chat" => Some(Msg::Chat { id: s("id", 64)?, message: s("message", 8000).filter(|t| !t.trim().is_empty())? }),
        "tool" => {
            let args = if v["args"].is_object() && v["args"].to_string().len() <= 8000 { v["args"].clone() } else { json!({}) };
            Some(Msg::Tool { id: s("id", 64)?, name: s("name", 64)?, args })
        }
        "link" => s("url", 2000).map(Msg::Link),
        "allow" => Some(Msg::Allow),
        "reveal" => Some(Msg::Reveal),
        "add" => Some(Msg::Add),
        "ws" => {
            let op = s("op", 16).filter(|o| matches!(o.as_str(), "list" | "read" | "write" | "delete"))?;
            let msg = json!({"name": v["name"].as_str().unwrap_or(""), "content": v["content"].as_str().unwrap_or(""), "encoding": v["encoding"].as_str().unwrap_or("utf-8")});
            Some(Msg::Workspace { id: s("id", 64)?, op, msg })
        }
        "error" => Some(Msg::Error(s("message", 300).unwrap_or_default())),
        "press" => v["tag"].as_i64().filter(|t| (0..100_000).contains(t)).map(|t| Msg::Press(t as isize)),
        "type" => Some(Msg::Type { tag: v["tag"].as_i64().filter(|t| (0..100_000).contains(t))? as isize, text: s("text", 4000)? }),
        "draft" => Some(Msg::Draft(s("text", 4000).unwrap_or_default())),
        "choose" => Some(Msg::Choose { label: s("label", 200).filter(|t| !t.trim().is_empty())?, note: s("note", 300).unwrap_or_default() }),
        "close" => Some(Msg::Close),
        "popout" => Some(Msg::PopOut),
        "trace" => Some(Msg::Trace),
        _ => None,
    }
}

/// The words that ask the mind to run one tool for a page: through `/chat`, as every capability goes.
pub fn tool_words(name: &str, args: &Value) -> Option<String> {
    let ok = !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    ok.then(|| format!("Use the {name} tool with {}", if args.is_object() { args.to_string() } else { "{}".into() }))
}

/// What a checked file would add: its agent and skill parts (kind, name, files). Nothing else is ever added.
pub fn installable(look: &Value) -> Vec<(String, String, Vec<String>)> {
    if !matches!(look["form"].as_str(), Some("container" | "app")) { return vec![]; }
    look["parts"].as_array().into_iter().flatten()
        .filter(|p| matches!(p["kind"].as_str(), Some("agent" | "skill")) && p["skipped"] != json!(true))
        .map(|p| (p["kind"].as_str().unwrap_or("").to_string(), p["name"].as_str().unwrap_or("").to_string(),
            p["files"].as_array().into_iter().flatten().filter_map(|f| f["path"].as_str().map(String::from)).collect()))
        .collect()
}

/// Script that tells the shell what adding did.
pub fn added_script(ok: bool, lines: &[String]) -> String {
    format!("window.rappter && window.rappter.added && window.rappter.added({});", json!({"ok": ok, "lines": lines}))
}

// ---- A page's own files (RAPP_Store SPEC section 12, through the shell only) ----

/// At most this many files, this many bytes in one file, and this many in all, per page.
pub const WS_FILES: usize = 200;
pub const WS_FILE_MAX: usize = 1024 * 1024;
pub const WS_TOTAL_MAX: u64 = 5 * 1024 * 1024;

/// Whose files these are: an application by its id, any other page by its fingerprint.
pub fn workspace_key(look: &Value, sha: &str) -> Option<String> {
    let id = look["app_id"].as_str().filter(|i| !i.is_empty() && i.len() <= 64 && i.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'));
    id.map(|i| format!("app-{i}")).or_else(|| is_sha(sha).then(|| format!("page-{sha}")))
}
pub fn workspace_dir(home: &Path, key: &str) -> PathBuf { home.join("ui").join("workspace").join(key) }

/// A file name a page may use: plain, one level, no hidden files.
fn ws_name_ok(n: &str) -> bool {
    !n.is_empty() && n.len() <= 100 && !n.starts_with('.') && n.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '))
}

pub fn b64_encode(b: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 { s.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }); }
    }
    s
}
pub(crate) fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = vec![]; let (mut acc, mut n) = (0u32, 0);
    for c in s.bytes().filter(|c| !c.is_ascii_whitespace()) {
        if c == b'=' { break; }
        let v = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63, _ => return None } as u32;
        acc = acc << 6 | v; n += 6;
        if n >= 8 { n -= 8; out.push((acc >> n) as u8); }
    }
    Some(out)
}

/// One workspace message from a page, answered in the shape of SPEC 12.3. `op` is list, read, write or delete.
pub fn workspace(home: &Path, key: &str, op: &str, m: &Value) -> Value {
    let dir = workspace_dir(home, key);
    let name = m["name"].as_str().unwrap_or("");
    let files = || -> Vec<(String, u64, u64)> {
        std::fs::read_dir(&dir).map(|d| d.filter_map(Result::ok).filter(|e| e.path().is_file()).filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string(); let md = e.metadata().ok()?;
            let t = md.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
            ws_name_ok(&n).then_some((n, md.len(), t))
        }).collect()).unwrap_or_default()
    };
    let err = |e: &str| json!({"error": e});
    match op {
        "list" => json!({"files": files().into_iter().map(|(n, s, t)| json!({"name": n, "size": s, "mtime": t})).collect::<Vec<_>>()}),
        "read" if ws_name_ok(name) => match std::fs::read(dir.join(name)) {
            Ok(b) => match String::from_utf8(b) { Ok(t) => json!({"content": t, "encoding": "utf-8"}), Err(e) => json!({"content": b64_encode(e.as_bytes()), "encoding": "base64"}) },
            Err(_) => err("not_found"),
        },
        "write" if ws_name_ok(name) => {
            let content = m["content"].as_str().unwrap_or("");
            let Some(bytes) = (if m["encoding"] == "base64" { b64_decode(content) } else { Some(content.as_bytes().to_vec()) }) else { return err("bad_encoding") };
            if bytes.len() > WS_FILE_MAX { return err("too_big"); }
            let now = files();
            let others: u64 = now.iter().filter(|f| f.0 != name).map(|f| f.1).sum();
            if others + bytes.len() as u64 > WS_TOTAL_MAX { return err("workspace_full"); }
            if !now.iter().any(|f| f.0 == name) && now.len() >= WS_FILES { return err("too_many_files"); }
            if std::fs::create_dir_all(&dir).is_err() { return err("cannot_write"); }
            let tmp = dir.join(format!(".{name}.part"));
            if std::fs::write(&tmp, &bytes).and_then(|_| std::fs::rename(&tmp, dir.join(name))).is_err() { return err("cannot_write"); }
            json!({"ok": true})
        }
        "delete" if ws_name_ok(name) => if std::fs::remove_file(dir.join(name)).is_ok() { json!({"ok": true}) } else { err("not_found") },
        "read" | "write" | "delete" => err("bad_name"),
        _ => err("not_supported"),
    }
}

/// Script that hands a workspace answer back to the shell.
pub fn workspace_script(id: &str, result: &Value) -> String {
    format!("window.rappter && window.rappter.ws && window.rappter.ws({});", json!({"id": id, "result": result}))
}

/// Script that hands one answer back to the shell.
pub fn reply_script(id: &str, ok: bool, text: &str) -> String {
    format!("window.rappter && window.rappter.reply({});", json!({"id": id, "ok": ok, "text": text}))
}

/// What the card's web view may load: the shell (loaded from a string, so `about:blank`) and the page inside it
/// (`about:srcdoc`). Every other navigation, by the shell or the page, is cancelled.
pub fn may_load(url: &str) -> bool { matches!(url, "about:blank" | "about:srcdoc") }

// ---- Showing a file the person chose ----

/// The largest file `--show` takes (a container can carry more than one answer page).
pub const SHOW_MAX: u64 = 16 * 1024 * 1024;
fn inbox(home: &Path) -> PathBuf { home.join("ui").join("inbox") }

/// Keep a file the person wants to see and put it in line for the card. Its verdict is returned (and kept).
pub fn show_later(home: &Path, file: &Path) -> Result<(String, Value), String> {
    let meta = std::fs::metadata(file).map_err(|_| format!("There is no file at {}.", file.display()))?;
    if !meta.is_file() || meta.len() > SHOW_MAX { return Err("That is not a file of at most 16 MB.".into()); }
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    // The one door (glance.rs): a page that would tire the person never shows; its maker gets a fix request.
    if let crate::glance::Verdict::Fail(p) = crate::glance::now(home, &String::from_utf8_lossy(&bytes), &file.display().to_string()) {
        return Err(format!("Not shown: it would not fit at a glance ({}). A fix request is in {}.", p.join("; "), home.join("fixes").display()));
    }
    // The worlds door (worlds.rs): this screen is one of the person's worlds; a page carrying another's marks never shows.
    if let Err(why) = crate::worlds::check_page(&String::from_utf8_lossy(&bytes)) { return Err(format!("Not shown: {why}.")); }
    let sha = keep(home, &bytes).ok_or("It could not be kept.")?;
    let verdict = look(home, &sha);
    let title = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "A page".into());
    std::fs::create_dir_all(inbox(home)).map_err(|e| e.to_string())?;
    // A newer copy of the same file replaces any older one still in line: the person only sees the latest.
    supersede(home, &title);
    std::fs::write(inbox(home).join(&sha), &title).map_err(|e| e.to_string())?;
    screen_frame(home, &sha, &title);
    Ok((sha, verdict))
}

fn supersede(home: &Path, title: &str) {
    let Ok(d) = std::fs::read_dir(inbox(home)) else { return };
    for e in d.filter_map(Result::ok) {
        if is_sha(&e.file_name().to_string_lossy()) && std::fs::read_to_string(e.path()).is_ok_and(|t| t == title) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// How many pages wait for the card.
pub fn waiting(home: &Path) -> usize {
    std::fs::read_dir(inbox(home)).map(|d| d.filter_map(Result::ok).filter(|e| is_sha(&e.file_name().to_string_lossy())).count()).unwrap_or(0)
}

/// The next page waiting for the card, taken out of line: (fingerprint, title).
pub fn next_shown(home: &Path) -> Option<(String, String)> {
    let mut waiting: Vec<_> = std::fs::read_dir(inbox(home)).ok()?.filter_map(Result::ok)
        .filter(|e| is_sha(&e.file_name().to_string_lossy())).collect();
    waiting.sort_by_key(|e| e.metadata().and_then(|m| m.modified()).ok());
    let e = waiting.into_iter().next()?;
    let title = std::fs::read_to_string(e.path()).unwrap_or_default();
    let _ = std::fs::remove_file(e.path());
    let sha = e.file_name().to_string_lossy().to_string();
    page_path(home, &sha).filter(|p| p.exists()).map(|_| (sha, title))
}

/// `openrappter --show <file.html>`: check it and put it in the card. The answer says what the file is.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--show")?;
    let Some(file) = args.get(i + 1).filter(|a| !a.starts_with("--")) else { eprintln!("Say which file: openrappter --show <file.html>"); return Some(2) };
    match show_later(home, Path::new(file)) {
        Err(why) => { eprintln!("{why}"); Some(1) }
        Ok((_, v)) => {
            let what = match v["form"].as_str() {
                Some("plain") => "a page; it runs in the card with no internet".to_string(),
                Some("container") => format!("a rapp-html/1 container, checked: {}", v["parts"].as_array().map(|p| p.iter().filter(|p| p["kind"] != "orientation").map(|p| format!("{} ({})", p["name"].as_str().unwrap_or(""), p["kind"].as_str().unwrap_or(""))).collect::<Vec<_>>().join(", ")).unwrap_or_default()),
                Some("app") => format!("a rapp-html/1 application, checked{}", v["network"].as_array().filter(|n| !n.is_empty()).map(|n| format!("; it asks for {}", n.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))).unwrap_or_default()),
                _ => format!("refused: {}", v["why"].as_str().unwrap_or("it did not pass its check")),
            };
            println!("{} is {what}. It is in the card now.", Path::new(file).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default());
            Some(if v["form"] == "refused" { 1 } else { 0 })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_comes_from_the_reply_first_then_from_an_agent() {
        assert_eq!(extract(Some("<p>hi</p>"), ""), Some("<p>hi</p>".into()));
        assert_eq!(extract(Some("```html\n<!doctype html><p>x</p></html>\n```"), ""), Some("<!doctype html><p>x</p></html>".into()));
        let logs = "[Weather] sunny\n[ShowPage] Shown.\n|||UI|||<!doctype html><html><p>w</p></html>\n[Other] done";
        assert_eq!(extract(None, logs), Some("<!doctype html><html><p>w</p></html>".into()));
        assert_eq!(extract(Some("no page here"), "nothing"), None);
        assert_eq!(extract(None, &format!("{MARK}<p>{}</p>", "x".repeat(MAX))), None);
    }

    #[test]
    fn a_page_is_named_by_the_first_sentence_of_its_answer_in_plain_words() {
        assert_eq!(title_of("I've added a **10-second** timer below. Tap **Start**."), "I've added a 10-second timer below");
        assert_eq!(title_of("\n\n"), "An answer");
    }

    #[test]
    fn a_page_in_the_talk_is_checked_framed_and_keeps_what_it_saved() {
        let h = std::env::temp_dir().join(format!("ui-page-talk-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let html = "<!doctype html><html><head><title>T</title></head><body><p>42</p></body></html>";
        let (words, page) = in_talk(&h, &format!("Your bill.\n|||UI|||{html}"), "");
        let page = page.expect("a page"); let sha = page["sha"].as_str().unwrap();
        assert_eq!((words.as_str(), page["title"].as_str()), ("Your bill.", Some("Your bill")));
        assert_eq!(in_talk(&h, "Your bill.", &format!("Shown.\n{MARK}{html}")).1.unwrap()["sha"], sha, "the same drawing is the same page");
        assert_eq!(in_talk(&h, &format!("{MARK}{html}"), "").0, "Here it is.");
        assert_eq!(in_talk(&h, "Only words.", ""), ("Only words.".into(), None));
        assert!(save_in_talk(&h, sha, r#"{"a":"</script>"}"#) && !save_in_talk(&h, sha, "no") && !save_in_talk(&h, &"0".repeat(64), "{}"));
        let f = framed(&h, sha).unwrap();
        assert!(f.starts_with("<!doctype html><meta http-equiv=\"Content-Security-Policy\"") && f.contains("connect-src 'none'") && f.contains("<p>42</p>"), "{f}");
        assert!(f.contains(r#"{"a":"\u003c/script>"}"#), "what it saved cannot end the script: {f}");
        let at = place_of(&h, sha).unwrap();
        assert!(window_may_load(&at) && window_may_load("tauri://localhost/chat.html") && place_of(&h, "../../x").is_none());
        for no in ["about:blank", "about:srcdoc", "https://x.example/", "drawn://localhost/../x", "tauri://localhost/other.html", "data:text/html,x"] { assert!(!window_may_load(no), "{no}"); }
        assert!(framed(&h, "../../x").is_none() && framed(&h, &"0".repeat(64)).is_none());
        assert_eq!(without_page(&format!("Done.\n{MARK}{html}\nJOB: DONE")), "Done.\nJOB: DONE");
        assert_eq!(without_page("Plain. "), "Plain.");
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn the_policy_allows_nothing_from_outside_unless_sites_are_allowed() {
        let none = csp(&[]);
        assert!(none.starts_with("default-src 'none';") && none.contains("connect-src 'none'") && !none.contains("https://"));
        let two = csp(&["api.example.org".into(), "live.example.org:8443".into(), "bad site; script-src *".into()]);
        assert!(two.contains("connect-src https://api.example.org https://live.example.org:8443 wss://api.example.org"));
        assert!(!two.contains("bad site") && two.contains("frame-src 'none'"));
    }

    #[test]
    fn a_card_allows_sites_only_for_its_allowed_application_and_reloads_only_when_it_changed() {
        let page = |allowed| page_part(&json!({"form": "app", "network": ["api.example.org"]}), "q", "a", allowed);
        assert!(card(&[json!({"kind": "label", "text": "hi"}), page(false)], false).contains("connect-src 'none'"));
        assert!(card(&[page(true)], true).contains("connect-src https://api.example.org"));
        let one = vec![json!({"kind": "button", "text": "Done", "tag": 55})];
        assert_eq!(card_key(&one), card_key(&one.clone()));
        assert_ne!(card_key(&one), card_key(&[json!({"kind": "button", "text": "Done", "tag": 56})]));
        let mut saved = page(false); saved["storage"] = json!("{\"visits\":\"2\"}");
        assert_eq!(card_key(&[page(false)]), card_key(&[saved]), "a page that saves is not reloaded for it");
        let typed = |tag: i64, draft: bool, words: &str| card_key(&[json!({"kind": "input", "tag": tag, "draft": draft, "value": words})]);
        assert_eq!(typed(50, true, ""), typed(50, true, "half a"), "nor is a card for the words typed in its box");
        assert_ne!(typed(50, false, ""), typed(50, false, "half a"));
    }

    #[test]
    fn the_shell_carries_its_data_so_no_text_can_end_the_script() {
        let s = shell(&json!({"form": "plain", "page_b64": ""}), "q", "</script><script>alert(1)</script>", false);
        assert!(!s.contains("</script><script>alert(1)"));
        assert!(s.contains("Content-Security-Policy") && s.contains("connect-src 'none'"));
    }

    #[test]
    fn only_known_bounded_messages_are_read() {
        assert_eq!(parse(r#"{"t":"size","h":99999}"#), Some(Msg::Size(4000.0)));
        assert_eq!(parse(r#"{"t":"ask","text":"  "}"#), None);
        assert_eq!(parse(r#"{"t":"chat","id":"7","message":"hi"}"#), Some(Msg::Chat { id: "7".into(), message: "hi".into() }));
        assert_eq!(parse(r#"{"t":"install","files":["x"]}"#), None);
        assert_eq!(parse(r#"{"t":"add","files":["evil"]}"#), Some(Msg::Add), "the add names nothing: the app adds the bytes it checked");
        assert_eq!(parse("not json"), None);
        assert_eq!(parse(r#"{"t":"press","tag":55}"#), Some(Msg::Press(55)));
        assert_eq!(parse(r#"{"t":"press","tag":-1}"#), None);
        assert_eq!(parse(r#"{"t":"choose","label":"Approve","note":"1,3"}"#), Some(Msg::Choose { label: "Approve".into(), note: "1,3".into() }));
        assert_eq!(parse(r#"{"t":"choose","label":" "}"#), None);
        assert_eq!(parse(r#"{"t":"type","tag":51,"text":"hi"}"#), Some(Msg::Type { tag: 51, text: "hi".into() }));
        assert_eq!(parse(r#"{"t":"close"}"#), Some(Msg::Close));
        assert_eq!(tool_words("Weather", &json!({"city": "Paris"})), Some(r#"Use the Weather tool with {"city":"Paris"}"#.into()));
        assert_eq!(tool_words("x; rm -rf", &json!({})), None);
    }

    #[test]
    fn a_page_keeps_its_own_files_inside_its_own_folder_and_within_bounds() {
        let h = std::env::temp_dir().join(format!("ui-page-ws-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let key = workspace_key(&json!({"app_id": "notes"}), "").unwrap();
        assert_eq!(key, "app-notes");
        assert_eq!(workspace_key(&json!({"app_id": "../x"}), &"a".repeat(64)), Some(format!("page-{}", "a".repeat(64))));
        assert_eq!(workspace(&h, &key, "write", &json!({"name": "list.json", "content": "[1,2]"})), json!({"ok": true}));
        assert_eq!(workspace(&h, &key, "read", &json!({"name": "list.json"})), json!({"content": "[1,2]", "encoding": "utf-8"}));
        assert_eq!(workspace(&h, &key, "write", &json!({"name": "p.bin", "content": "AAEC/w==", "encoding": "base64"})), json!({"ok": true}));
        assert_eq!(workspace(&h, &key, "read", &json!({"name": "p.bin"})), json!({"content": "AAEC/w==", "encoding": "base64"}));
        assert_eq!(workspace(&h, &key, "list", &json!({}))["files"].as_array().unwrap().len(), 2);
        for bad in ["../../secret", "a/b", ".hidden", ""] { assert_eq!(workspace(&h, &key, "write", &json!({"name": bad, "content": "x"})), json!({"error": "bad_name"})); }
        assert!(!h.join("secret").exists());
        assert_eq!(workspace(&h, &key, "write", &json!({"name": "big", "content": "x".repeat(WS_FILE_MAX + 1)})), json!({"error": "too_big"}));
        assert_eq!(workspace(&h, &key, "delete", &json!({"name": "list.json"})), json!({"ok": true}));
        assert_eq!(workspace(&h, &key, "read", &json!({"name": "list.json"})), json!({"error": "not_found"}));
        assert_eq!(parse(r#"{"t":"ws","id":"1","op":"rm -rf","name":"x"}"#), None);
        let _ = std::fs::remove_dir_all(&h);
    }

    #[test]
    fn grants_are_for_exactly_one_page_and_its_sites() {
        let h = std::env::temp_dir().join(format!("ui-page-grants-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let sites = vec!["api.example.org".to_string()];
        assert!(!granted(&h, "a", &sites, false));
        assert!(grant(&h, "a", &sites, false));
        assert!(granted(&h, "a", &sites, false));
        assert!(!granted(&h, "a", &["api.example.org".into(), "more.example.org".into()], false));
        assert!(!granted(&h, "a", &sites, true) && !granted(&h, "b", &sites, false));
        let _ = std::fs::remove_dir_all(&h);
    }
}
