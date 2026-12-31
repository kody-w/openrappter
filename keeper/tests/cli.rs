//! Integration tests: the real binary in a fake HOME, against the recorded Brainstem fake
//! (fakes/brainstem/fake_brainstem.py). Nothing here touches the real home folder or any real Brainstem.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_rar-keeper");

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("fakes/brainstem/fake_brainstem.py")
}
fn python() -> &'static str {
    if cfg!(windows) {
        "python"
    } else {
        "python3"
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

struct Home {
    dir: PathBuf,
    port: u16,
}

impl Home {
    fn new(name: &str) -> Home {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Home { dir, port: free_port() }
    }
    fn kernel(&self) -> PathBuf {
        self.dir.join(".brainstem/src/rapp_brainstem")
    }
    fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
    /// Config pointing RarKeeper at this home's fake Brainstem (never a real port).
    fn configure(&self, extra: Value) {
        let start = format!("{} {} {} {}", python(), fixture().display(), self.port, self.kernel().display());
        let mut cfg = json!({"brainstem": {"url": self.url(), "start": start, "keeper": "rar-keeper"}});
        for (k, v) in extra.as_object().unwrap() {
            cfg[k] = v.clone();
        }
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
        c.args(args)
            .env("HOME", &self.dir)
            .env("USERPROFILE", &self.dir)
            .env_remove("RAR_KEEPER_STATE")
            .env_remove("OPENRAPPTER_HOME")
            .env("RAR_KEEPER_OFFLINE", "1")
            .env("RAR_KEEPER_HEALTH_WAIT", "60")
            .env_remove("RAR_KEEPER_NO_BRAINSTEM")
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@example.com")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@example.com");
        c
    }
    fn run(&self, args: &[&str]) -> (i32, Value, String) {
        let mut a: Vec<&str> = args.to_vec();
        a.push("--json");
        let o = self.cmd(&a).output().unwrap();
        let v: Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|_| {
            panic!("not JSON from {args:?}: {}\n{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
        });
        (o.status.code().unwrap_or(-1), v, String::from_utf8_lossy(&o.stderr).to_string())
    }
    fn healthy(&self) -> bool {
        std::net::TcpStream::connect_timeout(&format!("127.0.0.1:{}", self.port).parse().unwrap(), Duration::from_millis(300)).is_ok()
            && http_get(self.port, "/health").map(|v| matches!(v["status"].as_str(), Some("ok") | Some("unauthenticated"))).unwrap_or(false)
    }
    fn wait_healthy(&self, secs: u64) -> bool {
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end {
            if self.healthy() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        false
    }
    fn spawn_fake(&self) -> Child {
        let c = Command::new(python())
            .arg(fixture())
            .arg(self.port.to_string())
            .arg(self.kernel())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        assert!(self.wait_healthy(60), "fake Brainstem didn't start");
        c
    }
    fn pid_file(&self) -> Option<u32> {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(self.dir.join(".rar-keeper/brainstem.pid.json")).ok()?).ok()?;
        v["pid"].as_u64().map(|p| p as u32)
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        if let Some(pid) = self.pid_file() {
            kill(pid);
        }
    }
}

fn kill(pid: u32) {
    if cfg!(windows) {
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/F"]).output();
    } else {
        let _ = Command::new("kill").arg(pid.to_string()).output();
    }
}

fn write(p: &Path, s: &str) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, s).unwrap();
}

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

fn home_rar(h: &Home) -> PathBuf {
    h.dir.join(".rar-keeper/home-rar")
}

// ---- provider contract -------------------------------------------------------------------------------------------

#[test]
fn contract_envelope_exit_codes_and_data_keys() {
    let contract: Value = serde_json::from_str(include_str!("../contracts/rar-keeper.v1.json")).unwrap();
    let (h, mut fake) = ready("contract", "I am the contract test.");
    for (cmd, keys) in contract["cli"]["data"].as_object().unwrap() {
        if cmd == "ask" || cmd == "disconnect" {
            continue;
        }
        let words: Vec<&str> = cmd.split(' ').collect();
        let mut args = words.clone();
        if cmd == "adopt" || cmd == "connect" {
            args.push("--dry-run");
        }
        let (code, v, _) = h.run(&args);
        assert_eq!(v["schema"], "rar-keeper/1", "{cmd}");
        assert_eq!(v["exit"], code, "{cmd}");
        assert!([0, 1, 2, 3, 4].contains(&code), "{cmd}: exit {code}");
        if cmd == "undo" {
            continue;
        }
        for k in keys.as_array().unwrap() {
            assert!(v["data"].get(k.as_str().unwrap()).is_some(), "{cmd} lacks data.{k}: {v}");
        }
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
    let mut signed_out = Command::new(python())
        .arg(fixture())
        .arg(h.port.to_string())
        .env("FAKE_BRAINSTEM_SIGNED_OUT", "1")
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    assert!(h.wait_healthy(60));
    let (code, s, _) = h.run(&["brainstem", "ensure"]);
    assert_eq!(code, 3, "sign-in needed is exit 3: {s}");
    assert!(s["data"]["status"]["signed_in"] == false);
    assert_eq!(s["data"]["status"]["healthy"], true, "running without a token still counts as answering: {s}");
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
        let o = Command::new(python())
            .arg(&wrapper)
            .arg(action)
            .env("HOME", &h.dir)
            .env("RAR_KEEPER_BIN", BIN)
            .env("RAR_KEEPER_OFFLINE", "1")
            .output()
            .unwrap();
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
    // Like the real one: asks nothing, installs, then runs the Brainstem in the foreground.
    let stub_text = format!(
        "#!/bin/bash\nK=\"$HOME/.brainstem/src/rapp_brainstem\"\nmkdir -p \"$K/agents\"\necho '# kernel' > \"$K/brainstem.py\"\necho 'Stub soul' > \"$K/soul.md\"\necho \"$*\" > \"$HOME/installer-args\"\necho 'RAPP Brainstem installed!'\nexec {} {} {} \"$K\"\n",
        python(), fixture().display(), h.port
    );
    write(&stub, &stub_text);
    let t = Instant::now();
    let o = h.cmd(&["brainstem", "ensure", "--json"]).env("RAR_KEEPER_INSTALLER", &stub).stdin(Stdio::null()).output().unwrap();
    let v: Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&o.stderr)));
    assert_eq!(v["data"]["action"], "installed", "{v}");
    assert!(t.elapsed() < Duration::from_secs(60), "returned once the Brainstem answered, while the installer keeps running it");
    let args = std::fs::read_to_string(h.dir.join("installer-args")).unwrap();
    assert!(args.starts_with("--version brainstem-v"), "pinned with the installer's own flag: {args}");
    assert!(h.kernel().join("agents/rar_keeper_agent.py").is_file(), "the keeper is registered with the Brainstem");
    assert!(h.wait_healthy(60));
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
    let git = |dir: &Path, a: &[&str]| {
        let o = Command::new("git")
            .args(a)
            .current_dir(dir)
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@e")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@e")
            .output()
            .unwrap();
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    // The Brainstem's own distribution: a checkout of `origin` at 0.6.1, and a newer tag there that is broken.
    let origin = h.dir.join("dist-origin");
    std::fs::create_dir_all(&origin).unwrap();
    git(&origin, &["init", "-q", "--bare"]);
    let src = h.dir.join(".brainstem/src");
    write(&h.kernel().join("VERSION"), "0.6.1\n");
    git(&src, &["init", "-q"]);
    git(&src, &["add", "-A"]);
    git(&src, &["commit", "-q", "-m", "0.6.1"]);
    git(&src, &["remote", "add", "origin", &origin.to_string_lossy()]);
    let before = git(&src, &["rev-parse", "HEAD"]);
    write(&h.kernel().join("BROKEN"), "yes\n");
    write(&h.kernel().join("VERSION"), "0.6.2\n");
    git(&src, &["add", "-A"]);
    git(&src, &["commit", "-q", "-m", "0.6.2"]);
    git(&src, &["tag", "brainstem-v0.6.2"]);
    git(&src, &["tag", "brainstem-v0.6.20"]);
    git(&src, &["push", "-q", "origin", "HEAD:refs/heads/main", "--tags"]);
    git(&src, &["checkout", "-q", "--force", &before]);
    std::fs::remove_file(h.kernel().join("BROKEN")).ok();
    let _ = fake.kill();
    let _ = fake.wait();
    let _ = h.run(&["brainstem", "start"]);
    assert!(h.wait_healthy(60));
    let o = h.cmd(&["brainstem", "update", "--check", "--json"]).env_remove("RAR_KEEPER_OFFLINE").output().unwrap();
    let c: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(c["data"]["check"]["newest_tag"], "brainstem-v0.6.2", "retracted tags are skipped: {c}");
    let o = h.cmd(&["brainstem", "update", "--json"]).env_remove("RAR_KEEPER_OFFLINE").output().unwrap();
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["data"]["rolled_back"], true, "{v}");
    assert_eq!(git(&src, &["rev-parse", "HEAD"]), before, "back on the version it had");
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
    let r: Value = serde_json::from_slice(&o.stdout)
        .unwrap_or_else(|_| panic!("{}\n{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)));
    assert_eq!(r["exit"], 0, "{r}");
    assert_eq!(r["data"]["answers"], true);
    assert!(b.kernel().join("agents/notes_agent.py").is_file());
    assert!(!b.kernel().join(".env").exists());
    assert!(r["data"]["rar_files"].as_u64().unwrap() > 0, "the home RAR itself came back: {r}");
    assert!(b.dir.join(".rar-keeper/home-rar/orphans/index.json").is_file());
    let (_, after, _) = b.run(&["ask", question]);
    assert_eq!(after["data"]["answer"], before["data"]["answer"], "the same AI answers the same way");
}

/// The files of a Brainstem that make up the AI, as they are now.
fn ai_files(h: &Home) -> Vec<(String, String)> {
    let k = h.kernel();
    let mut out = vec![("soul.md".to_string(), std::fs::read_to_string(k.join("soul.md")).unwrap())];
    for d in ["agents", ".brainstem_data/memory"] {
        for e in std::fs::read_dir(k.join(d)).unwrap().flatten().filter(|e| e.path().is_file()) {
            out.push((format!("{d}/{}", e.file_name().to_string_lossy()), std::fs::read_to_string(e.path()).unwrap()));
        }
    }
    out.sort();
    out
}

#[test]
fn undoing_a_restore_puts_soul_memory_and_agents_back_and_loses_nothing() {
    let (a, mut fake_a) = ready("undo-a", "I am the visitor.");
    write(&a.kernel().join(".brainstem_data/memory/facts.json"), "{\"likes\": \"coffee\"}\n");
    write(&a.kernel().join(".brainstem_data/memory/trip.json"), "{\"to\": \"the woods\"}\n");
    write(&a.kernel().join("agents/charizard_agent.py"), &GOOD_AGENT.replace("hello_agent", "charizard_agent"));
    let bundle = a.dir.join("visitor.json");
    assert_eq!(a.run(&["carry", "export", "--to", &bundle.to_string_lossy()]).0, 0);
    let _ = fake_a.kill();

    let (b, mut fake_b) = ready("undo-b", "I live here.");
    let before = ai_files(&b);
    let cfg = b.dir.join(".rar-keeper/config.json");
    let cfg_before = std::fs::read_to_string(&cfg).unwrap();
    let (code, r, _) = b.run(&["carry", "restore", &bundle.to_string_lossy()]);
    assert_eq!(code, 0, "{r}");
    assert_ne!(ai_files(&b), before);
    // It lived on: one memory grew after the restore.
    let trip = b.kernel().join(".brainstem_data/memory/trip.json");
    write(&trip, "{\"to\": \"the woods\", \"saw\": \"a deer\"}\n");
    // Without the old copy nothing is touched, and it says so.
    let kept = PathBuf::from(r["data"]["kept"][0]["kept"].as_str().unwrap());
    let hidden = kept.with_extension("hidden");
    std::fs::rename(&kept, &hidden).unwrap();
    let during = ai_files(&b);
    let (code, no, _) = b.run(&["undo", "--last"]);
    assert_eq!(code, 1, "{no}");
    assert_eq!(ai_files(&b), during, "a failed undo changes nothing");
    std::fs::rename(&hidden, &kept).unwrap();

    let (code, u, _) = b.run(&["undo", "--last"]);
    assert_eq!(code, 0, "{u}");
    assert_eq!(ai_files(&b), before, "soul, memory and agents are what they were");
    assert_eq!(std::fs::read_to_string(&cfg).unwrap(), cfg_before);
    let grown = u["data"]["changed_since"].as_array().unwrap();
    assert_eq!(grown.len(), 1, "{u}");
    assert!(std::fs::read_to_string(grown[0]["kept"].as_str().unwrap()).unwrap().contains("a deer"), "what grew since is kept");
    let _ = fake_b.kill();
}

/// A rappter as OpenRappter makes it, and what it remembers in the Brainstem under its guid.
fn rappter(h: &Home, id: &str, guid: &str) {
    let or = h.dir.join(".openrappter");
    let at = |what: &str| or.join("rappters").join(id).join(what);
    write(&at("guid"), &format!("{guid}\n"));
    write(&at("agents/song_agent.py"), GOOD_AGENT);
    write(&at("skills/story/SKILL.md"), "# Story\n");
    let soul = json!({"id": id, "name": id, "systemPrompt": "Be brave.", "agentsDir": at("agents"), "skillsDir": at("skills")});
    write(&or.join("souls").join(format!("{id}.json")), &soul.to_string());
    write(&h.kernel().join(".brainstem_data/rooms").join(guid).join("data/memory.json"), "{\"song\": \"the sea\"}\n");
}

#[test]
fn a_rappter_comes_along_with_its_soul_agents_skills_and_memory() {
    let (a, mut fake_a) = ready("rappter-a", "I am Ada's AI.");
    rappter(&a, "maker", "g-maker");
    rappter(&a, "film-room", "g-room");
    rappter(&a, "film-room.maker", "g-member");
    rappter(&a, "cook", "g-cook");
    let theirs = a.dir.join(".openrappter");
    write(&theirs.join("rappters/maker/.env"), "SECRET_TOKEN=do-not-carry\n");
    // Its history, where a key in an old version cannot be seen; and one whose soul holds a key.
    for old in ["kept/abc.gz", "story/1.json", "pending/x", "rappid.json"] {
        write(&theirs.join("rappters/maker").join(old), "do-not-carry");
    }
    write(&theirs.join("rappters/maker/skills/story/more.ZIP"), "do-not-carry");
    rappter(&a, "spy", "g-spy");
    let key = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].concat();
    write(&theirs.join("souls/spy.json"), &json!({"id": "spy", "systemPrompt": key}).to_string());
    // A room whose singer is somebody else over there, and one that keeps its agents elsewhere.
    rappter(&a, "singer", "g-singer");
    rappter(&a, "stage", "g-stage");
    rappter(&a, "stage.singer", "g-stage-singer");
    write(&theirs.join("souls/stage.singer.json"), &json!({"id": "stage.singer", "of": "singer"}).to_string());
    rappter(&a, "far", "g-far");
    write(&theirs.join("souls/far.json"), &json!({"id": "far", "agentsDir": a.dir.join("elsewhere")}).to_string());
    write(&a.kernel().join(".brainstem_data/rooms/g-maker/home.json"), &json!({"home": theirs}).to_string());
    let bundle = a.dir.join("ai.json");
    let said = a.cmd(&["carry", "export", "--to", &bundle.to_string_lossy()]).output().unwrap();
    let said = String::from_utf8_lossy(&said.stdout).to_string();
    assert!(said.contains("stayed behind") && said.contains("souls/spy.json"), "{said}");
    let (code, ex, _) = a.run(&["carry", "export", "--to", &bundle.to_string_lossy()]);
    assert_eq!(code, 0, "{ex}");
    assert_eq!(ex["data"]["rappters"], 9, "{ex}");
    assert!(ex["data"]["left_behind"].to_string().contains("agents or skills of far"), "{ex}");
    assert!(ex["data"]["left_behind"].to_string().contains("story/more.ZIP"), "{ex}");
    let mut b1: Value = serde_json::from_str(&std::fs::read_to_string(&bundle).unwrap()).unwrap();
    let text = b1["rappters"].to_string() + &b1["memory"].to_string();
    assert!(
        !text.contains("do-not-carry") && !text.contains(&*a.dir.to_string_lossy().replace('\\', "/")),
        "no secrets, no names of folders there"
    );
    // Somebody wrote paths into it that lead out.
    for path in [
        "rappters/../../out.txt",
        "rappters/x/../../../out.txt",
        "souls/../out.json",
        "/rappters/x/out",
        "config.json",
        "rappters\\\\x/out",
        "rappters/maker/kept/a.gz",
    ] {
        b1["rappters"].as_array_mut().unwrap().push(json!({"path": path, "text": "out"}));
    }
    for (path, text) in [
        ("souls/thief.json", "{\"agentsDir\": \"/etc\", \"skillsDir\": \"{openrappter}/../../elsewhere\"}"),
        ("rappters/twin/guid", "g-twin"),
        ("rappters/TWIN/guid", "g-loud"),
    ] {
        b1["rappters"].as_array_mut().unwrap().push(json!({"path": path, "text": text}));
    }
    write(&bundle, &b1.to_string());
    let _ = fake_a.kill();

    let (b, mut fake_b) = ready("rappter-b", "I live here.");
    // Another room has the name already, and one rappter is the same one, further on.
    rappter(&b, "film-room", "g-another");
    rappter(&b, "cook", "g-cook");
    let or = b.dir.join(".openrappter");
    write(&or.join("rappters/cook/agents/soup_agent.py"), GOOD_AGENT);
    write(&or.join("rappters/cook/agents/song_agent.py"), "# further on here\n");
    let remembers = b.kernel().join(".brainstem_data/rooms/g-cook/data/memory.json");
    write(&remembers, "{\"song\": \"the woods\"}\n");
    std::fs::remove_file(or.join("rappters/cook/skills/story/SKILL.md")).unwrap();
    rappter(&b, "singer", "g-other-singer");
    let files = |dir: &Path| {
        let (mut out, mut todo) = (vec![], vec![dir.to_path_buf()]);
        while let Some(d) = todo.pop() {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                if e.path().is_dir() {
                    todo.push(e.path())
                } else {
                    out.push((e.path(), std::fs::read(e.path()).unwrap()))
                }
            }
        }
        out.sort();
        out
    };
    let before = files(&or);
    let (code, r, _) = b.run(&["carry", "restore", &bundle.to_string_lossy()]);
    assert_eq!(code, 0, "{r}");
    assert_eq!(r["data"]["rappters"], json!(["cook", "far", "maker", "spy", "thief"]), "{r}");
    assert_eq!(r["data"]["other_rappters"], json!(["film-room", "singer", "stage", "twin"]));
    assert_eq!(
        r["data"]["kept_yours"],
        json!([".brainstem_data/rooms/g-cook/data/memory.json", "rappters/cook/agents/song_agent.py"]),
        "the same one keeps what it has"
    );
    assert!(std::fs::read_to_string(&remembers).unwrap().contains("the woods"), "and what it remembers");
    assert!(or.join("rappters/cook/skills/story/SKILL.md").is_file(), "and takes in what it lacks");
    for one in ["far", "thief"] {
        let soul: Value = serde_json::from_str(&std::fs::read_to_string(or.join("souls").join(format!("{one}.json"))).unwrap()).unwrap();
        assert_eq!(PathBuf::from(soul["agentsDir"].as_str().unwrap()), or.join("rappters").join(one).join("agents"));
    }
    assert_eq!(r["data"]["unreadable"].as_array().unwrap().len(), 7, "{r}");
    let soul: Value = serde_json::from_str(&std::fs::read_to_string(or.join("souls/maker.json")).unwrap()).unwrap();
    assert_eq!(PathBuf::from(soul["agentsDir"].as_str().unwrap()), or.join("rappters/maker/agents"));
    assert_eq!(
        (&soul["systemPrompt"], soul["skillsDir"].as_str().map(PathBuf::from)),
        (&json!("Be brave."), Some(or.join("rappters/maker/skills")))
    );
    assert_eq!(std::fs::read_to_string(or.join("rappters/maker/guid")).unwrap(), "g-maker\n");
    assert!(or.join("rappters/maker/skills/story/SKILL.md").is_file() && or.join("rappters/cook/agents/soup_agent.py").is_file());
    assert!(b.kernel().join(".brainstem_data/rooms/g-maker/data/memory.json").is_file(), "what it remembers is there under its guid");
    assert_eq!(std::fs::read_to_string(or.join("rappters/film-room/guid")).unwrap(), "g-another\n");
    assert!(!or.join("rappters/film-room.maker").exists() && !b.dir.join("out.txt").exists() && !or.join("config.json").exists());
    let (code, u, _) = b.run(&["undo", "--last"]);
    assert_eq!(code, 0, "{u}");
    assert_eq!(files(&or), before, "undo leaves the rappters that were here");
    let (code, again, _) = b.run(&["carry", "restore", &bundle.to_string_lossy()]);
    assert_eq!((code, &again["data"]["rappters"]), (0, &r["data"]["rappters"]), "empty folders after an undo are nobody's");
    let _ = fake_b.kill();
}

#[test]
fn undoing_a_restore_gives_up_the_rar_that_came_with_it() {
    let (a, mut fake_a) = ready("undo-rar-a", "I am the visitor.");
    let bundle = a.dir.join("visitor.json");
    assert_eq!(a.run(&["carry", "export", "--to", &bundle.to_string_lossy()]).0, 0);
    let _ = fake_a.kill();
    // A Brainstem with no RAR of its own yet.
    let b = Home::new("undo-rar-b");
    b.install_brainstem("I live here.");
    b.configure(json!({}));
    let mut fake_b = b.spawn_fake();
    let before = ai_files(&b);
    // A RAR folder nobody points to any more is still somebody's work.
    write(&home_rar(&b).join("README.md"), "my notes\n");
    let (code, r, _) = b.run(&["carry", "restore", &bundle.to_string_lossy()]);
    assert_eq!(code, 0, "{r}");
    assert!(r["data"]["rar_files"].as_u64().unwrap() > 0 && b.dir.join(".rar-keeper/home-rar-2").is_dir());
    let (code, u, _) = b.run(&["undo", "--last"]);
    assert_eq!(code, 0, "{u}");
    let cfg: Value = serde_json::from_str(&std::fs::read_to_string(b.dir.join(".rar-keeper/config.json")).unwrap()).unwrap();
    assert!(cfg["home_rar"].is_null() && !b.dir.join(".rar-keeper/home-rar-2").exists(), "{cfg}");
    assert_eq!(std::fs::read_to_string(home_rar(&b).join("README.md")).unwrap(), "my notes\n");
    let undone = b.dir.join(".rar-keeper/undone").join(format!("{}-rar", r["data"]["id"].as_str().unwrap()));
    assert!(undone.join(".git").exists(), "moved aside, not deleted");
    // An agent filed in a RAR that is gone can be filed again.
    let adopted = b.dir.join(".rar-keeper/adopted.json");
    write(&adopted, "{\"shas\": {\"abc\": 1}}");
    let log = b.dir.join(".rar-keeper/logs/filed.jsonl");
    let gone = json!({"id": "f-gone", "at": "2026-01-01T00:00:00Z", "action": "file", "undone": false, "tree": b.dir.join("no-rar"), "files": [{"file": "x.py", "shas": ["abc"]}]});
    write(&log, &(std::fs::read_to_string(&log).unwrap() + &format!("{gone}\n")));
    assert_eq!(b.run(&["undo", "f-gone"]).0, 0);
    assert!(!std::fs::read_to_string(&adopted).unwrap().contains("abc") && !b.dir.join("no-rar").exists());
    assert_eq!(ai_files(&b), before, "RarKeeper's own agent went in with the restore and comes out with it");
    let _ = fake_b.kill();
    let _ = fake_b.wait();
}

#[test]
fn two_restores_in_one_second_keep_both_and_undo_newest_first() {
    let (h, mut fake) = ready("undo-twice", "I live here.");
    let before = ai_files(&h);
    let one = h.dir.join("one.json");
    assert_eq!(h.run(&["carry", "export", "--to", &one.to_string_lossy()]).0, 0);
    let text = std::fs::read_to_string(&one).unwrap();
    let mut ids = vec![];
    for who in ["first", "second"] {
        let mut b: Value = serde_json::from_str(&text).unwrap();
        b["soul"] = json!({"text": format!("I am the {who}.\n")});
        // A name that is taken by something that can't be read as a file: left alone, and said.
        b["agents"].as_array_mut().unwrap().push(json!({"path": "taken_agent.py", "text": "x"}));
        write(&h.kernel().join("agents/taken_agent.py/mine.txt"), "mine");
        write(&one, &b.to_string());
        let o = h.cmd(&["carry", "restore", &one.to_string_lossy(), "--json"]).env("RAR_KEEPER_NOW", "1790000000").output().unwrap();
        let r: Value = serde_json::from_slice(&o.stdout).unwrap();
        assert!(r["data"]["unreadable"].to_string().contains("taken_agent.py"), "{r}");
        ids.push(r["data"]["id"].as_str().unwrap().to_string());
    }
    assert_ne!(ids[0], ids[1]);
    let (code, no, _) = h.run(&["undo", &ids[0]]);
    assert_eq!(code, 1, "{no}");
    assert!(no.to_string().contains(&ids[1]), "it names what to undo first: {no}");
    assert!(ai_files(&h).iter().any(|(_, t)| t == "I am the second.\n"));
    assert_eq!(h.run(&["undo", &ids[0], "--dry-run"]).0, 1, "a dry run doesn't promise what is refused");
    for id in [&ids[1], &ids[0]] {
        assert_eq!(h.run(&["undo", id]).0, 0);
    }
    assert_eq!(ai_files(&h), before);
    assert!(h.kernel().join("agents/taken_agent.py/mine.txt").exists());
    let _ = fake.kill();
}

#[test]
fn undo_never_claims_what_it_did_not_do() {
    let (h, mut fake) = ready("undo-honest", "I am the honest test.");
    let log = h.dir.join(".rar-keeper/logs/filed.jsonl");
    let old = std::fs::read_to_string(&log).unwrap_or_default();
    let line = |id: &str, action: &str| {
        format!("{{\"id\":\"{id}\",\"at\":\"2026-01-01T00:00:00Z\",\"action\":\"{action}\",\"said\":\"\",\"undone\":false}}\n")
    };
    write(&log, &format!("{old}{}{}", line("u-1", "update"), line("r-1", "restart")));
    for (args, says) in [(["undo", "r-1"], "Nothing changed"), (["undo", "--last"], "brainstem rollback")] {
        let (code, v, _) = h.run(&args);
        assert_eq!(code, 1, "{v}");
        assert!(v.to_string().contains(says), "{v}");
    }
    // An older RarKeeper could log a live file as its own old copy: that is said, not claimed as put back.
    let soul = h.kernel().join("soul.md");
    let entry = json!({"id": "c-old", "at": "2026-01-01T00:00:00Z", "action": "carry-restore", "said": "", "undone": false, "kept": [{"path": soul, "kept": soul}]});
    let text = std::fs::read_to_string(&log).unwrap();
    write(&log, &format!("{entry}\n{text}"));
    let (code, v, _) = h.run(&["undo", "c-old"]);
    assert_eq!(code, 0, "{v}");
    assert_eq!(v["data"]["partly"], true, "{v}");
    // Once the update was rolled back, `--last` no longer stops at it.
    write(&log, &(std::fs::read_to_string(&log).unwrap() + &line("r-2", "rollback")));
    let (_, v, _) = h.run(&["undo", "--last", "--dry-run"]);
    assert!(!v.to_string().contains("brainstem rollback"), "{v}");
    let (_, l, _) = h.run(&["log", "--limit", "3"]);
    assert!(l["data"]["entries"].as_array().unwrap().iter().filter(|e| e["id"] != "c-old").all(|e| e["undone"] == false), "{l}");
    let _ = fake.kill();
}

fn copy_dir(from: &Path, to: &Path) {
    for e in std::fs::read_dir(from).unwrap().flatten() {
        let p = e.path();
        let t = to.join(e.file_name());
        if p.is_dir() {
            copy_dir(&p, &t);
        } else {
            std::fs::create_dir_all(to).unwrap();
            std::fs::copy(&p, &t).unwrap();
        }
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
        if std::fs::read_to_string(&idx).map(|s| s.contains("dropped_agent.py")).unwrap_or(false) {
            break true;
        }
        if t.elapsed() > Duration::from_secs(60) {
            break false;
        }
        std::thread::sleep(Duration::from_millis(500));
    };
    let _ = serve.kill();
    let _ = serve.wait();
    let _ = fake.kill();
    assert!(filed, "dropped agent was filed by the keeper within 60 seconds");
}

// ---- cards and decks (RAPP card code, pinned) ------------------------------------------------------------------

/// RAPP's pinned SDK, fetched once per test run and sha256-checked (the same pin the binary uses).
fn rapp_sdk() -> PathBuf {
    let src = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/cards.rs")).unwrap();
    let pin = |k: &str| src.split(&format!("pub const {k}: &str = \"")).nth(1).unwrap().split('"').next().unwrap().to_string();
    let (commit, sha) = (pin("RAPP_SDK_COMMIT"), pin("RAPP_SDK_SHA256"));
    let p = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("rapp_sdk-{}.py", &commit[..12]));
    let ok = |p: &Path| {
        std::fs::read(p)
            .map(|b| {
                use sha2::Digest;
                format!("{:x}", sha2::Sha256::digest(&b)) == sha
            })
            .unwrap_or(false)
    };
    if !ok(&p) {
        let url = format!("https://raw.githubusercontent.com/kody-w/RAR/{commit}/rapp_sdk.py");
        let o = Command::new("curl").args(["-fsSL", &url, "-o"]).arg(&p).output().unwrap();
        assert!(o.status.success() && ok(&p), "couldn't fetch the pinned RAPP SDK");
    }
    p
}

fn sdk_words(seed: &str) -> String {
    let o = Command::new(python()).args(["-c", "import importlib.util,sys;s=importlib.util.spec_from_file_location('s',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);print(m.seed_to_words(int(sys.argv[2])))"])
        .arg(rapp_sdk()).arg(seed).output().unwrap();
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

#[test]
fn deck_use_loads_into_the_brainstems_agents_path_and_only_conformant_cards() {
    let (h, mut fake) = ready("deckpath", "I am the deck path test.");
    let card = |agent: &str| format!("{agent}\n\n__card__ = {{\"seed\": 7, \"name\": \"x\"}}\n");
    let good = GOOD_AGENT.replace("hello_agent", "good_agent");
    let cards = home_rar(&h).join("cards/@me");
    write(&cards.join("good_agent.py.card.Starter"), &card(&good));
    write(&cards.join("bare_agent.py.card.Starter"), &GOOD_AGENT.replace("hello_agent", "bare_agent"));
    write(&cards.join("odd.py.card.Starter"), &card(ODD_AGENT));
    write(&cards.join("odd_agent.py.card.Broken"), &card(ODD_AGENT));
    // The Brainstem's own setting decides where it loads agents from (relative = under its folder, as it resolves it).
    write(&h.kernel().join(".env"), "PORT=1\nAGENTS_PATH=\"./custom_agents\"  # where my agents live\n");
    std::fs::create_dir_all(h.kernel().join("custom_agents")).unwrap();

    let (code, v, _) = h.run(&["deck", "use", "Starter", "--dry-run"]);
    assert_eq!(code, 0, "{v}");
    assert_eq!(v["data"]["agents"], json!(["good_agent"]), "{v}");
    let (code, v, _) = h.run(&["deck", "use", "Starter"]);
    assert_eq!(code, 0, "{v}");
    assert_eq!(v["data"]["loaded"], 1, "{v}");
    let skipped = v["data"]["skipped"].as_array().unwrap();
    let why = |a: &str| skipped.iter().find(|s| s["agent"] == a).map(|s| s["problems"].to_string()).unwrap_or_default();
    assert!(why("bare_agent").contains("no __card__"), "{v}");
    assert!(why("odd").contains("_agent.py"), "{v}");
    let loaded = h.kernel().join("custom_agents/good_agent.py");
    assert_eq!(std::fs::read_to_string(&loaded).unwrap(), good, "the bare agent, card shed, in AGENTS_PATH");
    assert!(!h.kernel().join("agents/good_agent.py").exists(), "not in the default folder");
    assert!(!h.kernel().join("custom_agents/odd.py").exists());
    let (_, s, _) = h.run(&["brainstem", "status"]);
    assert!(s["data"]["agents_dir"].as_str().unwrap().ends_with("custom_agents"), "{s}");

    let abs = h.dir.join("elsewhere/agents");
    std::fs::create_dir_all(&abs).unwrap();
    write(&h.kernel().join(".env"), &format!("export AGENTS_PATH={}\n", abs.display()));
    let (code, v, _) = h.run(&["deck", "use", "Starter"]);
    assert_eq!(code, 0, "{v}");
    assert!(abs.join("good_agent.py").exists(), "absolute AGENTS_PATH is used as is");

    let (code, v, _) = h.run(&["deck", "use", "Broken"]);
    assert_eq!(code, 1, "a deck with nothing runnable changes nothing: {v}");
    assert!(!abs.join("odd_agent.py").exists());
    let _ = fake.kill();
}

#[test]
fn doctor_spots_a_rar_folder_inside_another_repo_and_filing_stays_out_of_it() {
    let (h, mut fake) = ready("doctorrepo", "I am the doctor repo test.");
    let outer = h.dir.join("projects");
    let rar = outer.join("myrar");
    std::fs::create_dir_all(&rar).unwrap();
    assert!(Command::new("git").args(["init", "-q"]).arg(&outer).status().unwrap().success());
    h.configure(json!({"home_rar": rar.to_string_lossy()}));
    let check =
        |v: &Value| v["data"]["checks"].as_array().unwrap().iter().find(|c| c["check"] == "Your RAR has its own repo").cloned().unwrap();

    let (_, v, _) = h.run(&["doctor"]);
    assert_eq!(check(&v)["ok"], false, "{v}");
    assert_eq!(v["data"]["rar_repo"]["inside_other_repo"], true, "{v}");
    assert!(v["data"]["rar_repo"]["repo"].as_str().unwrap().ends_with("projects"), "{v}");
    write(&h.dir.join("src/proj/good_agent.py"), &GOOD_AGENT.replace("hello_agent", "good_agent"));
    let roots = h.dir.join("src").to_string_lossy().to_string();
    let (code, a, _) = h.run(&["adopt", "--roots", &roots]);
    assert_eq!(code, 0, "{a}");
    let log = Command::new("git").arg("-C").arg(&outer).args(["rev-list", "--all", "--count"]).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&log.stdout).trim(), "0", "nothing committed into the repo above the RAR");

    assert!(Command::new("git").args(["init", "-q"]).arg(&rar).status().unwrap().success());
    let (_, v, _) = h.run(&["doctor"]);
    assert_eq!(check(&v)["ok"], true, "{v}");
    assert_eq!(v["data"]["rar_repo"]["own_repo"], true, "{v}");
    let _ = fake.kill();
}

#[test]
fn cards_summon_shed_reshell_decks_and_undo() {
    let (h, mut fake) = ready("cards", "I am the cards test.");
    let sdk = rapp_sdk();
    // A RAR the user follows, with one good card and one whose file was tampered with.
    let other = h.dir.join("friend-rar");
    let good = GOOD_AGENT.replace("hello_agent", "weather_agent");
    write(&other.join("agents/@friend/weather_agent.py"), &good);
    write(&other.join("agents/@friend/sly_agent.py"), &GOOD_AGENT.replace("hello_agent", "sly_agent"));
    let sha = |s: &str| {
        use sha2::Digest;
        format!("{:x}", sha2::Sha256::digest(s.as_bytes()))
    };
    let seed_good = "36439487470426006862";
    let seed_bad = "7908147510709977208";
    let registry = format!(
        r#"{{"schema": "rapp-registry/1.1", "agents": [
        {{"name": "@friend/weather_agent", "display_name": "Weather", "_file": "agents/@friend/weather_agent.py", "_sha256": "{}", "_seed": {seed_good}}},
        {{"name": "@friend/sly_agent", "display_name": "Sly", "_file": "agents/@friend/sly_agent.py", "_sha256": "{}", "_seed": {seed_bad}}}]}}"#,
        sha(&good),
        "0".repeat(64)
    );
    write(&other.join("registry.json"), &registry);
    let rars_path = h.dir.join(".rar-keeper/rars.json");
    let mut rars: Value = serde_json::from_str(&std::fs::read_to_string(&rars_path).unwrap_or_else(|_| "{}".into())).unwrap();
    rars["local:friend"] = json!({"kind": "local", "path": other, "registry": "registry.json", "watch": "follow"});
    write(&rars_path, &rars.to_string());
    let run = |args: &[&str]| {
        let mut a = args.to_vec();
        a.push("--json");
        let o = h.cmd(&a).env("RAR_KEEPER_RAPP_SDK", &sdk).output().unwrap();
        (o.status.code().unwrap_or(-1), serde_json::from_slice::<Value>(&o.stdout).unwrap_or(Value::Null))
    };

    // Summon by the seven words: checked, filed as a card, loaded bare.
    let words = sdk_words(seed_good);
    // First a throwaway round: a card edited after it was summoned is kept when the summon is undone.
    assert_eq!(run(&["summon", &words]).0, 0);
    let filed = home_rar(&h).join("cards/@friend/weather_agent.py.card");
    let mine = std::fs::read_to_string(&filed).unwrap() + "# my note\n";
    write(&filed, &mine);
    let (_, u) = run(&["undo", "--last"]);
    assert!(!filed.exists(), "{u}");
    assert_eq!(std::fs::read_to_string(u["data"]["changed_since"][0]["kept"].as_str().unwrap()).unwrap(), mine);
    assert_eq!(words.split_whitespace().count(), 7);
    let (code, v) = run(&["summon", &words]);
    assert_eq!(code, 0, "{v}");
    let card = home_rar(&h).join("cards/@friend/weather_agent.py.card");
    let card_text = std::fs::read_to_string(&card).unwrap();
    assert!(card_text.contains("__card__ = "), "filed as a card");
    let loaded = std::fs::read_to_string(h.kernel().join("agents/weather_agent.py")).unwrap();
    assert_eq!(loaded, good, "shed: the Brainstem gets the bare agent, byte for byte");
    assert!(!loaded.contains("__card__"));
    // Re-shell the shed agent with the same card: the same bytes come back.
    let reshell = Command::new(python()).args(["-c", "import importlib.util,json,subprocess,sys\ns=importlib.util.spec_from_file_location('s',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\ncard=m.extract_card(sys.argv[2])\nreq=json.dumps({'source':open(sys.argv[3]).read(),'card':card})\nout=subprocess.run([sys.executable,sys.argv[4],sys.argv[1],'shell'],input=req,capture_output=True,text=True).stdout\nsys.stdout.write(json.loads(out)['text'])"])
        .arg(&sdk).arg(&card).arg(h.kernel().join("agents/weather_agent.py")).arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("cards/rapp_cards_shim.py")).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&reshell.stdout), card_text, "shed then re-shell gives the same bytes");

    // A tampered file is refused and nothing is loaded.
    let (code, v) = run(&["summon", seed_bad]);
    assert_ne!(code, 0, "{v}");
    assert!(!h.kernel().join("agents/sly_agent.py").exists());

    // Decks: two cards in the Genesis deck; loading it is logged and undoable.
    std::fs::copy(&card, home_rar(&h).join("cards/@friend/weather_agent.py.card.Genesis")).unwrap();
    let second = card_text.replace("weather_agent", "storm_agent");
    write(&home_rar(&h).join("cards/@friend/storm_agent.py.card.Genesis"), &second);
    let (_, list) = run(&["deck-list"]);
    assert_eq!(list["data"]["decks"][0]["deck"], "Genesis", "{list}");
    let (code, v) = run(&["deck-use", "Genesis", "--dry-run"]);
    assert_eq!(code, 0, "{v}");
    assert_eq!(v["data"]["dry_run"], true);
    let (code, v) = run(&["summon", seed_good, "--dry-run"]);
    assert_eq!(code, 0, "{v}");
    let (code, v) = run(&["deck", "use", "Genesis"]);
    assert_eq!(code, 0, "{v}");
    let storm = h.kernel().join("agents/storm_agent.py");
    assert!(storm.is_file() && !std::fs::read_to_string(&storm).unwrap().contains("__card__"));
    let edited = std::fs::read_to_string(&storm).unwrap() + "# my own edit\n";
    write(&storm, &edited);
    let (code, v) = run(&["undo", "--last"]);
    assert_eq!(code, 0);
    assert!(!storm.exists(), "a deck switch is undoable");
    let copy = v["data"]["changed_since"][0]["kept"].as_str().unwrap_or_else(|| panic!("{v}"));
    assert_eq!(std::fs::read_to_string(copy).unwrap(), edited, "an agent edited since is kept");
    assert!(h.kernel().join("agents/weather_agent.py").exists(), "what was there before stays");

    // A file in the way stops a deck or a summon before anything changes.
    let agents = h.kernel().join("agents");
    std::fs::rename(agents.join("weather_agent.py"), h.dir.join("weather.bak")).unwrap();
    write(&agents.join("weather_agent.py/mine.txt"), "mine");
    std::fs::write(&card, "my card").unwrap();
    let log = h.dir.join(".rar-keeper/logs/filed.jsonl");
    let logged = std::fs::read_to_string(&log).unwrap();
    for args in [vec!["deck", "use", "Genesis"], vec!["summon", seed_good]] {
        let (code, v) = run(&args);
        assert_eq!(code, 1, "{v}");
    }
    assert!(!storm.exists(), "no half-loaded deck");
    assert_eq!(std::fs::read_to_string(&card).unwrap(), "my card");
    assert_eq!(std::fs::read_to_string(&log).unwrap(), logged);
    std::fs::remove_dir_all(agents.join("weather_agent.py")).unwrap();
    // A card that was there comes back after a summon replaced it, and isn't called changed.
    assert_eq!(run(&["summon", seed_good]).0, 0);
    let (_, u) = run(&["undo", "--last"]);
    assert_eq!(std::fs::read_to_string(&card).unwrap(), "my card");
    assert_eq!(u["data"]["changed_since"], json!([]), "{u}");

    // Filing an agent with no card gives it one (minted by RAPP); the filed copy stays exactly as found.
    write(&h.dir.join("src/new/fresh_agent.py"), &GOOD_AGENT.replace("hello_agent", "fresh_agent"));
    let o = h
        .cmd(&["adopt", "--roots", &h.dir.join("src").to_string_lossy(), "--json"])
        .env("RAR_KEEPER_RAPP_SDK", &sdk)
        .env_remove("RAR_KEEPER_OFFLINE")
        .output()
        .unwrap();
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    let f = &v["data"]["filed"][0];
    let card_rel = f["card"].as_str().unwrap_or_else(|| panic!("no card: {v}"));
    let minted = std::fs::read_to_string(home_rar(&h).join(card_rel)).unwrap();
    assert!(minted.contains("'incantation'") || minted.contains("\"incantation\""), "the card carries its seven words");
    assert_eq!(
        std::fs::read_to_string(home_rar(&h).join(f["file"].as_str().unwrap())).unwrap(),
        GOOD_AGENT.replace("hello_agent", "fresh_agent")
    );
    let _ = fake.kill();
}

#[test]
fn cards_and_carry_say_no_plainly() {
    let (h, mut fake) = ready("edges", "I am the edges test.");
    let sdk = rapp_sdk();
    let run = |args: &[&str]| {
        let mut a = args.to_vec();
        a.push("--json");
        let o = h.cmd(&a).env("RAR_KEEPER_RAPP_SDK", &sdk).output().unwrap();
        (o.status.code().unwrap_or(-1), serde_json::from_slice::<Value>(&o.stdout).unwrap_or(Value::Null))
    };
    assert_eq!(run(&["deck-list"]).0, 0);
    assert_eq!(run(&["deck", "use", "Nowhere"]).0, 2, "no such deck");
    assert_eq!(run(&["deck", "use"]).0, 2);
    assert_eq!(run(&["summon"]).0, 2);
    assert_eq!(run(&["summon", "NOT", "REAL", "WORDS"]).0, 2, "not seven real words");
    assert_eq!(run(&["summon", "12345"]).0, 1, "nobody has that seed");
    // carry: dry run, a bundle file, and things that aren't bundles
    let (code, dry) = run(&["carry", "export", "--dry-run"]);
    assert_eq!(code, 0, "{dry}");
    assert_eq!(dry["data"]["dry_run"], true);
    let to = h.dir.join("my.rar-carry.json");
    let (code, ex) = run(&["carry", "export", "--to", &to.to_string_lossy()]);
    assert_eq!(code, 0, "{ex}");
    let (code, r) = run(&["carry", "restore", &to.to_string_lossy(), "--dry-run"]);
    assert_eq!(code, 0, "{r}");
    let (code, r) = run(&["carry", "restore", &to.to_string_lossy()]);
    assert_eq!(code, 0, "restoring onto the same AI is a no-op that still answers: {r}");
    write(&h.dir.join("not-a-bundle.json"), "{\"schema\": \"other/1\"}");
    assert_eq!(run(&["carry", "restore", &h.dir.join("not-a-bundle.json").to_string_lossy()]).0, 1);
    assert_eq!(run(&["carry", "restore", "/definitely/not/here"]).0, 1);
    assert_eq!(run(&["carry"]).0, 2);
    assert_eq!(run(&["carry", "restore"]).0, 2);
    let _ = fake.kill();
}
