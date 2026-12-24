use openrappter::synapse_wake::*;

const BASE: &str = r#""kernel":"k","python":"p","worker":"w""#;

#[test]
fn settings_default_to_personal_and_refuse_unbuilt_modes() {
    let s = parse_settings(&format!("{{{BASE}}}")).unwrap();
    assert_eq!((s.mode, s.spares, s.idle_secs), (Mode::Personal, 2, 600));
    let root = std::path::Path::new("/r");
    if cfg!(unix) {
        assert_eq!(s.socket_path(root).unwrap(), root.join("synapse.sock"));
        assert_eq!(s.main_port(), None); // local socket only; no TCP unless asked
    }
    for m in ["shared", "per-account"] {
        let e = parse_settings(&format!(r#"{{{BASE},"mode":"{m}"}}"#)).unwrap_err();
        assert!(e.contains("not built"), "{e}");
    }
    assert!(parse_settings(&format!(r#"{{{BASE},"spares":0}}"#)).is_err());
    assert!(parse_settings(&format!(r#"{{{BASE},"idle_secs":0}}"#)).is_err());
}

#[test]
fn nobody_is_admitted_until_listed() {
    let d = std::env::temp_dir().join(format!("syn-allow-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let list = allow_list(&d);
    let me = socket_caller(501);
    assert!(!admitted(&list, &me, "homeone")); // empty list: nobody
    assert!(!admitted(&list, LOCAL_TCP, "homeone"));
    list.remember(&me, &door_for("homeone"));
    assert!(admitted(&list, &me, "homeone"));
    assert!(!admitted(&list, &me, "openrappter")); // only the home it was given
    assert!(!admitted(&list, &socket_caller(502), "homeone")); // only that account
    list.remember(&me, EVERY_HOME);
    assert!(admitted(&list, &me, "openrappter"));
    std::fs::remove_dir_all(&d).unwrap();
}

#[test]
fn idle_clock_sleeps_only_when_quiet() {
    let mut c = IdleClock::new(60, 1000);
    assert!(!c.should_exit(1059));
    assert!(c.should_exit(1060));
    c.begin(1100);
    assert!(!c.should_exit(5000)); // a call is running: never sleep
    c.end(1200);
    assert!(!c.should_exit(1259));
    assert!(c.should_exit(1260));
}

#[test]
fn uninstall_keeps_every_home_folder() {
    let d = std::env::temp_dir().join(format!("syn-uninstall-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    for f in ["homes/a/memory/m.json", "homes/a/card.json", "homes/b/soul.md", "synapse.json", "synapse.sock"] {
        let p = d.join(f);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, "x").unwrap();
    }
    let s = parse_settings(&format!(r#"{{{BASE},"socket":{}}}"#, serde_json::to_string(&d.join("homes/a/sneaky.sock").display().to_string()).unwrap())).unwrap();
    let plan = uninstall_plan(&d, Some(&s), Some(&d.join("job.plist")));
    assert!(plan.iter().all(|p| !p.starts_with(d.join("homes"))), "{plan:?}"); // even a socket placed in homes/ is kept
    for p in &plan { let _ = std::fs::remove_file(p); }
    for f in ["homes/a/memory/m.json", "homes/a/card.json", "homes/b/soul.md"] {
        assert!(d.join(f).exists(), "{f} was removed");
    }
    assert!(!d.join("synapse.json").exists());
    std::fs::remove_dir_all(&d).unwrap();
}

#[test]
fn launchd_job_starts_only_on_a_connection() {
    let p = launchd_plist("x.synapse", "/bin/syn".as_ref(), "/r".as_ref(), "/r/synapse.sock".as_ref(), "/r/l.log".as_ref());
    assert!(p.contains("<key>Sockets</key>") && p.contains("/r/synapse.sock") && p.contains("<string>--launchd</string>"));
    assert!(!p.contains("RunAtLoad") && !p.contains("KeepAlive")); // nothing runs until someone connects
}

#[test]
fn awake_cost_is_one_warm_python_in_fork_style() {
    use openrappter::synapse::{warm_workers, Style};
    // Before: 2 spares + 1 pinned home kept its own worker.
    assert_eq!(warm_workers(Style::Spares, 2, 1, true), 3);
    // Windows lean: 1 spare, pinned homes share it.
    assert_eq!(warm_workers(Style::Spares, 1, 1, false), 1);
    // Mac/Linux: one warm parent, however many homes.
    assert_eq!(warm_workers(Style::Fork, 2, 5, true), 1);
    assert_eq!(Style::default_here(), if cfg!(unix) { Style::Fork } else { Style::Spares });
}

#[test]
fn settings_take_the_lean_choices() {
    use openrappter::synapse::Style;
    let s = parse_settings(&format!(r#"{{{BASE},"style":"spares","spares":1,"keep_pinned":false,"site_packages":"v/Lib/site-packages"}}"#)).unwrap();
    assert_eq!((s.style, s.spares, s.keep_pinned), (Some(Style::Spares), 1, false));
    assert_eq!(s.site_packages.unwrap(), std::path::PathBuf::from("v/Lib/site-packages"));
    let d = parse_settings(&format!("{{{BASE}}}")).unwrap();
    assert_eq!((d.style, d.keep_pinned), (None, true)); // old settings files behave as before
    if cfg!(windows) { assert!(parse_settings(&format!(r#"{{{BASE},"style":"fork"}}"#)).is_err()); }
}

#[test]
fn launchd_start_with_nobody_waiting_leaves_at_once() {
    assert_eq!(start_action(true, false), StartAction::Leave); // launchd's start at load: start nothing
    assert_eq!(start_action(true, true), StartAction::Serve); // a real first chat woke us
    assert_eq!(start_action(false, false), StartAction::Serve); // started by hand or by `synapse ask`
    assert!(LAUNCHD_WAIT_MS >= 500 && LAUNCHD_WAIT_MS <= 5000);
}

#[test]
fn launchd_job_also_holds_old_tcp_ports_and_copied_settings() {
    let mut env = std::collections::BTreeMap::new();
    env.insert("GITHUB_MODEL".to_string(), "m<1>".to_string());
    let p = launchd_plist_full("x.synapse", "/bin/syn".as_ref(), "/r".as_ref(), "/r/s.sock".as_ref(), "/r/l.log".as_ref(), &[7181], &env);
    assert!(p.contains("<key>Listener</key>") && p.contains("/r/s.sock"));
    assert!(p.contains(&format!("<key>{}</key>", launchd_socket_name(7181))));
    assert!(p.contains("<key>SockNodeName</key><string>127.0.0.1</string>")); // this computer only
    assert!(p.contains("<key>SockServiceName</key><string>7181</string>"));
    assert!(p.contains("<key>GITHUB_MODEL</key><string>m&lt;1&gt;</string>")); // values are escaped
    assert!(!p.contains("RunAtLoad") && !p.contains("KeepAlive"));
    let plain = launchd_plist("x", "/b".as_ref(), "/r".as_ref(), "/r/s".as_ref(), "/r/l".as_ref());
    assert!(!plain.contains("SockServiceName") && !plain.contains("EnvironmentVariables"));
}

#[test]
fn a_moved_brainstem_keeps_its_port_and_model() {
    let s = parse_settings(&format!(r#"{{{BASE},"model":"kernel","extra_old_ports":[7181]}}"#)).unwrap();
    assert_eq!((s.model.as_deref(), s.extra_old_ports.as_slice()), (Some("kernel"), &[7181u16][..]));
    use openrappter::synapse::{build_routes, build_routes_allowing, Card, Lane};
    let c = vec![Card { name: "orion".into(), old_port: Some(7181), lane: Lane::Quick, world: None, expires: None, ai: None, book: None, kernel: None, layer: None, python: None, env: Default::default(), repo: None, sha: None, grows: false }];
    assert!(build_routes(&c, 0, 7300..=7399).is_err()); // still refused unless named
    let r = build_routes_allowing(&c, 0, 7300..=7399, &[7181]).unwrap();
    assert_eq!(r.by_port.get(&7181).map(String::as_str), Some("orion"));
}

#[test]
fn install_notices_when_another_program_has_the_port() {
    assert!(port_taken_by_other("p47647\ncPython\n")); // someone else got there first
    assert!(port_taken_by_other("p1\nclaunchd\np5\ncPython\n")); // shared: callers may reach the other one
    assert!(!port_taken_by_other("p1\nclaunchd\n"));
    assert!(!port_taken_by_other("p17881\ncsynapse\n")); // Synapse itself, started once by launchd at load
    assert!(!port_taken_by_other("")); // run as the user, lsof cannot see launchd's sockets: fine
    let held = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = held.local_addr().unwrap().port();
    assert!(!port_free(port)); // taken while we hold it
    drop(held);
    assert!(port_free(port));
}

#[test]
fn a_moved_brainstem_keeps_its_chat_log_page_and_agent_list() {
    use openrappter::synapse::*;
    let c = parse_card(r#"{"name":"orion","old_port":7181,"lane":"pinned","book":"/k/.brainstem_book.json"}"#).unwrap();
    let state = std::path::Path::new("/r/synapse");
    assert_eq!(book_path(&c, state), std::path::PathBuf::from("/k/.brainstem_book.json")); // where it saves today
    let plain = parse_card(r#"{"name":"x"}"#).unwrap();
    assert_eq!(book_path(&plain, state), state.join("books").join("x.json"));
    // Synapse answers only these; everything else on a home's port goes to that home's kernel
    assert!(synapse_owns("POST", "/chat") && synapse_owns("GET", "/health") && synapse_owns("POST", "/undo"));
    assert!(!synapse_owns("GET", "/") && !synapse_owns("GET", "/agents") && !synapse_owns("GET", "/agents?x=1"));
    assert!(!synapse_owns("GET", "/chat")); // the kernel decides what a GET /chat means
    let all: Vec<u8> = (0..=255).collect();
    assert_eq!(latin1_to_bytes(&bytes_to_latin1(&all)), all); // any body passes through unchanged
}

#[test]
fn request_reader_keeps_the_content_type() {
    use openrappter::synapse::read_request_full;
    let raw = b"POST /agents HTTP/1.1\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\r\nhi";
    let (m, p, ct, b) = read_request_full(&mut &raw[..]).unwrap();
    assert_eq!((m.as_str(), p.as_str(), ct.as_str(), b.as_slice()), ("POST", "/agents", "text/plain", &b"hi"[..]));
}
