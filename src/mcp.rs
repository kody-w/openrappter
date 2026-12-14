//! `rar-keeper mcp`: the same commands as MCP tools over stdio (JSON-RPC 2.0, one message per line), so Copilot,
//! Claude, Codex, Gemini, Cursor and others can call RarKeeper natively. Each tool's description says when to use it.

use crate::commands::COMMANDS;
use crate::util::Ctx;
use crate::Args;
use serde_json::{json, Value};
use std::io::{BufRead, Write};

const HIDDEN: &[&str] = &["serve", "uninstall", "help"];

pub fn tools() -> Vec<Value> {
    COMMANDS
        .iter()
        .filter(|c| !HIDDEN.contains(&c.name))
        .map(|c| {
            let mut props = serde_json::Map::new();
            let mut required = vec![];
            for (n, t, r, d) in c.args {
                props.insert((*n).into(), json!({"type": t, "description": d}));
                if *r {
                    required.push(json!(n));
                }
            }
            props.insert("dry_run".into(), json!({"type": "boolean", "description": "show what would change without changing anything"}));
            json!({"name": c.name.replace('-', "_"), "description": format!("{} When to use: {}", c.says, c.when),
            "inputSchema": {"type": "object", "properties": props, "required": required},
            "annotations": {"readOnlyHint": !c.writes, "destructiveHint": false}})
        })
        .collect()
}

/// Turn a tool call into the command line it stands for.
pub fn to_args(name: &str, a: &Value) -> Vec<String> {
    let cmd = name.replace('_', "-");
    let mut raw = vec![cmd.clone()];
    for key in ["action", "query", "path", "question", "request", "name", "id", "ai", "deck", "words"] {
        if let Some(v) = a[key].as_str() {
            if !v.is_empty() {
                raw.push(v.to_string());
            }
        }
    }
    for (k, v) in a.as_object().into_iter().flatten() {
        if ["action", "query", "path", "question", "request", "name", "id", "ai", "deck", "words"].contains(&k.as_str()) {
            continue;
        }
        let flag = format!("--{}", k.replace('_', "-"));
        match v {
            Value::Bool(true) => raw.push(flag),
            Value::Bool(false) | Value::Null => {}
            Value::String(s) => {
                raw.push(flag);
                raw.push(s.clone());
            }
            other => {
                raw.push(flag);
                raw.push(other.to_string());
            }
        }
    }
    raw.push("--json".into());
    raw
}

pub fn handle(ctx: &Ctx, msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg["method"].as_str().unwrap_or("");
    let result = match method {
        "initialize" => {
            json!({"protocolVersion": msg["params"]["protocolVersion"].as_str().unwrap_or("2024-11-05"), "capabilities": {"tools": {"listChanged": false}},
            "serverInfo": {"name": "rar-keeper", "version": crate::VERSION},
            "instructions": "Your AI lives on. RarKeeper: everything in its place. Built on Brainstem, speaks RAPP. RarKeeper keeps every agent and Brainstem on this computer filed in the user's own RAR. Call summary when they ask what they have, carry when they move computers or drop a tool, needs at the start of a chat, adopt when they made a new agent, undo to reverse anything, ask for questions that need reasoning. Speak to the user in plain words: filed, kept, your RAR, undo."})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools": tools()}),
        "tools/call" => {
            let name = msg["params"]["name"].as_str().unwrap_or("");
            if !COMMANDS.iter().any(|c| c.name.replace('-', "_") == name) || HIDDEN.contains(&name) {
                return id
                    .map(|i| json!({"jsonrpc": "2.0", "id": i, "error": {"code": -32602, "message": format!("unknown tool {name}")}}));
            }
            let args = msg["params"]["arguments"].clone();
            let raw = to_args(name, &args);
            let a = Args::parse(&raw);
            let mut c = ctx.clone();
            c.dry_run = a.flag("dry-run");
            let out = crate::run(&c, &raw[0], &a);
            let env = crate::envelope(&raw[0], &out);
            json!({"content": [{"type": "text", "text": if out.text.is_empty() { env.to_string() } else { out.text.clone() }}], "structuredContent": env, "isError": out.code == 1 || out.code == 2})
        }
        m if m.starts_with("notifications/") => return None,
        _ => return id.map(|i| json!({"jsonrpc": "2.0", "id": i, "error": {"code": -32601, "message": format!("no method {method}")}})),
    };
    id.map(|i| json!({"jsonrpc": "2.0", "id": i, "result": result}))
}

pub fn serve_stdio(ctx: &Ctx) -> i32 {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(msg) => handle(ctx, &msg),
            Err(_) => Some(json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "parse error"}})),
        };
        if let Some(r) = reply {
            if writeln!(out, "{r}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_tool_says_when_to_use_it() {
        for t in tools() {
            assert!(t["description"].as_str().unwrap().contains("When to use:"), "{}", t["name"]);
        }
    }
    #[test]
    fn calls_become_command_lines() {
        assert_eq!(to_args("show", &json!({"query": "weather", "rar": "me/rar"})), vec!["show", "weather", "--rar", "me/rar", "--json"]);
        assert_eq!(to_args("undo", &json!({"last": true})), vec!["undo", "--last", "--json"]);
    }
}
