//! The always-on keeper (`serve`), its login service, and the daily sweep (`morning`, `digest`).
//!
//! `serve` never binds a port. Every pass it checks the Brainstem is answering (and restarts it if not), files any
//! new agents in the watched folders, and once a day runs the full sweep and a backup. People hear from it only when
//! something needs them.

use crate::util::{self, Ctx};
use crate::{brainstem, orphans, rars, Args, Out};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

pub const LABEL: &str = "com.rar-keeper.serve";

fn tick_secs() -> u64 {
    std::env::var("RAR_KEEPER_TICK").ok().and_then(|v| v.parse().ok()).unwrap_or(30)
}

/// Folders the keeper watches between daily sweeps: the Brainstem's agents and the usual places people make agents.
pub fn watch_roots(ctx: &Ctx) -> Vec<PathBuf> {
    if let Some(a) = ctx.config()["watch_roots"].as_array() {
        return a.iter().filter_map(|s| s.as_str()).map(|s| util::untilde(&ctx.home, s)).collect();
    }
    let mut v = vec![brainstem::agents_dir(ctx)];
    for d in ["src", "Documents", "Desktop", "Projects"] {
        let p = ctx.home.join(d);
        if p.is_dir() {
            v.push(p);
        }
    }
    v.retain(|p| p.is_dir());
    v.dedup();
    v
}

/// One pass of the keeper. Returns what people should hear (usually nothing).
pub fn pass(ctx: &Ctx, full: bool) -> Vec<String> {
    let mut said = vec![];
    if let Some(s) = brainstem::supervise(ctx) {
        said.push(s);
    }
    if let Some(h) = brainstem::health(ctx) {
        if h["copilot"].as_str() == Some("pending") {
            said.push(sign_in_card(ctx));
        }
    }
    let roots = if full { vec![ctx.home.clone()] } else { watch_roots(ctx) };
    let roots_arg = roots.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>().join(",");
    if ctx.config()["auto_file"] != false && rars::home(ctx).is_some() {
        let a = crate::Args::parse(&["adopt".into(), "--roots".into(), roots_arg]);
        let o = orphans::cmd_adopt(ctx, &a);
        if o.code == 0 && o.data["filed"].as_array().map(|f| !f.is_empty()).unwrap_or(false) {
            said.push(o.text);
        }
    }
    said
}

fn sign_in_card(ctx: &Ctx) -> String {
    let line = "Your Brainstem needs you to sign in again. It's one click: [Sign in]".to_string();
    crate::face::ask(
        ctx,
        "signin",
        "Your Brainstem needs you to sign in again. It's one click.",
        &[("Sign in", Some(format!("open:{}", brainstem::url(ctx)))), ("Later", None)],
    );
    line
}

pub fn cmd_serve(ctx: &Ctx, args: &Args) -> Out {
    std::env::set_var("RAR_KEEPER_BY", "keeper");
    let lock = ctx.p("serve.pid");
    if let Some(pid) = std::fs::read_to_string(&lock).ok().and_then(|s| s.trim().parse::<u32>().ok()) {
        if pid != std::process::id() && alive(pid) && !args.flag("once") {
            return Out::ok("RarKeeper is already keeping watch.", json!({"running": pid}));
        }
    }
    if !ctx.dry_run {
        let _ = ctx.write_bytes(&lock, std::process::id().to_string().as_bytes());
    }
    if args.flag("once") {
        let said = pass(ctx, args.flag("full"));
        return Out::ok(if said.is_empty() { "All set.".to_string() } else { said.join("\n") }, json!({"said": said}));
    }
    let mut last_morning = util::read_json(&ctx.p("morning.json")).and_then(|v| v["at_secs"].as_u64()).unwrap_or(0);
    let mut last_tidy = 0u64;
    loop {
        let now = util::now_secs();
        if now.saturating_sub(last_morning) >= 86_400 {
            let _ = cmd_morning(ctx, args);
            last_morning = now;
        } else {
            for line in pass(ctx, false) {
                eprintln!("{} {line}", util::iso(util::now_secs()));
            }
        }
        if now.saturating_sub(last_tidy) >= 3600 {
            for line in brainstem::tidy_agents(ctx) {
                eprintln!("{line}");
            }
            last_tidy = now;
        }
        std::thread::sleep(Duration::from_secs(tick_secs()));
    }
}

fn alive(pid: u32) -> bool {
    if cfg!(windows) {
        return true;
    }
    util::run(Command::new("kill").args(["-0", &pid.to_string()]), Duration::from_secs(5)).ok
}

/// The daily sweep: keep RarKeeper current, look for RARs, a full scan that files anything new, a backup, the note.
pub fn cmd_morning(ctx: &Ctx, args: &Args) -> Out {
    let mut steps = vec![];
    let up = crate::setup::cmd_update_self(ctx, &Args::parse(&["update-self".into(), "--check".into()]));
    steps.push(json!({"step": "update-self", "said": up.text}));
    if !ctx.offline {
        match rars::discover(ctx) {
            Ok((_, new, _)) => steps.push(json!({"step": "discover", "new": new})),
            Err(e) => steps.push(json!({"step": "discover", "error": e})),
        }
    }
    let said = pass(ctx, true);
    steps.push(json!({"step": "sweep", "said": said}));
    if ctx.config()["brainstem"]["backup"] != false && brainstem::present(ctx) {
        let b = brainstem::backup(ctx);
        steps.push(json!({"step": "backup", "said": b.text}));
    }
    let d = cmd_digest(ctx, args);
    steps.push(json!({"step": "digest", "said": d.text}));
    if !ctx.dry_run {
        let _ = ctx
            .write_json(&ctx.p("morning.json"), &json!({"at_secs": util::now_secs(), "at": util::iso(util::now_secs()), "steps": steps}));
    }
    Out::ok(d.text, json!({"steps": steps}))
}

/// The short daily note: what changed in the RARs you follow, what was filed, and only the real choices.
pub fn cmd_digest(ctx: &Ctx, _args: &Args) -> Out {
    let mut st = util::read_json(&ctx.p("digest.json")).unwrap_or_else(|| json!({"agents": {}, "decisions": [], "log_seen": 0}));
    let mut changes = vec![];
    let mut decisions = vec![];
    for (rid, rar) in rars::load(ctx) {
        let w = rars::watch(&rar).to_string();
        if w == "mute" {
            continue;
        }
        if w == "undecided" {
            decisions.push(format!("Follow {rid}?"));
        }
        let Ok(reg) = rars::registry(ctx, &rar) else { continue };
        let now: serde_json::Map<String, Value> = reg["agents"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|a| a["name"].as_str().map(|n| (n.to_string(), a["_sha256"].clone())))
            .collect();
        if w == "follow" {
            if let Some(old) = st["agents"][&rid].as_object() {
                let new = now.keys().filter(|n| !old.contains_key(*n)).count();
                let changed = now.iter().filter(|(n, s)| old.get(*n).map(|o| o != *s).unwrap_or(false)).count();
                let removed = old.keys().filter(|n| !now.contains_key(*n)).count();
                if new + changed + removed > 0 {
                    changes.push(json!({"rar": rid, "new": new, "changed": changed, "removed": removed}));
                }
            }
            st["agents"][&rid] = Value::Object(now);
        }
    }
    let seen_before: Vec<String> = st["decisions"].as_array().into_iter().flatten().filter_map(|d| d.as_str().map(String::from)).collect();
    let fresh: Vec<String> = decisions.iter().filter(|d| !seen_before.contains(d)).cloned().collect();
    st["decisions"] = json!(decisions);
    let log = orphans::log_entries(ctx);
    let since = st["log_seen"].as_u64().unwrap_or(0) as usize;
    let filed: usize = log
        .iter()
        .skip(since)
        .filter(|e| e["action"] == "file" && e["undone"] != true)
        .map(|e| e["files"].as_array().map(|f| f.len()).unwrap_or(0))
        .sum();
    st["log_seen"] = json!(log.len());
    if !ctx.dry_run {
        let _ = ctx.write_json(&ctx.p("digest.json"), &st);
    }
    let mut parts = vec![];
    if filed > 0 {
        parts.push(format!("Filed {filed} new agents in your RAR."));
    }
    for c in &changes {
        parts.push(format!(
            "{} has {} new, {} changed, {} removed.",
            c["rar"].as_str().unwrap_or(""),
            c["new"],
            c["changed"],
            c["removed"]
        ));
    }
    if parts.is_empty() && fresh.is_empty() {
        return Out::ok("All set. Nothing new today.", json!({"changes": [], "filed": 0, "decisions": [], "posted": null}));
    }
    let posted = fresh.first().and_then(|q| {
        let rid = q.trim_start_matches("Follow ").trim_end_matches('?');
        crate::face::ask(
            ctx,
            &format!("follow-{}", crate::orphans::slug(rid)),
            q,
            &[("Follow", Some(format!("run:follow --rar {rid}"))), ("Not now", Some(format!("run:mute --rar {rid}")))],
        )
    });
    let text = [parts.join(" "), fresh.join(" ")].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" ");
    Out::ok(text, json!({"changes": changes, "filed": filed, "decisions": fresh, "posted": posted}))
}

// ---- the login service ----

pub fn exe() -> PathBuf {
    std::env::current_exe().unwrap_or_else(|_| PathBuf::from("rar-keeper"))
}

fn plist_path(ctx: &Ctx) -> PathBuf {
    ctx.home.join("Library/LaunchAgents").join(format!("{LABEL}.plist"))
}
fn unit_path(ctx: &Ctx) -> PathBuf {
    ctx.home.join(".config/systemd/user/rar-keeper.service")
}

pub fn service_file(ctx: &Ctx) -> (PathBuf, String) {
    let exe = exe();
    let x = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let logs = ctx.p("logs");
    if cfg!(target_os = "macos") {
        (plist_path(ctx), format!(concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
            "<plist version=\"1.0\">\n<dict>\n\t<key>Label</key>\n\t<string>{label}</string>\n",
            "\t<key>ProgramArguments</key>\n\t<array>\n\t\t<string>{exe}</string>\n\t\t<string>serve</string>\n\t</array>\n",
            "\t<key>RunAtLoad</key>\n\t<true/>\n\t<key>KeepAlive</key>\n\t<true/>\n\t<key>ThrottleInterval</key>\n\t<integer>30</integer>\n",
            "\t<key>EnvironmentVariables</key>\n\t<dict>\n\t\t<key>PATH</key>\n\t\t<string>{home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>\n\t</dict>\n",
            "\t<key>StandardOutPath</key>\n\t<string>{log}</string>\n\t<key>StandardErrorPath</key>\n\t<string>{log}</string>\n</dict>\n</plist>\n"),
            label = LABEL, exe = x(&exe.to_string_lossy()), home = x(&ctx.home.to_string_lossy()), log = x(&logs.join("serve.log").to_string_lossy())))
    } else {
        (unit_path(ctx), format!("[Unit]\nDescription=RarKeeper: keeps every agent and Brainstem filed\n\n[Service]\nExecStart={} serve\nRestart=always\nRestartSec=30\n\n[Install]\nWantedBy=default.target\n", exe.display()))
    }
}

pub fn install_service(ctx: &Ctx) -> Out {
    let (path, body) = service_file(ctx);
    if ctx.dry_run {
        return Out::ok(format!("Would start the keeper at login ({}).", ctx.show(&path)), json!({"would_write": ctx.show(&path)}));
    }
    if cfg!(windows) {
        let r = util::run(
            Command::new("schtasks").args([
                "/Create",
                "/F",
                "/SC",
                "ONLOGON",
                "/TN",
                "RarKeeper",
                "/TR",
                &format!("\"{}\" serve", exe().display()),
            ]),
            Duration::from_secs(30),
        );
        return if r.ok {
            Out::ok("The keeper starts at sign-in.", json!({"service": "schtasks"}))
        } else {
            Out::err(1, r.err.trim().to_string())
        };
    }
    if std::fs::read_to_string(&path).ok().as_deref() != Some(body.as_str()) {
        if let Err(e) = ctx.write_bytes(&path, body.as_bytes()) {
            return Out::err(1, e);
        }
    }
    start_service(ctx)
}

fn start_service(ctx: &Ctx) -> Out {
    let r = if cfg!(target_os = "macos") {
        let dom = format!("gui/{}", util::run(Command::new("id").arg("-u"), Duration::from_secs(5)).out.trim());
        let loaded = util::run(Command::new("launchctl").args(["print", &format!("{dom}/{LABEL}")]), Duration::from_secs(10)).ok;
        if loaded {
            util::run(Command::new("launchctl").args(["kickstart", &format!("{dom}/{LABEL}")]), Duration::from_secs(10))
        } else {
            util::run(Command::new("launchctl").args(["bootstrap", &dom, &plist_path(ctx).to_string_lossy()]), Duration::from_secs(10))
        }
    } else {
        let _ = util::run(Command::new("systemctl").args(["--user", "daemon-reload"]), Duration::from_secs(20));
        util::run(Command::new("systemctl").args(["--user", "enable", "--now", "rar-keeper.service"]), Duration::from_secs(20))
    };
    if r.ok {
        Out::ok("The keeper is running and starts at login.", json!({"service": "running"}))
    } else {
        Out::err(1, format!("Couldn't start the keeper: {}", r.err.trim()))
    }
}

pub fn service_status(ctx: &Ctx) -> Value {
    let installed = if cfg!(target_os = "macos") { plist_path(ctx).exists() } else { unit_path(ctx).exists() };
    let running = std::fs::read_to_string(ctx.p("serve.pid")).ok().and_then(|s| s.trim().parse::<u32>().ok()).map(alive).unwrap_or(false);
    json!({"installed": installed, "running": running, "label": LABEL})
}

pub fn cmd_service(ctx: &Ctx, args: &Args) -> Out {
    match args.cmd.get(1).map(String::as_str).or(args.opt("action")).unwrap_or("status") {
        "status" => {
            let s = service_status(ctx);
            Out::ok(
                if s["running"] == true {
                    "The keeper is running."
                } else if s["installed"] == true {
                    "The keeper is set to start at login but isn't running right now."
                } else {
                    "The keeper isn't set up yet. rar-keeper init sets it up."
                },
                s,
            )
        }
        "start" | "install" => install_service(ctx),
        "stop" => {
            if ctx.dry_run {
                return Out::ok("Would stop the keeper.", json!({}));
            }
            let r = if cfg!(target_os = "macos") {
                let dom = format!("gui/{}", util::run(Command::new("id").arg("-u"), Duration::from_secs(5)).out.trim());
                util::run(Command::new("launchctl").args(["bootout", &format!("{dom}/{LABEL}")]), Duration::from_secs(10))
            } else {
                util::run(Command::new("systemctl").args(["--user", "disable", "--now", "rar-keeper.service"]), Duration::from_secs(20))
            };
            if r.ok {
                Out::ok("Stopped the keeper. It starts again with rar-keeper service start.", json!({"stopped": true}))
            } else {
                Out::err(1, r.err.trim().to_string())
            }
        }
        _ => Out::err(2, "service takes status, start or stop."),
    }
}
