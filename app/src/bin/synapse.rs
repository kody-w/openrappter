//! synapse: many Brainstems share one computer, and nothing runs until someone calls.
//!
//!   synapse serve     --root R [--launchd]   run the host (settings from R/synapse.json); exits when idle
//!   synapse ask       --root R --home H "text"   send one chat; starts the host first if nobody answers
//!   synapse post      --root R /team '{"homes":[..],"ask":".."}'   send any request (team, jury, spawn, branch, keep, replay)
//!   synapse allow     --root R --caller C [--home H]   add a caller to the access list (default: every home)
//!   synapse pack      --root R [--port P]   the Pack view on 127.0.0.1 (tiles, feed, books, Listen); prints its address
//!   synapse install   --root R --label L [--env-from P]   Mac: a launchd job that starts the host on the first connection
//!   synapse plist     --root R --label L --out F [--env-from P]   write that job's plist without loading it
//!   synapse uninstall --root R [--label L]   remove the job, socket and synapse.json; keeps every home folder
use openrappter::synapse::*;
use openrappter::synapse_wake::*;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn arg(args: &[String], k: &str) -> Option<String> {
    args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned()
}

fn settings(root: &Path) -> Settings {
    let t = std::fs::read_to_string(root.join("synapse.json")).unwrap_or_else(|e| die(&format!("{}/synapse.json: {e}", root.display())));
    parse_settings(&t).unwrap_or_else(|e| die(&e))
}

fn die(msg: &str) -> ! {
    eprintln!("synapse: {msg}");
    std::process::exit(2)
}

/// The first caller waiting on the socket file within `wait_ms`, if any.
#[cfg(unix)]
fn first_on_socket(l: &std::os::unix::net::UnixListener) -> Option<std::os::unix::net::UnixStream> {
    l.accept().ok().map(|(c, _)| { let _ = c.set_nonblocking(false); c })
}

/// The first caller waiting on an old TCP port, if any.
fn first_on_tcp(l: &std::net::TcpListener) -> Option<std::net::TcpStream> {
    l.accept().ok().map(|(c, _)| { let _ = c.set_nonblocking(false); c })
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = PathBuf::from(arg(&args, "--root").unwrap_or_else(|| die("--root is required")));
    let root = std::fs::canonicalize(&root).unwrap_or(root);
    match args.get(1).map(String::as_str) {
        Some("serve") => serve_cmd(&root, args.iter().any(|a| a == "--launchd")),
        Some("ask") => ask_cmd(&root, &args),
        Some("post") => post_cmd(&root, &args),
        Some("evict") => println!("removed {} cached repo copies", openrappter::synapse_repo::evict(&root.join("synapse"))),
        Some("allow") => {
            let caller = arg(&args, "--caller").unwrap_or_else(|| die("--caller is required"));
            let door = arg(&args, "--home").map(|h| door_for(&h)).unwrap_or(EVERY_HOME.into());
            allow_list(&root).remember(&caller, &door);
            println!("allowed {caller} -> {door}");
        }
        Some("pack") => {
            let port = arg(&args, "--port").map(|p| p.parse().unwrap_or_else(|_| die("--port must be a number"))).unwrap_or(0);
            let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default();
            openrappter::pack::serve(&root, port, openrappter::pack_engine::load(&home)).unwrap_or_else(|e| die(&e))
        }
        Some("install") => install_cmd(&root, &args),
        Some("plist") => plist_cmd(&root, &args),
        Some("uninstall") => uninstall_cmd(&root, &args),
        _ => die("say serve, ask, pack, allow, install or uninstall"),
    }
}

fn serve_cmd(root: &Path, launchd: bool) {
    let s = settings(root);
    let cfg = Config { root: root.to_path_buf(), kernel: s.kernel.clone(), python: s.python.clone(), worker: s.worker.clone(),
        layer: s.layer.clone(), spares: s.spares, main_port: s.main_port().unwrap_or(0),
        style: s.style.unwrap_or(Style::default_here()), keep_pinned: s.keep_pinned, site: s.site_packages.clone(),
        model: s.model.clone(), max_wakes: s.max_wakes, wait_ms: s.wait_ms, socket: s.socket_path(root), machines: s.machines.clone() };
    let sy = Synapse::new(cfg);
    *sy.clock.lock().unwrap() = IdleClock::new(s.idle_secs, now_secs());
    sy.clean_expired();
    sy.log("wake", serde_json::json!({"pid": std::process::id(), "launchd": launchd, "idle_secs": s.idle_secs}));
    // Old ports only for homes whose card names one.
    let routes = build_routes_allowing(&sy.cards(), s.main_port().unwrap_or(0), 7300..=7399, &s.extra_old_ports)
        .unwrap_or_else(|e| die(&e));

    // Under launchd: check in every socket (the socket file and each old port), then wait a moment for a caller.
    // launchd also starts us once at load with nobody calling; then we leave at once and start nothing.
    #[cfg(target_os = "macos")]
    if launchd {
        use std::os::fd::FromRawFd;
        let fds = mac::launchd_sockets("Listener").unwrap_or_else(|e| die(&e));
        let unix = unsafe { std::os::unix::net::UnixListener::from_raw_fd(fds[0]) };
        let mut tcp = vec![];
        for (port, home) in &routes.by_port {
            let fds = mac::launchd_sockets(&launchd_socket_name(*port)).unwrap_or_else(|e| die(&e));
            tcp.push((*port, home.clone(), unsafe { std::net::TcpListener::from_raw_fd(fds[0]) }));
        }
        let _ = unix.set_nonblocking(true);
        for (_, _, l) in &tcp { let _ = l.set_nonblocking(true); }
        let t0 = std::time::Instant::now();
        let mut woke = false;
        while !woke && t0.elapsed() < Duration::from_millis(LAUNCHD_WAIT_MS) {
            if let Some(c) = first_on_socket(&unix) {
                let sy2 = sy.clone(); std::thread::spawn(move || serve_one(sy2, c)); woke = true;
            }
            for (port, home, l) in &tcp {
                if let Some(c) = first_on_tcp(l) {
                    let (sy2, port, home) = (sy.clone(), *port, home.clone());
                    std::thread::spawn(move || handle(sy2, c, Some(port), Some(home), LOCAL_TCP));
                    woke = true;
                }
            }
            if !woke { std::thread::sleep(Duration::from_millis(25)); }
        }
        if start_action(true, woke) == StartAction::Leave {
            sy.log("wake.nobody_waiting", serde_json::json!({"pid": std::process::id(), "waited_ms": LAUNCHD_WAIT_MS}));
            std::process::exit(0);
        }
        let _ = unix.set_nonblocking(false);
        serve_socket(sy.clone(), unix);
        for (port, home, l) in tcp {
            let _ = l.set_nonblocking(false);
            serve_tcp_listener(sy.clone(), l, port, Some(home));
        }
    }
    #[cfg(not(target_os = "macos"))]
    if launchd { die("--launchd is Mac only") }

    if !launchd {
        #[cfg(unix)]
        {
            let p = s.socket_path(root).unwrap();
            let _ = std::fs::remove_file(&p);
            let l = std::os::unix::net::UnixListener::bind(&p).unwrap_or_else(|e| die(&format!("{}: {e}", p.display())));
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600));
            serve_socket(sy.clone(), l);
        }
        for (port, home) in &routes.by_port {
            serve(sy.clone(), *port, Some(home.clone())).unwrap_or_else(|e| die(&format!("old port {port}: {e}")));
        }
    }
    if let Some(p) = s.main_port() {
        serve(sy.clone(), p, None).unwrap_or_else(|e| die(&format!("port {p}: {e}")));
    }
    let mut ticks = 0u64;
    loop {
        std::thread::sleep(Duration::from_secs(1));
        ticks += 1;
        if ticks % 60 == 0 { sy.clean_expired(); }
        if sy.clock.lock().unwrap().should_exit(now_secs()) {
            sy.stop_all();
            sy.log("sleep", serde_json::json!({"pid": std::process::id(), "idle_secs": s.idle_secs}));
            if !launchd { if let Some(p) = s.socket_path(root) { let _ = std::fs::remove_file(p); } }
            std::process::exit(0);
        }
    }
}

/// Send one request over the local connection. None = nobody answered (host not running).
fn request(root: &Path, s: &Settings, method: &str, path: &str, body: &serde_json::Value) -> Option<String> {
    let b = body.to_string();
    let req = format!("{method} {path} HTTP/1.1\r\nHost: synapse\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}", b.len());
    let mut out = String::new();
    #[cfg(unix)]
    {
        let mut c = std::os::unix::net::UnixStream::connect(s.socket_path(root)?).ok()?;
        c.write_all(req.as_bytes()).ok()?;
        c.read_to_string(&mut out).ok()?;
    }
    #[cfg(not(unix))]
    {
        let _ = root;
        let mut c = std::net::TcpStream::connect(("127.0.0.1", s.main_port()?)).ok()?;
        c.write_all(req.as_bytes()).ok()?;
        c.read_to_string(&mut out).ok()?;
    }
    Some(out.split_once("\r\n\r\n").map(|x| x.1.to_string()).unwrap_or(out))
}

fn ask_cmd(root: &Path, args: &[String]) {
    let home = arg(args, "--home").unwrap_or_else(|| die("--home is required"));
    let text = args.last().cloned().unwrap_or_default();
    send(root, "/chat", &serde_json::json!({"home": home, "user_input": text}));
}

fn post_cmd(root: &Path, args: &[String]) {
    // synapse post --root R /team '{..}': the path is the word just before the body
    let path = args.len().checked_sub(2).map(|i| args[i].clone()).filter(|p| p.starts_with('/') && i_is_not_root(args, p))
        .unwrap_or_else(|| die("say a path like /team, then the body"));
    let body = serde_json::from_str(args.last().unwrap()).unwrap_or_else(|e| die(&format!("body: {e}")));
    send(root, &path, &body);
}

fn i_is_not_root(args: &[String], p: &str) -> bool { arg(args, "--root").as_deref() != Some(p) }

/// Send one request; start the host first if nobody answers.
fn send(root: &Path, path: &str, body: &serde_json::Value) {
    let s = settings(root);
    if let Some(r) = request(root, &s, "POST", path, body) { return println!("{r}"); }
    // Nobody answered: start the host on demand, then send.
    let exe = std::env::current_exe().unwrap();
    let mut cmd = std::process::Command::new(&exe);
    cmd.arg("serve").arg("--root").arg(root).stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB: outlive this call
        cmd.creation_flags(0x0000_0008 | 0x0000_0200 | 0x0100_0000);
    }
    cmd.spawn().unwrap_or_else(|e| die(&format!("could not start the host: {e}")));
    eprintln!("synapse: nobody answered; started the host");
    for _ in 0..600 {
        std::thread::sleep(Duration::from_millis(200));
        if request(root, &s, "GET", "/health", &serde_json::json!({})).is_some() {
            match request(root, &s, "POST", path, body) { Some(r) => return println!("{r}"), None => break }
        }
    }
    die("the host did not answer after starting");
}

fn plist_path(label: &str) -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library/LaunchAgents").join(format!("{label}.plist"))
}

/// The plist for this root: socket file, one TCP socket per old port, and (with --env-from) the environment
/// settings copied from another launchd plist, so a Brainstem that moves in keeps its own settings.
fn build_plist(root: &Path, args: &[String], label: &str) -> String {
    let s = settings(root);
    let sy = Synapse::new(Config { root: root.to_path_buf(), kernel: s.kernel.clone(), python: s.python.clone(),
        worker: s.worker.clone(), layer: None, spares: 1, main_port: 0, style: Style::Spares, keep_pinned: true,
        site: None, model: None, max_wakes: 1, wait_ms: s.wait_ms, socket: None, machines: Default::default() });
    let routes = build_routes_allowing(&sy.cards(), s.main_port().unwrap_or(0), 7300..=7399, &s.extra_old_ports)
        .unwrap_or_else(|e| die(&e));
    let ports: Vec<u16> = routes.by_port.keys().copied().collect();
    let env: std::collections::BTreeMap<String, String> = match arg(args, "--env-from") {
        None => Default::default(),
        Some(from) => {
            let out = std::process::Command::new("plutil").args(["-extract", "EnvironmentVariables", "json", "-o", "-"])
                .arg(&from).output().unwrap_or_else(|e| die(&format!("plutil: {e}")));
            serde_json::from_slice(&out.stdout).unwrap_or_else(|_| die(&format!("{from}: no EnvironmentVariables")))
        }
    };
    let exe = std::env::current_exe().unwrap();
    launchd_plist_full(label, &exe, root, &s.socket_path(root).unwrap(), &root.join("synapse").join("launchd.log"), &ports, &env)
}

/// The old ports this root's homes keep (from their card.json files).
fn old_ports(root: &Path) -> Vec<u16> {
    let s = settings(root);
    let sy = Synapse::new(Config { root: root.to_path_buf(), kernel: s.kernel.clone(), python: s.python.clone(),
        worker: s.worker.clone(), layer: None, spares: 1, main_port: 0, style: Style::Spares, keep_pinned: true,
        site: None, model: None, max_wakes: 1, wait_ms: s.wait_ms, socket: None, machines: Default::default() });
    build_routes_allowing(&sy.cards(), s.main_port().unwrap_or(0), 7300..=7399, &s.extra_old_ports)
        .unwrap_or_else(|e| die(&e)).by_port.keys().copied().collect()
}

/// Write the plist only; nothing is loaded. `synapse plist --root R --label L [--env-from P] --out FILE`
fn plist_cmd(root: &Path, args: &[String]) {
    let label = arg(args, "--label").unwrap_or_else(|| die("--label is required"));
    let out = PathBuf::from(arg(args, "--out").unwrap_or_else(|| die("--out is required")));
    std::fs::write(&out, build_plist(root, args, &label)).unwrap_or_else(|e| die(&e.to_string()));
    println!("wrote {} (not loaded)", out.display());
}

fn install_cmd(root: &Path, args: &[String]) {
    let label = arg(args, "--label").unwrap_or_else(|| die("--label is required"));
    if !cfg!(target_os = "macos") { die("install is the Mac launchd job; on Windows use `synapse ask` (it starts the host)"); }
    let p = plist_path(&label);
    let ports = old_ports(root);
    if let Some(busy) = ports.iter().find(|p| !port_free(**p)) {
        die(&format!("port {busy} is already used by another program; nothing was installed. Pick another port."));
    }
    std::fs::write(&p, build_plist(root, args, &label)).unwrap_or_else(|e| die(&e.to_string()));
    let _ = std::fs::create_dir_all(root.join("synapse"));
    let uid = String::from_utf8(std::process::Command::new("id").arg("-u").output().unwrap().stdout).unwrap();
    let ok = std::process::Command::new("launchctl").args(["bootstrap", &format!("gui/{}", uid.trim())]).arg(&p).status()
        .map(|s| s.success()).unwrap_or(false);
    if !ok { die(&format!("wrote {}, but launchctl refused it", p.display())); }
    // launchd accepts the job even when one of its ports is taken. Check no other program is on them now.
    for port in &ports {
        let out = std::process::Command::new("lsof").args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-Fc"]).output()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
        if port_taken_by_other(&out) {
            let _ = std::process::Command::new("launchctl").args(["bootout", &format!("gui/{}/{label}", uid.trim())]).status();
            let _ = std::fs::remove_file(&p);
            die(&format!("port {port} is used by another program; the job was unloaded and removed. Pick another port."));
        }
    }
    println!("installed {} (nothing runs until the first call)", p.display());
}

fn uninstall_cmd(root: &Path, args: &[String]) {
    let label = arg(args, "--label");
    if let Some(l) = &label {
        let uid = String::from_utf8(std::process::Command::new("id").arg("-u").output().unwrap().stdout).unwrap();
        let _ = std::process::Command::new("launchctl").args(["bootout", &format!("gui/{}/{l}", uid.trim())]).status();
    }
    let s = std::fs::read_to_string(root.join("synapse.json")).ok().and_then(|t| parse_settings(&t).ok());
    let plist = label.as_deref().map(plist_path);
    for p in uninstall_plan(root, s.as_ref(), plist.as_deref()) {
        if std::fs::remove_file(&p).is_ok() { println!("removed {}", p.display()); }
    }
    println!("kept every home folder under {}", root.join("homes").display());
}
