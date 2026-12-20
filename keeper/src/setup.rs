//! Setting up and looking after RarKeeper itself: `init`, `doctor` (with the north-star measures), `uninstall`,
//! `update-self`, `new-rar`, `publish`, and copying in state from an earlier RarKeeper (config `legacy_state`).

use crate::util::{self, Ctx};
use crate::{brainstem, connect, orphans, rars, serve, Args, Out};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub const TEMPLATE: &[(&str, &str)] = &[
    ("rar.config.json", include_str!("../template/rar.config.json")),
    ("build_registry.py", include_str!("../template/build_registry.py")),
    ("README.md", include_str!("../template/README.md")),
    ("AGENTS.md", include_str!("../template/AGENTS.md")),
    ("CLAUDE.md", include_str!("../template/AGENTS.md")),
    (".github/copilot-instructions.md", include_str!("../template/AGENTS.md")),
    ("SKILL.md", include_str!("../SKILL.md")),
    ("tests/test_contract.py", include_str!("../template/tests/test_contract.py")),
    (".github/workflows/contract.yml", include_str!("../template/.github/workflows/contract.yml")),
    ("orphans/index.json", "{\n \"schema\": \"rar-orphans/1\",\n \"owner\": \"{{OWNER}}\",\n \"orphans\": []\n}\n"),
    (".gitignore", "__pycache__/\n*.pyc\n"),
];

/// Copy old RarKeeper state (the Python agent's) once, so nothing on an existing machine is lost. Copies, never moves.
pub fn migrate_state(ctx: &Ctx) {
    let Some(old) = ctx.config()["legacy_state"]
        .as_str()
        .map(|s| util::untilde(&ctx.home, s))
        .or_else(|| std::env::var_os("RAR_KEEPER_LEGACY_STATE").map(PathBuf::from))
    else {
        return;
    };
    if ctx.rars_path().exists() || !old.join("rars.json").exists() || ctx.dry_run {
        return;
    }
    for f in ["rars.json", "seen.json", "orphans.json", "adopted.json"] {
        if let Ok(b) = std::fs::read(old.join(f)) {
            let _ = ctx.write_bytes(&ctx.p(f), &b);
        }
    }
}

fn gh_login(ctx: &Ctx) -> Option<String> {
    util::gh(ctx, &["api", "user", "-q", ".login"], 20).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Write a new RAR from the template, with RarKeeper's agent under agents/@<owner>/.
pub fn new_rar(ctx: &Ctx, dir: &Path, owner: &str, repo: &str) -> Result<Vec<String>, String> {
    let mut written = vec![];
    let fill = |s: &str| s.replace("{{OWNER}}", owner).replace("{{REPO}}", repo);
    let mut files: Vec<(String, String)> = TEMPLATE.iter().map(|(p, s)| (p.to_string(), fill(s))).collect();
    files.push((
        format!("agents/@{owner}/rar_keeper_agent.py"),
        brainstem::WRAPPER
            .replace("\"@kody-w/rar_keeper_agent\"", &format!("\"@{owner}/rar_keeper_agent\""))
            .replace("\"author\": \"kody-w\"", &format!("\"author\": \"{owner}\"")),
    ));
    for (rel, body) in files {
        let p = dir.join(&rel);
        if p.exists() {
            continue;
        }
        if !ctx.dry_run {
            util::write_atomic(&p, body.as_bytes())?;
        }
        written.push(rel);
    }
    if ctx.dry_run {
        return Ok(written);
    }
    if !dir.join(".git").exists() {
        util::git(dir, &["init", "-q", "-b", "main"]);
    }
    if let Some(py) = util::which("python3") {
        let _ = util::run(Command::new(py).arg("build_registry.py").current_dir(dir), Duration::from_secs(120));
    }
    if !dir.join("registry.json").exists() {
        util::write_atomic(&dir.join("registry.json"), b"{\n \"schema\": \"rapp-registry/1.1\",\n \"version\": \"1.1.0\",\n \"private\": true,\n \"agents\": [],\n \"orphans\": []\n}\n")?;
    }
    util::git(dir, &["add", "-A"]);
    let r = util::git(
        dir,
        &[
            "-c",
            "user.name=RarKeeper",
            "-c",
            "user.email=rar-keeper@users.noreply.github.com",
            "commit",
            "-q",
            "-m",
            "A new RAR, kept by RarKeeper",
        ],
    );
    let _ = r;
    Ok(written)
}

pub fn cmd_new_rar(ctx: &Ctx, args: &Args) -> Out {
    let Some(name) = args.opt("name").map(String::from).or_else(|| args.cmd.get(1).cloned()) else {
        return Out::err(2, "Say what to call it, e.g. rar-keeper new-rar my-rar.");
    };
    let dir =
        args.opt("dir").map(|d| util::untilde(&ctx.home, d)).unwrap_or_else(|| std::env::current_dir().unwrap_or_default().join(&name));
    let owner = args.opt("owner").map(String::from).or_else(|| gh_login(ctx)).unwrap_or_else(|| "me".into());
    let repo = Path::new(&name).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or(name.clone());
    match new_rar(ctx, &dir, &owner, &repo) {
        Ok(w) => Out::ok(
            if ctx.dry_run {
                format!("Would make a new RAR at {} with RarKeeper built in.", ctx.show(&dir))
            } else {
                format!("Made a new RAR at {}, with RarKeeper built in.", ctx.show(&dir))
            },
            json!({"dir": ctx.show(&dir), "owner": owner, "repo": repo, "files": w, "dry_run": ctx.dry_run}),
        ),
        Err(e) => Out::err(1, e),
    }
}

pub fn cmd_publish(ctx: &Ctx, _args: &Args) -> Out {
    let cfg = ctx.config();
    let Some(home) = cfg["home_rar"].as_str() else { return Out::err(2, "You don't have a RAR yet; rar-keeper init makes one.") };
    if !home.starts_with('/') && !home.starts_with('~') {
        return Out::ok(format!("Your RAR is already on GitHub ({home})."), json!({"home_rar": home}));
    }
    let dir = util::untilde(&ctx.home, home);
    let Some(owner) = gh_login(ctx) else {
        return Out {
            text: "Sign in to GitHub first (gh auth login), then run this again.".into(),
            data: json!({"needs": "gh auth login"}),
            code: 3,
        };
    };
    let repo = format!("{owner}/{}", cfg["home_rar_repo"].as_str().unwrap_or("my-rar"));
    if ctx.dry_run {
        return Out::ok(format!("Would put your RAR on GitHub as {repo} (private)."), json!({"would_create": repo, "private": true}));
    }
    let r = util::run(
        Command::new(util::which("gh").unwrap_or_else(|| "gh".into())).args([
            "repo",
            "create",
            &repo,
            "--private",
            "--source",
            &dir.to_string_lossy(),
            "--push",
        ]),
        Duration::from_secs(120),
    );
    if !r.ok {
        return Out::err(1, format!("GitHub didn't take it: {}", r.err.trim()));
    }
    let mut c = cfg.clone();
    c["home_rar"] = json!(repo);
    c["home_rar_path"] = json!(ctx.show(&dir));
    let _ = ctx.save_config(&c);
    Out::ok(format!("Your RAR is on GitHub now, private: {repo}."), json!({"home_rar": repo}))
}

/// Set everything up, idempotently. Prints one short line at the end.
pub fn cmd_init(ctx: &Ctx, args: &Args) -> Out {
    migrate_state(ctx);
    let started = util::now_secs();
    let mut steps = vec![];
    let mut cfg = ctx.config();
    // 1. The Brainstem
    let b = if ctx.no_brainstem { None } else { Some(brainstem::ensure(ctx)) };
    if let Some(b) = &b {
        steps.push(json!({"step": "brainstem", "code": b.code, "said": b.text, "data": b.data}));
        if b.code == 1 {
            return Out { text: b.text.clone(), data: json!({"steps": steps}), code: 1 };
        }
    }
    // 2. The user's own RAR
    if let Some(h) = args.opt("home-rar") {
        cfg["home_rar"] = json!(h);
    }
    if cfg["home_rar"].is_null() {
        let dir = ctx.p("home-rar");
        let owner = gh_login(ctx).unwrap_or_else(|| "me".into());
        match new_rar(ctx, &dir, &owner, "my-rar") {
            Ok(_) => {
                cfg["home_rar"] = json!(ctx.show(&dir));
                cfg["owner"] = json!(owner);
                cfg["home_rar_repo"] = json!("my-rar");
                steps.push(json!({"step": "home-rar", "made": ctx.show(&dir)}));
            }
            Err(e) => return Out::err(1, format!("Couldn't make your RAR: {e}")),
        }
    } else {
        steps.push(json!({"step": "home-rar", "kept": cfg["home_rar"]}));
    }
    if !ctx.dry_run {
        if let Err(e) = ctx.save_config(&cfg) {
            return Out::err(1, e);
        }
    }
    // 3. First look, and file what isn't filed
    let scan_args = Args::parse(&["adopt".into()]);
    let filed = if ctx.dry_run {
        orphans::run_scan(ctx, &orphans::roots(ctx, &scan_args))["orphan_count"].as_u64().unwrap_or(0) as usize
    } else {
        let o = orphans::cmd_adopt(ctx, &scan_args);
        steps.push(json!({"step": "file", "said": o.text}));
        o.data["filed"].as_array().map(|f| f.len()).unwrap_or(0)
    };
    let rep = util::read_json(&ctx.p("orphans.json")).unwrap_or_else(|| json!({}));
    let in_rar = rep["agents"]["in_rar"].as_u64().unwrap_or(0) as usize + filed;
    // 4. The keeper at login
    if !args.flag("no-service") {
        let s = serve::install_service(ctx);
        steps.push(json!({"step": "service", "code": s.code, "said": s.text}));
    }
    // 5. The user's AIs
    let c = connect::cmd_connect(ctx, &Args::parse(&["connect".into(), "--all".into()]), true);
    let ais: Vec<String> = c.data["plan"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|p| p["change"] != "none" || p["why"] == "already connected")
        .filter(|p| p["ai"] != "brainstem")
        .filter_map(|p| p["name"].as_str().map(String::from))
        .collect();
    steps.push(json!({"step": "connect", "said": c.text, "plan": c.data["plan"]}));
    let healthy = brainstem::health(ctx).is_some();
    if !ctx.dry_run && healthy && !ctx.p("install.json").exists() {
        let _ = ctx.write_json(&ctx.p("install.json"), &json!({"started": started, "answering": util::now_secs()}));
    }
    if ctx.dry_run {
        return Out::ok(
            format!(
                "Would set up: your Brainstem, your RAR, file {filed} agents, start the keeper at login, and connect {}.",
                if ais.is_empty() { "no AIs (none found)".into() } else { ais.join(", ") }
            ),
            json!({"dry_run": true, "steps": steps}),
        );
    }
    let code = if b.as_ref().map(|b| b.code == 3).unwrap_or(false) { 3 } else { 0 };
    let line = if code == 3 {
        format!("All set, except one thing: your Brainstem needs you to sign in once. Open {} and press Sign in.", brainstem::url(ctx))
    } else {
        "All set. Your AI lives on. Everything is in its place.".to_string()
    };
    Out { text: line, data: json!({"steps": steps, "filed": filed, "in_rar": in_rar, "connected": ais}), code }
}

/// Is everything all set? With the north-star measures (NORTHSTAR.md) and every file RarKeeper wrote.
pub fn cmd_doctor(ctx: &Ctx, _args: &Args) -> Out {
    let b = brainstem::status(ctx);
    let svc = serve::service_status(ctx);
    let rep = util::read_json(&ctx.p("orphans.json"));
    let log = orphans::log_entries(ctx);
    let week = util::now_secs().saturating_sub(7 * 86_400);
    let in_week = |e: &Value| e["at"].as_str().map(|a| a >= util::iso(week).as_str()).unwrap_or(false);
    let person_actions = log.iter().filter(|e| in_week(e) && e["by"] == "person" && e["action"] == "file").count();
    let asked = std::fs::read_to_string(ctx.p("logs/asked.jsonl"))
        .unwrap_or_default()
        .lines()
        .filter(|l| serde_json::from_str::<Value>(l).map(|v| in_week(&v)).unwrap_or(false))
        .count();
    let undoable = ["file", "move-aside", "connect", "update"];
    let no_undo = log
        .iter()
        .filter(|e| {
            !undoable.contains(&e["action"].as_str().unwrap_or(""))
                && !["restart", "rollback"].contains(&e["action"].as_str().unwrap_or(""))
        })
        .count();
    let downtime = log.iter().filter(|e| e["action"] == "restart").filter_map(|e| e["down_secs"].as_u64()).max();
    let install = util::read_json(&ctx.p("install.json"));
    let secrets_in_rar = rars::home(ctx).and_then(|(_, _, f)| f).map(|f| count_secret_files(&f.join("orphans"))).unwrap_or(0);
    let unfiled = rep.as_ref().and_then(|r| r["orphan_count"].as_u64());
    let measures = json!([
        {"measure": "Agents on the computer not in any RAR", "target": "0 after 60 seconds", "value": unfiled, "as_of": rep.as_ref().and_then(|r| r["at"].as_str()), "ok": unfiled == Some(0)},
        {"measure": "Minutes a user spends organizing", "target": "0", "value": person_actions, "unit": "filings started by hand in the last 7 days", "ok": person_actions == 0},
        {"measure": "Time from install to an answering Brainstem", "target": "under 3 minutes", "value": install.as_ref().map(|i| i["answering"].as_u64().unwrap_or(0).saturating_sub(i["started"].as_u64().unwrap_or(0))), "unit": "seconds", "ok": install.as_ref().map(|i| i["answering"].as_u64().unwrap_or(0).saturating_sub(i["started"].as_u64().unwrap_or(0)) < 180).unwrap_or(true)},
        {"measure": "Brainstem downtime after a crash", "target": "under 2 minutes", "value": downtime, "unit": "seconds, longest", "ok": downtime.map(|d| d < 120).unwrap_or(true)},
        {"measure": "Questions asked per week", "target": "only real choices; at most 1", "value": asked, "ok": asked <= 1},
        {"measure": "Changes without an undo", "target": "0", "value": no_undo, "ok": no_undo == 0},
        {"measure": "Secrets ever copied into a RAR", "target": "0", "value": secrets_in_rar, "ok": secrets_in_rar == 0},
    ]);
    let rar_repo = rar_repo(ctx);
    let checks = json!([
        {"check": "Brainstem installed", "ok": b["installed"] == true || b["healthy"] == true},
        {"check": "Brainstem answering", "ok": b["healthy"] == true},
        {"check": "Brainstem signed in", "ok": b["signed_in"] == true},
        {"check": "Your RAR is set", "ok": rars::home(ctx).is_some()},
        {"check": "Your RAR has its own repo", "ok": rar_repo["ok"] == true, "detail": rar_repo["say"]},
        {"check": "The keeper starts at login", "ok": svc["installed"] == true},
        {"check": "The keeper is running", "ok": svc["running"] == true},
        {"check": "RarKeeper is in your Brainstem", "ok": b["wrapper_registered"] == true},
    ]);
    let all_ok = checks.as_array().unwrap().iter().all(|c| c["ok"] == true) && measures.as_array().unwrap().iter().all(|m| m["ok"] == true);
    let bad: Vec<String> = checks
        .as_array()
        .unwrap()
        .iter()
        .chain(measures.as_array().unwrap())
        .filter(|c| c["ok"] != true)
        .filter_map(|c| c["check"].as_str().or(c["measure"].as_str()).map(String::from))
        .collect();
    let written = util::read_json(&ctx.p("written.json")).map(|v| v["files"].clone()).unwrap_or(json!([]));
    let text = if all_ok {
        "All set. Everything is filed, your Brainstem is healthy and the keeper is running.".to_string()
    } else {
        format!("Not quite all set: {}.", bad.join("; "))
    };
    Out::ok(
        text,
        json!({"ok": all_ok, "checks": checks, "measures": measures, "brainstem": b, "service": svc, "connected": connect::connected(ctx), "rar_repo": rar_repo, "files_written": written, "version": crate::VERSION}),
    )
}

/// Which git repo holds your RAR. Filing commits there, so a RAR folder that only sits inside some other repo above
/// it (a projects folder, a versioned home folder) is reported rather than committed into.
fn rar_repo(ctx: &Ctx) -> Value {
    let Some(folder) = rars::home(ctx).and_then(|(_, _, f)| f) else {
        return json!({"ok": true, "own_repo": null, "say": "Your RAR has no folder on this computer; nothing is committed here."});
    };
    if !folder.is_dir() {
        return json!({"ok": false, "folder": ctx.show(&folder), "own_repo": false, "say": format!("Your RAR folder {} isn't there.", ctx.show(&folder))});
    }
    match util::repo_root(&folder) {
        Some(r) if r == folder => {
            json!({"ok": true, "folder": ctx.show(&folder), "repo": ctx.show(&r), "own_repo": true, "say": "Your RAR is its own repo."})
        }
        Some(r) => json!({"ok": false, "folder": ctx.show(&folder), "repo": ctx.show(&r), "own_repo": false, "inside_other_repo": true,
            "say": format!("Your RAR folder {} sits inside another repo ({}), so I won't commit filings there.", ctx.show(&folder), ctx.show(&r))}),
        None => {
            json!({"ok": false, "folder": ctx.show(&folder), "own_repo": false, "say": format!("Your RAR folder {} isn't a git repo yet.", ctx.show(&folder))})
        }
    }
}

fn count_secret_files(dir: &Path) -> usize {
    let mut n = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if std::fs::read(&p).map(|b| orphans::secret_text(&String::from_utf8_lossy(&b))).unwrap_or(false) {
                n += 1;
            }
        }
    }
    n
}

/// Remove RarKeeper and exactly the files it wrote. The Brainstem and every RAR stay as they are.
pub fn cmd_uninstall(ctx: &Ctx, _args: &Args) -> Out {
    let files: Vec<String> = util::read_json(&ctx.p("written.json"))
        .and_then(|v| v["files"].as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()))
        .unwrap_or_default();
    if ctx.dry_run {
        return Out::ok(
            format!(
                "Would stop the keeper, take RarKeeper out of your AIs and remove {} files it made. Your Brainstem and RARs stay.",
                files.len()
            ),
            json!({"would_remove": files}),
        );
    }
    let _ = serve::cmd_service(ctx, &Args::parse(&["service".into(), "stop".into()]));
    let _ = connect::cmd_connect(ctx, &Args::parse(&["disconnect".into(), "--all".into()]), false);
    let mut removed = 0;
    for f in &files {
        if std::fs::remove_file(f).is_ok() {
            removed += 1;
        }
    }
    let _ = std::fs::remove_file(ctx.p("written.json"));
    Out::ok(
        format!("RarKeeper is gone ({removed} files removed). Your Brainstem and your RARs are as they were."),
        json!({"removed": removed}),
    )
}

fn target() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "mac-arm64",
        ("macos", _) => "mac-x64",
        ("linux", "aarch64") => "linux-arm64",
        ("windows", _) => "win-x64",
        _ => "linux-x64",
    }
}

/// Check GitHub Releases for a newer RarKeeper; with no --check, download it, verify its sha256, and swap it in.
pub fn cmd_update_self(ctx: &Ctx, args: &Args) -> Out {
    let latest = util::gh(ctx, &["release", "view", "--repo", "kody-w/rar-keeper", "--json", "tagName", "-q", ".tagName"], 30)
        .map(|s| s.trim().trim_start_matches('v').to_string());
    let Some(latest) = latest.filter(|l| !l.is_empty()) else {
        return Out::ok("RarKeeper couldn't check for updates right now; it'll try again tomorrow.", json!({"checked": false}));
    };
    let newer = rars_vkey(&latest) > rars_vkey(crate::VERSION);
    if !newer {
        return Out::ok(
            format!("RarKeeper is up to date ({}).", crate::VERSION),
            json!({"current": crate::VERSION, "latest": latest, "update": false}),
        );
    }
    if args.flag("check") || ctx.dry_run {
        return Out::ok(format!("RarKeeper {latest} is available."), json!({"current": crate::VERSION, "latest": latest, "update": true}));
    }
    let asset = format!("rar-keeper-{}.tar.gz", target());
    let dir = ctx.cache().join(format!("update-{latest}"));
    let _ = std::fs::create_dir_all(&dir);
    let dl = util::gh(
        ctx,
        &[
            "release",
            "download",
            &format!("v{latest}"),
            "--repo",
            "kody-w/rar-keeper",
            "--pattern",
            &asset,
            "--pattern",
            &format!("{asset}.sha256"),
            "--dir",
            &dir.to_string_lossy(),
            "--clobber",
        ],
        300,
    );
    if dl.is_none() {
        return Out::err(1, "Couldn't download the update; nothing changed.");
    }
    let want = std::fs::read_to_string(dir.join(format!("{asset}.sha256")))
        .unwrap_or_default()
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_string();
    if util::sha256_file(&dir.join(&asset)).as_deref() != Some(want.as_str()) {
        return Out::err(1, "The update's checksum didn't match; nothing changed.");
    }
    let r = util::run(
        Command::new("tar").args(["-xzf", &dir.join(&asset).to_string_lossy(), "-C", &dir.to_string_lossy()]),
        Duration::from_secs(60),
    );
    let bin = dir.join(if cfg!(windows) { "rar-keeper.exe" } else { "rar-keeper" });
    if !r.ok || !bin.exists() {
        return Out::err(1, "The update didn't unpack; nothing changed.");
    }
    let me = serve::exe();
    let old = me.with_extension("old");
    let _ = std::fs::remove_file(&old);
    if std::fs::rename(&me, &old).is_err() || std::fs::copy(&bin, &me).is_err() {
        let _ = std::fs::rename(&old, &me);
        return Out::err(1, "Couldn't swap in the update; nothing changed.");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&me, std::fs::Permissions::from_mode(0o755));
    }
    Out::ok(format!("Updated RarKeeper to {latest}."), json!({"from": crate::VERSION, "to": latest}))
}

fn rars_vkey(v: &str) -> Vec<i64> {
    v.split('-').next().unwrap_or("").split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

#[allow(dead_code)]
pub fn state_dir(ctx: &Ctx) -> PathBuf {
    ctx.state.clone()
}
