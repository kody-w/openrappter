//! The Brainstem steward: find the global Brainstem, install it from scratch with the official installer (pinned and
//! checksum-checked, never modified), keep it running, updated, backed up and signed in, and use it as RarKeeper's
//! brain for `ask` and `do`. RarKeeper never binds a port and never patches kernel files.

use crate::util::{self, Ctx};
use crate::{Args, Out};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

/// The official installer (kody-w/rapp-installer), pinned to one commit and its sha256, run unmodified. It asks no
/// questions (its own CI installs it headless): it installs, then runs the Brainstem in the foreground on whatever stdin
/// it was given. Its own `--version <tag>` flag pins the Brainstem it installs, so a from-scratch install is
/// reproducible.
pub const INSTALLER_COMMIT: &str = "542ad72fc6a0af9f83b9f7115f91ba4af804a71f";
pub const INSTALLER_SH_SHA256: &str = "cc586dd1752520d05fbff99a637eef308bb7051ffae457b7d037aa0574341794";
pub const INSTALLER_PS1_SHA256: &str = "747a5a8b2e6a41292a4b8b1a719fea588bdd21c523e3a3edb474dd651a8a2fda";
pub const BRAINSTEM_TAG: &str = "brainstem-v0.6.16";
/// Tags a distribution has withdrawn; never installed or offered as an update.
pub const RETRACTED: &[&str] = &["brainstem-v0.6.20"];
pub const WRAPPER: &str = include_str!("../wrapper/rar_keeper_agent.py");

fn cfg(ctx: &Ctx) -> Value {
    ctx.config()["brainstem"].clone()
}

pub fn kernel_dir(ctx: &Ctx) -> PathBuf {
    cfg(ctx)["dir"].as_str().map(|s| util::untilde(&ctx.home, s)).unwrap_or_else(|| ctx.home.join(".brainstem/src/rapp_brainstem"))
}
/// Where the Brainstem loads agents from: its own `AGENTS_PATH` (kernel `.env`) when set, since that is what it really
/// reads; else RarKeeper's `brainstem.agents_dir` setting (for a Brainstem whose `.env` RarKeeper can't see); else
/// `<kernel>/agents`.
pub fn agents_dir(ctx: &Ctx) -> PathBuf {
    let k = kernel_dir(ctx);
    if let Some(v) = env_setting(&k.join(".env"), "AGENTS_PATH") {
        let p = PathBuf::from(&v);
        return if p.is_absolute() { p } else { k.join(v.trim_start_matches("./")) };
    }
    cfg(ctx)["agents_dir"].as_str().map(|s| util::untilde(&ctx.home, s)).unwrap_or_else(|| k.join("agents"))
}

/// One setting from a dotenv file, read the way the Brainstem's loader reads it. Only the asked-for key is kept;
/// nothing else in the file (it holds secrets) is returned or logged. Empty counts as unset.
pub fn env_setting(file: &Path, key: &str) -> Option<String> {
    let text = std::fs::read_to_string(file).ok()?;
    let mut found = None;
    for line in text.lines() {
        let l = line.trim();
        let l = l.strip_prefix("export ").map(str::trim_start).unwrap_or(l);
        let Some((k, v)) = l.split_once('=') else { continue };
        if k.trim() != key {
            continue;
        }
        let v = v.trim();
        let v = match v.chars().next() {
            Some(q @ ('"' | '\'')) => v[1..].split(q).next().unwrap_or("").to_string(),
            _ => v.split(" #").next().unwrap_or("").trim().to_string(),
        };
        found = (!v.is_empty()).then_some(v);
    }
    found
}
pub fn url(ctx: &Ctx) -> String {
    cfg(ctx)["url"].as_str().unwrap_or("http://127.0.0.1:7071").trim_end_matches('/').to_string()
}
fn port(ctx: &Ctx) -> u16 {
    url(ctx).rsplit(':').next().and_then(|p| p.split('/').next()).and_then(|p| p.parse().ok()).unwrap_or(7071)
}

pub fn present(ctx: &Ctx) -> bool {
    kernel_dir(ctx).join("brainstem.py").is_file() || cfg(ctx)["external"] == true
}

/// /health: Some(json) when it answers, else None.
pub fn health(ctx: &Ctx) -> Option<Value> {
    if !present(ctx) {
        return None;
    }
    let (code, body) = util::http_local(&format!("{}/health", url(ctx)), "GET", None, Duration::from_secs(8)).ok()?;
    if code != 200 {
        return None;
    }
    serde_json::from_str(&body).ok()
}

/// Running and answering, signed in or not: a Brainstem with no GitHub token says `"unauthenticated"`.
fn answering(h: &Value) -> bool {
    matches!(h["status"].as_str(), Some("ok") | Some("unauthenticated"))
}

fn signed_in(h: &Value) -> bool {
    h["status"] == "ok" && matches!(h["copilot"].as_str(), Some("\u{2713}") | Some("ok") | Some("signed_in"))
}

/// Who keeps the Brainstem process alive: an existing launchd job (adopted as is) or RarKeeper itself.
pub fn keeper(ctx: &Ctx) -> String {
    if let Some(k) = cfg(ctx)["keeper"].as_str() {
        return k.to_string();
    }
    detect_keeper(ctx).unwrap_or_else(|| "rar-keeper".into())
}

fn listener_pid(port: u16) -> Option<u32> {
    let r = util::run(Command::new("lsof").args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-t"]), Duration::from_secs(10));
    r.out.lines().next().and_then(|l| l.trim().parse().ok())
}

fn detect_keeper(ctx: &Ctx) -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let pid = listener_pid(port(ctx))?;
    let r = util::run(Command::new("launchctl").arg("list"), Duration::from_secs(10));
    r.out.lines().find_map(|l| {
        let mut c = l.split_whitespace();
        let p = c.next()?;
        let _ = c.next();
        let label = c.next()?;
        (p == pid.to_string()).then(|| format!("launchd:{label}"))
    })
}

fn uid() -> String {
    util::run(Command::new("id").arg("-u"), Duration::from_secs(5)).out.trim().to_string()
}

pub fn status(ctx: &Ctx) -> Value {
    let h = health(ctx);
    json!({"installed": kernel_dir(ctx).join("brainstem.py").is_file(), "dir": ctx.show(&kernel_dir(ctx)), "agents_dir": ctx.show(&agents_dir(ctx)),
        "url": url(ctx), "healthy": h.as_ref().map(answering).unwrap_or(false), "signed_in": h.as_ref().map(signed_in).unwrap_or(false),
        "version": h.as_ref().and_then(|h| h["version"].as_str()).map(String::from).or_else(|| std::fs::read_to_string(kernel_dir(ctx).join("VERSION")).ok().map(|s| s.trim().to_string())),
        "agents": h.as_ref().map(|h| h["agents"].clone()).unwrap_or(Value::Null), "keeper": keeper(ctx),
        "wrapper_registered": agents_dir(ctx).join("rar_keeper_agent.py").is_file(),
        "installer": {"commit": INSTALLER_COMMIT, "sha256": INSTALLER_SH_SHA256, "brainstem_tag": BRAINSTEM_TAG}, "distribution": distribution(ctx)})
}

fn say_status(s: &Value) -> String {
    if s["installed"] != true && s["healthy"] != true {
        return "You don't have a Brainstem yet. rar-keeper brainstem ensure sets one up.".into();
    }
    if s["healthy"] != true {
        return "Your Brainstem isn't answering right now.".into();
    }
    if s["signed_in"] != true {
        return "Your Brainstem is running but needs you to sign in again. Open it and press Sign in (it's one click).".into();
    }
    format!("Your Brainstem is running and signed in (version {}).", s["version"].as_str().unwrap_or("?"))
}

/// Put RarKeeper's agent file into the Brainstem's agents folder (the agents folder only, never kernel files).
pub fn register_wrapper(ctx: &Ctx) -> Result<bool, String> {
    let dir = agents_dir(ctx);
    let to = dir.join("rar_keeper_agent.py");
    if std::fs::read_to_string(&to).ok().as_deref() == Some(WRAPPER) {
        return Ok(false);
    }
    if ctx.dry_run {
        return Ok(true);
    }
    if !dir.is_dir() {
        return Err(format!("{} isn't there", ctx.show(&dir)));
    }
    ctx.write_bytes(&to, WRAPPER.as_bytes())?;
    Ok(true)
}

/// Make sure there is a working Brainstem: use a healthy one as it is (change nothing), start one that's installed but
/// not answering, or install it with the official installer.
pub fn ensure(ctx: &Ctx) -> Out {
    if present(ctx) {
        let mut healed = false;
        if !ctx.dry_run && health(ctx).is_none() {
            if let Err(e) = heal(ctx) {
                return Out {
                    text: format!("Your Brainstem isn't answering and I couldn't start it ({e})."),
                    data: json!({"action": "heal", "healed": false, "error": e, "status": status(ctx)}),
                    code: 1,
                };
            }
            healed = true;
        }
        let s = status(ctx);
        let reg = register_wrapper(ctx);
        let mut data = json!({"action": if healed { "healed" } else { "none" }, "status": s, "wrapper": reg.as_ref().map(|c| if *c { "registered" } else { "already there" }).unwrap_or("skipped")});
        if let Err(e) = &reg {
            data["wrapper_problem"] = json!(e);
        }
        let code = if s["healthy"] == true && s["signed_in"] != true { 3 } else { 0 };
        let text =
            if healed { format!("{} I started it again.", say_status(&s)) } else { format!("{} Nothing to install.", say_status(&s)) };
        return Out { text, data, code };
    }
    install(ctx)
}

fn installer_source(ctx: &Ctx) -> Result<(Vec<u8>, &'static str), String> {
    let win = cfg!(windows);
    let (file, want) = if win { ("install.ps1", INSTALLER_PS1_SHA256) } else { ("install.sh", INSTALLER_SH_SHA256) };
    // Tests point this at a stand-in installer; its checksum is then whatever that file has.
    if let Ok(p) = std::env::var("RAR_KEEPER_INSTALLER") {
        return std::fs::read(&p).map(|b| (b, file)).map_err(|e| format!("{p}: {e}"));
    }
    let url = format!("https://raw.githubusercontent.com/kody-w/rapp-installer/{INSTALLER_COMMIT}/{file}");
    let curl = util::which("curl").ok_or("curl is needed to fetch the Brainstem installer")?;
    let r = util::run(Command::new(curl).args(["-fsSL", &url]), Duration::from_secs(120));
    if !r.ok {
        return Err(format!("couldn't download the installer: {}", r.err.trim()));
    }
    let data = r.out.into_bytes();
    if util::sha256(&data) != want {
        return Err("the installer's checksum doesn't match the pinned one; not running it".into());
    }
    let _ = ctx;
    Ok((data, file))
}

pub fn install(ctx: &Ctx) -> Out {
    if kernel_dir(ctx).join("brainstem.py").is_file() {
        return Out::ok("Your Brainstem is already installed; nothing to do.", json!({"action": "none", "status": status(ctx)}));
    }
    let plan = json!({"action": "install", "installer": {"repo": "kody-w/rapp-installer", "brainstem_tag": BRAINSTEM_TAG, "commit": INSTALLER_COMMIT, "sha256": if cfg!(windows) { INSTALLER_PS1_SHA256 } else { INSTALLER_SH_SHA256 }},
        "into": ctx.show(&ctx.home.join(".brainstem")), "then": ["register rar_keeper_agent.py in its agents folder", "start it", "check /health"]});
    if ctx.dry_run {
        return Out::ok(format!("Would install your Brainstem ({BRAINSTEM_TAG}) with the official installer, checksum-checked, into ~/.brainstem, then start it."), plan);
    }
    let (data, file) = match installer_source(ctx) {
        Ok(x) => x,
        Err(e) => return Out { text: format!("I couldn't set up your Brainstem: {e}."), data: json!({"error": e, "plan": plan}), code: 1 },
    };
    let tmp = ctx.p("cache").join(file);
    if let Err(e) = util::write_atomic(&tmp, &data) {
        return Out::err(1, e);
    }
    let r = run_installer(ctx, &tmp, BRAINSTEM_TAG);
    let _ = std::fs::remove_file(&tmp);
    if !r.ok || !kernel_dir(ctx).join("brainstem.py").is_file() {
        let tail: String =
            r.err.lines().chain(r.out.lines()).rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        return Out {
            text: "The Brainstem installer didn't finish. Nothing else was changed.".into(),
            data: json!({"error": "installer failed", "exit": r.code, "tail": tail, "plan": plan}),
            code: 1,
        };
    }
    let _ = register_wrapper(ctx);
    let started = start(ctx);
    let h = wait_healthy(ctx, 90);
    let s = status(ctx);
    let code = if h.is_none() {
        1
    } else if s["signed_in"] != true {
        3
    } else {
        0
    };
    let text = match code {
        0 => "Your Brainstem is installed and running.".to_string(),
        3 => format!("Your Brainstem is installed and running. It needs you to sign in once: open {} and press Sign in.", url(ctx)),
        _ => format!("Your Brainstem is installed but didn't answer yet ({}).", started.text),
    };
    Out { text, data: json!({"action": "installed", "status": s, "plan": plan}), code }
}

/// Run the pinned installer, unmodified, with no terminal: it installs, then becomes the running Brainstem. RarKeeper
/// waits until the Brainstem answers /health (or the installer gives up) and leaves it running.
fn run_installer(ctx: &Ctx, script: &Path, tag: &str) -> util::Ran {
    let logs = ctx.p("logs");
    let _ = std::fs::create_dir_all(&logs);
    let log = logs.join("installer.log");
    let out = std::fs::OpenOptions::new().create(true).append(true).open(&log);
    let mut c = if cfg!(windows) {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]).arg(script);
        c
    } else {
        let mut c = Command::new("bash");
        c.arg(script).args(["--version", tag]);
        c
    };
    c.env("HOME", &ctx.home).env("BROWSER", "true").stdin(std::process::Stdio::null());
    if let Ok(f) = out {
        if let Ok(f2) = f.try_clone() {
            c.stdout(f).stderr(f2);
        }
    }
    let mut child = match c.spawn() {
        Ok(ch) => ch,
        Err(e) => return util::Ran { ok: false, code: -1, out: String::new(), err: e.to_string() },
    };
    let limit = std::env::var("RAR_KEEPER_INSTALL_WAIT").ok().and_then(|v| v.parse().ok()).unwrap_or(1800);
    let end = std::time::Instant::now() + Duration::from_secs(limit);
    loop {
        if kernel_dir(ctx).join("brainstem.py").is_file() && health(ctx).is_some() {
            let _ = ctx.write_json(&ctx.p("brainstem.pid.json"), &json!({"pid": child.id(), "by": "installer"}));
            return util::Ran { ok: true, code: 0, out: String::new(), err: String::new() };
        }
        if let Ok(Some(st)) = child.try_wait() {
            let tail = std::fs::read_to_string(&log).unwrap_or_default();
            let ok = st.success() && kernel_dir(ctx).join("brainstem.py").is_file();
            return util::Ran { ok, code: st.code().unwrap_or(-1), out: tail, err: String::new() };
        }
        if std::time::Instant::now() > end {
            let _ = child.kill();
            return util::Ran { ok: false, code: -1, out: String::new(), err: "the installer took too long".into() };
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

fn wait_healthy(ctx: &Ctx, secs: u64) -> Option<Value> {
    let secs = std::env::var("RAR_KEEPER_HEALTH_WAIT").ok().and_then(|v| v.parse().ok()).unwrap_or(secs);
    let end = std::time::Instant::now() + Duration::from_secs(secs);
    loop {
        if let Some(h) = health(ctx) {
            return Some(h);
        }
        if std::time::Instant::now() > end {
            return None;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

/// Start the Brainstem through whoever keeps it: its launchd job (kickstart) or its own `brainstem` command.
pub fn start(ctx: &Ctx) -> Out {
    if health(ctx).is_some() {
        return Out::ok("Your Brainstem is already running.", json!({"started": false, "already": true}));
    }
    let k = keeper(ctx);
    if ctx.dry_run {
        return Out::ok(format!("Would start your Brainstem ({k})."), json!({"would_start": k}));
    }
    if let Some(label) = k.strip_prefix("launchd:") {
        let r = util::run(Command::new("launchctl").args(["kickstart", &format!("gui/{}/{label}", uid())]), Duration::from_secs(20));
        return if r.ok {
            Out::ok("Started your Brainstem.", json!({"started": true, "keeper": k}))
        } else {
            Out::err(1, format!("launchd wouldn't start it: {}", r.err.trim()))
        };
    }
    let cmd =
        cfg(ctx)["start"].as_str().map(String::from).unwrap_or_else(|| ctx.home.join(".local/bin/brainstem").to_string_lossy().to_string());
    let logs = ctx.p("logs");
    let _ = std::fs::create_dir_all(&logs);
    let out = std::fs::OpenOptions::new().create(true).append(true).open(logs.join("brainstem.log"));
    let mut c = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", &cmd]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", &format!("exec {cmd}")]);
        c
    };
    c.stdin(std::process::Stdio::null());
    if let Ok(f) = out {
        if let Ok(f2) = f.try_clone() {
            c.stdout(f).stderr(f2);
        }
    }
    match c.spawn() {
        Ok(child) => {
            let _ = ctx.write_json(&ctx.p("brainstem.pid.json"), &json!({"pid": child.id()}));
            Out::ok("Started your Brainstem.", json!({"started": true, "pid": child.id(), "keeper": k}))
        }
        Err(e) => Out::err(1, format!("Couldn't start your Brainstem: {e}")),
    }
}

pub fn stop(ctx: &Ctx) -> Out {
    let k = keeper(ctx);
    if ctx.dry_run {
        return Out::ok(format!("Would stop your Brainstem ({k})."), json!({"would_stop": k}));
    }
    if let Some(label) = k.strip_prefix("launchd:") {
        let r = util::run(Command::new("launchctl").args(["kill", "SIGTERM", &format!("gui/{}/{label}", uid())]), Duration::from_secs(20));
        return if r.ok {
            Out::ok("Stopped your Brainstem (its launchd job may bring it back).", json!({"stopped": true, "keeper": k}))
        } else {
            Out::err(1, r.err.trim().to_string())
        };
    }
    let Some(pid) =
        listener_pid(port(ctx)).or_else(|| util::read_json(&ctx.p("brainstem.pid.json")).and_then(|v| v["pid"].as_u64()).map(|p| p as u32))
    else {
        return Out::ok("Your Brainstem wasn't running.", json!({"stopped": false}));
    };
    let r = if cfg!(windows) {
        util::run(Command::new("taskkill").args(["/PID", &pid.to_string(), "/F"]), Duration::from_secs(10))
    } else {
        util::run(Command::new("kill").arg(pid.to_string()), Duration::from_secs(10))
    };
    if r.ok {
        Out::ok("Stopped your Brainstem.", json!({"stopped": true, "pid": pid}))
    } else {
        Out::err(1, r.err.trim().to_string())
    }
}

/// One steward pass for `serve`: if the Brainstem stopped answering, start it again and say so once.
pub fn supervise(ctx: &Ctx) -> Option<String> {
    if !present(ctx) || ctx.config()["brainstem"]["supervise"] == false {
        return None;
    }
    if health(ctx).is_some() {
        return None;
    }
    let noticed = util::now_secs();
    std::thread::sleep(Duration::from_millis(if std::env::var_os("RAR_KEEPER_HEALTH_WAIT").is_some() { 200 } else { 5000 }));
    if health(ctx).is_some() {
        return None;
    }
    let r = start(ctx);
    if r.code != 0 {
        return Some(format!("Your Brainstem stopped and I couldn't restart it: {}", r.text));
    }
    if wait_healthy(ctx, 90).is_some() {
        let down = util::now_secs().saturating_sub(noticed);
        crate::orphans::record(
            ctx,
            "restart",
            "Your Brainstem stopped, so I restarted it. It's healthy again.",
            json!({"down_secs": down}),
        );
        Some("Your Brainstem stopped, so I restarted it. It's healthy again.".into())
    } else {
        Some("Your Brainstem stopped; I restarted it but it isn't answering yet.".into())
    }
}

/// Which distribution the installed Brainstem came from: its checkout's `origin` and `rapp_brainstem/VERSION`.
/// Updates only ever come from that same distribution's `brainstem-v*` tags.
pub fn distribution(ctx: &Ctx) -> Value {
    let src = kernel_dir(ctx).parent().map(Path::to_path_buf).unwrap_or_default();
    let origin = util::git(&src, &["remote", "get-url", "origin"]).out.trim().to_string();
    let version = std::fs::read_to_string(kernel_dir(ctx).join("VERSION")).ok().map(|s| s.trim().to_string());
    json!({"origin": if origin.is_empty() { Value::Null } else { json!(origin) }, "version": version,
        "official_installer": origin.contains("kody-w/rapp-installer")})
}

fn semver(tag: &str) -> Option<(u64, u64, u64)> {
    let v = tag.trim_start_matches("brainstem-v").trim_start_matches('v');
    let mut it = v.split('.').map(|p| p.parse::<u64>().ok());
    Some((it.next()??, it.next()??, it.next()??))
}

/// The newest release tag of this Brainstem's own distribution that is newer than what's installed (never a
/// downgrade, never a retracted tag, never `main`).
pub fn update_check(ctx: &Ctx) -> Value {
    let d = distribution(ctx);
    let src = kernel_dir(ctx).parent().map(Path::to_path_buf).unwrap_or_default();
    let current = d["version"].as_str().and_then(semver);
    let tags: Vec<String> = if ctx.offline || d["origin"].is_null() {
        vec![]
    } else {
        util::git(&src, &["ls-remote", "--tags", "--refs", "origin", "brainstem-v*"])
            .out
            .lines()
            .filter_map(|l| l.split("refs/tags/").nth(1).map(String::from))
            .collect()
    };
    let newest = tags.iter().filter(|t| !RETRACTED.contains(&t.as_str())).filter_map(|t| semver(t).map(|v| (v, t.clone()))).max();
    let available = match (current, &newest) {
        (Some(c), Some((v, _))) => *v > c,
        _ => false,
    };
    json!({"distribution": d, "installed": d["version"], "newest_tag": newest.as_ref().map(|(_, t)| t), "update_available": available,
        "retracted_skipped": RETRACTED, "checked_tags": tags.len()})
}

/// Update within the Brainstem's own distribution, to its newest release tag only: back up first, check /health and a
/// test ask after, and roll back on its own if either fails. The official installer's distribution is updated by
/// running that installer (pinned) with the tag; any other distribution by checking out the tag in its own checkout.
pub fn update(ctx: &Ctx, check_only: bool) -> Out {
    let chk = update_check(ctx);
    if check_only || ctx.dry_run || chk["update_available"] != true {
        let text = if chk["update_available"] == true {
            format!("A newer Brainstem ({}) is available from where yours came from. RarKeeper will back yours up, update it and check it answers.", chk["newest_tag"].as_str().unwrap_or("?"))
        } else {
            "Your Brainstem is up to date.".to_string()
        };
        return Out::ok(text, json!({"check": chk, "dry_run": ctx.dry_run}));
    }
    let tag = chk["newest_tag"].as_str().unwrap_or("").to_string();
    let src = kernel_dir(ctx).parent().map(Path::to_path_buf).unwrap_or_default();
    let before = util::git(&src, &["rev-parse", "HEAD"]).out.trim().to_string();
    let b = backup(ctx);
    if b.code != 0 {
        return Out::err(1, format!("I didn't update because the backup failed: {}", b.text));
    }
    let _ = stop(ctx);
    let r = if chk["distribution"]["official_installer"] == true {
        match installer_source(ctx) {
            Ok((data, file)) => {
                let tmp = ctx.p("cache").join(file);
                let _ = util::write_atomic(&tmp, &data);
                run_installer(ctx, &tmp, &tag)
            }
            Err(e) => util::Ran { ok: false, code: -1, out: String::new(), err: e },
        }
    } else {
        let f = util::git(&src, &["fetch", "-q", "origin", "tag", &tag]);
        let c = if f.ok { util::git(&src, &["checkout", "-q", &tag]) } else { f };
        util::Ran { ok: c.ok, code: if c.ok { 0 } else { 1 }, out: c.out, err: c.err }
    };
    let _ = start(ctx);
    let healthy = r.ok && wait_healthy(ctx, 120).is_some() && chat(ctx, "Reply with the single word: ready").is_ok();
    if healthy {
        let id = crate::orphans::record(
            ctx,
            "update",
            &format!("Updated your Brainstem to {tag}; it answers."),
            json!({"from": before, "to": tag}),
        );
        return Out::ok(
            format!("Updated your Brainstem to {tag} and checked it answers."),
            json!({"updated": true, "from": before, "to": tag, "id": id, "check": chk}),
        );
    }
    let rb = rollback_to(ctx, &before);
    Out {
        text: format!("The update didn't pass its check, so I put your Brainstem back the way it was. {}", rb.text),
        data: json!({"updated": false, "rolled_back": rb.code == 0, "to": before, "installer_exit": r.code}),
        code: if rb.code == 0 { 0 } else { 1 },
    }
}

fn rollback_to(ctx: &Ctx, commit: &str) -> Out {
    let src = kernel_dir(ctx).parent().map(Path::to_path_buf).unwrap_or_default();
    if commit.is_empty() || !src.join(".git").exists() {
        return Out::err(1, "There's no earlier version recorded to go back to.");
    }
    let r = util::git(&src, &["checkout", "-q", "--force", commit]);
    if !r.ok {
        return Out::err(1, format!("Couldn't go back: {}", r.err.trim()));
    }
    let _ = stop(ctx);
    let _ = start(ctx);
    let ok = wait_healthy(ctx, 120).is_some();
    crate::orphans::record(ctx, "rollback", "Put your Brainstem back to the version before the update.", json!({"to": commit}));
    if ok {
        Out::ok("It's healthy again.", json!({"to": commit, "healthy": true}))
    } else {
        Out::err(1, "It's back, but not answering yet.")
    }
}

pub fn rollback(ctx: &Ctx) -> Out {
    let last = crate::orphans::log_entries(ctx).into_iter().rev().find(|e| e["action"] == "update" && e["undone"] != true);
    match last.and_then(|e| e["from"].as_str().map(String::from)) {
        Some(c) if !ctx.dry_run => rollback_to(ctx, &c),
        Some(c) => Out::ok(format!("Would put your Brainstem back to {}.", &c[..12.min(c.len())]), json!({"would_rollback_to": c})),
        None => Out::ok("There's no update to roll back.", json!({"rolled_back": false})),
    }
}

/// Daily snapshot without secrets: soul.md, .brainstem_data/ and the agent list (names and sha256).
pub fn backup(ctx: &Ctx) -> Out {
    let k = kernel_dir(ctx);
    if !k.is_dir() {
        return Out::err(1, "There's no Brainstem to back up.");
    }
    let machine = util::host_name();
    let day = util::iso(util::now_secs())[..10].to_string();
    let home_rar = crate::rars::home(ctx);
    let in_rar = home_rar.as_ref().and_then(|(_, _, f)| f.clone()).filter(|_| ctx.config()["file_by"] != "pr");
    let dest = match &in_rar {
        Some(f) => f.join("brainstems").join(&machine).join(&day),
        None => ctx.p("backups").join(&machine).join(&day),
    };
    let mut files = vec![];
    let mut skipped = vec![];
    let mut copy = |from: &Path, rel: &str| {
        if util::is_secret_path(from) {
            skipped.push(rel.to_string());
            return;
        }
        if let Ok(b) = std::fs::read(from) {
            if crate::orphans::secret_text(&String::from_utf8_lossy(&b)) {
                skipped.push(rel.to_string());
                return;
            }
            if !ctx.dry_run {
                let _ = util::write_atomic(&dest.join(rel), &b);
            }
            files.push(rel.to_string());
        }
    };
    copy(&k.join("soul.md"), "soul.md");
    let data = k.join(".brainstem_data");
    let mut stack = vec![data.clone()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if let Ok(rel) = p.strip_prefix(&k) {
                copy(&p, &rel.to_string_lossy());
            }
        }
    }
    let agents: Vec<Value> = std::fs::read_dir(agents_dir(ctx))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().map(|x| x == "py").unwrap_or(false))
        .map(|p| json!({"name": p.file_name().unwrap_or_default().to_string_lossy(), "sha256": util::sha256_file(&p)}))
        .collect();
    if !ctx.dry_run {
        let _ = util::write_atomic(
            &dest.join("agents.json"),
            (serde_json::to_string_pretty(&json!({"agents": agents})).unwrap_or_default() + "\n").as_bytes(),
        );
    }
    files.push("agents.json".into());
    if let (Some(f), false) = (&in_rar, ctx.dry_run) {
        util::git(f, &["add", "brainstems"]);
        util::git(f, &["commit", "-q", "-m", &format!("Back up the Brainstem on {machine} ({day})")]);
    }
    if !ctx.dry_run {
        let _ = ctx.write_json(
            &ctx.p("last_backup.json"),
            &json!({"at": util::iso(util::now_secs()), "to": ctx.show(&dest), "files": files.len()}),
        );
    }
    Out::ok(
        format!("Backed up your Brainstem ({} files, no secrets){}.", files.len(), if in_rar.is_some() { " in your RAR" } else { "" }),
        json!({"to": ctx.show(&dest), "files": files, "skipped_secret_like": skipped, "in_rar": in_rar.is_some(), "dry_run": ctx.dry_run}),
    )
}

/// Facts RarKeeper attaches to every question, from what it already knows (no network calls).
fn facts(ctx: &Ctx) -> String {
    let rep = util::read_json(&ctx.p("orphans.json")).unwrap_or_else(|| json!({}));
    let rars = crate::rars::load(ctx);
    format!("RarKeeper facts for this computer: {} RARs tracked ({}). Last scan {}: {} Brainstems, {} agent files, {} in a RAR, {} drifted by name, {} unfiled agents (orphans){}. Brainstem: {}.",
        rars.len(), rars.keys().take(12).cloned().collect::<Vec<_>>().join(", "), rep["at"].as_str().unwrap_or("never"), rep["brainstems"]["real"], rep["agents"]["total"],
        rep["agents"]["in_rar"], rep["agents"]["drifted"], rep["orphan_count"],
        rep["where"].as_object().map(|w| format!(" (by source: {})", w.iter().take(8).map(|(k, v)| format!("{k} {v}")).collect::<Vec<_>>().join(", "))).unwrap_or_default(),
        say_status(&status(ctx)))
}

/// Ensure, then heal (LAYERS.md rule 3): when the Brainstem stops answering mid-run, say so in one plain line, start it
/// through its own keeper (never reimplementing it), and wait for it to answer again.
pub fn heal(ctx: &Ctx) -> Result<(), String> {
    if health(ctx).is_some() {
        return Ok(());
    }
    eprintln!("Your Brainstem isn't answering, so I'm starting it again.");
    if !present(ctx) {
        let o = install(ctx);
        if o.code == 1 {
            return Err(o.text);
        }
    } else {
        let o = start(ctx);
        if o.code != 0 {
            return Err(o.text);
        }
    }
    match wait_healthy(ctx, 90) {
        Some(_) => {
            crate::orphans::record(ctx, "restart", "Your Brainstem stopped, so I started it again. It's healthy.", json!({}));
            Ok(())
        }
        None => Err("it didn't come back within 90 seconds".into()),
    }
}

/// One question to the Brainstem's /chat; if it isn't answering, heal it once and ask again.
pub fn chat(ctx: &Ctx, question: &str) -> Result<String, String> {
    if !present(ctx) {
        if ctx.no_brainstem {
            return Err("there's no Brainstem on this computer".into());
        }
        heal(ctx)?;
    }
    match chat_once(ctx, question) {
        Ok(a) => Ok(a),
        Err(e) if health(ctx).is_none() => {
            heal(ctx).map_err(|h| format!("{e}; couldn't bring it back: {h}"))?;
            chat_once(ctx, question)
        }
        Err(e) => Err(e),
    }
}

fn chat_once(ctx: &Ctx, question: &str) -> Result<String, String> {
    let body = json!({"user_input": question, "conversation_history": [], "session_id": "rar-keeper"}).to_string();
    let (code, text) = util::http_local(&format!("{}/chat", url(ctx)), "POST", Some(&body), Duration::from_secs(240))?;
    if code != 200 {
        return Err(format!("the Brainstem answered {code}"));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| "the Brainstem's answer wasn't JSON".to_string())?;
    v["response"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or_else(|| "the Brainstem gave no answer".into())
}

pub fn cmd_ask(ctx: &Ctx, question: &str) -> Out {
    if question.trim().is_empty() {
        return Out::err(2, "Ask a question, e.g. rar-keeper ask \"how many agents aren't filed?\"");
    }
    let prompt =
        format!("{}\n\nAnswer the user's question in one or two plain sentences, using these facts.\nQuestion: {question}", facts(ctx));
    match chat(ctx, &prompt) {
        Ok(a) => Out::ok(a.clone(), json!({"question": question, "answer": a, "brainstem": url(ctx)})),
        Err(e) => {
            let s = status(ctx);
            Out {
                text: format!("This needs your Brainstem. {} ({e})", say_status(&s)),
                data: json!({"question": question, "error": e, "needs": "brainstem", "status": s}),
                code: 3,
            }
        }
    }
}

/// Agents that won't even compile are moved aside (with an undo) so one broken file can't take the Brainstem down.
pub fn tidy_agents(ctx: &Ctx) -> Vec<String> {
    let dir = agents_dir(ctx);
    let Some(py) = util::which("python3") else { return vec![] };
    let mut said = vec![];
    for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        let p = e.path();
        if !p.file_name().map(|n| n.to_string_lossy().ends_with("_agent.py")).unwrap_or(false) {
            continue;
        }
        let r = util::run(
            Command::new(&py).args(["-c", "import ast,sys; ast.parse(open(sys.argv[1],'rb').read())"]).arg(&p),
            Duration::from_secs(20),
        );
        if r.ok {
            continue;
        }
        let aside = dir.join(".rar-keeper-aside").join(p.file_name().unwrap());
        if ctx.dry_run {
            said.push(format!("Would move aside {} (it doesn't load).", p.file_name().unwrap().to_string_lossy()));
            continue;
        }
        let _ = std::fs::create_dir_all(aside.parent().unwrap());
        if std::fs::rename(&p, &aside).is_ok() {
            let line = format!(
                "{} wouldn't load, so I moved it aside so your Brainstem keeps working. (undo: rar-keeper undo --last)",
                p.file_name().unwrap().to_string_lossy()
            );
            crate::orphans::record(ctx, "move-aside", &line, json!({"from": p, "to": aside}));
            said.push(line);
        }
    }
    said
}

pub fn cmd(ctx: &Ctx, args: &Args) -> Out {
    let action = args.cmd.get(1).map(String::as_str).or(args.opt("action")).unwrap_or("status");
    match action {
        "status" => {
            let s = status(ctx);
            Out::ok(say_status(&s), s)
        }
        "ensure" => ensure(ctx),
        "install" => install(ctx),
        "start" => start(ctx),
        "stop" => stop(ctx),
        "restart" => {
            let _ = stop(ctx);
            std::thread::sleep(Duration::from_secs(2));
            start(ctx)
        }
        "update" => update(ctx, args.flag("check")),
        "rollback" => rollback(ctx),
        "backup" => backup(ctx),
        "register" => match register_wrapper(ctx) {
            Ok(true) => {
                Out::ok("Added RarKeeper to your Brainstem's agents.", json!({"registered": true, "to": ctx.show(&agents_dir(ctx))}))
            }
            Ok(false) => Out::ok("RarKeeper is already in your Brainstem's agents.", json!({"registered": false})),
            Err(e) => Out::err(1, e),
        },
        "ask" => cmd_ask(ctx, &args.opt("question").map(String::from).unwrap_or_else(|| args.rest(2))),
        _ => Out::err(2, "brainstem takes one of: status, ensure, install, start, stop, restart, update, rollback, backup, ask."),
    }
}

#[cfg(test)]
mod tests {
    use super::env_setting;

    #[test]
    fn env_setting_reads_one_key_the_way_dotenv_does() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/unit-tmp").join(format!("rk-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join(".env");
        let read = |body: &str| {
            std::fs::write(&f, body).unwrap();
            env_setting(&f, "AGENTS_PATH")
        };
        assert_eq!(read("AGENTS_PATH=./agents\n"), Some("./agents".into()));
        assert_eq!(read("export AGENTS_PATH = '/a b/agents' # x\n"), Some("/a b/agents".into()));
        assert_eq!(read("AGENTS_PATH=/x # mine\nOTHER=1\n"), Some("/x".into()));
        assert_eq!(read("AGENTS_PATH=\nX_AGENTS_PATH=/no\n# AGENTS_PATH=/commented\n"), None);
        assert_eq!(read("AGENTS_PATH=/first\nAGENTS_PATH=/last\n"), Some("/last".into()));
        assert_eq!(env_setting(&dir.join("missing"), "AGENTS_PATH"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
