//! The mind is a Brainstem reached only through `GET /health` and `POST /chat` (rapp-chat/1.0), plus its sign-in
//! pages. This is a client, never a brain. Same rules and same files as the Mac app's Mind.swift.
//! The web calls are plain HTTP/1.1 to a local address, written by hand: one call, one connection, a time limit.
use crate::creature::{LoginCode, LoginProgress, MindHealth, MindReply};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq)]
pub enum MindError {
    Unreachable(String),
    BadStatus(u16),
    BadBody(String),
    /// The mind is up but cannot think: no sign-in. The creature shows this as "hungry".
    Hungry(String),
    NoCopilot,
    ToolsMissing,
    ServiceFailed(i32),
    /// A file could not be read or written (the Mac app throws the system's own file error here).
    Files(String),
}

// ---- One web call ----

/// "http://host:port/prefix" taken apart. Only plain http is spoken: the mind is on this device.
fn parts(base: &str) -> Option<(String, u16, String)> {
    let rest = base.get(..7).filter(|p| p.eq_ignore_ascii_case("http://")).map(|_| &base[7..])?;
    let (place, prefix) = match rest.find('/') { Some(i) => (&rest[..i], &rest[i..]), None => (rest, "") };
    let (host, port) = match place.rfind(':').filter(|i| !place[*i..].contains(']')) {
        Some(i) => (&place[..i], place[i + 1..].parse().ok()?),
        None => (place, 80),
    };
    if host.is_empty() { return None; }
    Some((host.trim_matches(|c| c == '[' || c == ']').to_string(), port, prefix.trim_end_matches('/').to_string()))
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> { hay.windows(needle.len()).position(|w| w == needle) }

/// A whole answer (status, body) once enough has arrived; `None` means keep reading.
fn whole_answer(buf: &[u8], ended: bool) -> Option<Result<(u16, Vec<u8>), String>> {
    let short = || if ended { Some(Err("the answer was cut short".to_string())) } else { None };
    let Some(end) = find(buf, b"\r\n\r\n") else { return short() };
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let body = &buf[end + 4..];
    let mut lines = head.split("\r\n");
    let Some(status) = lines.next().and_then(|l| l.split(' ').nth(1)).and_then(|s| s.parse::<u16>().ok()) else {
        return Some(Err("the answer was not HTTP".into()));
    };
    if (100..200).contains(&status) { return whole_answer(body, ended); }   // "carry on" notes come before the real answer
    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string())).collect();
    let header = |name: &str| headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
    if header("transfer-encoding").map(|v| v.to_lowercase().contains("chunked")).unwrap_or(false) {
        // Pieces: a length in hex on its own line, that many bytes, a line end; a zero length ends it.
        let (mut out, mut at) = (vec![], 0);
        loop {
            let Some(line) = find(&body[at..], b"\r\n") else { return short() };
            let size = String::from_utf8_lossy(&body[at..at + line]);
            let Ok(size) = usize::from_str_radix(size.split(';').next().unwrap_or("").trim(), 16) else { return Some(Err("the answer was garbled".into())) };
            at += line + 2;
            if size == 0 { return Some(Ok((status, out))); }
            if body.len() < at + size + 2 { return short(); }
            out.extend_from_slice(&body[at..at + size]);
            at += size + 2;
        }
    }
    match header("content-length").and_then(|v| v.parse::<usize>().ok()) {
        Some(n) if body.len() >= n => Some(Ok((status, body[..n].to_vec()))),
        Some(_) => short(),
        None => if ended { Some(Ok((status, body.to_vec()))) } else { None },
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct MindClient {
    pub base_url: String,
    /// The longest one whole call may take.
    pub timeout: Duration,
    /// What its chats can be called off by (`keyed`).
    key: Option<String>,
    /// The picture of the window in front, for one question (`seeing`).
    window: Option<String>,
    /// The person sits at this computer and asks (`here`).
    here: bool,
    /// The password a gateway wants (`with_secret`).
    secret: Option<String>,
}

impl MindClient {
    /// The Mac app's own limit for a call: 45 seconds.
    pub fn new(base_url: &str) -> Self { Self::with_timeout(base_url, Duration::from_secs(45)) }
    pub fn with_timeout(base_url: &str, timeout: Duration) -> Self { Self { base_url: base_url.into(), timeout, key: None, window: None, here: false, secret: None } }
    pub fn with_secret(mut self, secret: Option<String>) -> Self { self.secret = secret; self }
    /// The person asks this themselves, at this computer: what they ask for may happen on their screen.
    pub fn here(mut self) -> Self { self.here = true; self }
    /// What this one question is about can be seen, too: a JPEG in base64.
    pub fn seeing(mut self, window: Option<&str>) -> Self { self.window = window.map(String::from); self }
    pub fn port(&self) -> Option<u16> { parts(&self.base_url).map(|p| p.1) }

    /// One call: the status and the body, or why the mind could not be reached.
    pub(crate) fn call(&self, method: &str, path: &str, body: Option<&[u8]>) -> Result<(u16, Vec<u8>), MindError> {
        let lost = |e: &dyn std::fmt::Display| MindError::Unreachable(e.to_string());
        let (host, port, prefix) = parts(&self.base_url).ok_or_else(|| MindError::Unreachable(self.base_url.clone()))?;
        if port == 0 || (!crate::no_ui::allowed() && PERSON_PORTS.contains(&port)) { return Err(MindError::Unreachable(self.base_url.clone())); }
        let end = Instant::now() + self.timeout;
        let left = || end.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or_else(|| MindError::Unreachable("The request timed out.".into()));
        let mut stream = None;
        let mut why = MindError::Unreachable(self.base_url.clone());
        for addr in (host.as_str(), port).to_socket_addrs().map_err(|e| lost(&e))? {
            match TcpStream::connect_timeout(&addr, left()?) { Ok(s) => { stream = Some(s); break; } Err(e) => why = lost(&e) }
        }
        let Some(mut stream) = stream else { return Err(why) };
        let mut out = format!("{method} {prefix}/{} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: */*\r\nConnection: close\r\n", path.trim_start_matches('/'));
        if let Some(s) = &self.secret { out += &format!("Authorization: Bearer {s}\r\n"); }
        if let Some(b) = body { out += &format!("Content-Type: application/json\r\nContent-Length: {}\r\n", b.len()); }
        let mut out = (out + "\r\n").into_bytes();
        out.extend_from_slice(body.unwrap_or(b""));
        stream.set_write_timeout(Some(left()?)).map_err(|e| lost(&e))?;
        stream.write_all(&out).map_err(|e| lost(&e))?;
        let (mut buf, mut piece) = (Vec::new(), [0u8; 16384]);
        loop {
            stream.set_read_timeout(Some(left()?)).map_err(|e| lost(&e))?;
            let n = match stream.read(&mut piece) {
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => return Err(MindError::Unreachable("The request timed out.".into())),
                Err(e) => return Err(lost(&e)),
            };
            buf.extend_from_slice(&piece[..n]);
            if let Some(answer) = whole_answer(&buf, n == 0) { return answer.map_err(MindError::Unreachable); }
        }
    }

    /// Every chat of this client carries this key, by which it can be called off (`stop`).
    pub fn keyed(mut self, key: &str) -> Self { self.key = Some(key.into()); self }
    /// Call off the chat with this key. Only OpenRappter's own door knows how; a plain Brainstem goes on.
    pub fn stop(&self, key: &str) -> bool { self.call("POST", "/chat/stop", Some(json!({"key": key}).to_string().as_bytes())).is_ok_and(|(s, d)| s == 200 && object(&d).is_some_and(|o| o.get("stopped") == Some(&json!(true)))) }

    pub fn health(&self) -> Result<MindHealth, MindError> {
        let (status, data) = self.call("GET", "/health", None)?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let obj = object(&data).ok_or_else(|| MindError::BadBody(start_of(&data)))?;
        let state = text(&obj, "status").filter(|s| ["ok", "unauthenticated"].contains(&s.as_str())).ok_or_else(|| MindError::BadBody("Mind is not ready".into()))?;
        Ok(MindHealth {
            status: state,
            version: text(&obj, "version").unwrap_or_default(),
            model: text(&obj, "model").unwrap_or_default(),
            agent_count: obj.get("agents").and_then(Value::as_array).map(|a| a.len() as i64).unwrap_or(0),
            copilot: text(&obj, "copilot").unwrap_or_default(),
        })
    }

    /// Start the mind's GitHub sign-in. Its /login only takes a POST (a browser visit answers 405),
    /// so the app starts it and hands the person the code and the page to paste it on.
    pub fn start_login(&self) -> Result<LoginCode, MindError> {
        let obj = self.post_json("/login")?;
        if has_no_copilot(&obj) { return Err(MindError::NoCopilot); }
        match (text(&obj, "user_code").filter(|c| !c.is_empty()), text(&obj, "verification_uri").filter(|u| safe_page(u))) {
            (Some(code), Some(url)) => Ok(LoginCode { code, url }),
            _ => Err(MindError::BadBody(match obj.get("error") { Some(Value::String(e)) => e.clone(), Some(e) => e.to_string(), None => Value::Object(obj).to_string() })),
        }
    }

    /// Ask the mind whether the sign-in finished: "pending", "success"/"ok", or "expired"/"error".
    pub fn login_poll(&self) -> Result<String, MindError> { self.login_progress().map(|p| p.status) }

    pub fn login_progress(&self) -> Result<LoginProgress, MindError> {
        let obj = self.post_json("/login/poll")?;
        let error = text(&obj, "error");
        let no_copilot = has_no_copilot(&obj);
        let status = text(&obj, "status").or_else(|| if error.is_some() || no_copilot { Some("error".into()) } else { None })
            .filter(|s| ["pending", "ok", "success", "expired", "error"].contains(&s.to_lowercase().as_str()))
            .ok_or_else(|| MindError::BadBody("Missing sign-in result".into()))?;
        Ok(LoginProgress { status, error: if no_copilot { error.or(Some("NO_COPILOT_ACCESS".into())) } else { error } })
    }

    fn post_json(&self, path: &str) -> Result<Map<String, Value>, MindError> {
        let (status, data) = self.call("POST", path, Some(b"{}"))?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        object(&data).ok_or_else(|| MindError::BadBody(start_of(&data)))
    }

    /// One turn. Sends both `message` (rapp-chat/1.0) and the older name `user_input` so any mind answers.
    pub fn chat(&self, message: &str, session_id: Option<&str>, history: &[BTreeMap<String, String>]) -> Result<MindReply, MindError> {
        self.chat_to(None, message, session_id, history, None)
    }
    /// The same for another raptr's home (`to`, a GUID), and with a note that goes along for this one turn.
    pub fn chat_to(&self, to: Option<&str>, message: &str, session_id: Option<&str>, history: &[BTreeMap<String, String>], note: Option<&str>) -> Result<MindReply, MindError> {
        let convo = history_messages(history);
        // A Brainstem takes no system message from outside (it answers 400), so a note stands after the words.
        let message = &match note { Some(n) => format!("{message}{NOTE}{n})"), None => message.to_string() };
        let mut body = json!({"schema": "rapp-chat/1.0", "message": message, "user_input": message, "conversation_history": convo});
        if let Some(s) = session_id { body["session_id"] = json!(s); }
        if let Some(g) = to { body["user_guid"] = json!(g); }
        if let Some(k) = &self.key { body["idempotency_key"] = json!(k); }
        // The person sits here and asks: what needs no AI may open on their screen (at_once.rs).
        if self.here { body["here"] = json!(true); }
        if let Some(p) = &self.window { body["window"] = json!({"name": "the window in front", "jpeg": p}); }
        let (status, data) = self.call("POST", "chat", Some(body.to_string().as_bytes()))?;
        let obj = object(&data).unwrap_or_default();
        let err = text(&obj, "error").unwrap_or_default();
        if has_no_copilot(&obj) { return Err(MindError::NoCopilot); }
        let e = err.to_lowercase();
        if status == 401 || e.contains("sign in") || e.contains("not authenticated") || e.contains("token") {
            return Err(MindError::Hungry(if err.is_empty() { format!("HTTP {status}") } else { err }));
        }
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let response = text(&obj, "response").ok_or_else(|| MindError::BadBody(start_of(&data)))?;
        let (words, mut senses) = parse_senses(&response);
        // A page for the person (ui_page.rs): from the reply's own `ui` part, else from an agent's output, so the
        // model never has to write the page out a second time.
        match crate::ui_page::extract(senses.get("ui").map(String::as_str), &text(&obj, "agent_logs").unwrap_or_default()) {
            Some(page) => { senses.insert("ui".into(), page); }
            None => { senses.remove("ui"); }
        }
        Ok(MindReply { text: words, senses, session_id: text(&obj, "session_id").or_else(|| text(&obj, "sessionId")), raw: response, agent_logs: text(&obj, "agent_logs").unwrap_or_default() })
    }
}

/// Where a note of the app's own begins, after the person's words (gate.py and the transcript know it too).
pub const NOTE: &str = "\n\n(For this answer: ";
/// The person's words alone.
pub fn without_note(words: &str) -> &str { words.split(NOTE).next().unwrap_or(words) }

/// Earlier turns as the mind should see them. An answer that ran agents (its `agent_logs`) goes back as real
/// tool-call structure: assistant tool_calls, each agent's result, then the words. Text alone made the mind
/// deny, 4 times in 5, that it had checked anything. What each was asked stands there too when it was kept (`calls`,
/// transcript.rs); else it is marked as not recorded rather than shown as empty.
pub fn history_messages(history: &[BTreeMap<String, String>]) -> Vec<Value> {
    let mut out = Vec::new();
    let ran = |h: &BTreeMap<String, String>| h.get("agent_logs").is_some_and(|l| !l.trim().is_empty());
    let newest = history.iter().rposition(ran);
    for (turn, h) in history.iter().enumerate() {
        let role = h.get("role").cloned().unwrap_or_default();
        let content = h.get("content").cloned().unwrap_or_default();
        let calls = if role == "assistant" { agent_calls(h.get("agent_logs").map(String::as_str).unwrap_or("")) } else { vec![] };
        if !calls.is_empty() {
            let mut kept: Vec<Value> = h.get("calls").and_then(|c| serde_json::from_str(c).ok()).unwrap_or_default();
            let rows: Vec<(String, &str, &str, String, Value)> = calls.iter().enumerate().map(|(i, (name, result))| {
                let own = kept.iter().position(|c| c["name"] == name.as_str()).map(|i| kept.remove(i)).unwrap_or_default();
                let args = Some(own["args"].to_string()).filter(|a| a.starts_with('{') && a.len() <= if Some(turn) == newest { 12_000 } else { 4000 }).unwrap_or_else(|| "{\"note\": \"the arguments of this earlier call were not recorded\"}".into());
                (format!("call_hist_{turn}_{i}"), name.as_str(), result.as_str(), args, own["round"].clone())
            }).collect();
            // What was asked for together stands together; what was asked for after an answer stands after it.
            for group in rows.chunk_by(|a, b| a.4 == b.4) {
                out.push(json!({"role": "assistant", "content": "", "tool_calls": group.iter().map(|(id, name, _, args, _)| json!({"id": id, "type": "function", "function": {"name": name, "arguments": args}})).collect::<Vec<_>>()}));
                for (id, name, result, _, _) in group {
                    out.push(json!({"role": "tool", "tool_call_id": id, "name": name, "content": as_seen(result, if Some(turn) == newest { 12_000 } else { 2000 })}));
                }
            }
        }
        out.push(json!({"role": role, "content": content}));
    }
    out
}

/// The same for a talk that some other program sends along (a Brainstem's page, a kept transcript): what ran stands beside
/// its answers there. A talk that is already in the mind's own form, or holds nothing that ran, stays as it is.
pub fn with_what_ran(ask: &mut serde_json::Map<String, Value>) {
    let Some(all) = ask.get("conversation_history").and_then(Value::as_array) else { return };
    let ran = |m: &Value| m["agent_logs"].as_str().is_some_and(|l| !l.trim().is_empty());
    let plain = |m: &Value| m["content"].is_string() && m["tool_calls"].is_null() && matches!(m["role"].as_str(), Some("user" | "assistant"));
    if !all.iter().any(ran) || !all.iter().all(plain) { return; }
    let turns: Vec<BTreeMap<String, String>> = all.iter().map(|m| ["role", "content", "agent_logs"].iter().filter_map(|k| Some((k.to_string(), m[*k].as_str()?.to_string())))
        .chain(m["calls"].is_array().then(|| ("calls".to_string(), m["calls"].to_string()))).collect()).collect();
    ask.insert("conversation_history".into(), json!(history_messages(&turns)));
}

/// The pages on the web that were really read for an answer, and what a search brought when none was: from what ran
/// (`agent_logs`), never from what the answer says of itself. Each once, as {"title", "url", "read"}.
pub fn pages(logs: &str) -> Vec<Value> {
    let (mut read, mut found): (Vec<Value>, Vec<Value>) = (vec![], vec![]);
    let add = |to: &mut Vec<Value>, v: &Value, is: bool| if let Some(u) = v["url"].as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://")) {
        let u: String = u.chars().take(1500).collect();
        if !u.contains(char::is_whitespace) && !to.iter().any(|p| p["url"] == u) { to.push(json!({"title": v["title"].as_str().unwrap_or("").chars().take(120).collect::<String>(), "url": u, "read": is})); }
    };
    for (_, result) in agent_calls(logs).iter().filter(|(n, _)| n == "Web") {
        let Ok(v) = serde_json::from_str::<Value>(result) else { continue };
        if v["status"] != "success" { continue; }
        if v["text"].as_str().is_some_and(|t| !t.trim().is_empty()) { add(&mut read, &v, true); }
        for r in v["results"].as_array().into_iter().flatten().take(4) { add(&mut found, r, false); }
    }
    let mut all = if read.is_empty() { found } else { read };
    all.truncate(8);
    all
}

/// The files that were really read for an answer, by the names ReadFile gave them. Of a search only those that held the words;
/// of one through a folder only when none of them was then read by its name, for then that one was meant.
pub fn files_read(logs: &str) -> Vec<String> {
    let (mut out, mut found): (Vec<String>, Vec<String>) = (vec![], vec![]);
    let add = |to: &mut Vec<String>, r: &Value| if let Some(f) = r["file"].as_str().filter(|_| r["text"].is_string()) { if !to.iter().any(|o| o == f) { to.push(f.into()); } };
    for (_, result) in agent_calls(logs).iter().filter(|(n, _)| n == "ReadFile") {
        let Ok(v) = serde_json::from_str::<Value>(result) else { continue };
        if v["status"] != "success" || v["places"] == 0 { continue; }
        for r in std::iter::once(&v).chain(v["read"].as_array().into_iter().flatten()) { add(&mut out, r); }
        for r in v["files"].as_array().into_iter().flatten() { add(&mut found, r); }
    }
    if !found.iter().any(|f| out.contains(f)) { out.extend(found); }
    out.truncate(100);
    out
}

/// The files that were made for an answer: the filled copies of forms (forms.rs), of one form only the last, calendar files (dates.rs), and letters and tables (`agents/make_file_agent.py`).
pub fn files_made(logs: &str) -> Vec<String> {
    let mut out: Vec<(String, String)> = vec![];
    for (_, result) in agent_calls(logs).iter().filter(|(n, _)| n == "FillForm" || n == "Calendar" || n == "MakeFile" || n == "ChangeFile" || n == "DraftMail" || n == "Photo" || n == "WorkItOut") {
        let Some(v) = serde_json::from_str::<Value>(result).ok().filter(|v| v["status"] == "success") else { continue };
        // One, or several at once (photos made smaller).
        for f in v["made"].as_str().into_iter().chain(v["made"].as_array().into_iter().flatten().filter_map(|f| f.as_str())) {
            // Made again under the same name in one answer: the first try came out wrong. Only the last is shown; the file itself stays where it is.
            let of = v["named"].as_str().unwrap_or(f.split(" filled").next().unwrap_or("")).to_string();
            out.retain(|(o, _)| *o != of); out.push((of, f.to_string()));
        }
    }
    out.into_iter().map(|(_, f)| f).collect()
}

/// An earlier result, no longer than `most`. A cut says that it is one: without that a mind takes back what it rightly read.
fn as_seen(result: &str, most: usize) -> String {
    let all = result.chars().count();
    if all <= most { return result.into(); }
    format!("{} [Cut here to save room: {} more letters stood here when you read it. What you said about them then still holds.]", result.chars().take(most).collect::<String>(), all - most)
}

/// `[Agent] result` blocks from a mind's agent_logs (a result may span lines until the next `[Agent]`).
pub(crate) fn agent_calls(logs: &str) -> Vec<(String, String)> {
    let mut calls: Vec<(String, String)> = Vec::new();
    for line in logs.lines() {
        let head = line.strip_prefix('[').and_then(|r| r.split_once(']'))
            .filter(|(n, _)| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
        match head {
            Some((name, rest)) => calls.push((name.to_string(), rest.trim_start().to_string())),
            None => if let Some(last) = calls.last_mut() { last.1.push('\n'); last.1.push_str(line); },
        }
    }
    calls
}

#[cfg(test)]
mod history_tests {
    use super::*;
    fn turn(role: &str, content: &str, logs: Option<&str>) -> BTreeMap<String, String> {
        let mut m = BTreeMap::from([("role".to_string(), role.to_string()), ("content".to_string(), content.to_string())]);
        if let Some(l) = logs { m.insert("agent_logs".into(), l.into()); }
        m
    }
    #[test]
    fn the_files_behind_an_answer_are_those_that_were_read() {
        let logs = r#"[ReadFile] {"status": "success", "files": 3, "read": [{"file": "water.pdf", "text": "Due"}, {"file": "shut.pdf", "message": "It is locked."}]}
[ReadFile] {"status": "error", "file": "x.pdf", "message": "no"}
[ReadFile] {"status": "success", "file": "water.pdf", "text": "Due January 3"}
[ReadFile] {"status": "success", "file": "none.txt", "places": 0, "text": "These words do not stand in it."}
[Web] {"status": "success", "file": "web.txt", "text": "x"}"#;
        assert_eq!(files_read(logs), ["water.pdf"]);
        let search = "[ReadFile] {\"status\":\"success\",\"folder\":\"Papers\",\"found\":3,\"files\":[{\"file\":\"a.pdf\",\"text\":\"x\"},{\"file\":\"b.pdf\",\"text\":\"y\"},{\"file\":\"c.pdf\"}]}";
        assert_eq!(files_read(search), ["a.pdf", "b.pdf"]);
        let form = |m: &str| format!("[FillForm] {{\"status\":\"success\",\"made\":\"{m}\"}}\n");
        assert_eq!(files_made(&format!("{}{}{}[FillForm] {{\"status\":\"success\",\"fields\":[]}}", form("lease filled.pdf"), form("tax filled.pdf"), form("lease filled 2.pdf"))), ["tax filled.pdf", "lease filled 2.pdf"]);
        assert_eq!(files_made("[MakeFile] {\"status\":\"success\",\"made\":\"Letter.docx\"}\n[MakeFile] {\"status\":\"error\",\"message\":\"no\"}"), ["Letter.docx"]);
        assert_eq!(files_made("[MakeFile] {\"status\":\"success\",\"made\":\"Year.pdf\"}\n[MakeFile] {\"status\":\"success\",\"made\":\"Rent.pdf\"}\n[MakeFile] {\"status\":\"success\",\"made\":\"Year 2.pdf\",\"named\":\"Year.pdf\"}"), ["Rent.pdf", "Year 2.pdf"]);
        assert_eq!(files_made("[MakeFile] {\"status\":\"success\",\"made\":\"Part 1.pdf\"}\n[MakeFile] {\"status\":\"success\",\"made\":\"Part 2.pdf\"}"), ["Part 1.pdf", "Part 2.pdf"]);
        assert_eq!(files_made("[DraftMail] {\"status\":\"success\",\"made\":\"Mail Hi.eml\"}"), ["Mail Hi.eml"]);
        assert_eq!(files_made("[MakeFile] {\"status\":\"success\",\"made\":[\"a.jpg\",\"b.jpg\"]}"), ["a.jpg", "b.jpg"]);
        assert_eq!(files_read(&format!("{search}\n[ReadFile] {{\"status\":\"success\",\"file\":\"b.pdf\",\"text\":\"y and all\"}}")), ["b.pdf"], "the one it then read whole");
    }
    #[test]
    fn an_answer_that_ran_agents_goes_back_as_tool_calls() {
        let h = vec![turn("user", "newest download?", None), turn("assistant", "a.html", Some("[Files] Newest:\n- a.html\n[Battery] 80%"))];
        let m = history_messages(&h);
        assert_eq!(m.len(), 5, "{m:?}");
        assert_eq!(m[1]["tool_calls"][0]["function"]["name"], "Files");
        assert_eq!(m[1]["tool_calls"][1]["function"]["name"], "Battery");
        assert_eq!(m[2]["role"], "tool"); assert_eq!(m[2]["content"], "Newest:\n- a.html");
        assert_eq!(m[2]["tool_call_id"], m[1]["tool_calls"][0]["id"]);
        assert_eq!(m[4]["content"], "a.html");
        assert!(m.iter().all(|x| x.get("agent_logs").is_none()));
        // What was asked, when it was kept: each call gets its own, and one that was not kept says so.
        let mut h = h; h[1].insert("calls".into(), r#"[{"name":"Battery","args":{"of":"mouse"}},{"name":"Other","args":{}}]"#.into());
        let m = history_messages(&h);
        assert_eq!(m[1]["tool_calls"][1]["function"]["arguments"], r#"{"of":"mouse"}"#);
        assert!(m[1]["tool_calls"][0]["function"]["arguments"].as_str().unwrap().contains("not recorded"));
        // One after the other, not together.
        h[1].insert("calls".into(), r#"[{"name":"Files","args":{},"round":1},{"name":"Battery","args":{},"round":2}]"#.into());
        let m = history_messages(&h);
        assert_eq!(m.iter().map(|x| x["role"].as_str().unwrap()).collect::<Vec<_>>(), ["user", "assistant", "tool", "assistant", "tool", "assistant"], "{m:?}");
    }
    #[test]
    fn a_long_result_goes_back_whole_while_it_is_the_newest_and_a_cut_says_so() {
        let long = format!("[Web] {}", "é".repeat(9000));
        let h = [turn("assistant", "one", Some(&long)), turn("assistant", "two", Some(&long)), turn("user", "go on", None)];
        let m = history_messages(&h);
        let (old, new) = (m[1]["content"].as_str().unwrap(), m[4]["content"].as_str().unwrap());
        assert_eq!(new.chars().count(), 9000);
        assert!(old.starts_with(&"é".repeat(2000)) && old.contains("7000 more letters stood here"), "{}", &old[4000..]);
    }
    #[test]
    fn the_pages_come_from_what_ran() {
        let search = r#"[Web] {"status": "success", "results": [{"title": "A", "url": "https://a.example/1"}, {"title": "Bad", "url": "javascript:alert(1)"}]}"#;
        let read = r#"[Web] {"status": "success", "url": "https://b.example/2", "title": "B", "text": "[Web] is a word here"}"#;
        assert_eq!(pages(search), vec![json!({"title": "A", "url": "https://a.example/1", "read": false})]);
        let both = format!("{search}\n{read}\n{read}\n[Web] {{\"status\": \"error\", \"url\": \"https://c.example\"}}\n[Notes] {{\"status\": \"success\", \"url\": \"https://d.example\", \"text\": \"x\"}}");
        assert_eq!(pages(&both), vec![json!({"title": "B", "url": "https://b.example/2", "read": true})], "what was read counts, and only what the web ability read");
        assert!(pages("").is_empty());
    }
    #[test]
    fn plain_turns_stay_plain() {
        let m = history_messages(&[turn("user", "hi", None), turn("assistant", "hello", Some("[?] Skipped malformed tool call"))]);
        assert_eq!(m, vec![json!({"role": "user", "content": "hi"}), json!({"role": "assistant", "content": "hello"})]);
    }
}

fn object(data: &[u8]) -> Option<Map<String, Value>> { serde_json::from_slice::<Value>(data).ok().and_then(|v| v.as_object().cloned()) }
fn text(obj: &Map<String, Value>, key: &str) -> Option<String> { obj.get(key).and_then(Value::as_str).map(str::to_string) }
/// The first 200 bytes of an answer that could not be read, for the error.
fn start_of(data: &[u8]) -> String { String::from_utf8_lossy(&data[..data.len().min(200)]).to_string() }

fn has_no_copilot(obj: &Map<String, Value>) -> bool {
    // The Mac app reads a JSON 1 as true here as well.
    let flag = match obj.get("no_copilot_access") { Some(Value::Bool(b)) => *b, Some(Value::Number(n)) => n.as_f64() == Some(1.0), _ => false };
    flag || text(obj, "error").map(|e| e.to_uppercase().starts_with("NO_COPILOT_ACCESS")).unwrap_or(false)
}

/// The sign-in page must be a real https page with a host: nothing else is ever opened.
fn safe_page(url: &str) -> bool {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) { return false; }
    let Some(rest) = url.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &url[8..]) else { return false };
    let place = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = place.rsplit('@').next().unwrap_or("");
    !host.split(':').next().unwrap_or("").is_empty() || host.starts_with('[')
}

/// Split a reply into its main words and its senses: `|||VOICE||| spoken version` becomes senses["voice"].
/// A marker is three bars, a capital letter, 1 to 15 more capitals, digits or underscores, three bars.
pub(crate) fn parse_senses(reply: &str) -> (String, BTreeMap<String, String>) {
    let b = reply.as_bytes();
    let mut marks: Vec<(usize, usize, String)> = vec![];   // where it starts, where it ends, its name
    let mut i = 0;
    while i + 3 <= b.len() {
        let name = if b[i..].starts_with(b"|||") && b.get(i + 3).map(u8::is_ascii_uppercase).unwrap_or(false) {
            let more = b[i + 4..].iter().take_while(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || **c == b'_').count();
            if (1..=15).contains(&more) && b[i + 4 + more..].starts_with(b"|||") { Some(i + 4 + more) } else { None }
        } else { None };
        match name {
            Some(stop) => { marks.push((i, stop + 3, reply[i + 3..stop].to_lowercase())); i = stop + 3; }
            None => i += 1,
        }
    }
    let Some(first) = marks.first() else { return (reply.trim().to_string(), BTreeMap::new()) };
    let mut senses = BTreeMap::new();
    for (n, (_, start, tag)) in marks.iter().enumerate() {
        let stop = marks.get(n + 1).map(|m| m.0).unwrap_or(reply.len());
        let content = reply[*start..stop].trim();
        if !content.is_empty() { senses.insert(tag.clone(), content.to_string()); }
    }
    (reply[..first.0].trim().to_string(), senses)
}

// ---- Find the mind: the person's one global Brainstem (brainstem.rs) ----

/// The login item the retired kernel copy used. Only named so uninstall and the migration can take it away.
pub const SERVICE_LABEL: &str = crate::brainstem::RETIRED_SERVICE;

pub type Log = Arc<dyn Fn(&str) + Send + Sync>;
pub type MakeClient = Arc<dyn Fn(&str, Duration) -> MindClient + Send + Sync>;

/// Attach to the Brainstem: `OPENRAPPTER_MIND` when a run names one, else the global Brainstem (brainstem.rs).
/// OpenRappter never starts a Brainstem of its own: when none answers, `launch` asks the keeper to heal it.
#[derive(Clone)]
pub struct MindRunner {
    pub candidates: Vec<String>,
    pub log: Log,
    pub make_client: MakeClient,
    /// How to heal the Brainstem when it doesn't answer (the keeper's `ensure`); tests swap it.
    pub heal: Arc<dyn Fn() -> bool + Send + Sync>,
}

impl MindRunner {
    pub fn new() -> Self { Self::with_env(&std::env::vars().collect()) }

    pub fn with_env(env: &HashMap<String, String>) -> Self {
        let mut candidates = vec![];
        if let Some(s) = env.get("OPENRAPPTER_MIND").filter(|s| !s.is_empty() && !s.chars().any(char::is_whitespace)) { candidates.push(s.clone()); }
        let global = own_mind_url();
        if global != NO_MIND && !candidates.contains(&global) { candidates.push(global); }
        Self { candidates, log: Arc::new(|_| {}), make_client: Arc::new(MindClient::with_timeout),
            heal: Arc::new(crate::one_mind::wake) }
    }

    /// The first candidate whose /health answers.
    pub fn attach(&self) -> Option<(MindClient, MindHealth)> {
        for url in &self.candidates {
            if let Ok(h) = (self.make_client)(url, Duration::from_secs(4)).health() {
                (self.log)(&format!("attached {url} v{} {} agents={}", h.version, h.model, h.agent_count));
                return Some(((self.make_client)(url, Duration::from_secs(45)), h));
            }
        }
        None
    }

    /// Ensure, then heal: ask the keeper to bring the Brainstem back. True when it answers again.
    pub fn launch(&self) -> bool { (self.log)(crate::brainstem::DOWN_LINE); (self.heal)() }

    /// Attach, or heal and look again.
    pub fn attach_or_launch(&self) -> Result<(MindClient, MindHealth), MindError> {
        if let Some(a) = self.attach() { return Ok(a); }
        self.launch();
        self.attach().ok_or_else(|| MindError::Unreachable(crate::brainstem::DOWN_LINE.into()))
    }
}

impl Default for MindRunner { fn default() -> Self { Self::new() } }

/// Skills and accounts, the controllers of this computer, and pages. An older OpenRappter laid them into the person's Brainstem.
pub fn hands() -> [(&'static str, &'static str); 3] { [SHELF, CONTROLLER_SHELF, SHOW_PAGE] }
pub const SHELF: (&str, &str) = ("shelf_agent.py", include_str!("../agents/shelf_agent.py"));

// ---- The creature's own mind thinks with the strongest model the account can use ----

/// The strongest Claude in a list of model ids: Opus before Sonnet, the newest version first. None when neither
/// is there (the kernel's own choice then stands).
pub fn strongest(models: &[String]) -> Option<String> {
    models.iter().filter_map(|m| claude_rank(m).map(|r| (r, m))).max_by(|a, b| a.0.cmp(&b.0)).map(|(_, m)| m.clone())
}

/// (family, major, minor) of a Claude id, the way the kernel reads them: `claude-opus-5.5`, `claude-opus-4-5`,
/// `claude-sonnet-4-20250514` (a date at the end is left out), `claude-opus-41` (4.1). Opus 2, Sonnet 1; others None.
pub fn claude_rank(id: &str) -> Option<(u8, u32, u32)> {
    let rest = id.strip_prefix("claude-")?;
    let (family, version) = rest.split_once('-')?;
    let f = match family { "opus" => 2, "sonnet" => 1, _ => return None };
    let mut parts: Vec<&str> = version.split(['.', '-']).collect();
    if parts.len() > 1 && parts.last().map(|p| p.len() >= 6).unwrap_or(false) { parts.pop(); }
    if parts.is_empty() || parts.len() > 2 || !parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())) { return None; }
    let (major, minor) = match parts.as_slice() {
        [one] if one.len() == 2 => (one[..1].parse().ok()?, one[1..].parse().ok()?),
        [one] if one.len() == 1 => (one.parse().ok()?, 0),
        [a, b] if a.len() <= 2 && b.len() <= 2 => (a.parse().ok()?, b.parse().ok()?),
        _ => return None,
    };
    Some((f, major, minor))
}

impl MindClient {
    /// The models this mind can use (`available`), and the one it uses now.
    pub fn models(&self) -> Result<(Vec<String>, String), MindError> {
        let (status, data) = self.call("GET", "/models", None)?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let v: Value = serde_json::from_slice(&data).map_err(|_| MindError::BadBody(start_of(&data)))?;
        // Only models the account's own list says are available: the kernel's built-in placeholders have no
        // "available" and must never be taken for the real list.
        let ids = v["models"].as_array().into_iter().flatten().filter(|m| m["available"].as_bool() == Some(true)).filter_map(|m| m["id"].as_str().map(String::from)).collect();
        Ok((ids, v["current"].as_str().unwrap_or_default().to_string()))
    }
    /// The agent files the Brainstem has loaded (`GET /agents`).
    pub fn agent_files(&self) -> Result<Vec<String>, MindError> {
        let (status, data) = self.call("GET", "/agents", None)?;
        if status != 200 { return Err(MindError::BadStatus(status)); }
        let v: Value = serde_json::from_slice(&data).map_err(|_| MindError::BadBody(start_of(&data)))?;
        Ok(crate::brainstem::agent_files_from(&v))
    }
    pub fn set_model(&self, id: &str) -> Result<(), MindError> {
        let (status, _) = self.call("POST", "/models/set", Some(json!({"model": id}).to_string().as_bytes()))?;
        if status == 200 { Ok(()) } else { Err(MindError::BadStatus(status)) }
    }
}

/// Give the creature's own mind the strongest model the account can use: `OPENRAPPTER_MODEL` if that is one of
/// them, else the strongest Claude. A choice the person made in the kernel's page is never changed: the creature
/// remembers what it chose itself (`<home>/model.json`) and only moves its own choice (so a newer Opus is taken up
/// when it comes). A kernel pick cleared since ("auto") is the person's choice too.
/// Ok(Some(model)) it set one; Ok(None) nothing to do; Err(()) not ready yet (no real model list): try again later.
pub fn prefer_strongest(client: &MindClient, brainstem_dir: &Path, home: &Path) -> Result<Option<String>, ()> {
    let sticky = fs::read_to_string(brainstem_dir.join(".brainstem_model")).ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["model"].as_str().map(String::from));
    let mine = fs::read_to_string(home.join("model.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["model"].as_str().map(String::from));
    if sticky != mine && (sticky.is_some() || mine.is_some()) { return Ok(None); }
    let (ids, current) = client.models().map_err(|_| ())?;
    if ids.is_empty() { return Err(()); }
    let Some(wanted) = std::env::var("OPENRAPPTER_MODEL").ok().filter(|m| ids.contains(m)).or_else(|| strongest(&ids)) else { return Ok(None) };
    if wanted == current && sticky.as_deref() == Some(wanted.as_str()) { return Ok(None); }
    client.set_model(&wanted).map_err(|_| ())?;
    let _ = fs::create_dir_all(home);
    let _ = fs::write(home.join("model.json"), json!({"model": wanted}).to_string());
    Ok(Some(wanted))
}


/// The mind's address: OpenRappter's own `/chat` (one_mind.rs). App, command line and helpers ask the same one, so they
/// share one assistant and one history. With side effects off and nothing named, `NO_MIND`, so a test never reaches the
/// person's own.
pub fn own_mind_url() -> String { crate::brainstem::mind_url() }

/// An address no Brainstem answers on (port 0 cannot be connected to): "no Brainstem here".
pub const NO_MIND: &str = "http://127.0.0.1:0";

/// The person's own Brainstem ports, never contacted from a test, a proof or a redirected HOME.
pub use crate::brainstem::PERSON_PORTS;

pub use crate::brainstem::{app_kernel_dir, kernel_dir_for};


/// The one tool a new creature's mind gets beyond the kernel's own and the Shelf: the controller shelf.
pub const CONTROLLER_SHELF: (&str, &str) = ("controller_shelf_agent.py", include_str!("../agents/controller_shelf_agent.py"));
/// The card's pages: tells the model each turn that it may show one self-contained HTML page under its words.
/// Undo the newest ability it learned, when the person asks (abilities.rs).
pub const TAKE_BACK: (&str, &str) = ("take_back_agent.py", include_str!("../agents/take_back_agent.py"));
/// Give the person's other computers a job (hive.rs).
pub const LEAD: (&str, &str) = ("lead_agent.py", include_str!("../agents/lead_agent.py"));
/// Do a long job in the background with its own deck (play.rs).
pub const LONG_JOB: (&str, &str) = ("long_job_agent.py", include_str!("../agents/long_job_agent.py"));
/// Look something up: read a page, or search the web (look_up.rs).
pub const WEB: (&str, &str) = ("web_agent.py", include_str!("../agents/web_agent.py"));
/// Where is it, and what does it say: their own files, by the words in them. They are asked once before it runs (synapse/worker.py).
pub const FIND: (&str, &str) = ("find_agent.py", include_str!("../agents/find_agent.py"));
/// An ability that looks again and again by itself (eye.rs).
pub const KEEP_AN_EYE: (&str, &str) = ("keep_an_eye_agent.py", include_str!("../agents/keep_an_eye_agent.py"));
/// Room on the disk, and power.
pub const THIS_COMPUTER: (&str, &str) = ("this_computer_agent.py", include_str!("../agents/this_computer_agent.py"));
/// Read a file the person handed over: a PDF, a photo, a Word or Excel file (given.rs).
pub const READ_FILE: (&str, &str) = ("read_file_agent.py", include_str!("../agents/read_file_agent.py"));
/// Propose where files go; the person says yes in the window (filing.rs).
pub const FILE_AWAY: (&str, &str) = ("file_away_agent.py", include_str!("../agents/file_away_agent.py"));
/// Fill in a PDF form the person handed over, as a copy (forms.rs).
pub const CALENDAR: (&str, &str) = ("calendar_agent.py", include_str!("../agents/calendar_agent.py"));
pub const FILL_FORM: (&str, &str) = ("fill_form_agent.py", include_str!("../agents/fill_form_agent.py"));
/// Make a Word, Excel or text file of what was written; it stands under the answer.
pub const MAKE_FILE: (&str, &str) = ("make_file_agent.py", include_str!("../agents/make_file_agent.py"));
/// Change a file of theirs as they asked, as a copy.
pub const WORK_IT_OUT: (&str, &str) = ("work_it_out_agent.py", include_str!("../agents/work_it_out_agent.py"));
pub const CHANGE_FILE: (&str, &str) = ("change_file_agent.py", include_str!("../agents/change_file_agent.py"));
/// Write a mail that the person sends themselves (mail.rs).
pub const PHOTO: (&str, &str) = ("photo_agent.py", include_str!("../agents/photo_agent.py"));
pub const DRAFT_MAIL: (&str, &str) = ("draft_mail_agent.py", include_str!("../agents/draft_mail_agent.py"));
/// One button in the window in front, pressed after a yes (press.rs).
pub const PRESS: (&str, &str) = ("press_button_agent.py", include_str!("../agents/press_button_agent.py"));
/// A mark on the button they look for (show_where.rs).
pub const SHOW_WHERE: (&str, &str) = ("show_where_agent.py", include_str!("../agents/show_where_agent.py"));
/// Lots, teams, dice: drawn by the computer, never thought up.
pub const CHANCE: (&str, &str) = ("chance_agent.py", include_str!("../agents/chance_agent.py"));
/// Find what was said in earlier talks, and when (transcript.rs keeps them).
pub const PAST_TALKS: (&str, &str) = ("past_talks_agent.py", include_str!("../agents/past_talks_agent.py"));
/// A raptr of the herd learns from its person what it is for (herd.rs); it lies in its own folder only.
pub const PURPOSE: (&str, &str) = ("purpose_agent.py", include_str!("../agents/purpose_agent.py"));
/// The person's own raptr asks another one of the herd (herd.rs); no other raptr has it, so none can ask in circles.
pub const HERD: (&str, &str) = ("herd_agent.py", include_str!("../agents/herd_agent.py"));
pub const SHOW_PAGE: (&str, &str) = ("show_page_agent.py", include_str!("../agents/show_page_agent.py"));

/// The standard home for this computer's controllers: `<openrappter home>/controllers` with its `registry.json`,
/// the one list of every controller by name. Made on first start when missing; what is there is never touched.
pub fn controllers_home(openrappter_home: &Path) -> bool {
    let dir = openrappter_home.join("controllers"); let reg = dir.join("registry.json");
    if !reg.is_file() {
        let _ = fs::create_dir_all(&dir);
        let _ = fs::OpenOptions::new().write(true).create_new(true).open(&reg)
            .and_then(|mut f| f.write_all(b"{\n \"controllers\": {},\n \"schema\": \"rapp-controllers/1\"\n}\n"));
    }
    seed_controller(&dir, "kaleidoscope", "Makes moving kaleidoscope pictures and gets better each time.", crate::seed::KALEIDOSCOPE);
    for (name, line, files) in crate::seed::BUILT_INS {
        let mut all: Vec<(&str, &[u8])> = files.to_vec();
        // teach makes controllers with the very shelf the app carries, so both make them the same way
        if *name == "teach" { all.push(("shelf.py", CONTROLLER_SHELF.1.as_bytes())); }
        seed_controller(&dir, name, line, &all);
    }
    seed_aliases(&dir, crate::seed::ALIASES);
    reg.is_file()
}

/// Lays down one controller that comes with the app, once: a folder already there is never touched, and the
/// registry only gains the name if it does not have it (a name once used never changes meaning).
pub fn seed_controller(dir: &Path, name: &str, line: &str, files: &[(&str, &[u8])]) -> bool {
    let root = dir.join(name);
    if !root.exists() {
        let tmp = dir.join(format!(".{name}.seeding"));
        let _ = fs::remove_dir_all(&tmp);
        let ok = files.iter().all(|(rel, bytes)| {
            let to = tmp.join(rel);
            to.parent().map(|p| fs::create_dir_all(p).is_ok()).unwrap_or(true) && fs::write(&to, bytes).is_ok()
        });
        if !ok || fs::rename(&tmp, &root).is_err() { let _ = fs::remove_dir_all(&tmp); return false; }
    }
    let reg = dir.join("registry.json");
    let Ok(mut v) = fs::read_to_string(&reg).map_err(|_| ()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|_| ())) else { return false };
    let Some(cs) = v.get_mut("controllers").and_then(|c| c.as_object_mut()) else { return false };
    if cs.contains_key(name) { return true; }
    cs.insert(name.into(), json!({"line": line, "status": "staging", "public": false, "alias_of": null}));
    let tmp = reg.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&v).unwrap_or_default()).is_ok() && fs::rename(&tmp, &reg).is_ok()
}

/// Older names keep working: each is listed once as an alias of the built-in that keeps its promise now.
/// A name the registry already has is never changed.
pub fn seed_aliases(dir: &Path, aliases: &[(&str, &str)]) -> bool {
    let reg = dir.join("registry.json");
    let Ok(mut v) = fs::read_to_string(&reg).map_err(|_| ()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|_| ())) else { return false };
    let Some(cs) = v.get_mut("controllers").and_then(|c| c.as_object_mut()) else { return false };
    let mut changed = false;
    for (old, now) in aliases {
        if cs.contains_key(*old) { continue; }
        cs.insert((*old).into(), json!({"line": format!("This is now {now}."), "status": "alias", "public": true, "alias_of": now}));
        changed = true;
    }
    if !changed { return true; }
    let tmp = reg.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&v).unwrap_or_default()).is_ok() && fs::rename(&tmp, &reg).is_ok()
}
