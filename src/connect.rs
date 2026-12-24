//! `openrappter connect [ai|--all]` / `openrappter disconnect [ai|--all]`: register OpenRappter's MCP server with the
//! person's other AIs, and take it away again exactly. This is the only place OpenRappter ever touches another AI's
//! settings, and only when asked. Connecting inserts one entry into each config's top-level server list without
//! rewriting the rest of the file; disconnecting puts back the very bytes that were there before (or, if the person
//! changed the file since, removes only OpenRappter's own entry). A ledger in `~/.openrappter/connect/` keeps the
//! receipts, and `--dry-run` shows the plan without changing anything.
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const SERVER: &str = "openrappter";

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind { Json, Toml }

struct Target { ai: &'static str, label: &'static str, kind: Kind, file: PathBuf, present: bool, entry: Value }

fn targets(home: &Path, bin: &str) -> Vec<Target> {
    let cmd = |extra: Value| { let mut e = json!({"command": bin, "args": ["mcp"]}); if let (Some(o), Some(x)) = (e.as_object_mut(), extra.as_object()) { for (k, v) in x { o.insert(k.clone(), v.clone()); } } e };
    let lib = home.join("Library").join("Application Support");
    vec![
        Target { ai: "copilot", label: "GitHub Copilot CLI", kind: Kind::Json, file: home.join(".copilot").join("mcp-config.json"), present: home.join(".copilot").is_dir(), entry: cmd(json!({"type": "local", "tools": ["*"]})) },
        Target { ai: "claude", label: "Claude Code", kind: Kind::Json, file: home.join(".claude.json"), present: home.join(".claude.json").is_file() || home.join(".claude").is_dir(), entry: cmd(json!({"type": "stdio"})) },
        Target { ai: "claude-desktop", label: "Claude Desktop", kind: Kind::Json, file: lib.join("Claude").join("claude_desktop_config.json"), present: lib.join("Claude").is_dir(), entry: cmd(json!({})) },
        Target { ai: "gemini", label: "Gemini CLI", kind: Kind::Json, file: home.join(".gemini").join("settings.json"), present: home.join(".gemini").is_dir(), entry: cmd(json!({})) },
        Target { ai: "cursor", label: "Cursor", kind: Kind::Json, file: home.join(".cursor").join("mcp.json"), present: home.join(".cursor").is_dir(), entry: cmd(json!({})) },
        Target { ai: "codex", label: "Codex CLI", kind: Kind::Toml, file: home.join(".codex").join("config.toml"), present: home.join(".codex").is_dir(), entry: cmd(json!({})) },
    ]
}

/// Where the opening `{` of a top-level `"<key>": {` ends, in JSON text (strings and nesting respected).
fn top_level_object(text: &str, key: &str) -> Option<usize> {
    let b = text.as_bytes();
    let (mut depth, mut i) = (0i32, 0usize);
    while i < b.len() {
        match b[i] {
            b'"' => {
                let start = i + 1;
                i += 1;
                while i < b.len() && b[i] != b'"' { if b[i] == b'\\' { i += 1; } i += 1; }
                let s = &text[start..i.min(text.len())];
                if depth == 1 && s == key {
                    let mut j = i + 1;
                    while j < b.len() && b[j].is_ascii_whitespace() { j += 1; }
                    if j < b.len() && b[j] == b':' {
                        j += 1;
                        while j < b.len() && b[j].is_ascii_whitespace() { j += 1; }
                        if j < b.len() && b[j] == b'{' { return Some(j + 1); }
                    }
                }
            }
            b'{' | b'[' => depth += 1,
            b'}' | b']' => depth -= 1,
            _ => {}
        }
        i += 1;
    }
    None
}

/// The config text with OpenRappter's entry added; everything else stays byte for byte.
fn with_entry(kind: Kind, old: Option<&str>, entry: &Value) -> Result<String, String> {
    let item = format!("\"{SERVER}\": {}", entry);
    match kind {
        Kind::Toml => {
            let args = entry["args"].as_array().map(|a| a.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            let block = format!("\n# added by openrappter connect (openrappter disconnect takes it away)\n[mcp_servers.{SERVER}]\ncommand = {}\nargs = [{args}]\n", entry["command"]);
            let old = old.unwrap_or("");
            if old.contains(&format!("[mcp_servers.{SERVER}]")) { return Err("already connected".into()); }
            Ok(format!("{old}{}{block}", if old.is_empty() || old.ends_with('\n') { "" } else { "\n" }))
        }
        Kind::Json => {
            let Some(old) = old.filter(|t| !t.trim().is_empty()) else { return Ok(serde_json::to_string_pretty(&json!({"mcpServers": {SERVER: entry}})).unwrap_or_default() + "\n") };
            let v: Value = serde_json::from_str(old).map_err(|_| "its settings file isn't valid JSON, so I left it alone".to_string())?;
            if !v.is_object() { return Err("its settings file isn't a JSON object, so I left it alone".into()); }
            if v["mcpServers"].get(SERVER).is_some() { return Err("already connected".into()); }
            let out = match top_level_object(old, "mcpServers") {
                Some(at) => {
                    let empty = v["mcpServers"].as_object().map(|o| o.is_empty()).unwrap_or(true);
                    format!("{}{item}{}{}", &old[..at], if empty { "" } else { "," }, &old[at..])
                }
                None => {
                    let at = old.find('{').ok_or("no object")? + 1;
                    let empty = v.as_object().map(|o| o.is_empty()).unwrap_or(true);
                    format!("{}\"mcpServers\": {{{item}}}{}{}", &old[..at], if empty { "" } else { "," }, &old[at..])
                }
            };
            let check: Value = serde_json::from_str(&out).map_err(|e| format!("couldn't add the entry cleanly ({e})"))?;
            if check["mcpServers"][SERVER] != *entry { return Err("couldn't add the entry cleanly".into()); }
            Ok(out)
        }
    }
}

fn ledger_dir(home: &Path) -> PathBuf { home.join(".openrappter").join("connect") }
fn ledger(home: &Path) -> Value { fs::read_to_string(ledger_dir(home).join("ledger.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({"connected": {}})) }
fn save_ledger(home: &Path, v: &Value) -> std::io::Result<()> {
    fs::create_dir_all(ledger_dir(home))?;
    fs::write(ledger_dir(home).join("ledger.json"), serde_json::to_vec_pretty(v).unwrap_or_default())
}

fn wanted<'a>(all: &'a [Target], which: &str) -> Vec<&'a Target> {
    all.iter().filter(|t| if which == "--all" { t.present } else { t.ai == which }).collect()
}

/// Connect. Returns one plain line per AI.
pub fn connect(home: &Path, bin: &str, which: &str, dry: bool) -> Vec<String> {
    let all = targets(home, bin);
    let mut book = ledger(home);
    let mut said = vec![];
    for t in wanted(&all, which) {
        if book["connected"].get(t.ai).is_some() { said.push(format!("{}: already connected.", t.label)); continue; }
        let old = fs::read_to_string(&t.file).ok();
        let new = match with_entry(t.kind, old.as_deref(), &t.entry) { Ok(n) => n, Err(e) => { said.push(format!("{}: {e}.", t.label)); continue; } };
        if dry { said.push(format!("{}: would add OpenRappter to {}", t.label, t.file.display())); continue; }
        let keep = ledger_dir(home).join(format!("{}.before", t.ai));
        let made_dir = t.file.parent().filter(|p| !p.exists()).map(|p| p.to_path_buf());
        let ok = fs::create_dir_all(ledger_dir(home)).is_ok()
            && old.as_ref().map(|o| fs::write(&keep, o).is_ok()).unwrap_or(true)
            && t.file.parent().map(|p| fs::create_dir_all(p).is_ok()).unwrap_or(true)
            && fs::write(&t.file, &new).is_ok();
        if !ok { said.push(format!("{}: couldn't write its settings; nothing changed.", t.label)); continue; }
        book["connected"][t.ai] = json!({"file": t.file, "existed": old.is_some(), "before": keep, "written": new, "made_dir": made_dir});
        said.push(format!("{}: connected. (undo: openrappter disconnect {})", t.label, t.ai));
    }
    if !dry { let _ = save_ledger(home, &book); }
    if said.is_empty() { said.push(if which == "--all" { "No other AI on this computer to connect to.".into() } else { format!("I don't know an AI called {which}.") }); }
    said
}

/// Disconnect: exactly what connect did, undone.
pub fn disconnect(home: &Path, which: &str, dry: bool) -> Vec<String> {
    let mut book = ledger(home);
    let names: Vec<String> = book["connected"].as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    let mut said = vec![];
    for ai in names.into_iter().filter(|a| which == "--all" || a == which) {
        let rec = book["connected"][&ai].clone();
        let file = PathBuf::from(rec["file"].as_str().unwrap_or_default());
        if dry { said.push(format!("{ai}: would take OpenRappter out of {}", file.display())); continue; }
        let now = fs::read_to_string(&file).ok();
        let untouched = now.as_deref() == rec["written"].as_str();
        let ok = if untouched {
            if rec["existed"] == json!(true) { fs::read(rec["before"].as_str().unwrap_or_default()).and_then(|b| fs::write(&file, b)).is_ok() }
            else {
                let gone = fs::remove_file(&file).is_ok();
                if let Some(d) = rec["made_dir"].as_str() { let _ = fs::remove_dir(d); }
                gone
            }
        } else if let Some(text) = now {
            // Changed since: take out only OpenRappter's own entry.
            if file.extension().map(|e| e == "toml").unwrap_or(false) {
                let start = text.find("\n# added by openrappter connect");
                let out = match start {
                    Some(s) => {
                        let head = text[s..].find(&format!("[mcp_servers.{SERVER}]")).map(|h| s + h + 1).unwrap_or(s + 1);
                        let end = text[head..].find("\n[").map(|e| head + e + 1).unwrap_or(text.len());
                        format!("{}{}", &text[..s], &text[end..])
                    }
                    None => text.clone(),
                };
                fs::write(&file, out).is_ok()
            } else {
                match serde_json::from_str::<Value>(&text) {
                    Ok(mut v) => { if let Some(m) = v["mcpServers"].as_object_mut() { m.remove(SERVER); } fs::write(&file, serde_json::to_string_pretty(&v).unwrap_or_default() + "\n").is_ok() }
                    Err(_) => false,
                }
            }
        } else { true };
        if ok {
            let _ = fs::remove_file(rec["before"].as_str().unwrap_or_default());
            if let Some(m) = book["connected"].as_object_mut() { m.remove(&ai); }
            said.push(format!("{ai}: disconnected; its settings are as they were."));
        } else { said.push(format!("{ai}: couldn't change its settings back; your receipt is in {}.", ledger_dir(home).display())); }
    }
    if !dry { let _ = save_ledger(home, &book); }
    if said.is_empty() { said.push("Nothing to disconnect.".into()); }
    said
}

/// `openrappter connect|disconnect [ai|--all] [--dry-run]`.
pub fn cli(args: &[String]) -> i32 {
    let home = crate::needs::home();
    let dry = args.iter().any(|a| a == "--dry-run");
    let verb = args.iter().find(|a| *a == "connect" || *a == "disconnect").cloned().unwrap_or_default();
    let which = args.iter().skip_while(|a| **a != verb).skip(1).find(|a| *a != "--dry-run").cloned().unwrap_or_else(|| "--all".into());
    let bin = std::env::var("OPENRAPPTER_BIN").ok().or_else(|| std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned())).unwrap_or_else(|| "openrappter".into());
    let lines = if verb == "connect" { connect(&home, &bin, &which, dry) } else { disconnect(&home, &which, dry) };
    for l in lines { println!("{l}"); }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_entry_goes_into_the_top_level_list_only() {
        let old = "{\n  \"projects\": {\"a\": {\"mcpServers\": {}}},\n  \"mcpServers\": {\"x\": {\"command\": \"x\"}}\n}\n";
        let new = with_entry(Kind::Json, Some(old), &json!({"command": "o", "args": ["mcp"]})).unwrap();
        let v: Value = serde_json::from_str(&new).unwrap();
        assert_eq!(v["mcpServers"]["openrappter"]["command"], "o");
        assert!(v["projects"]["a"]["mcpServers"].as_object().unwrap().is_empty());
        assert!(new.contains("\"x\": {\"command\": \"x\"}"));
        let none = with_entry(Kind::Json, Some("{\"a\": 1}"), &json!({"command": "o"})).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&none).unwrap()["a"], 1);
        assert!(with_entry(Kind::Json, Some("not json"), &json!({})).is_err());
    }
}
