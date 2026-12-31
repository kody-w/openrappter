//! The stack gates (LAYERS.md, ENGINEERING.md §2 and §4), run against the real `openrappter` program in throwaway
//! homes with only recorded fakes of the layers below (`fakes/`):
//! standalone · Brainstem down → one line → heal → recover · keeper down → heal · failure isolation ·
//! no patching the Brainstem · lose nothing on uninstall · the MCP contract · connect/disconnect restore exactly ·
//! the kernel migration and its undo · the rappter hatching with its starter deck · decision cards · hand-off.
#![cfg(unix)]
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_openrappter");
fn root() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")) }
fn fake(name: &str) -> PathBuf { root().join("fakes").join(name) }

/// A throwaway world: an empty HOME, a fake Brainstem folder (with files that must never change) and a keeper state.
struct World { dir: PathBuf, home: PathBuf, bs: PathBuf, rk: PathBuf, port: u16, brainstem: Option<Child> }

impl World {
    fn new(name: &str) -> Self {
        let dir = root().join("target").join("stack-tests").join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (home, bs, rk) = (dir.join("home"), dir.join("brainstem"), dir.join("keeper"));
        for d in [&home, &bs.join("agents"), &bs.join(".brainstem_data"), &rk] { std::fs::create_dir_all(d).unwrap(); }
        std::fs::write(bs.join("brainstem.py"), "# the engine; never edited\n").unwrap();
        std::fs::write(bs.join("soul.md"), "You are the person's AI.\n").unwrap();
        World { dir, home, bs, rk, port: free_port(), brainstem: None }
    }
    fn url(&self) -> String { format!("http://127.0.0.1:{}", self.port) }
    fn heal_cmd(&self) -> String { format!("python3 {} {} {} >/dev/null 2>&1", fake("fake_brainstem_api.py").display(), self.port, self.bs.join("agents").display()) }
    fn start_brainstem(&mut self) {
        let c = Command::new("python3").arg(fake("fake_brainstem_api.py")).arg(self.port.to_string()).arg(self.bs.join("agents"))
            .env("FAKE_BS_PIDFILE", self.dir.join("bs.pids")).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        self.brainstem = Some(c);
        assert!(wait_health(&self.url(), 45), "fake Brainstem came up");
    }
    fn stop_brainstem(&mut self) {
        if let Some(mut c) = self.brainstem.take() { let _ = c.kill(); let _ = c.wait(); }
        let end = Instant::now() + Duration::from_secs(5);
        while health(&self.url()) && Instant::now() < end { std::thread::sleep(Duration::from_millis(100)); }
    }
    fn cmd(&self, with_keeper: bool) -> Command {
        let mut c = Command::new(BIN);
        c.env_clear().env("HOME", &self.home).env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("OPENRAPPTER_BRAINSTEM_URL", self.url()).env("OPENRAPPTER_BRAINSTEM_DIR", &self.bs)
            .env("OPENRAPPTER_BRAINSTEM_AGENTS", self.bs.join("agents")).env("OPENRAPPTER_BRAINSTEM_DATA", self.bs.join(".brainstem_data"))
            .env("FAKE_RK_DIR", &self.rk).env("FAKE_RK_HEAL", self.heal_cmd()).env("FAKE_BRAINSTEM_AGENTS", self.bs.join("agents"))
            .env("OPENRAPPTER_BESIDE_PATH", self.dir.join("ais")).env("FAKE_BS_PIDFILE", self.dir.join("bs.pids")).stdin(Stdio::null());
        if with_keeper { c.env("OPENRAPPTER_KEEPER_BIN", fake("fake_rar_keeper.py")); }
        // Coverage runs (cargo llvm-cov) count what the program does in these tests too.
        for k in ["LLVM_PROFILE_FILE", "CARGO_LLVM_COV", "CARGO_LLVM_COV_TARGET_DIR"] { if let Ok(v) = std::env::var(k) { c.env(k, v); } }
        c
    }
    fn run(&self, with_keeper: bool, args: &[&str]) -> (i32, String) {
        let o = self.cmd(with_keeper).args(args).output().unwrap();
        (o.status.code().unwrap_or(-1), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    }
    fn calls(&self) -> String { std::fs::read_to_string(self.rk.join("calls.log")).unwrap_or_default() }
    /// The Brainstem's own files are exactly as they started (agents/ and .brainstem_data/ are its extension points).
    fn assert_brainstem_unpatched(&self) {
        assert_eq!(std::fs::read_to_string(self.bs.join("brainstem.py")).unwrap(), "# the engine; never edited\n");
        assert_eq!(std::fs::read_to_string(self.bs.join("soul.md")).unwrap(), "You are the person's AI.\n", "the Brainstem's soul is never replaced");
        for e in std::fs::read_dir(&self.bs).unwrap().flatten() {
            let t = e.file_name().to_string_lossy().to_string();
            assert!(["brainstem.py", "soul.md", "agents", ".brainstem_data"].contains(&t.as_str()), "OpenRappter added {t} to the Brainstem");
        }
    }
}
impl Drop for World {
    fn drop(&mut self) {
        self.stop_brainstem();
        // A Brainstem the keeper brought back is stopped too (by its own process number).
        for pid in std::fs::read_to_string(self.dir.join("bs.pids")).unwrap_or_default().lines() {
            let _ = Command::new("kill").arg(pid.trim()).status();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn free_port() -> u16 { std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() }
fn health(url: &str) -> bool { openrappter::mind::MindClient::with_timeout(url, Duration::from_secs(2)).health().is_ok() }
fn wait_health(url: &str, secs: u64) -> bool {
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end { if health(url) { return true; } std::thread::sleep(Duration::from_millis(100)); }
    false
}

#[test]
fn standalone_in_an_empty_home_with_only_the_brainstem_fake() {
    let mut w = World::new("standalone");
    w.start_brainstem();
    let (code, out) = w.run(false, &["--say", "hello there"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("FAKE-BRAINSTEM heard"), "the answer came from the Brainstem: {out}");
    let (_, about) = w.run(false, &["about"]);
    assert!(about.starts_with("Your AI lives on."), "the saying comes first: {about}");
    assert!(about.contains("Built on RAPP · Brainstem inside · RarKeeper inside"), "{about}");
    // The keeper is required: with none installed, one plain line and no crash.
    let (code, out) = w.run(false, &["stack", "--no-wait"]);
    assert_eq!((code, out.trim()), (3, "Your keeper isn't running"));
    w.assert_brainstem_unpatched();
}

#[test]
fn brainstem_down_mid_run_shows_one_line_asks_the_keeper_to_heal_and_recovers() {
    let mut w = World::new("heal");
    w.start_brainstem();
    assert_eq!(w.run(true, &["stack"]).0, 0);
    w.stop_brainstem();
    assert!(!health(&w.url()));
    // Without the keeper there is nothing to heal with: the one line at once, and still an answer.
    let started = Instant::now();
    let (code, out) = w.run(false, &["--say", "tell me something only a mind knows"]);
    assert_eq!(code, 0, "never a crash: {out}");
    assert!(out.starts_with("Your Brainstem isn't running."), "one plain line first: {out}");
    // A heal waits up to 90 s; well under that means it never waited (the bound allows a loaded CI machine).
    assert!(started.elapsed() < Duration::from_secs(45), "it never waits when there is nothing to heal with: {:?}", started.elapsed());
    // With the keeper: it is asked to ensure the Brainstem, which comes back, and OpenRappter recovers by itself.
    let (code, out) = w.run(true, &["stack"]);
    assert_eq!((code, out.trim()), (0, "All set. Your AI lives on."), "{}", w.calls());
    assert!(w.calls().contains("brainstem ensure"));
    assert!(wait_health(&w.url(), 5));
    let (_, out) = w.run(true, &["--say", "hello again"]);
    assert!(out.contains("FAKE-BRAINSTEM heard"), "recovered: {out}");
    w.assert_brainstem_unpatched();
}

#[test]
fn keeper_down_mid_run_is_healed_with_its_own_service_start() {
    let mut w = World::new("keeper");
    w.start_brainstem();
    std::fs::write(w.rk.join("down"), "").unwrap();
    let (code, out) = w.run(true, &["stack", "--no-wait"]);
    assert_eq!((code, out.trim()), (0, "All set. Your AI lives on."), "{out}\n{}", w.calls());
    assert!(w.calls().contains("service start"));
    assert!(!w.rk.join("down").exists());
}

#[test]
fn killing_openrappter_leaves_the_layers_below_healthy() {
    let mut w = World::new("isolation");
    w.start_brainstem();
    let mut serve = w.cmd(true).arg("--serve").stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    let mut mcp = w.cmd(true).arg("mcp").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    std::thread::sleep(Duration::from_millis(800));
    for c in [&mut serve, &mut mcp] { let _ = c.kill(); let _ = c.wait(); }
    assert!(health(&w.url()), "the Brainstem keeps running after OpenRappter is killed");
    let o = Command::new(fake("fake_rar_keeper.py")).arg("doctor").arg("--json").env("FAKE_RK_DIR", &w.rk).output().unwrap();
    assert!(o.status.success(), "the keeper still answers");
    w.assert_brainstem_unpatched();
}

fn rpc(child: &mut Child, out: &mut BufReader<std::process::ChildStdout>, msg: Value) -> Value {
    let stdin = child.stdin.as_mut().unwrap();
    writeln!(stdin, "{msg}").unwrap();
    stdin.flush().unwrap();
    let mut line = String::new();
    out.read_line(&mut line).unwrap();
    serde_json::from_str(&line).unwrap()
}

#[cfg(unix)]
#[test]
fn the_mcp_server_matches_its_published_contract() {
    let mut w = World::new("mcp");
    w.start_brainstem();
    let contract: Value = serde_json::from_str(&std::fs::read_to_string(root().join("contracts/openrappter-mcp.v1.json")).unwrap()).unwrap();
    let mut c = w.cmd(true).arg("mcp").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut out = BufReader::new(c.stdout.take().unwrap());
    let init = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}}));
    assert_eq!(init["result"]["serverInfo"]["name"], "openrappter");
    assert!(init["result"]["instructions"].as_str().unwrap().starts_with("Your AI lives on."));
    let list = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}));
    assert_eq!(list["result"]["tools"], contract["tools"], "tools/list is exactly the contract");
    for t in contract["tools"].as_array().unwrap() {
        assert!(t["description"].as_str().unwrap().contains("When to use:"), "{}", t["name"]);
        assert_eq!(t["inputSchema"]["type"], "object");
    }
    let chat = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "chat", "arguments": {"message": "hi"}}}));
    assert_eq!(chat["result"]["isError"], false, "{chat}");
    assert!(chat["result"]["content"][0]["text"].as_str().unwrap().contains("FAKE-BRAINSTEM heard: hi"));
    let st = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "status", "arguments": {}}}));
    assert!(st["result"]["structuredContent"]["lines"][0].as_str().unwrap().starts_with("Your Brainstem is running"), "{st}");
    // A decision only the person may make is refused for an AI; a keeper question can be answered for them.
    let needs = w.home.join(".openrappter/needs");
    std::fs::create_dir_all(&needs).unwrap();
    std::fs::write(needs.join("d1.json"), json!({"id": "d1", "title": "Ship it?", "opts": [{"label": "Yes", "rec": true}, {"label": "No"}], "source": "decide", "created": 1}).to_string()).unwrap();
    std::fs::write(needs.join("keeper-k1.json"), json!({"id": "keeper-k1", "title": "Sign in?", "opts": [{"label": "Sign in", "rec": true}, {"label": "Later"}], "source": "keeper", "keeper_id": "k1", "created": 1}).to_string()).unwrap();
    let n = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "needs", "arguments": {}}}));
    assert_eq!(n["result"]["structuredContent"]["open"].as_array().unwrap().len(), 2, "{n}");
    let no = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "answer", "arguments": {"id": "d1", "label": "Yes"}}}));
    assert_eq!(no["result"]["isError"], true);
    let yes = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "answer", "arguments": {"id": "keeper-k1", "label": "Later"}}}));
    assert_eq!(yes["result"]["isError"], false, "{yes}");
    let a: Value = serde_json::from_str(&std::fs::read_to_string(needs.join("keeper-k1.answer.json")).unwrap()).unwrap();
    assert_eq!((a["label"].as_str(), a["by"].as_str()), (Some("Later"), Some("mcp")));
    let bad = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 8, "method": "tools/call", "params": {"name": "nope", "arguments": {}}}));
    assert_eq!(bad["error"]["code"], -32602);
    // Every tool in the contract answers through its lower layer (the recorded keeper, a stand-in AI).
    let ais = w.dir.join("ais");
    std::fs::create_dir_all(&ais).unwrap();
    std::fs::write(ais.join("claude"), "#!/bin/sh\necho \"claude did: $2\"\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(ais.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
    let card = root().join("rappter/deck").read_dir().unwrap().flatten().map(|e| e.path()).find(|p| p.to_string_lossy().contains(".py.card.")).unwrap();
    assert!(std::process::Command::new(fake("fake_rar_keeper.py")).arg("adopt").arg(&card).env("FAKE_RK_DIR", &w.rk).output().unwrap().status.success());
    let call = |c: &mut Child, out: &mut BufReader<std::process::ChildStdout>, id: u64, name: &str, args: Value| rpc(c, out, json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": name, "arguments": args}}));
    let cards = call(&mut c, &mut out, 9, "cards", json!({}));
    assert_eq!(cards["result"]["isError"], false, "{cards}");
    assert!(cards["result"]["structuredContent"]["decks"].as_array().is_some_and(|d| !d.is_empty()), "{cards}");
    let used = call(&mut c, &mut out, 10, "deck_use", json!({"deck": "Hatchling"}));
    assert_eq!(used["result"]["isError"], false, "{used}");
    let summoned = call(&mut c, &mut out, 11, "summon", json!({"card": "BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE"}));
    assert_eq!(summoned["result"]["isError"], false, "{summoned}");
    let wrong = call(&mut c, &mut out, 12, "summon", json!({"card": "two words"}));
    assert_eq!(wrong["result"]["isError"], true, "{wrong}");
    let ai = call(&mut c, &mut out, 13, "ais", json!({}));
    assert!(ai["result"]["structuredContent"]["ais"].as_array().unwrap().iter().any(|x| x["ai"] == "claude"), "{ai}");
    let h = call(&mut c, &mut out, 14, "handoff", json!({"ai": "claude", "task": "tidy"}));
    assert_eq!(h["result"]["structuredContent"]["answer"].as_str().map(str::trim), Some("claude did: tidy"), "{h}");
    let none = call(&mut c, &mut out, 15, "handoff", json!({"ai": "nobody", "task": "x"}));
    assert_eq!(none["result"]["isError"], true);
    let p = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 16, "method": "ping"}));
    assert_eq!(p["result"], json!({}));
    let m = rpc(&mut c, &mut out, json!({"jsonrpc": "2.0", "id": 17, "method": "nope"}));
    assert_eq!(m["error"]["code"], -32601);
    // A notification gets no answer, and garbage gets a parse error (the next line read is the parse error).
    let stdin = c.stdin.as_mut().unwrap();
    writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();
    writeln!(stdin, "not json").unwrap();
    stdin.flush().unwrap();
    let mut line = String::new(); out.read_line(&mut line).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["error"]["code"], -32700);
    // Once the other AI hangs up, the server ends on its own.
    drop(c.stdin.take());
    let end = Instant::now() + Duration::from_secs(10);
    while c.try_wait().unwrap().is_none() && Instant::now() < end { std::thread::sleep(Duration::from_millis(50)); }
    assert!(c.try_wait().unwrap().is_some_and(|s| s.success()), "mcp ends cleanly when its input closes");
}

#[test]
fn the_contract_file_is_what_the_program_publishes() {
    let o = Command::new(BIN).arg("contract").output().unwrap();
    let live: Value = serde_json::from_slice(&o.stdout).unwrap();
    let file: Value = serde_json::from_str(&std::fs::read_to_string(root().join("contracts/openrappter-mcp.v1.json")).unwrap()).unwrap();
    assert_eq!(live, file, "regenerate with: openrappter contract > contracts/openrappter-mcp.v1.json, and note it in CHANGELOG.md");
}

#[test]
fn uninstalling_openrappter_loses_nothing_the_person_had() {
    let w = World::new("carry");
    let h = w.home.join(".openrappter");
    let files = [("chats/openrappter-2026-12-14.json", "[{\"role\":\"user\",\"content\":\"remember the dentist\"}]"),
        ("settings.json", "{\"creatureName\":\"Rex\"}"), ("boards/answered.json", "{\"d1\":\"Yes\"}"),
        ("needs/d1.answer.json", "{\"id\":\"d1\",\"label\":\"Yes\"}"), ("memory/127.0.0.1-7071.txt", "likes tea\n"),
        ("companions/default/chat.jsonl", "{\"q\":\"hi\"}\n"), ("rappter/soul.md", "# Your rappter\n")];
    for (p, t) in files { let f = h.join(p); std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(f, t).unwrap(); }
    std::fs::write(h.join("settings.token"), "secret").unwrap();
    std::fs::write(h.join("chats/.copilot_session"), "secret").unwrap();
    let (code, out) = w.run(false, &["carry"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.starts_with("Your AI lives on"), "{out}");
    // Uninstall: OpenRappter's own folder is gone.
    std::fs::remove_dir_all(&h).unwrap();
    let kept = w.bs.join(".brainstem_data/kept");
    for (p, t) in files { assert_eq!(std::fs::read_to_string(kept.join(p)).unwrap(), t, "{p} is kept in the person's Brainstem data"); }
    assert!(!kept.join("settings.token").exists() && !kept.join("chats/.copilot_session").exists(), "no secrets are kept");
    assert!(std::fs::read_to_string(kept.join("README.md")).unwrap().starts_with("# Kept\n\nYour AI lives on."));
    // A new install gets everything back.
    let (code, _) = w.run(false, &["carry", "--restore"]);
    assert_eq!(code, 0);
    for (p, t) in files { assert_eq!(std::fs::read_to_string(h.join(p)).unwrap(), t); }
    w.assert_brainstem_unpatched();
}

#[test]
fn connect_registers_with_other_ais_and_disconnect_restores_their_settings_byte_for_byte() {
    let w = World::new("connect");
    let h = &w.home;
    let copilot = "{\n  \"mcpServers\": {\n    \"github\": {\"type\": \"http\", \"url\": \"https://example.invalid/mcp\"}\n  }\n}\n";
    let claude = "{\"numStartups\": 3, \"projects\": {\"/x\": {\"mcpServers\": {}}}, \"theme\": \"dark\"}";
    let codex = "model = \"o3\"\n\n[mcp_servers.other]\ncommand = \"other\"\n";
    std::fs::create_dir_all(h.join(".copilot")).unwrap(); std::fs::write(h.join(".copilot/mcp-config.json"), copilot).unwrap();
    std::fs::write(h.join(".claude.json"), claude).unwrap();
    std::fs::create_dir_all(h.join(".codex")).unwrap(); std::fs::write(h.join(".codex/config.toml"), codex).unwrap();
    std::fs::create_dir_all(h.join(".gemini")).unwrap();
    let (_, dry) = w.run(false, &["connect", "--all", "--dry-run"]);
    assert!(dry.contains("would add"), "{dry}");
    assert_eq!(std::fs::read_to_string(h.join(".copilot/mcp-config.json")).unwrap(), copilot, "a dry run changes nothing");
    let (code, out) = w.run(false, &["connect", "--all"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&std::fs::read_to_string(h.join(".copilot/mcp-config.json")).unwrap()).unwrap();
    assert_eq!(v["mcpServers"]["openrappter"]["args"], json!(["mcp"]));
    assert_eq!(v["mcpServers"]["github"]["url"], "https://example.invalid/mcp");
    let c: Value = serde_json::from_str(&std::fs::read_to_string(h.join(".claude.json")).unwrap()).unwrap();
    assert!(c["mcpServers"]["openrappter"].is_object() && c["projects"]["/x"]["mcpServers"].as_object().unwrap().is_empty());
    assert!(std::fs::read_to_string(h.join(".codex/config.toml")).unwrap().contains("[mcp_servers.openrappter]"));
    assert!(h.join(".gemini/settings.json").is_file());
    let (code, out) = w.run(false, &["disconnect", "--all"]);
    assert_eq!(code, 0, "{out}");
    assert_eq!(std::fs::read_to_string(h.join(".copilot/mcp-config.json")).unwrap(), copilot);
    assert_eq!(std::fs::read_to_string(h.join(".claude.json")).unwrap(), claude);
    assert_eq!(std::fs::read_to_string(h.join(".codex/config.toml")).unwrap(), codex);
    assert!(!h.join(".gemini/settings.json").exists(), "a file connect made is gone again");
}

#[test]
fn a_config_changed_since_connect_loses_only_openrappters_entry() {
    let w = World::new("connect2");
    let h = &w.home;
    std::fs::create_dir_all(h.join(".codex")).unwrap();
    std::fs::write(h.join(".codex/config.toml"), "model = \"o3\"\n").unwrap();
    assert_eq!(w.run(false, &["connect", "codex"]).0, 0);
    let mut t = std::fs::read_to_string(h.join(".codex/config.toml")).unwrap();
    t.push_str("\n[mcp_servers.later]\ncommand = \"later\"\n");
    std::fs::write(h.join(".codex/config.toml"), &t).unwrap();
    assert_eq!(w.run(false, &["disconnect", "codex"]).0, 0);
    let after = std::fs::read_to_string(h.join(".codex/config.toml")).unwrap();
    assert!(!after.contains("openrappter") && after.contains("[mcp_servers.later]") && after.starts_with("model = \"o3\""), "{after}");
}

#[test]
fn the_kernel_copy_migration_moves_agents_and_undo_puts_back_exactly() {
    let w = World::new("migrate");
    let k = w.home.join(".openrappter/kernel/src/rapp_brainstem/agents");
    std::fs::create_dir_all(&k).unwrap();
    std::fs::write(k.join("steward_agent.py"), "class Steward: pass\n").unwrap();
    std::fs::write(k.join("rar_keeper_agent.py"), "keeper's own\n").unwrap();
    std::fs::write(k.join("clock_agent.py"), "mine\n").unwrap();
    std::fs::write(w.bs.join("agents/clock_agent.py"), "theirs\n").unwrap();
    let (_, plan) = w.run(false, &["migrate"]);
    assert!(plan.contains("move steward_agent.py") && plan.contains("leave both") && plan.contains("RarKeeper looks after"), "{plan}");
    let (code, out) = w.run(false, &["migrate", "--apply"]);
    assert_eq!(code, 0, "{out}");
    assert_eq!(std::fs::read_to_string(w.bs.join("agents/steward_agent.py")).unwrap(), "class Steward: pass\n");
    assert_eq!(std::fs::read_to_string(w.bs.join("agents/clock_agent.py")).unwrap(), "theirs\n", "never replaced");
    assert!(!k.join("steward_agent.py").exists() && k.join("rar_keeper_agent.py").exists() && k.join("clock_agent.py").exists());
    let id = out.split("--undo ").nth(1).unwrap().trim().to_string();
    let (code, out) = w.run(false, &["migrate", "--undo", &id]);
    assert_eq!(code, 0, "{out}");
    assert_eq!(std::fs::read_to_string(k.join("steward_agent.py")).unwrap(), "class Steward: pass\n");
    let left: Vec<String> = std::fs::read_dir(w.bs.join("agents")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    assert_eq!(left, vec!["clock_agent.py".to_string()], "the Brainstem is back as it was");
    w.assert_brainstem_unpatched();
}

#[test]
fn the_rappter_hatches_through_the_keeper_with_its_starter_deck() {
    let mut w = World::new("rappter");
    w.start_brainstem();
    let (code, out) = w.run(true, &["rappter"]);
    assert_eq!(code, 0, "{out}\n{}", w.calls());
    assert!(out.contains("Your rappter is ready"), "{out}");
    let calls = w.calls();
    for step in ["rars", "init", "adopt", "deck-use Hatchling", "carry export"] { assert!(calls.contains(step), "{step} in {calls}"); }
    // The keeper shed the bare agents into the Brainstem: byte for byte the starter agents.
    for f in ["shelf_agent.py", "controller_shelf_agent.py", "show_page_agent.py"] {
        assert_eq!(std::fs::read(w.bs.join("agents").join(f)).unwrap(), std::fs::read(root().join("agents").join(f)).unwrap(), "{f}");
    }
    // The rappter's soul lives in OpenRappter, not in the Brainstem.
    assert!(std::fs::read_to_string(w.home.join(".openrappter/rappter/soul.md")).unwrap().starts_with("# Your rappter"));
    let (_, again) = w.run(true, &["rappter"]);
    assert!(again.contains("Your rappter lives in"), "{again}");
    // The card table and summoning go through the keeper.
    let (code, out) = w.run(true, &["cards"]);
    assert_eq!(code, 0, "{out}");
    let page = std::fs::read_to_string(w.home.join(".openrappter/ui/cards.html")).unwrap();
    for n in ["Shelf", "Controller Shelf", "Show Page", "Hatchling", "Your AI lives on."] { assert!(page.contains(n), "{n}"); }
    let (_, s) = w.run(true, &["--say", "summon badge glow fridge stead pulsar valor rune"]);
    assert!(s.contains("Summoned"), "{s}");
    assert!(w.calls().contains("summon BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE"));
    w.assert_brainstem_unpatched();
}

#[test]
fn someone_who_already_has_a_rar_keeps_it_as_their_rappter() {
    let w = World::new("existing");
    std::fs::write(w.rk.join("rars.json"), json!({"rars": [{"id": "me/rar", "home": true, "agents": 4}], "muted": []}).to_string()).unwrap();
    // Their agents are filed as cards (the keeper re-shells every agent it files), so their AI is already there.
    std::fs::write(w.rk.join("cards.json"), json!([{"stem": "weather_agent", "deck": null, "file": "weather_agent.py.card", "source": "x"}]).to_string()).unwrap();
    let (code, out) = w.run(true, &["rappter"]);
    assert_eq!((code, out.trim()), (0, "Your rappter lives in me/rar."));
    let calls = w.calls();
    assert!(!calls.contains("adopt") && !calls.contains("deck-use"), "nothing in an existing RAR is replaced");
    assert!(!calls.lines().any(|l| l.starts_with("init")), "the keeper's first-run setup never runs again for someone who has a RAR: {calls}");
}

#[test]
fn the_keepers_questions_become_decision_cards_and_answers_go_back() {
    let dir = root().join("target").join("stack-tests").join(format!("needs-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let qs = openrappter::keeper::questions_from(&json!({"open": [{"id": "signin-1", "key": "signin", "asked": "2026-12-14T10:00:00Z", "sentence": "Your Brainstem needs you to sign in again.", "buttons": [{"label": "Sign in", "then": null}, {"label": "Later", "then": null}]}]}));
    let (added, _, _) = openrappter::keeper::sync_cards(&dir, &qs, &|_, _| true);
    assert_eq!(added, 1);
    let q = openrappter::needs::NeedsQueue::new(Some(dir.clone()));
    let card = q.needs.iter().find(|n| n.id == "keeper-signin-1").expect("a decision card");
    assert!(card.is_decision() && card.waits_for_click() && card.opts[0].rec == Some(true));
    std::fs::write(dir.join("keeper-signin-1.answer.json"), json!({"id": "keeper-signin-1", "label": "Sign in"}).to_string()).unwrap();
    let passed = std::sync::Mutex::new(vec![]);
    let (_, n, removed) = openrappter::keeper::sync_cards(&dir, &qs, &|id, l| { passed.lock().unwrap().push((id.to_string(), l.to_string())); true });
    assert_eq!((n, removed), (1, 1));
    assert_eq!(passed.into_inner().unwrap(), vec![("signin-1".to_string(), "Sign in".to_string())]);
    // A question the keeper has settled disappears (U7).
    openrappter::keeper::sync_cards(&dir, &qs, &|_, _| true);
    let (_, _, gone) = openrappter::keeper::sync_cards(&dir, &[], &|_, _| true);
    assert_eq!(gone, 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_keep_panel_reads_the_keepers_log_and_undo_goes_through_it() {
    let w = World::new("keep");
    std::fs::write(w.rk.join("log.json"), json!({"entries": [{"id": "a1", "action": "file", "rar": "your RAR", "files": ["x_agent.py", "y_agent.py"], "undone": false}]}).to_string()).unwrap();
    let (code, out) = w.run(true, &["keep"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("Filed 2 agents in your RAR") && out.contains("openrappter keep undo a1"), "{out}");
    let (code, out) = w.run(true, &["keep", "undo", "a1"]);
    assert_eq!((code, out.trim()), (0, "Undone."));
    assert!(w.calls().contains("undo a1"));
    let (code, out) = w.run(false, &["keep"]);
    assert_eq!((code, out.trim()), (3, "Your keeper isn't running"));
}

#[cfg(unix)]
#[test]
fn work_is_handed_to_another_ai_in_a_folder_of_its_own() {
    let w = World::new("handoff");
    let ais = w.dir.join("ais");
    std::fs::create_dir_all(&ais).unwrap();
    std::fs::write(ais.join("claude"), "#!/bin/sh\necho \"claude did: $2 in $(basename $(pwd))\"\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(ais.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
    let (_, list) = w.run(false, &["handoff"]);
    assert!(list.contains("claude: Claude Code"), "{list}");
    let (code, out) = w.run(false, &["handoff", "claude", "tidy my notes"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.starts_with("claude did: tidy my notes in claude-"), "{out}");
}

#[test]
fn the_layer_and_brand_lints_are_clean() {
    for s in ["scripts/layer_lint.py", "scripts/brand_lint.py"] {
        let o = Command::new("python3").arg(root().join(s)).output().unwrap();
        assert!(o.status.success(), "{s}:\n{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    }
}

#[test]
fn the_layer_lint_catches_a_brainstem_path_outside_the_client() {
    let dir = root().join("target").join("stack-tests").join(format!("lint-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("src")).unwrap();
    std::fs::write(dir.join("src/x.rs"), "fn f() -> &'static str { \"/home/user/.brainstem/src/rapp_brainstem/agents\" }\n").unwrap();
    let o = Command::new("python3").arg(root().join("scripts/layer_lint.py")).arg(&dir).output().unwrap();
    assert!(!o.status.success(), "a Brainstem path outside src/brainstem.rs must fail the gate");
    let _ = std::fs::remove_dir_all(&dir);
}
