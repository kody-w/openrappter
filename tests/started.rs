//! Windows: what Windows starts on purpose is never offered by Tidy. All listings here are faked.
use openrappter::started::*;
use std::collections::BTreeMap;

const TASKLIST: &str = r#""System Idle Process","0","N/A"
"svchost.exe","1204","Dnscache, LanmanWorkstation"
"OllamaSvc.exe","3300","OllamaService"
"python.exe","5120","N/A"
"python.exe","5200","N/A"
"OneDrive.exe","6100","N/A"
"updater.exe","6200","N/A"
"#;

const SCHTASKS: &str = r#""HOSTNAME","TaskName","Next Run Time","Status","Logon Mode","Last Run Time","Last Result","Author","Task To Run","Start In"
"PC","\Brainstem Nightly","N/A","Running","Interactive only","1/1/2026","0","pat","%LOCALAPPDATA%\Brainstem\updater.exe --nightly","N/A"
"PC","\Microsoft\Windows\Defrag\ScheduledDefrag","N/A","Ready","Interactive","N/A","0","Microsoft","COM handler","N/A"
"PC","\Brainstem Nightly","N/A","Running","Interactive only","1/1/2026","0","pat","%LOCALAPPDATA%\Brainstem\updater.exe --nightly","N/A"
"#;

const REG_HKCU: &str = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    OneDrive    REG_SZ    \"C:\\Users\\pat\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe\" /background\r\n    MyBrainstem    REG_EXPAND_SZ    C:\\Python311\\python.exe C:\\stems\\main\\brainstem.py\r\n\r\n";

fn proc(pid: u32, name: &str, exe: &str, cmd: &str) -> Proc {
    Proc { pid, ppid: 1, name: name.into(), exe: Some(exe.into()), cmdline: Some(cmd.into()) }
}

fn var(k: &str) -> Option<String> { (k == "LOCALAPPDATA").then(|| r"C:\Users\pat\AppData\Local".to_string()) }

#[test]
fn reads_each_listing() {
    let svc = parse_tasklist_svc(TASKLIST);
    assert_eq!(svc.len(), 2);
    assert_eq!(svc[&1204], "Dnscache, LanmanWorkstation");
    assert_eq!(svc[&3300], "OllamaService");
    let tasks = parse_schtasks(SCHTASKS);
    assert_eq!(tasks, [("Brainstem Nightly".to_string(), r"%LOCALAPPDATA%\Brainstem\updater.exe --nightly".to_string())]);
    let runs = parse_reg_run(REG_HKCU);
    assert_eq!(runs.len(), 2);
    assert_eq!(runs[0], ("OneDrive".to_string(), r#""C:\Users\pat\AppData\Local\Microsoft\OneDrive\OneDrive.exe" /background"#.to_string()));
    assert_eq!(runs[1].1, r"C:\Python311\python.exe C:\stems\main\brainstem.py");
}

#[test]
fn only_unmanaged_leftovers_are_offered() {
    let procs = vec![
        proc(3300, "OllamaSvc.exe", r"C:\Program Files\Ollama\OllamaSvc.exe", "OllamaSvc.exe"),
        proc(5120, "python.exe", r"C:\Python311\python.exe", r"C:\Python311\python.exe C:\stems\main\brainstem.py"),
        proc(5200, "python.exe", r"C:\Python311\python.exe", r"python -m http.server 7377"),
        proc(6100, "OneDrive.exe", r"C:\Users\pat\AppData\Local\Microsoft\OneDrive\OneDrive.exe", "OneDrive.exe /background"),
        proc(6200, "updater.exe", r"C:\Users\pat\AppData\Local\Brainstem\updater.exe", r"updater.exe --nightly"),
    ];
    let runs = parse_reg_run(REG_HKCU);
    let m = managed(&procs, &parse_tasklist_svc(TASKLIST), &parse_schtasks(SCHTASKS), &runs, &var);
    assert_eq!(m[&3300], "OllamaService");          // a service
    assert_eq!(m[&5120], "MyBrainstem");            // a Run entry (same program, same words)
    assert_eq!(m[&6100], "OneDrive");               // a Run entry with a quoted path
    assert_eq!(m[&6200], "Brainstem Nightly");      // a scheduled task, %LOCALAPPDATA% read
    assert!(!m.contains_key(&5200));                // the same python, started by hand: a leftover
    // Tidy drops every managed one.
    let offered = openrappter::tidy::unmanaged(procs.iter().map(|p| (p.pid, ())).collect(), &m);
    assert_eq!(offered.iter().map(|x| x.0).collect::<Vec<_>>(), vec![5200]);
}

#[test]
fn a_task_that_starts_a_wrapper_covers_what_the_wrapper_starts() {
    let tasks = parse_schtasks(r#""PC","\RAPP-Brainstem-Librarian","N/A","Running","x","x","0","N/A","C:\Windows\System32\cmd.exe /c ""C:\Users\w\.brainstem\run-librarian.cmd""","N/A"
"#);
    assert_eq!(tasks[0].1, r#"C:\Windows\System32\cmd.exe /c "C:\Users\w\.brainstem\run-librarian.cmd""#);
    let mut cmd = proc(10, "cmd.exe", r"C:\Windows\System32\cmd.exe", r#"C:\Windows\system32\cmd.exe /c ""C:\Users\w\.brainstem\run-librarian.cmd"""#);
    cmd.ppid = 900;
    let mut venv = proc(11, "python.exe", r"C:\Users\w\.brainstem\venv\Scripts\python.exe", "python.exe -u brainstem.py"); venv.ppid = 10;
    let mut real = proc(12, "python3.12.exe", r"C:\Python312\python3.12.exe", "python.exe -u brainstem.py"); real.ppid = 11;
    let mut by_hand = proc(13, "python.exe", r"C:\Python311\python.exe", "python -m http.server"); by_hand.ppid = 77;   // its parent is gone
    let svc_host = proc(900, "svchost.exe", r"C:\Windows\System32\svchost.exe", "svchost.exe -k netsvcs");
    let m = managed(&[cmd, venv, real, by_hand, svc_host], &BTreeMap::new(), &tasks, &[], &var);
    assert_eq!(m.get(&12).map(String::as_str), Some("RAPP-Brainstem-Librarian"));
    assert_eq!(m.get(&11).map(String::as_str), Some("RAPP-Brainstem-Librarian"));
    assert!(!m.contains_key(&13));
    assert!(!m.contains_key(&900));   // the task's host is not counted as the task
}

#[test]
fn find_details_say_started_by_windows() {
    let f = openrappter::find::Found { name: "Ollama".into(), what: String::new(), state: openrappter::find::State::Ready, why: "answering on port 11434".into(),
        ports: vec![11434], folder: None, started_by: vec!["OllamaService".into()] };
    assert_eq!(openrappter::find::detail_lines_on(&f, true), ["Ollama: answering on port 11434", "    Started by Windows: OllamaService"]);
    assert_eq!(openrappter::find::detail_lines_on(&f, false)[1], "    Started by your Mac: OllamaService");
}

#[test]
fn ports_command_lines_and_terminals() {
    let ns = "  Proto  Local Address  Foreign Address  State  PID\n  TCP    0.0.0.0:135   0.0.0.0:0  LISTENING  1100\n  TCP    127.0.0.1:7377  0.0.0.0:0  LISTENING  5200\n  TCP    127.0.0.1:7377  127.0.0.1:5000  ESTABLISHED  9\n  TCP    [::]:7071  [::]:0  LISTENING  4100\n";
    assert_eq!(parse_netstat(ns, 7377), Some(5200));
    assert_eq!(parse_netstat(ns, 7071), Some(4100));
    assert_eq!(parse_netstat(ns, 7999), None);
    assert_eq!(split_cmdline(r#""C:\Program Files\x.exe" -a "b c" d\"e"#), [r"C:\Program Files\x.exe", "-a", "b c", "d\"e"]);
    assert_eq!(program_and_args(r#""C:\A B\x.exe" --y"#), (r"c:\a b\x.exe".to_string(), "--y".to_string()));
    assert_eq!(expand("%NOPE%\\x %LOCALAPPDATA%", &var), r"%NOPE%\x C:\Users\pat\AppData\Local");
    let shell = Proc { pid: 1, name: "cmd.exe".into(), ..Default::default() };
    let child = Proc { pid: 2, ppid: 1, name: "python.exe".into(), ..Default::default() };
    let orphan = Proc { pid: 3, ppid: 99, name: "python.exe".into(), ..Default::default() };
    let all = vec![shell, child.clone(), orphan.clone()];
    assert!(in_terminal(&child, &all));
    assert!(!in_terminal(&orphan, &all));
    assert!(is_temp(r"C:\Users\w\AppData\Local\Temp\x"));
    let _: BTreeMap<u32, String> = BTreeMap::new();
}

#[test]
fn powershell_lists_read() {
    let one = r#"{"ProcessId":5200,"ParentProcessId":4,"Name":"python.exe","ExecutablePath":"C:\\P\\python.exe","CommandLine":"python -m http.server"}"#;
    assert_eq!(parse_procs(one).len(), 1);
    let many = format!("[{one},{{\"ProcessId\":4,\"ParentProcessId\":0,\"Name\":\"System\",\"ExecutablePath\":null,\"CommandLine\":null}}]");
    let p = parse_procs(&many);
    assert_eq!(p.len(), 2);
    assert_eq!(p[1].exe, None);
}
