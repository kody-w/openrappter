//! Integration tests: the real binary in a fake HOME, against the recorded Brainstem fake
//! (tests/fixtures/fake_brainstem.py). Nothing here touches the real home folder or any real Brainstem.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_rar-keeper");

fn fixture() -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fake_brainstem.py") }
fn python() -> &'static str { if cfg!(windows) { "python" } else { "python3" } }

fn free_port() -> u16 { std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() }

struct Home { dir: PathBuf, port: u16 }

impl Home {
    fn new(name: &str) -> Home {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Home { dir, port: free_port() }
    }
    fn kernel(&self) -> PathBuf { self.dir.join(".brainstem/src/rapp_brainstem") }
    fn url(&self) -> String { format!("http://127.0.0.1:{}", self.port) }
    /// Config pointing RarKeeper at this home's fake Brainstem (never a real port).
    fn configure(&self, extra: Value) {
        let start = format!("{} {} {} {}", python(), fixture().display(), self.port, self.kernel().display());
        let mut cfg = json!({"brainstem": {"url": self.url(), "start": start, "keeper": "rar-keeper"}});
        for (k, v) in extra.as_object().unwrap() { cfg[k] = v.clone(); }
        write(&self.dir.join(".rar-keeper/config.json"), &serde_json::to_string_pretty(&cfg).unwrap());
    }
    /// A Brainstem install: kernel folder, soul, memory and one agent.
    fn install_brainstem(&self, soul: &str) {
        let k = self.kernel();
        write(&k.join("brainstem.py"), "# stand-in kernel\n");
        write(&k.join("soul.md"), &format!("{soul}\nBe kind.\n"));
        write(&k.join(".brainstem_data/memory/facts.json"), "{\"likes\": \"tea\"}\n");
        write(&k.join("agents/hello_agent.py"), GOOD_AGENT);
    }
    fn cmd(&self, args: &[&str]) -> Command {
        let mut c = Command::new(BIN);
        c.args(args).env("HOME", &self.dir).env("USERPROFILE", &self.dir).env_remove("RAR_KEEPER_STATE")
            .env("RAR_KEEPER_OFFLINE", "1").env("RAR_KEEPER_HEALTH_WAIT", "20").env_remove("RAR_KEEPER_NO_BRAINSTEM")
            .env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@example.com").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@example.com");
        c
    }
    fn run(&self, args: &[&str]) -> (i32, Value, String) {
        let mut a: Vec<&str> = args.to_vec();
        a.push("--json");
        let o = self.cmd(&a).output().unwrap();
        let v: Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|_| panic!("not JSON from {args:?}: {}\n{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)));
        (o.status.code().unwrap_or(-1), v, String::from_utf8_lossy(&o.stderr).to_string())
    }
    fn healthy(&self) -> bool {
        std::net::TcpStream::connect_timeout(&format!("127.0.0.1:{}", self.port).parse().unwrap(), Duration::from_millis(300)).is_ok()
            && http_get(self.port, "/health").map(|v| v["status"] == "ok").unwrap_or(false)
    }
    fn wait_healthy(&self, secs: u64) -> bool {
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end { if self.healthy() { return true; } std::thread::sleep(Duration::from_millis(200)); }
        false
    }
    fn spawn_fake(&self) -> Child {
        let c = Command::new(python()).arg(fixture()).arg(self.port.to_string()).arg(self.kernel()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        assert!(self.wait_healthy(20), "fake Brainstem didn't start");
        c
    }
    fn pid_file(&self) -> Option<u32> {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(self.dir.join(".rar-keeper/brainstem.pid.json")).ok()?).ok()?;
        v["pid"].as_u64().map(|p| p as u32)
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        if let Some(pid) = self.pid_file() { kill(pid); }
    }
}

fn kill(pid: u32) {
    if cfg!(windows) { let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/F"]).output(); }
    else { let _ = Command::new("kill").arg(pid.to_string()).output(); }
}

fn write(p: &Path, s: &str) { std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(p, s).unwrap(); }

fn http_get(port: u16, path: &str) -> Option<Value> {
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    write!(s, "GET {path} HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n").ok()?;
    let mut buf = String::new();
    std::io::Read::read_to_string(&mut s, &mut buf).ok()?;
    serde_json::from_str(buf.split("\r\n\r\n").nth(1)?).ok()
}

const GOOD_AGENT: &str = "from agents.basic_agent import BasicAgent\n\n__manifest__ = {\n    \"schema\": \"rapp-agent/1.0\",\n    \"name\": \"@me/hello_agent\",\n    \"version\": \"1.0.0\",\n    \"display_name\": \"Hello\",\n    \"description\": \"Says hello.\",\n    \"author\": \"me\",\n    \"tags\": [],\n    \"category\": \"core\",\n}\n\n\nclass HelloAgent(BasicAgent):\n    def perform(self, **kwargs):\n        return \"hello\"\n";
const ODD_AGENT: &str = "def run():\n    return 'not RAPP'\n";

/// A home with a fake Brainstem running and RarKeeper set up (own local RAR, no service).
fn ready(name: &str, soul: &str) -> (Home, Child) {
    let h = Home::new(name);
    h.install_brainstem(soul);
    h.configure(json!({}));
    let fake = h.spawn_fake();
    let (code, v, err) = h.run(&["init", "--no-service"]);
    assert_eq!(code, 0, "{v}\n{err}");
    (h, fake)
}

fn home_rar(h: &Home) -> PathBuf { h.dir.join(".rar-keeper/home-rar") }

// ---- provider contract -------------------------------------------------------------------------------------------

#[test]
fn contract_envelope_exit_codes_and_data_keys() {
    let contract: Value = serde_json::from_str(include_str!("../contracts/rar-keeper.v1.json")).unwrap();
    let (h, mut fake) = ready("contract", "I am the contract test.");
    for (cmd, keys) in contract["cli"]["data"].as_object().unwrap() {
        if cmd == "ask" || cmd == "disconnect" { continue; }
        let words: Vec<&str> = cmd.split(' ').collect();
        let mut args = words.clone();
        if cmd == "adopt" || cmd == "connect" { args.push("--dry-run"); }
        let (code, v, _) = h.run(&args);
        assert_eq!(v["schema"], "rar-keeper/1", "{cmd}");
        assert_eq!(v["exit"], code, "{cmd}");
        assert!([0, 1, 2, 3, 4].contains(&code), "{cmd}: exit {code}");
        if cmd == "undo" { continue; }
        for k in keys.as_array().unwrap() { assert!(v["data"].get(k.as_str().unwrap()).is_some(), "{cmd} lacks data.{k}: {v}"); }
    }
    let (code, v, _) = h.run(&["no-such-command"]);
    assert_eq!(code, 0);
    assert!(v["data"]["commands"].is_array(), "unknown command prints help");
    let _ = fake.kill();
}

// ---- consumer contract (against the recorded Brainstem fake) -----------------------------------------------------

#[test]
fn consumer_ask_status_and_sign_in() {
    let (h, mut fake) = ready("consumer", "I am the consumer test.");
    let (code, v, _) = h.run(&["ask", "how many agents do I have?"]);
    assert_eq!(code, 0, "{v}");
    assert!(v["data"]["answer"].as_str().unwrap().contains("how many agents do I have?"));
    let (_, s, _) = h.run(&["brainstem", "status"]);
    assert_eq!(s["data"]["healthy"], true);
    assert_eq!(s["data"]["signed_in"], true);
    let _ = fake.kill();
    std::thread::sleep(Duration::from_millis(300));
    let mut signed_out = Command::new(python()).arg(fixture()).arg(h.port.to_string()).env("FAKE_BRAINSTEM_SIGNED_OUT", "1").stdout(Stdio::null()).spawn().unwrap();
    assert!(h.wait_healthy(20));
    let (code, s, _) = h.run(&["brainstem", "ensure"]);
    assert_eq!(code, 3, "sign-in needed is exit 3: {s}");
    assert!(s["data"]["status"]["signed_in"] == false);
    let _ = signed_out.kill();
    let _ = signed_out.wait();
}

// ---- filing, RAPP, undo, idempotence ----------------------------------------------------------------------------

#[test]
fn filing_marks_rapp_and_undo_restores() {
    let (h, mut fake) = ready("filing", "I am the filing test.");
    write(&h.dir.join("src/proj/good_agent.py"), &GOOD_AGENT.replace("hello_agent", "good_agent"));
    write(&h.dir.join("src/proj/odd_agent.py"), ODD_AGENT);
    let roots = h.dir.join("src").to_string_lossy().to_string();
    let (code, v, _) = h.run(&["adopt", "--roots", &roots]);
    assert_eq!(code, 0, "{v}");
    let filed = v["data"]["filed"].as_array().unwrap();
    assert_eq!(filed.len(), 2, "{v}");
    let rapp = |n: &str| filed.iter().find(|f| f["name"] == n).unwrap()["rapp"].clone();
    assert_eq!(rapp("good_agent.py"), true);
    assert_eq!(rapp("odd_agent.py"), false, "non-RAPP files are filed, marked");
    let odd = filed.iter().find(|f| f["name"] == "odd_agent.py").unwrap()["file"].as_str().unwrap().to_string();
    assert_eq!(std::fs::read_to_string(home_rar(&h).join(&odd)).unwrap(), ODD_AGENT, "filed unchanged");
    let (_, again, _) = h.run(&["adopt", "--roots", &roots]);
    assert_eq!(again["data"]["filed"].as_array().unwrap().len(), 0, "filing twice files nothing new");
    let (code, u, _) = h.run(&["undo", "--last"]);
    assert_eq!(code, 0, "{u}");
    assert!(!home_rar(&h).join(&odd).exists(), "undo takes the filing back out");
    assert!(h.dir.join("src/proj/odd_agent.py").exists(), "originals are never touched");
    let _ = fake.kill();
}

// ---- new RAR ----------------------------------------------------------------------------------------------------

#[test]
fn a_new_rar_has_a_working_keeper() {
    let (h, mut fake) = ready("newrar", "I am the new-RAR test.");
    let dir = h.dir.join("made-rar");
    let (code, v, _) = h.run(&["new-rar", "made-rar", "--dir", &dir.to_string_lossy(), "--owner", "someone"]);
    assert_eq!(code, 0, "{v}");
    let wrapper = dir.join("agents/@someone/rar_keeper_agent.py");
    assert!(wrapper.is_file());
    assert!(dir.join("orphans/index.json").is_file());
    for action in ["rars", "orphans"] {
        let o = Command::new(python()).arg(&wrapper).arg(action).env("HOME", &h.dir).env("RAR_KEEPER_BIN", BIN).env("RAR_KEEPER_OFFLINE", "1").output().unwrap();
        assert_eq!(o.status.code(), Some(0), "{action}: {}", String::from_utf8_lossy(&o.stderr));
        assert!(!o.stdout.is_empty(), "{action} answers in words");
    }
    let _ = fake.kill();
}

// ---- Brainstem: ensure, heal, update ------------------------------------------------------------------------------

#[test]
fn ensure_installs_on_an_empty_home_and_leaves_an_existing_one_alone() {
    let h = Home::new("ensure-empty");
    h.configure(json!({}));
    let stub = h.dir.join("stub-installer.sh");
    // Like the real one: asks on the terminal, says "installed!", then would run in the foreground forever.
    write(&stub, "#!/bin/bash\nread -p 'Continue? [Y/n] ' a < /dev/tty\nK=\"$HOME/.brainstem/src/rapp_brainstem\"\nmkdir -p \"$K/agents\"\necho '# kernel' > \"$K/brainstem.py\"\necho 'Stub soul' > \"$K/soul.md\"\necho \"$a $*\" > \"$HOME/answered\"\necho 'RAPP Brainstem v1 installed!'\nsleep 600\n");
    let t = Instant::now();
    let o = h.cmd(&["brainstem", "ensure", "--json"]).env("RAR_KEEPER_INSTALLER", &stub).output().unwrap();
    let v: Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&o.stderr)));
    assert_eq!(v["data"]["action"], "installed", "{v}");
    assert!(t.elapsed() < Duration::from_secs(60), "stopped after it said installed, didn't wait on the foreground launch");
    let answered = std::fs::read_to_string(h.dir.join("answered")).unwrap();
    assert!(answered.starts_with("y --version "), "answered its question through a terminal, and pinned the Brainstem: {answered}");
    assert!(h.kernel().join("agents/rar_keeper_agent.py").is_file(), "the keeper is registered with the Brainstem");
    assert!(h.wait_healthy(20));
    let before = std::fs::read(h.kernel().join("soul.md")).unwrap();
    let (code, again, _) = h.run(&["brainstem", "ensure"]);
    assert_eq!(code, 0);
    assert_eq!(again["data"]["action"], "none", "an existing, healthy Brainstem is left alone");
    assert_eq!(std::fs::read(h.kernel().join("soul.md")).unwrap(), before);
}

#[test]
fn lower_layer_down_mid_run_says_one_line_heals_and_recovers() {
    let (h, _fake) = ready("heal", "I am the heal test.");
    let (_, s, _) = h.run(&["brainstem", "stop"]);
    let _ = s;
    let mut fake = _fake;
    let _ = fake.kill();
    let _ = fake.wait();
    assert!(!h.healthy(), "Brainstem is down");
    let (code, v, err) = h.run(&["ask", "are you there?"]);
    assert_eq!(code, 0, "recovered by itself: {v}\n{err}");
    let lines: Vec<&str> = err.lines().filter(|l| l.contains("Brainstem")).collect();
    assert_eq!(lines.len(), 1, "exactly one plain status line: {err}");
    assert!(lines[0].contains("isn't answering"), "{err}");
    assert!(h.healthy(), "healed through its own start, not reimplemented");
}

#[test]
fn keeper_brings_a_stopped_brainstem_back_within_two_minutes() {
    let (h, mut fake) = ready("supervise", "I am the supervise test.");
    let _ = fake.kill();
    let _ = fake.wait();
    let t = Instant::now();
    let (code, v, _) = h.run(&["serve", "--once"]);
    assert_eq!(code, 0, "{v}");
    assert!(h.wait_healthy(120));
    assert!(t.elapsed() < Duration::from_secs(120));
}

#[test]
fn a_failed_update_rolls_back_and_stays_healthy() {
    let (h, mut fake) = ready("rollback", "I am the rollback test.");
    let src = h.dir.join(".brainstem/src");
    let git = |a: &[&str]| { let o = Command::new("git").args(a).current_dir(&src).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@e").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@e").output().unwrap(); String::from_utf8_lossy(&o.stdout).trim().to_string() };
    git(&["init", "-q"]);
    git(&["add", "-A"]);
    git(&["commit", "-q", "-m", "official"]);
    let before = git(&["rev-parse", "HEAD"]);
    let stub = h.dir.join("bad-installer.sh");
    write(&stub, &format!("#!/bin/sh\ncd '{}'\necho broken > rapp_brainstem/brainstem.py\ngit -c user.name=t -c user.email=t@e commit -qam broken\nexit 1\n", src.display()));
    let _ = fake.kill();
    let _ = fake.wait();
    let _ = h.run(&["brainstem", "start"]);
    assert!(h.wait_healthy(20));
    let o = h.cmd(&["brainstem", "update", "--json"]).env("RAR_KEEPER_INSTALLER", &stub).output().unwrap();
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["data"]["rolled_back"], true, "{v}");
    assert_eq!(git(&["rev-parse", "HEAD"]), before, "back on the official commit");
    assert!(h.wait_healthy(30), "healthy after the rollback");
}

#[test]
fn removing_the_keeper_leaves_the_brainstem_running() {
    let (h, mut fake) = ready("isolation", "I am the isolation test.");
    let mut serve = h.cmd(&["serve"]).env("RAR_KEEPER_TICK", "1").stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    std::thread::sleep(Duration::from_secs(2));
    let _ = serve.kill();
    let _ = serve.wait();
    let (code, v, _) = h.run(&["uninstall", "--yes"]);
    assert_eq!(code, 0, "{v}");
    assert!(h.healthy(), "the Brainstem keeps running without RarKeeper");
    let _ = fake.kill();
}

// ---- connect / disconnect --------------------------------------------------------------------------------------

#[test]
fn disconnect_restores_configs_byte_for_byte() {
    let (h, mut fake) = ready("connect", "I am the connect test.");
    let cursor = h.dir.join(".cursor/mcp.json");
    let original = b"{\n  \"mcpServers\": {\"other\": {\"command\": \"x\"}},\n    \"keep\":   [1,2,3]\n}\n".to_vec();
    std::fs::create_dir_all(cursor.parent().unwrap()).unwrap();
    std::fs::write(&cursor, &original).unwrap();
    let codex = h.dir.join(".codex/config.toml");
    write(&codex, "model = \"x\"\n");
    let generic = h.dir.join(".someai/mcp.json");
    write(&generic, "{\"mcpServers\": {}}");
    std::fs::create_dir_all(h.dir.join(".gemini")).unwrap();
    let (code, v, _) = h.run(&["connect", "--all"]);
    assert_eq!(code, 0, "{v}");
    let merged: Value = serde_json::from_slice(&std::fs::read(&cursor).unwrap()).unwrap();
    assert!(merged["mcpServers"]["rar-keeper"].is_object() && merged["mcpServers"]["other"].is_object(), "merged, nothing overwritten");
    assert!(std::fs::read_to_string(&generic).unwrap().contains("rar-keeper"), "found an MCP client by its config shape");
    assert!(std::fs::read_to_string(&codex).unwrap().contains("[mcp_servers.rar-keeper]"));
    let (code, _, _) = h.run(&["disconnect", "--all"]);
    assert_eq!(code, 0);
    assert_eq!(std::fs::read(&cursor).unwrap(), original);
    assert_eq!(std::fs::read_to_string(&codex).unwrap(), "model = \"x\"\n");
    assert_eq!(std::fs::read_to_string(&generic).unwrap(), "{\"mcpServers\": {}}");
    assert!(!h.dir.join(".gemini/settings.json").exists(), "a file RarKeeper created is removed again");
    let _ = fake.kill();
}

// ---- MCP -------------------------------------------------------------------------------------------------------

#[test]
fn an_mcp_client_can_summarise_file_and_undo() {
    let (h, mut fake) = ready("mcp", "I am the MCP test.");
    write(&h.dir.join("src/new/fresh_agent.py"), &GOOD_AGENT.replace("hello_agent", "fresh_agent"));
    let mut child = h.cmd(&["mcp"]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut call = |id: u64, method: &str, params: Value| -> Value {
        writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
        let mut line = String::new();
        out.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };
    assert_eq!(call(1, "initialize", json!({"protocolVersion": "2024-11-05"}))["result"]["serverInfo"]["name"], "rar-keeper");
    let tools = call(2, "tools/list", json!({}));
    assert!(tools["result"]["tools"].as_array().unwrap().iter().all(|t| t["description"].as_str().unwrap().contains("When to use:")));
    let s = call(3, "tools/call", json!({"name": "summary", "arguments": {}}));
    assert_eq!(s["result"]["structuredContent"]["exit"], 0, "{s}");
    let a = call(4, "tools/call", json!({"name": "adopt", "arguments": {"roots": h.dir.join("src").to_string_lossy()}}));
    let filed = a["result"]["structuredContent"]["data"]["filed"].as_array().unwrap().clone();
    assert_eq!(filed.len(), 1, "{a}");
    let file = home_rar(&h).join(filed[0]["file"].as_str().unwrap());
    assert!(file.exists());
    let u = call(5, "tools/call", json!({"name": "undo", "arguments": {"last": true}}));
    assert_eq!(u["result"]["structuredContent"]["data"]["undone"], true, "{u}");
    assert!(!file.exists());
    drop(stdin);
    let _ = child.wait();
    let _ = fake.kill();
}

// ---- carry: your AI lives on -----------------------------------------------------------------------------------

#[test]
fn carry_from_the_rar_alone_brings_back_the_same_ai() {
    let (a, mut fake_a) = ready("carry-a", "I am Ada's AI.");
    write(&a.kernel().join("agents/notes_agent.py"), &GOOD_AGENT.replace("hello_agent", "notes_agent"));
    write(&a.kernel().join(".env"), "SECRET_TOKEN=do-not-carry\n");
    let question = "what do you remember?";
    let (_, before, _) = a.run(&["ask", question]);
    let (code, ex, _) = a.run(&["carry", "export"]);
    assert_eq!(code, 0, "{ex}");
    assert_eq!(ex["data"]["in_rar"], true);
    let bundle = std::fs::read_to_string(a.dir.join(ex["data"]["to"].as_str().unwrap().trim_start_matches("~/"))).unwrap();
    assert!(!bundle.contains("do-not-carry"), "no secrets in the bundle");
    let _ = fake_a.kill();
    let _ = fake_a.wait();
    // Everything on the first computer is gone except the RAR, which moves to the second one.
    let b = Home::new("carry-b");
    b.configure(json!({}));
    let rar = b.dir.join("moved-rar");
    copy_dir(&home_rar(&a), &rar);
    std::fs::remove_dir_all(&a.dir).unwrap();
    let stub = b.dir.join("stub-installer.sh");
    write(&stub, "#!/bin/sh\nK=\"$HOME/.brainstem/src/rapp_brainstem\"\nmkdir -p \"$K/agents\"\necho '# kernel' > \"$K/brainstem.py\"\n");
    let o = b.cmd(&["carry", "restore", &rar.to_string_lossy(), "--json"]).env("RAR_KEEPER_INSTALLER", &stub).output().unwrap();
    let r: Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|_| panic!("{}\n{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)));
    assert_eq!(r["exit"], 0, "{r}");
    assert_eq!(r["data"]["answers"], true);
    assert!(b.kernel().join("agents/notes_agent.py").is_file());
    assert!(!b.kernel().join(".env").exists());
    assert!(r["data"]["rar_files"].as_u64().unwrap() > 0, "the home RAR itself came back: {r}");
    assert!(b.dir.join(".rar-keeper/home-rar/orphans/index.json").is_file());
    let (_, after, _) = b.run(&["ask", question]);
    assert_eq!(after["data"]["answer"], before["data"]["answer"], "the same AI answers the same way");
}

fn copy_dir(from: &Path, to: &Path) {
    for e in std::fs::read_dir(from).unwrap().flatten() {
        let p = e.path();
        let t = to.join(e.file_name());
        if p.is_dir() { copy_dir(&p, &t); } else { std::fs::create_dir_all(to).unwrap(); std::fs::copy(&p, &t).unwrap(); }
    }
}

// ---- the always-on keeper --------------------------------------------------------------------------------------

#[test]
fn a_new_agent_is_filed_within_a_minute() {
    let (h, mut fake) = ready("serve", "I am the serve test.");
    let mut serve = h.cmd(&["serve"]).env("RAR_KEEPER_TICK", "1").stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    std::thread::sleep(Duration::from_secs(2));
    write(&h.dir.join("src/today/dropped_agent.py"), &GOOD_AGENT.replace("hello_agent", "dropped_agent"));
    let t = Instant::now();
    let idx = home_rar(&h).join("orphans/index.json");
    let filed = loop {
        if std::fs::read_to_string(&idx).map(|s| s.contains("dropped_agent.py")).unwrap_or(false) { break true; }
        if t.elapsed() > Duration::from_secs(60) { break false; }
        std::thread::sleep(Duration::from_millis(500));
    };
    let _ = serve.kill();
    let _ = serve.wait();
    let _ = fake.kill();
    assert!(filed, "dropped agent was filed by the keeper within 60 seconds");
}
