//! `openrappter mcp`: OpenRappter's MCP server over stdio (JSON-RPC 2.0, one message per line), so any AI can use it
//! beside itself. Contract: `contracts/openrappter-mcp.v1.json`; `tests/layers.rs` checks this server against it.
//! Tools: talk to the person's Brainstem, read and answer the cards waiting for them, see the stack's health, and hand
//! work to another AI on this computer.
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::Path;
use std::time::Duration;

pub const CONTRACT: &str = "openrappter-mcp.v1";
pub const PROTOCOL: &str = "2024-11-05";

/// The server's own description: the family saying first, then what it does, then its credit.
pub fn instructions() -> String {
    format!("{} OpenRappter: chat with your Brainstem, see and answer what's waiting for you, and hand work to another AI on this computer. {}.",
        crate::brand::SAYING, crate::brand::CREDIT)
}

fn tool(name: &str, description: &str, props: Value, required: &[&str], read_only: bool) -> Value {
    json!({"name": name, "description": description,
        "inputSchema": {"type": "object", "properties": props, "required": required},
        "annotations": {"readOnlyHint": read_only, "destructiveHint": false}})
}

/// Every tool, in order. The contract file holds exactly this list.
pub fn tools() -> Vec<Value> {
    vec![
        tool("chat", "Ask the person's Brainstem something and get its answer. When to use: the user wants their own AI (with their agents and memory) to answer.",
            json!({"message": {"type": "string", "description": "what to ask, in plain words"}, "session_id": {"type": "string", "description": "keep talking in the same conversation"}}), &["message"], false),
        tool("needs", "What's waiting for the person: each decision card is one sentence plus its buttons. When to use: at the start of a chat, or when the user asks what needs them.",
            json!({}), &[], true),
        tool("answer", "Press one button on a waiting decision card for the person. When to use: the user told you which answer they want.",
            json!({"id": {"type": "string", "description": "the decision card id from needs"}, "label": {"type": "string", "description": "the button's label, exactly as shown"}}), &["id", "label"], false),
        tool("status", "Whether the person's Brainstem and keeper are running, in plain lines. When to use: something seems down.",
            json!({}), &[], true),
        tool("cards", "The person's rappter as RAR cards: each deck and its cards (name, seed, seven words). When to use: the user asks what their AI has, or which deck is in use.",
            json!({}), &[], true),
        tool("deck_use", "Put one of the person's decks to use: its cards become the agents their rappter uses now (undo any time). When to use: the user picks a deck.",
            json!({"deck": {"type": "string", "description": "the deck's name, as shown by cards"}}), &["deck"], false),
        tool("summon", "Summon a RAR card into the person's rappter by its seed, its seven words, or its card link. When to use: the user gives you a card's words or scans its QR.",
            json!({"card": {"type": "string", "description": "a seed, seven words, or a card link"}}), &["card"], false),
        tool("ais", "The other AIs on this computer that can take a task. When to use: before handoff.",
            json!({}), &[], true),
        tool("handoff", "Hand a task to another AI on this computer and return its answer. When to use: the user asks for a job that AI is better at.",
            json!({"ai": {"type": "string", "description": "copilot, claude, codex or gemini"}, "task": {"type": "string", "description": "the task in plain words"}}), &["ai", "task"], false),
    ]
}

fn text(t: impl Into<String>, data: Value, error: bool) -> Value {
    json!({"content": [{"type": "text", "text": t.into()}], "structuredContent": data, "isError": error})
}

fn needs_dir() -> std::path::PathBuf { crate::needs::home().join(".openrappter").join("needs") }

pub fn open_cards(dir: &Path) -> Vec<Value> {
    let q = crate::needs::NeedsQueue::new(Some(dir.to_path_buf()));
    q.needs.iter().map(|n| json!({"id": n.id, "sentence": n.title, "buttons": n.opts.iter().map(|o| o.label.clone()).collect::<Vec<_>>(), "from": n.source})).collect()
}

/// Answer a card for the person, marked as answered by an AI. Decisions only the owner may make are refused.
pub fn answer_card(dir: &Path, id: &str, label: &str) -> Result<(), String> {
    let q = crate::needs::NeedsQueue::new(Some(dir.to_path_buf()));
    let need = q.needs.iter().find(|n| n.id == id).ok_or("Nothing is waiting with that id.")?;
    // The gateway's cards are approvals: an AI may not give one, and must not write over the person's.
    if need.source.as_deref() == Some("decide") || need.is_gateway() { return Err("Only the person can answer that one; ask them.".into()); }
    let opt = need.opts.iter().find(|o| o.label.eq_ignore_ascii_case(label)).ok_or("That decision card has no button with that label.")?;
    let ans = json!({"id": need.id, "label": opt.label, "action": opt.action, "answered": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0), "by": "mcp"});
    let path = dir.join(format!("{}.answer.json", need.id));
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, ans.to_string()).and_then(|_| std::fs::rename(&tmp, &path)).map_err(|e| e.to_string())
}

pub fn status_lines() -> Vec<String> {
    let mut l = vec![];
    match crate::brainstem::state() { crate::brainstem::State::Up(h) => l.push(format!("Your Brainstem is running ({} agents).", h.agent_count)), _ => l.push(crate::brainstem::DOWN_LINE.to_string()) }
    match crate::keeper::state() { crate::keeper::State::Up(_) => l.push("Your keeper is running.".into()), _ => l.push(crate::keeper::DOWN_LINE.to_string()) }
    l
}

fn call(name: &str, a: &Value) -> Value {
    let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
    match name {
        "chat" => {
            let msg = s("message");
            if msg.trim().is_empty() { return text("Say what to ask.", json!({"error": "message is empty"}), true); }
            let session = a["session_id"].as_str();
            let ask = || crate::brainstem::client(Duration::from_secs(180)).chat(&msg, session, &[]);
            let r = match ask() { Err(crate::mind::MindError::Unreachable(_)) if crate::brainstem::heal(Duration::from_secs(60)) => ask(), r => r };
            match r {
                Ok(reply) => text(reply.text.clone(), json!({"answer": reply.text, "session_id": reply.session_id}), false),
                Err(e) => text(format!("{}. I asked your keeper to start it; try again in a minute.", crate::brainstem::DOWN_LINE), json!({"error": format!("{e:?}")}), true),
            }
        }
        "needs" => { let c = open_cards(&needs_dir()); text(if c.is_empty() { "Nothing needs you.".to_string() } else { c.iter().map(|x| format!("{}  [{}]", x["sentence"].as_str().unwrap_or(""), x["buttons"].as_array().map(|b| b.iter().filter_map(|y| y.as_str()).collect::<Vec<_>>().join("]  [")).unwrap_or_default())).collect::<Vec<_>>().join("\n") }, json!({"open": c}), false) }
        "answer" => match answer_card(&needs_dir(), &s("id"), &s("label")) { Ok(()) => text("Done.", json!({"id": s("id"), "label": s("label")}), false), Err(e) => text(e.clone(), json!({"error": e}), true) },
        "cards" => match crate::cards::decks() {
            Ok(d) => { let v: Vec<Value> = d.iter().map(|x| json!({"deck": x.name, "active": x.active, "cards": x.cards.iter().map(|c| json!({"name": c.name, "seed": c.seed, "words": c.words})).collect::<Vec<_>>()})).collect(); text(format!("{} decks.", v.len()), json!({"decks": v}), false) }
            Err(e) => text(crate::keeper::DOWN_LINE, json!({"error": format!("{e:?}")}), true),
        },
        "deck_use" => match crate::cards::use_deck(&s("deck")) { Ok(_) => text(format!("Using the {} deck now.", s("deck")), json!({"deck": s("deck")}), false), Err(e) => text(crate::keeper::DOWN_LINE, json!({"error": format!("{e:?}")}), true) },
        "summon" => match crate::cards::summon(&s("card")) { Ok(e) => text("Summoned.", e.data, false), Err(e) => text(e.clone(), json!({"error": e}), true) },
        "status" => { let l = status_lines(); text(l.join("\n"), json!({"lines": l}), false) }
        "ais" => { let v = crate::beside::list_json(); text(v.as_array().map(|a| if a.is_empty() { "No other AI is on this computer.".to_string() } else { a.iter().map(|x| x["name"].as_str().unwrap_or("").to_string()).collect::<Vec<_>>().join(", ") }).unwrap_or_default(), json!({"ais": v}), false) }
        "handoff" => match crate::beside::handoff(&s("ai"), &s("task"), Duration::from_secs(600)) { Ok(t) => text(t.clone(), json!({"ai": s("ai"), "answer": t}), false), Err(e) => text(e.clone(), json!({"error": e}), true) },
        _ => text(format!("unknown tool {name}"), json!({"error": "unknown tool"}), true),
    }
}

/// One JSON-RPC message in, at most one out (notifications get no answer).
pub fn handle(msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg["method"].as_str().unwrap_or("");
    let result = match method {
        "initialize" => json!({"protocolVersion": msg["params"]["protocolVersion"].as_str().unwrap_or(PROTOCOL), "capabilities": {"tools": {"listChanged": false}},
            "serverInfo": {"name": "openrappter", "version": crate::version::VERSION}, "instructions": instructions()}),
        "ping" => json!({}),
        "tools/list" => json!({"tools": tools()}),
        "tools/call" => {
            let name = msg["params"]["name"].as_str().unwrap_or("");
            if !tools().iter().any(|t| t["name"] == json!(name)) {
                return id.map(|i| json!({"jsonrpc": "2.0", "id": i, "error": {"code": -32602, "message": format!("unknown tool {name}")}}));
            }
            call(name, &msg["params"]["arguments"])
        }
        _ if id.is_none() => return None,
        _ => return id.map(|i| json!({"jsonrpc": "2.0", "id": i, "error": {"code": -32601, "message": format!("no method {method}")}})),
    };
    id.map(|i| json!({"jsonrpc": "2.0", "id": i, "result": result}))
}

pub fn serve() -> i32 {
    let (stdin, mut out) = (std::io::stdin(), std::io::stdout());
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() { continue; }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(m) => handle(&m),
            Err(_) => Some(json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "parse error"}})),
        };
        if let Some(r) = reply { let _ = writeln!(out, "{r}"); let _ = out.flush(); }
    }
    0
}

/// The contract as written for other AIs: the server, its tools and their schemas.
pub fn contract() -> Value {
    json!({"contract": "openrappter-mcp", "version": 1, "command": "openrappter mcp", "transport": "stdio, JSON-RPC 2.0, one message per line",
        "methods": ["initialize", "ping", "tools/list", "tools/call"],
        "server": {"name": "openrappter", "instructions_start": crate::brand::SAYING},
        "tool_result": "content[0].text is the plain-words answer; structuredContent holds the data; isError on failure",
        "tools": tools()})
}
