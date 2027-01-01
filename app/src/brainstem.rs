//! L0, the Brainstem: the one place in OpenRappter that knows where the global Brainstem is and how to reach it.
//!
//! OpenRappter is layer L2 (LAYERS.md). It has no Brainstem of its own any more: it talks to the person's one global
//! Brainstem through its published interface (`contracts/brainstem-api.v1.md`): `GET /health`, `POST /chat`,
//! `GET /agents`, plus the `agents/` folder, the Brainstem's documented extension point. The Brainstem is never
//! patched, restyled or started by hand from here: when it is down, OpenRappter shows one plain line and asks the
//! keeper (L1) to `ensure` it (`heal`). The dependency lint (`scripts/layer_lint.py`) fails the build when any other
//! file names a Brainstem path or port, so every path and port lives in this file.
use crate::creature::MindHealth;
use crate::mind::{MindClient, MindError};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The contract OpenRappter is written against, and the range it accepts (LAYERS.md rule 5).
pub const CONTRACT: &str = "brainstem-api.v1";
pub const REQUIRES: &str = ">=1 <2";

/// The one plain line shown while the Brainstem is not answering. Nothing else about it is shown.
pub const DOWN_LINE: &str = "Your Brainstem isn't running";

/// The Brainstem's own port. OpenRappter is only ever a client here: it never binds it.
const PORT: u16 = 7071;
/// The port OpenRappter's retired kernel copy answered on. Named only so the migration can say it is gone.
pub const RETIRED_PORT: u16 = 18790;
/// The usual port of OpenRappter's gateway (gateway.rs). The old kernel had the same one, and is gone from there.
pub const GATEWAY_PORT: u16 = RETIRED_PORT;

fn env(name: &str) -> Option<String> { std::env::var(name).ok().filter(|s| !s.trim().is_empty()) }

/// The Brainstem's address: `OPENRAPPTER_BRAINSTEM_URL`, else `OPENRAPPTER_OWN_PORT` (proofs beside a running one),
/// else the global Brainstem. With side effects off (tests, proofs, a redirected HOME) and nothing named, there is no
/// Brainstem to reach (`NO_MIND`), so the person's own is never contacted from a test.
pub fn url() -> String { at(PORT) }

/// Where OpenRappter's own `/chat` answers, once this program has opened it itself (one_mind.rs).
static MIND_AT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
pub fn mind_is_at(port: u16) { let _ = MIND_AT.set(format!("http://127.0.0.1:{port}")); }
/// The door this program opened, if it did.
pub fn mind_opened() -> Option<String> { MIND_AT.get().cloned() }
/// OpenRappter's own mind: the door this program opened, else its usual port, with the same names and the same silence
/// in tests as `url`.
pub fn mind_url() -> String { MIND_AT.get().cloned().unwrap_or_else(|| at(MIND_PORT)) }

fn at(port: u16) -> String {
    if let Some(u) = env("OPENRAPPTER_BRAINSTEM_URL") { return u; }
    if let Some(p) = env("OPENRAPPTER_OWN_PORT").and_then(|p| p.parse::<u16>().ok()) { return format!("http://127.0.0.1:{p}"); }
    if !crate::no_ui::allowed() { return crate::mind::NO_MIND.into(); }
    format!("http://127.0.0.1:{port}")
}

/// The person's own Brainstem ports (the global one, its router's first worker, and the retired kernel copy's), never
/// contacted from a test, a proof or a redirected HOME.
pub const PERSON_PORTS: [u16; 3] = [RETIRED_PORT, PORT, 7181];

/// Whether an address is the global Brainstem's (the person's own port, which tests must never reach).
pub fn is_global_port(port: u16) -> bool { port == PORT }

/// The global Brainstem's folder: `OPENRAPPTER_BRAINSTEM_DIR`, else `~/.brainstem/src/rapp_brainstem`. Read only.
pub fn dir() -> PathBuf {
    env("OPENRAPPTER_BRAINSTEM_DIR").map(PathBuf::from).unwrap_or_else(|| crate::needs::home().join(".brainstem").join("src").join("rapp_brainstem"))
}

/// The folder the Brainstem loads agents from, resolved the way the Brainstem itself does: `AGENTS_PATH` from its
/// `.env` (that one key only; nothing else in that file is read), else `<dir>/agents`.
pub fn agents_dir() -> PathBuf { agents_dir_of(&dir()) }

pub fn agents_dir_of(brainstem: &Path) -> PathBuf {
    if let Some(p) = env("OPENRAPPTER_BRAINSTEM_AGENTS") { return PathBuf::from(p); }
    let from_env = std::fs::read_to_string(brainstem.join(".env")).ok().and_then(|t| {
        t.lines().find_map(|l| l.trim().strip_prefix("AGENTS_PATH=").map(|v| v.trim().trim_matches('"').trim_matches('\'').to_string()))
    }).filter(|v| !v.is_empty());
    match from_env {
        Some(v) if Path::new(&v).is_absolute() => PathBuf::from(v),
        Some(v) => brainstem.join(v),
        None => brainstem.join("agents"),
    }
}

/// The Brainstem an OpenRappter home thinks with. The person's own home (`~/.openrappter`) uses the global Brainstem;
/// any other home (a test, a proof, `--box`) only ever uses a Brainstem folder inside itself, so nothing outside it is
/// touched.
pub fn dir_for_home(openrappter_home: &Path) -> PathBuf {
    if is_persons_home(openrappter_home) { dir() } else { retired_src(openrappter_home) }
}
pub fn agents_dir_for_home(openrappter_home: &Path) -> PathBuf {
    // Once it has its own mind, new abilities go to that mind and the person's Brainstem is left as it is.
    let own = openrappter_home.join("mind").join("agents");
    if own.is_dir() { return own; }
    if is_persons_home(openrappter_home) { agents_dir() } else { retired_agents(openrappter_home) }
}
fn is_persons_home(h: &Path) -> bool {
    let mine = crate::needs::home().join(".openrappter");
    h == mine || (h.canonicalize().ok().is_some() && h.canonicalize().ok() == mine.canonicalize().ok())
}

/// The Brainstem's shared memory file inside a Brainstem folder (its own memory agents write it; OpenRappter reads it).
pub fn shared_memory_file(brainstem: &Path) -> PathBuf { brainstem.join(".brainstem_data").join("shared_memories").join("memory.json") }

/// The Brainstem's own data folder (`<dir>/.brainstem_data`, `OPENRAPPTER_BRAINSTEM_DATA` for tests). The keeper backs
/// it up and carries it to a new machine, so what the person's AI knows is kept here, in open formats (LAYERS rule 10).
pub fn data_dir() -> PathBuf {
    env("OPENRAPPTER_BRAINSTEM_DATA").map(PathBuf::from).unwrap_or_else(|| dir().join(".brainstem_data"))
}

/// The sign-in a Brainstem's folder holds: its access token, or the one its settings file `.env` names. And since when.
fn sign_in_of(d: &Path) -> Option<(Option<std::time::SystemTime>, String)> {
    let made = |f: &str| std::fs::metadata(d.join(f)).and_then(|m| m.modified()).ok();
    if let Some(t) = crate::estate::access_of(d) { return Some((made(".copilot_token"), t)); }
    let env = std::fs::read_to_string(d.join(".env")).ok()?;
    let t = env.lines().find_map(|l| l.trim().trim_start_matches("export ").strip_prefix("GITHUB_TOKEN="))?.trim().trim_matches(['"', '\'']).to_string();
    (!t.is_empty()).then(|| (made(".env"), t))
}
/// OpenRappter is signed in when the global Brainstem is: it thinks with that sign-in.
pub fn signed_in() -> bool { sign_in_of(&dir()).is_some() }

/// Whether the global Brainstem has a saved sign-in (only that the file is there; it is never read).
pub fn has_sign_in() -> bool { dir().join(".copilot_token").is_file() || dir().join(".copilot_session").is_file() }

/// A client for the global Brainstem.
pub fn client(timeout: Duration) -> MindClient { MindClient::with_timeout(&url(), timeout) }

/// What the Brainstem says about itself, or why it can't be reached.
pub fn health() -> Result<MindHealth, MindError> { client(Duration::from_secs(4)).health() }

/// The agent files the Brainstem has loaded (`GET /agents`), by file name.
pub fn agents() -> Result<Vec<String>, MindError> { client(Duration::from_secs(6)).agent_files() }

#[derive(Clone, Debug, PartialEq)]
pub enum State { Up(MindHealth), Down(String) }

impl State {
    pub fn up(&self) -> bool { matches!(self, State::Up(_)) }
    /// The one plain line for the person, or None when all is well.
    pub fn line(&self) -> Option<&'static str> { if self.up() { None } else { Some(DOWN_LINE) } }
}

pub fn state() -> State { state_at(&url()) }

pub fn state_at(address: &str) -> State {
    match MindClient::with_timeout(address, Duration::from_secs(4)).health() { Ok(h) => State::Up(h), Err(e) => State::Down(format!("{e:?}")) }
}

/// Ensure, then heal (LAYERS.md rule 3): ask the keeper to ensure the Brainstem, then wait up to `wait` for it to
/// answer. OpenRappter never starts or repairs a Brainstem itself. True when it answers again.
pub fn heal(wait: Duration) -> bool { heal_at(&url(), wait) }

pub fn heal_at(address: &str, wait: Duration) -> bool {
    if address == crate::mind::NO_MIND { return false; }
    if state_at(address).up() { return true; }
    // Nothing to heal with: the keeper isn't here (its own line says so); never wait for nothing.
    if crate::keeper::program().is_none() { return false; }
    let _ = crate::keeper::ensure_brainstem();
    let end = Instant::now() + wait;
    loop {
        if state_at(address).up() { return true; }
        if Instant::now() >= end { return false; }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Give the Brainstem one agent file through its extension point. An agent file already there with other contents is
/// never replaced. Returns where it lives.
pub fn install_agent(name: &str, source: &[u8]) -> Result<PathBuf, String> { install_agent_in(&agents_dir(), name, source) }

pub fn install_agent_in(agents: &Path, name: &str, source: &[u8]) -> Result<PathBuf, String> {
    if !safe_name(name) { return Err("That isn't an agent file name.".into()); }
    if !agents.is_dir() { return Err(format!("{DOWN_LINE}: its agents folder isn't there yet.")); }
    let to = agents.join(name);
    match std::fs::read(&to) {
        Ok(b) if b == source => return Ok(to),
        Ok(_) => return Err(format!("Your Brainstem already has a different {name}; I left it as it is.")),
        Err(_) => {}
    }
    std::fs::write(&to, source).map_err(|e| e.to_string())?;
    Ok(to)
}

/// Take back one agent file this program put there, only while it is still exactly what was put there.
pub fn remove_agent_in(agents: &Path, name: &str, source: Option<&[u8]>) -> bool {
    if !safe_name(name) { return false; }
    let to = agents.join(name);
    match (std::fs::read(&to), source) {
        (Err(_), _) => true,
        (Ok(b), Some(s)) if b != s => false,
        _ => std::fs::remove_file(&to).is_ok(),
    }
}

fn safe_name(name: &str) -> bool {
    name.ends_with(".py") && !name.contains('/') && !name.contains('\\') && !name.starts_with('.') && name.len() < 128
}

// ---- OpenRappter's own mind (one_mind.rs): the Brainstem's program, copied, never changed ----

/// The port OpenRappter's own `/chat` answers on.
pub const MIND_PORT: u16 = 18800;

/// The Python to think with: the one fetched for this (own_brainstem.rs, only where the person's cannot), else the one the
/// person's Brainstem runs with, which has the kernel's packages.
pub fn python() -> PathBuf {
    if let Some(p) = env("OPENRAPPTER_PYTHON") { return p.into(); }
    if let Some(p) = crate::own_brainstem::python(&crate::record::default_home()) { return p; }
    let venv = crate::needs::home().join(".brainstem").join("venv");
    let own = if cfg!(windows) { venv.join("Scripts").join("python.exe") } else { venv.join("bin").join("python") };
    if own.exists() { own } else if cfg!(windows) { "python".into() } else { "python3".into() }
}

/// The folder the Brainstem's files are published in (own_brainstem.rs).
pub const PUBLISHED_IN: &str = "rapp_brainstem";

/// The kernel copy inside the mind's folder.
pub fn own_kernel(root: &Path) -> PathBuf { root.join("kernel") }

/// Copy the Brainstem's program files (never its data, settings or secrets) into the mind's folder when they differ.
pub fn copy_kernel(from: &Path, root: &Path) -> Result<(), String> {
    let to = own_kernel(root);
    std::fs::create_dir_all(to.join("agents")).map_err(|e| e.to_string())?;
    let files = ["brainstem.py", "local_storage.py", "VERSION", "index.html", "soul.md", "agents/basic_agent.py", "agents/context_memory_agent.py", "agents/manage_memory_agent.py"];   // brand-lint: copied byte for byte
    for f in files {
        match std::fs::read(from.join(f)) {
            Ok(b) => if std::fs::read(to.join(f)).ok().as_deref() != Some(&b[..]) { std::fs::write(to.join(f), b).map_err(|e| format!("{f}: {e}"))?; },
            Err(_) if to.join(f).exists() || f.starts_with("agents/c") || f.starts_with("agents/m") => {}
            Err(_) => return Err(format!("There is no Brainstem in {} for me to think with ({f} is missing).", from.display())),
        }
    }
    // The kernel reads the nearest `.env` upwards from its folder. An older OpenRappter has one there, with a sign-in of long ago.
    let env = to.join(".env");
    if !env.exists() { crate::kept::write_private(&env, b"# This copy takes its sign-in from your Brainstem.\n").map_err(|e| e.to_string())?; }
    Ok(())
}

/// Sign-ins GitHub refused, by the mind that tried them. Only in memory: a renewed one is another one.
static REFUSED: std::sync::Mutex<std::collections::BTreeSet<(PathBuf, String)>> = std::sync::Mutex::new(std::collections::BTreeSet::new());
fn sign_ins(from: &Path, root: &Path) -> Vec<(Option<std::time::SystemTime>, String)> { [from, root.join("brainstem").as_path()].into_iter().filter_map(sign_in_of).collect() }
/// Where the sign-ins lie that an answer may go on with when the one in use is refused (synapse/worker.py reads them).
pub fn spare_sign_ins(from: &Path, root: &Path) -> Vec<PathBuf> {
    [from.to_path_buf(), root.join("brainstem")].iter().flat_map(|d| [d.join(".copilot_token"), d.join(".env")]).filter(|f| f.is_file()).collect()
}
/// The sign-in this mind uses at this moment.
pub fn sign_in_in_use(root: &Path) -> Option<String> { crate::estate::access_of(&own_kernel(root)) }
/// The sign-in `t` was refused (the one that was tried: another call may have changed over meanwhile). True when there is
/// another one, not refused yet, to go on with.
pub fn refused(from: &Path, root: &Path, t: Option<String>) -> bool {
    let Some(t) = t else { return false };
    let mut no = REFUSED.lock().unwrap_or_else(|e| e.into_inner());
    if no.len() > 200 { no.clear(); }
    no.insert((root.to_path_buf(), t));
    sign_ins(from, root).iter().any(|(_, t)| !no.contains(&(root.to_path_buf(), t.clone())))
}

/// Minds whose every sign-in GitHub refused, with no other account that answered: the person has to sign in again. With the
/// Brainstem each one follows.
static AGAIN: std::sync::Mutex<std::collections::BTreeMap<PathBuf, PathBuf>> = std::sync::Mutex::new(std::collections::BTreeMap::new());
/// After an answer: the account's own words when it failed (synapse/worker.py), and whether an account outside answered.
/// Only GitHub's plain "no" to a sign-in counts, never a bad line or an account that is full.
pub fn after(from: &Path, root: &Path, tried: Option<String>, why: Option<&str>, outside: bool) {
    let no = tried.is_some() && why.is_some_and(|w| w.contains("Copilot auth failed (401)")) && !refused(from, root, tried);
    let mut again = AGAIN.lock().unwrap_or_else(|e| e.into_inner());
    if outside { again.remove(root); } else if no { again.insert(root.to_path_buf(), from.to_path_buf()); }
}
/// GitHub no longer accepts any sign-in that lies here. A new one is another one, so it ends by itself.
pub fn turned_down(home: &Path) -> bool {
    let root = home.join("mind");
    let Some(from) = AGAIN.lock().unwrap_or_else(|e| e.into_inner()).get(&root).cloned() else { return false };
    let no = REFUSED.lock().unwrap_or_else(|e| e.into_inner());
    sign_ins(&from, &root).iter().all(|(_, t)| no.contains(&(root.clone(), t.clone())))
}

/// Follow the person's Brainstem: its access token (never the refresh token: a renewal works once, and is that Brainstem's
/// to use) and its chosen model. Only reads there. A sign-in made in OpenRappter itself (kept beside, own_brainstem.rs)
/// counts too; of two, the newer one that GitHub has not refused. Returns the model choice as saved, to tell when it changed.
pub fn borrow_sign_in(from: &Path, root: &Path) -> Vec<u8> {
    let own = own_kernel(root);
    // Held until it is written: two looks run side by side, and one that chose before the other heard a "no" would put the refused one back.
    let no = REFUSED.lock().unwrap_or_else(|e| e.into_inner());
    let token = sign_ins(from, root).into_iter().max_by_key(|(at, t)| (!no.contains(&(root.to_path_buf(), t.clone())), *at)).map(|(_, t)| t);
    match token {
        Some(t) => if crate::estate::access_of(&own).as_deref() != Some(&t) { let _ = crate::estate::write_access(&own, &t); },
        None => { let _ = std::fs::remove_file(own.join(".copilot_token")); }   // signed out everywhere is signed out here
    }
    drop(no);
    let model = std::fs::read(from.join(".brainstem_model")).unwrap_or_default();
    let mine = own.join(".brainstem_model");
    if model.is_empty() { let _ = std::fs::remove_file(&mine); }
    else if std::fs::read(&mine).unwrap_or_default() != model { let _ = std::fs::write(&mine, &model); }
    model
}

// ---- The retired kernel copy (read only, for the migration and for old homes) ----

/// The folder OpenRappter's own kernel copy lived in, under an OpenRappter home. Retired: nothing starts it.
pub fn retired_kernel(openrappter_home: &Path) -> PathBuf { openrappter_home.join("kernel") }
/// Its Brainstem folder and agents folder.
pub fn retired_src(openrappter_home: &Path) -> PathBuf { retired_kernel(openrappter_home).join("src").join("rapp_brainstem") }
pub fn retired_agents(openrappter_home: &Path) -> PathBuf { retired_src(openrappter_home).join("agents") }
/// The login item that kept the retired kernel running.
pub const RETIRED_SERVICE: &str = "com.openrappter.kernel";

/// The kernel launcher an older app carried (`Contents/Resources/kernel`, or `kernel` beside the program). Kept only so
/// an older install can still find its bundled Python; nothing is started from it.
pub fn app_kernel_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("OPENRAPPTER_KERNEL_DIR").map(PathBuf::from) { return d.join("run.sh").exists().then_some(d); }
    kernel_dir_for(&std::env::current_exe().ok()?)
}

pub fn kernel_dir_for(exe: &Path) -> Option<PathBuf> {
    let dir = exe.parent()?;
    [dir.parent().map(|p| p.join("Resources").join("kernel")), Some(dir.join("kernel"))]
        .into_iter().flatten().find(|d| d.join("run.sh").exists())
}

/// `GET /agents` answers `{"files": [{"filename": "...", "agents": [...]}]}`; older ones answer a list of names.
pub fn agent_files_from(v: &Value) -> Vec<String> {
    if let Some(files) = v["files"].as_array() {
        return files.iter().filter_map(|f| f["filename"].as_str().map(String::from)).collect();
    }
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn agents_dir_follows_the_brainstems_own_env_key_only() {
        let t = std::env::temp_dir().join(format!("orp-bs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&t);
        std::fs::create_dir_all(&t).unwrap();
        assert_eq!(agents_dir_of(&t), t.join("agents"));
        std::fs::write(t.join(".env"), "GITHUB_TOKEN=secret\nAGENTS_PATH=/x/agents\n").unwrap();
        assert!(agents_dir_of(&t).ends_with("x/agents") && !agents_dir_of(&t).starts_with(&t));
        std::fs::write(t.join(".env"), "AGENTS_PATH=mine\n").unwrap();
        assert_eq!(agents_dir_of(&t), t.join("mine"));
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn the_kernel_copy_has_a_settings_file_of_its_own_so_it_never_reads_an_older_one_above_it() {
        let t = std::env::temp_dir().join(format!("orp-bs-e-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&t);
        std::fs::create_dir_all(t.join("from/agents")).unwrap();
        std::fs::write(t.join(".env"), "GITHUB_TOKEN=old\n").unwrap();
        std::fs::write(t.join("from/.env"), "GITHUB_TOKEN=theirs\n").unwrap();
        for f in ["brainstem.py", "local_storage.py", "VERSION", "index.html", "soul.md", "agents/basic_agent.py"] { std::fs::write(t.join("from").join(f), "x").unwrap(); }   // brand-lint: copied byte for byte
        copy_kernel(&t.join("from"), &t.join("mind")).unwrap();
        let own = std::fs::read_to_string(own_kernel(&t.join("mind")).join(".env")).unwrap();
        assert!(own.starts_with('#') && !own.contains("TOKEN"), "{own}");
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn agent_files_read_both_shapes() {
        let v: Value = serde_json::from_str(r#"{"files":[{"agents":["A"],"filename":"a_agent.py"}]}"#).unwrap();
        assert_eq!(agent_files_from(&v), vec!["a_agent.py"]);
        assert_eq!(agent_files_from(&serde_json::json!(["b_agent.py"])), vec!["b_agent.py"]);
    }

    #[test]
    fn install_never_replaces_a_different_file_and_remove_only_takes_back_its_own() {
        let t = std::env::temp_dir().join(format!("orp-bs-i-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&t);
        std::fs::create_dir_all(&t).unwrap();
        assert!(install_agent_in(&t, "../x.py", b"x").is_err());
        install_agent_in(&t, "a_agent.py", b"one").unwrap();
        assert!(install_agent_in(&t, "a_agent.py", b"two").is_err());
        assert!(!remove_agent_in(&t, "a_agent.py", Some(b"two")));
        assert!(remove_agent_in(&t, "a_agent.py", Some(b"one")));
        assert!(!t.join("a_agent.py").exists());
        let _ = std::fs::remove_dir_all(&t);
    }

    fn folder(name: &str) -> PathBuf {
        let t = std::env::temp_dir().join(format!("orp-bs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&t);
        t
    }

    /// Whose sign-in it thinks with: the newest that was not refused, read only, and never the refresh token.
    #[test]
    fn it_borrows_the_sign_in_that_works_and_only_its_access_token() {
        let t = folder("sign");
        let (from, root) = (t.join("theirs"), t.join("mind"));
        let mine = root.join("brainstem");
        for d in [&from, &mine, &own_kernel(&root)] { std::fs::create_dir_all(d).unwrap(); }
        let put = |d: &Path, tok: &str, age: u64| {
            let f = d.join(".copilot_token");
            std::fs::write(&f, format!(r#"{{"access_token":"{tok}","refresh_token":"never-{tok}"}}"#)).unwrap();
            std::fs::File::options().write(true).open(&f).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(age)).unwrap();
        };
        assert!(borrow_sign_in(&from, &root).is_empty() && sign_in_in_use(&root).is_none(), "nobody is signed in");
        assert!(spare_sign_ins(&from, &root).is_empty() && !refused(&from, &root, None));
        put(&from, "theirs", 0); put(&mine, "mine", 500);
        std::fs::write(from.join(".brainstem_model"), "a-model").unwrap();
        assert_eq!(borrow_sign_in(&from, &root), b"a-model");
        assert_eq!(sign_in_in_use(&root).as_deref(), Some("theirs"), "the newer one");
        assert_eq!(std::fs::read(own_kernel(&root).join(".brainstem_model")).unwrap(), b"a-model");
        assert!(!std::fs::read_to_string(own_kernel(&root).join(".copilot_token")).unwrap().contains("never-"), "a refresh token is never taken along");
        assert_eq!(spare_sign_ins(&from, &root), [from.join(".copilot_token"), mine.join(".copilot_token")]);
        assert!(refused(&from, &root, Some("theirs".into())), "there is another one to go on with");
        borrow_sign_in(&from, &root);
        assert_eq!(sign_in_in_use(&root).as_deref(), Some("mine"));
        assert!(!refused(&from, &root, Some("mine".into())), "both were refused");
        let again = || AGAIN.lock().unwrap().contains_key(&root);
        let no = Some("RuntimeError: Copilot auth failed (401): Bad credentials. Sign in with GitHub to retry.");
        after(&from, &root, Some("mine".into()), Some("ConnectionError: no line"), false);
        after(&from, &root, Some("mine".into()), Some("RuntimeError: Copilot auth failed (500): later"), false);
        after(&from, &root, None, no, false);
        assert!(!again(), "a bad line is no refusal");
        after(&from, &root, Some("mine".into()), no, false);
        assert!(again(), "every one was refused: the person is asked to sign in again");
        after(&from, &root, None, None, true);
        assert!(!again(), "another account answers");
        put(&from, "renewed", 0);
        std::fs::remove_file(from.join(".brainstem_model")).unwrap();
        assert!(borrow_sign_in(&from, &root).is_empty() && !own_kernel(&root).join(".brainstem_model").exists());
        assert_eq!(sign_in_in_use(&root).as_deref(), Some("renewed"), "a renewed one is another one");
        // Signed out everywhere is signed out here. One that stands in the settings file counts as well.
        for d in [&from, &mine] { std::fs::remove_file(d.join(".copilot_token")).unwrap(); }
        borrow_sign_in(&from, &root);
        assert!(sign_in_in_use(&root).is_none());
        std::fs::write(from.join(".env"), "export GITHUB_TOKEN=\"from-settings\"\n").unwrap();
        borrow_sign_in(&from, &root);
        assert_eq!(sign_in_in_use(&root).as_deref(), Some("from-settings"));
        assert_eq!(spare_sign_ins(&from, &root), [from.join(".env")]);
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn a_kernel_with_a_part_missing_is_named_and_what_was_copied_before_stays() {
        let t = folder("parts");
        let (from, root) = (t.join("from"), t.join("mind"));
        std::fs::create_dir_all(from.join("agents")).unwrap();
        for f in ["brainstem.py", "VERSION", "index.html", "soul.md", "agents/basic_agent.py"] { std::fs::write(from.join(f), "x").unwrap(); }   // brand-lint: copied byte for byte
        let e = copy_kernel(&from, &root).unwrap_err();
        assert!(e.contains("local_storage.py is missing") && e.contains("to think with"), "{e}");
        std::fs::write(from.join("local_storage.py"), "s").unwrap();
        copy_kernel(&from, &root).unwrap();
        std::fs::remove_file(from.join("local_storage.py")).unwrap();
        std::fs::write(from.join("VERSION"), "2").unwrap();
        copy_kernel(&from, &root).unwrap();
        assert_eq!((std::fs::read(own_kernel(&root).join("local_storage.py")).unwrap(), std::fs::read(own_kernel(&root).join("VERSION")).unwrap()), (b"s".to_vec(), b"2".to_vec()));
        let _ = std::fs::remove_dir_all(&t);
    }

    #[test]
    fn an_ability_needs_a_folder_and_the_same_one_twice_is_fine() {
        let t = folder("twice");
        assert!(install_agent_in(&t, "a_agent.py", b"x").unwrap_err().contains("isn't there yet"));
        std::fs::create_dir_all(&t).unwrap();
        assert_eq!(install_agent_in(&t, "a_agent.py", b"x"), install_agent_in(&t, "a_agent.py", b"x"));
        assert!(!remove_agent_in(&t, ".hidden.py", None) && remove_agent_in(&t, "gone_agent.py", None) && remove_agent_in(&t, "a_agent.py", None));
        assert_eq!(state_at(crate::mind::NO_MIND).line(), Some(DOWN_LINE));
        assert!(!heal_at(crate::mind::NO_MIND, Duration::ZERO));
        assert!(is_global_port(PORT) && !is_global_port(MIND_PORT) && PERSON_PORTS.contains(&PORT) && !PERSON_PORTS.contains(&MIND_PORT));
        let home = t.join("home"); std::fs::create_dir_all(home.join("mind/agents")).unwrap();
        assert_eq!(agents_dir_for_home(&home), home.join("mind").join("agents"), "with a mind of its own, abilities go there");
        assert_eq!((agents_dir_for_home(&t), dir_for_home(&t)), (retired_agents(&t), retired_src(&t)));
        let _ = std::fs::remove_dir_all(&t);
    }
}
