//! `connect` / `disconnect`: add RarKeeper to the AIs a person already uses (as an MCP server plus a short skill
//! note), merged into each AI's own config without touching anything else, and taken out again byte for byte.

use crate::util::{self, Ctx};
use crate::{Args, Out};
use serde_json::{json, Value};
use std::path::PathBuf;

pub const SKILL: &str = include_str!("../SKILL.md");

/// How one MCP client is wired: where its MCP config lives, the JSON key that holds servers, the server entry's shape,
/// where a skill note goes (if it reads one), and the folder that says it's installed.
struct Target {
    id: &'static str,
    name: &'static str,
    config: PathBuf,
    kind: Kind,
    skill: Option<PathBuf>,
    present: PathBuf,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    McpServers,
    VsCodeServers,
    CopilotCli,
    CodexToml,
    Brainstem,
}

fn targets(ctx: &Ctx) -> Vec<Target> {
    let h = &ctx.home;
    let app = |name: &str| {
        if cfg!(target_os = "macos") {
            h.join("Library/Application Support").join(name)
        } else if cfg!(windows) {
            h.join("AppData/Roaming").join(name)
        } else {
            h.join(".config").join(name)
        }
    };
    let mut v = vec![
        Target {
            id: "copilot",
            name: "Copilot CLI",
            config: h.join(".copilot/mcp-config.json"),
            kind: Kind::CopilotCli,
            skill: Some(h.join(".copilot/skills/rar-keeper/SKILL.md")),
            present: h.join(".copilot"),
        },
        Target {
            id: "vscode",
            name: "VS Code Copilot",
            config: app("Code/User/mcp.json"),
            kind: Kind::VsCodeServers,
            skill: None,
            present: app("Code/User"),
        },
        Target {
            id: "claude-code",
            name: "Claude Code",
            config: h.join(".claude.json"),
            kind: Kind::McpServers,
            skill: Some(h.join(".claude/skills/rar-keeper/SKILL.md")),
            present: h.join(".claude"),
        },
        Target {
            id: "claude-desktop",
            name: "Claude Desktop",
            config: app("Claude/claude_desktop_config.json"),
            kind: Kind::McpServers,
            skill: None,
            present: app("Claude"),
        },
        Target {
            id: "codex",
            name: "Codex CLI",
            config: h.join(".codex/config.toml"),
            kind: Kind::CodexToml,
            skill: None,
            present: h.join(".codex"),
        },
        Target {
            id: "gemini",
            name: "Gemini CLI",
            config: h.join(".gemini/settings.json"),
            kind: Kind::McpServers,
            skill: None,
            present: h.join(".gemini"),
        },
        Target {
            id: "cursor",
            name: "Cursor",
            config: h.join(".cursor/mcp.json"),
            kind: Kind::McpServers,
            skill: None,
            present: h.join(".cursor"),
        },
        Target {
            id: "windsurf",
            name: "Windsurf",
            config: h.join(".codeium/windsurf/mcp_config.json"),
            kind: Kind::McpServers,
            skill: None,
            present: h.join(".codeium/windsurf"),
        },
        Target {
            id: "brainstem",
            name: "your Brainstem",
            config: crate::brainstem::agents_dir(ctx).join("rar_keeper_agent.py"),
            kind: Kind::Brainstem,
            skill: None,
            present: crate::brainstem::agents_dir(ctx),
        },
    ];
    let known: Vec<PathBuf> = v.iter().map(|t| t.config.clone()).collect();
    v.extend(discover(ctx).into_iter().filter(|p| !known.contains(p)).map(|p| {
        let id = Box::leak(format!("mcp:{}", ctx.show(&p)).into_boxed_str()) as &'static str;
        Target { id, name: id, present: p.clone(), config: p, kind: Kind::McpServers, skill: None }
    }));
    v
}

/// Any other MCP client on this computer, found by what its config looks like rather than by its name: a JSON file
/// called mcp.json, mcp_config.json or mcp-config.json (up to three folders deep in the home folder's hidden folders
/// and app-settings folders) that holds an `mcpServers` object. Config `mcp_clients` adds more paths.
fn discover(ctx: &Ctx) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = std::fs::read_dir(&ctx.home)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(false))
        .collect();
    for d in ["Library/Application Support", ".config", "AppData/Roaming"] {
        roots.push(ctx.home.join(d));
    }
    let skip = [".git", ".cache", ".cargo", ".rustup", ".npm", ".Trash", "node_modules", ".rar-keeper", ".local"];
    let mut found = vec![];
    let mut stack: Vec<(PathBuf, u8)> = roots.into_iter().filter(|r| r.is_dir()).map(|r| (r, 0)).collect();
    while let Some((d, depth)) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            let n = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if depth < 3 && !skip.contains(&n.as_str()) {
                    stack.push((p, depth + 1));
                }
                continue;
            }
            if !matches!(n.as_str(), "mcp.json" | "mcp_config.json" | "mcp-config.json") {
                continue;
            }
            if std::fs::metadata(&p).map(|m| m.len() > 1_000_000).unwrap_or(true) {
                continue;
            }
            if util::read_json(&p).map(|v| v["mcpServers"].is_object()).unwrap_or(false) {
                found.push(p);
            }
        }
    }
    for c in ctx.config()["mcp_clients"].as_array().into_iter().flatten().filter_map(|c| c.as_str()) {
        found.push(util::untilde(&ctx.home, c));
    }
    found.sort();
    found.dedup();
    found
}

fn server(kind: Kind) -> Value {
    let exe = crate::serve::exe().to_string_lossy().to_string();
    match kind {
        Kind::CopilotCli => json!({"type": "local", "command": exe, "args": ["mcp"], "tools": ["*"]}),
        Kind::VsCodeServers => json!({"type": "stdio", "command": exe, "args": ["mcp"]}),
        _ => json!({"command": exe, "args": ["mcp"]}),
    }
}

/// The new file content with RarKeeper merged in, or None when it's already there. Errors leave the file alone.
fn merged(kind: Kind, before: Option<&[u8]>) -> Result<Option<Vec<u8>>, String> {
    match kind {
        Kind::Brainstem => {
            let w = crate::brainstem::WRAPPER.as_bytes();
            Ok(if before == Some(w) { None } else { Some(w.to_vec()) })
        }
        Kind::CodexToml => {
            let text = before.map(|b| String::from_utf8_lossy(b).to_string()).unwrap_or_default();
            if text.contains("[mcp_servers.rar-keeper]") {
                return Ok(None);
            }
            let exe = crate::serve::exe().to_string_lossy().replace('\\', "\\\\");
            let sep = if text.is_empty() || text.ends_with('\n') { "" } else { "\n" };
            Ok(Some(format!("{text}{sep}\n[mcp_servers.rar-keeper]\ncommand = \"{exe}\"\nargs = [\"mcp\"]\n").into_bytes()))
        }
        _ => {
            let mut v: Value = match before {
                None => json!({}),
                Some(b) if b.iter().all(|c| c.is_ascii_whitespace()) => json!({}),
                Some(b) => serde_json::from_slice(b)
                    .map_err(|_| "its settings file has comments or isn't plain JSON, so I left it alone".to_string())?,
            };
            if !v.is_object() {
                return Err("its settings file isn't a JSON object, so I left it alone".into());
            }
            let key = if kind == Kind::VsCodeServers { "servers" } else { "mcpServers" };
            let entry = server(kind);
            if v[key]["rar-keeper"] == entry {
                return Ok(None);
            }
            if !v[key].is_object() {
                v[key] = json!({});
            }
            v[key]["rar-keeper"] = entry;
            Ok(Some((serde_json::to_string_pretty(&v).map_err(|e| e.to_string())? + "\n").into_bytes()))
        }
    }
}

fn saved(ctx: &Ctx, id: &str) -> PathBuf {
    ctx.p("connect").join(id)
}

pub fn cmd_connect(ctx: &Ctx, args: &Args, on: bool) -> Out {
    let want: Option<String> = args.opt("ai").map(String::from).or_else(|| args.cmd.get(1).cloned());
    let all = args.flag("all") || want.is_none();
    let mut plan = vec![];
    let mut lines = vec![];
    for t in targets(ctx) {
        if !all && want.as_deref() != Some(t.id) {
            continue;
        }
        if on && !t.present.exists() {
            plan.push(json!({"ai": t.id, "name": t.name, "change": "none", "why": "not installed here"}));
            continue;
        }
        let r = if on { connect_one(ctx, &t) } else { disconnect_one(ctx, &t) };
        match r {
            Ok(step) => {
                if step["change"] != "none" {
                    lines.push(t.name.to_string());
                }
                plan.push(step);
            }
            Err(e) => plan.push(json!({"ai": t.id, "name": t.name, "change": "none", "why": e})),
        }
    }
    let verb = if on { "connected" } else { "disconnected" };
    let text = if ctx.dry_run {
        let steps: Vec<String> = plan
            .iter()
            .filter(|p| p["change"] != "none")
            .map(|p| {
                format!("{}: {} {}", p["name"].as_str().unwrap_or(""), p["change"].as_str().unwrap_or(""), p["file"].as_str().unwrap_or(""))
            })
            .collect();
        if steps.is_empty() {
            format!("Nothing would change; every AI found is already {verb}.")
        } else {
            format!("Would change:\n  {}", steps.join("\n  "))
        }
    } else if lines.is_empty() {
        format!("All set. Nothing to change; every AI found is already {verb}.")
    } else if on {
        format!("Connected {}, so you can just ask them. (undo: rar-keeper disconnect)", lines.join(", "))
    } else {
        format!("Took RarKeeper out of {}, exactly as they were.", lines.join(", "))
    };
    if on && !ctx.dry_run && !lines.is_empty() {
        crate::orphans::record(
            ctx,
            "connect",
            &text,
            json!({"ais": plan.iter().filter(|p| p["change"] != "none").map(|p| p["ai"].clone()).collect::<Vec<_>>()}),
        );
    }
    Out::ok(text, json!({"dry_run": ctx.dry_run, "plan": plan}))
}

fn connect_one(ctx: &Ctx, t: &Target) -> Result<Value, String> {
    let before = std::fs::read(&t.config).ok();
    let new = merged(t.kind, before.as_deref())?;
    let mut changes = vec![];
    if let Some(bytes) = &new {
        changes.push(json!({"file": ctx.show(&t.config), "change": if before.is_some() { if t.kind == Kind::Brainstem { "replace RarKeeper's agent file" } else { "add the rar-keeper MCP server" } } else { "create it with the rar-keeper MCP server" }}));
        if !ctx.dry_run {
            let s = saved(ctx, t.id);
            if !s.join("written.sha256").exists() {
                match &before {
                    Some(b) => ctx.write_bytes(&s.join("original"), b)?,
                    None => ctx.write_bytes(&s.join("absent"), b"")?,
                }
            }
            util::write_atomic(&t.config, bytes)?;
            ctx.write_bytes(&s.join("written.sha256"), util::sha256(bytes).as_bytes())?;
        }
    }
    if let Some(sk) = &t.skill {
        if std::fs::read_to_string(sk).ok().as_deref() != Some(SKILL) {
            changes.push(json!({"file": ctx.show(sk), "change": "add the RarKeeper skill note"}));
            if !ctx.dry_run {
                if !sk.exists() {
                    ctx.write_bytes(&saved(ctx, t.id).join("skill.created"), b"")?;
                }
                util::write_atomic(sk, SKILL.as_bytes())?;
            }
        }
    }
    if changes.is_empty() {
        return Ok(json!({"ai": t.id, "name": t.name, "change": "none", "why": "already connected"}));
    }
    Ok(
        json!({"ai": t.id, "name": t.name, "change": changes.iter().map(|c| c["change"].as_str().unwrap_or("")).collect::<Vec<_>>().join("; "), "file": ctx.show(&t.config), "changes": changes}),
    )
}

fn disconnect_one(ctx: &Ctx, t: &Target) -> Result<Value, String> {
    let s = saved(ctx, t.id);
    if !s.exists() {
        return Ok(json!({"ai": t.id, "name": t.name, "change": "none", "why": "RarKeeper never connected it"}));
    }
    let mut changes = vec![];
    let now = std::fs::read(&t.config).ok();
    let wrote = std::fs::read_to_string(s.join("written.sha256")).unwrap_or_default();
    let untouched = now.as_ref().map(|b| util::sha256(b) == wrote.trim()).unwrap_or(false);
    if untouched {
        if s.join("absent").exists() {
            if !ctx.dry_run {
                std::fs::remove_file(&t.config).map_err(|e| e.to_string())?;
            }
            changes.push("removed the file RarKeeper created");
        } else if let Ok(orig) = std::fs::read(s.join("original")) {
            if !ctx.dry_run {
                util::write_atomic(&t.config, &orig)?;
            }
            changes.push("put the settings file back exactly as it was");
        }
    } else if let Some(b) = now {
        // Someone changed the file since: take out only RarKeeper's own entry and leave the rest as it is now.
        let out = match t.kind {
            Kind::CodexToml => {
                let text = String::from_utf8_lossy(&b).to_string();
                text.split("\n[mcp_servers.rar-keeper]").next().map(|s| s.to_string() + "\n").unwrap_or(text).into_bytes()
            }
            Kind::Brainstem => vec![],
            _ => {
                let mut v: Value =
                    serde_json::from_slice(&b).map_err(|_| "its settings file changed and isn't plain JSON now".to_string())?;
                for key in ["mcpServers", "servers"] {
                    if let Some(o) = v[key].as_object_mut() {
                        o.remove("rar-keeper");
                    }
                }
                (serde_json::to_string_pretty(&v).unwrap_or_default() + "\n").into_bytes()
            }
        };
        if !ctx.dry_run {
            if t.kind == Kind::Brainstem {
                let _ = std::fs::remove_file(&t.config);
            } else {
                util::write_atomic(&t.config, &out)?;
            }
        }
        changes.push("took out RarKeeper's entry (the file had other changes since, so those were kept)");
    }
    if let Some(sk) = &t.skill {
        if s.join("skill.created").exists() && std::fs::read_to_string(sk).ok().as_deref() == Some(SKILL) {
            if !ctx.dry_run {
                let _ = std::fs::remove_file(sk);
                if let Some(p) = sk.parent() {
                    let _ = std::fs::remove_dir(p);
                }
            }
            changes.push("removed the RarKeeper skill note");
        }
    }
    if !ctx.dry_run {
        let _ = std::fs::remove_dir_all(&s);
    }
    Ok(
        json!({"ai": t.id, "name": t.name, "change": if changes.is_empty() { "none".to_string() } else { changes.join("; ") }, "file": ctx.show(&t.config)}),
    )
}

/// `undo` of a connect: disconnect those AIs.
pub fn undo_entry(ctx: &Ctx, e: &Value) -> Out {
    let mut lines = vec![];
    for t in targets(ctx) {
        if e["ais"].as_array().map(|a| a.iter().any(|x| x.as_str() == Some(t.id))).unwrap_or(false) {
            if let Err(err) = disconnect_one(ctx, &t) {
                return Out::err(1, err);
            }
            lines.push(t.name);
        }
    }
    Out::ok(format!("Took RarKeeper out of {}.", lines.join(", ")), json!({"disconnected": lines}))
}

pub fn connected(ctx: &Ctx) -> Vec<String> {
    targets(ctx)
        .into_iter()
        .filter(|t| {
            saved(ctx, t.id).exists()
                || (t.kind != Kind::Brainstem && std::fs::read_to_string(&t.config).map(|s| s.contains("rar-keeper")).unwrap_or(false))
        })
        .map(|t| t.name.to_string())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merge_keeps_other_servers_and_is_idempotent() {
        let before = br#"{"mcpServers":{"other":{"command":"x"}},"theme":"dark"}"#;
        let after = merged(Kind::McpServers, Some(before)).unwrap().unwrap();
        let v: Value = serde_json::from_slice(&after).unwrap();
        assert_eq!(v["mcpServers"]["other"]["command"], "x");
        assert_eq!(v["theme"], "dark");
        assert!(v["mcpServers"]["rar-keeper"]["args"][0] == "mcp");
        assert!(merged(Kind::McpServers, Some(&after)).unwrap().is_none());
    }
    #[test]
    fn json_with_comments_is_left_alone() {
        assert!(merged(Kind::VsCodeServers, Some(b"// comment\n{}")).is_err());
    }
    #[test]
    fn codex_toml_gets_one_block() {
        let a = merged(Kind::CodexToml, Some(b"model = \"x\"\n")).unwrap().unwrap();
        let t = String::from_utf8(a.clone()).unwrap();
        assert!(t.starts_with("model = \"x\"\n") && t.contains("[mcp_servers.rar-keeper]"));
        assert!(merged(Kind::CodexToml, Some(&a)).unwrap().is_none());
    }
}
