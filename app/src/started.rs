//! What Windows starts on purpose: services, scheduled tasks, and the sign-in lists (the Run entries under HKCU and
//! HKLM). Tidy never offers these; Find's Details shows them read-only as "Started by Windows: <name>".
//! The reading here is pure (each listing is parsed from text, so tests use faked listings); only the small part at
//! the bottom asks this computer, and only on Windows.
use serde::Deserialize;
use std::collections::BTreeMap;

/// One running program on Windows.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Proc {
    #[serde(rename = "ProcessId")] pub pid: u32,
    #[serde(rename = "ParentProcessId", default)] pub ppid: u32,
    #[serde(rename = "Name", default)] pub name: String,
    #[serde(rename = "ExecutablePath", default)] pub exe: Option<String>,
    #[serde(rename = "CommandLine", default)] pub cmdline: Option<String>,
}

/// The JSON PowerShell prints for `Get-CimInstance Win32_Process | Select ... | ConvertTo-Json` (one object or a list).
pub fn parse_procs(json: &str) -> Vec<Proc> {
    let json = json.trim();
    serde_json::from_str::<Vec<Proc>>(json).or_else(|_| serde_json::from_str::<Proc>(json).map(|p| vec![p])).unwrap_or_default()
}

/// One CSV line, with quotes ("a","b ""c""",d).
pub fn csv_line(line: &str) -> Vec<String> {
    let mut out = vec![]; let mut cur = String::new(); let mut quoted = false;
    let mut it = line.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => { cur.push('"'); it.next(); }
            '"' => quoted = !quoted,
            ',' if !quoted => out.push(std::mem::take(&mut cur)),
            _ => cur.push(c),
        }
    }
    out.push(cur);
    out
}

/// `tasklist /svc /fo csv /nh`: "Image","PID","Services". Programs that host a service, by pid.
pub fn parse_tasklist_svc(text: &str) -> BTreeMap<u32, String> {
    text.lines().filter_map(|l| {
        let f = csv_line(l.trim());
        let pid: u32 = f.get(1)?.trim().parse().ok()?;
        let svc = f.get(2)?.trim();
        (!svc.is_empty() && svc != "N/A").then(|| (pid, svc.to_string()))
    }).collect()
}

/// `schtasks /query /fo csv /v /nh`: the task's name (field 2) and what it runs (field 9). Header rows, COM handlers
/// and repeats are dropped.
pub fn parse_schtasks(text: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    for l in text.lines() {
        let f = csv_line(l.trim());
        let (Some(name), Some(run)) = (f.get(1), f.get(8)) else { continue };
        let run = run.trim();
        if name == "TaskName" || run.is_empty() || run == "N/A" || run.eq_ignore_ascii_case("COM handler") || run == "Task To Run" { continue; }
        let name = name.trim_start_matches('\\').to_string();
        if !out.iter().any(|(n, r)| *n == name && r == run) { out.push((name, run.to_string())); }
    }
    out
}

/// `reg query <key>`: "    Name    REG_SZ    command" lines.
pub fn parse_reg_run(text: &str) -> Vec<(String, String)> {
    text.lines().filter(|l| l.starts_with("    ")).filter_map(|l| {
        let l = l.trim_start();
        let i = l.find("    REG_")?;
        let name = l[..i].trim();
        let rest = l[i + 4..].trim_start();
        let cmd = rest.split_once("    ").map(|(_, c)| c.trim()).unwrap_or("");
        (!name.is_empty() && !cmd.is_empty()).then(|| (name.to_string(), cmd.to_string()))
    }).collect()
}

/// "%SystemRoot%\x" with the value of each %NAME% that `var` knows.
pub fn expand(s: &str, var: &dyn Fn(&str) -> Option<String>) -> String {
    let mut out = String::new(); let mut rest = s;
    while let Some(a) = rest.find('%') {
        out.push_str(&rest[..a]);
        let after = &rest[a + 1..];
        match after.find('%') {
            Some(b) => match var(&after[..b]) { Some(v) => { out.push_str(&v); rest = &after[b + 1..]; } None => { out.push('%'); rest = after; } },
            None => { out.push('%'); rest = after; }
        }
    }
    out.push_str(rest);
    out
}

/// The program a command starts (lower case) and the rest of the line: `"C:\A B\x.exe" --y` or `C:\x.exe --y`.
pub fn program_and_args(cmd: &str) -> (String, String) {
    let cmd = cmd.trim();
    let (prog, args) = if let Some(r) = cmd.strip_prefix('"') {
        match r.find('"') { Some(i) => (&r[..i], &r[i + 1..]), None => (r, "") }
    } else if let Some(i) = cmd.to_ascii_lowercase().find(".exe") {
        (&cmd[..i + 4], &cmd[i + 4..])
    } else {
        match cmd.find(' ') { Some(i) => (&cmd[..i], &cmd[i..]), None => (cmd, "") }
    };
    (prog.trim().to_ascii_lowercase(), args.trim().to_string())
}

/// Does this program look like the one a task or Run entry starts: the same program (by full path, or by name when
/// the entry gives no folder), and the entry's own words somewhere in its command line.
pub fn starts(entry: &str, p: &Proc, var: &dyn Fn(&str) -> Option<String>) -> bool {
    let (prog, args) = program_and_args(&expand(entry, var));
    if prog.is_empty() { return false; }
    let exe = p.exe.clone().unwrap_or_default().to_ascii_lowercase();
    let same = if prog.contains('\\') || prog.contains('/') { exe == prog }
        else { let n = p.name.to_ascii_lowercase(); n == prog || format!("{prog}.exe") == n };
    let plain = |t: &str| t.to_ascii_lowercase().replace('"', "");
    same && (args.is_empty() || plain(&p.cmdline.clone().unwrap_or_default()).contains(&plain(&args)))
}

/// Every running program Windows starts on purpose, by pid, with the name to show. A service counts by its own
/// program. A scheduled task or Run entry usually starts a wrapper (`cmd /c run.cmd`, a venv's python) that starts the
/// real program, so everything still running under the program it started counts too.
pub fn managed(procs: &[Proc], services: &BTreeMap<u32, String>, tasks: &[(String, String)], runs: &[(String, String)],
               var: &dyn Fn(&str) -> Option<String>) -> BTreeMap<u32, String> {
    let mut out: BTreeMap<u32, String> = services.clone();
    let mut roots: BTreeMap<u32, String> = BTreeMap::new();
    for p in procs {
        if let Some((n, _)) = tasks.iter().chain(runs).find(|(_, cmd)| starts(cmd, p, var)) { roots.insert(p.pid, n.clone()); }
    }
    let by: BTreeMap<u32, &Proc> = procs.iter().map(|p| (p.pid, p)).collect();
    for p in procs {
        if out.contains_key(&p.pid) { continue; }
        let (mut cur, mut steps) = (Some(p), 0);
        while let Some(c) = cur {
            if let Some(n) = roots.get(&c.pid) { out.insert(p.pid, n.clone()); break; }
            if c.ppid == c.pid || c.ppid == 0 || steps > 32 { break; }
            cur = by.get(&c.ppid).copied(); steps += 1;
        }
    }
    out
}

/// `netstat -ano -p TCP`: the program listening on this port.
pub fn parse_netstat(text: &str, port: u16) -> Option<u32> {
    text.lines().find_map(|l| {
        let w: Vec<&str> = l.split_whitespace().collect();
        if w.len() < 5 || !w[0].eq_ignore_ascii_case("TCP") || w[3] != "LISTENING" { return None; }
        (w[1].rsplit(':').next()? == port.to_string()).then(|| w[4].parse().ok()).flatten()
    })
}

/// Split a Windows command line into words, the way programs read it (quotes group; \" is a quote).
pub fn split_cmdline(s: &str) -> Vec<String> {
    let mut out = vec![]; let mut cur = String::new(); let mut quoted = false; let mut any = false;
    let c: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            '\\' => {
                let mut n = 0; while i < c.len() && c[i] == '\\' { n += 1; i += 1; }
                if i < c.len() && c[i] == '"' { for _ in 0..n / 2 { cur.push('\\'); } if n % 2 == 1 { cur.push('"'); i += 1; } }
                else { for _ in 0..n { cur.push('\\'); } }
                any = true; continue;
            }
            '"' => { quoted = !quoted; any = true; }
            ' ' | '\t' if !quoted => { if any { out.push(std::mem::take(&mut cur)); any = false; } }
            ch => { cur.push(ch); any = true; }
        }
        i += 1;
    }
    if any { out.push(cur); }
    out
}

/// A program that belongs to an open terminal window (its parent is a shell that is still running) cannot be started
/// again exactly, so Tidy leaves it alone.
pub fn in_terminal(p: &Proc, procs: &[Proc]) -> bool {
    const SHELLS: [&str; 5] = ["cmd.exe", "powershell.exe", "pwsh.exe", "windowsterminal.exe", "conhost.exe"];
    procs.iter().any(|q| q.pid == p.ppid && SHELLS.contains(&q.name.to_ascii_lowercase().as_str()))
}

/// A Windows folder meant to be thrown away (the temp folders).
pub fn is_temp(folder: &str) -> bool {
    let f = folder.replace('/', "\\").to_ascii_lowercase();
    f.contains("\\appdata\\local\\temp\\") || f.contains("\\windows\\temp\\")
}

// ---- asking this computer (Windows only) ----

fn run(cmd: &str, args: &[&str]) -> String {
    let mut c = std::process::Command::new(cmd);
    c.args(args).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }   // no window
    c.output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
}

/// The running programs, with their command lines.
pub fn procs() -> Vec<Proc> {
    if !cfg!(windows) { return vec![]; }
    parse_procs(&run("powershell", &["-NoProfile", "-NonInteractive", "-Command",
        "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress"]))
}

const RUN_KEYS: [&str; 3] = [
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    "HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run",
];

/// Everything Windows started on purpose that is running now, by pid.
pub fn managed_now() -> BTreeMap<u32, String> {
    if !cfg!(windows) { return BTreeMap::new(); }
    let services = parse_tasklist_svc(&run("tasklist", &["/svc", "/fo", "csv", "/nh"]));
    let tasks = parse_schtasks(&run("schtasks", &["/query", "/fo", "csv", "/v", "/nh"]));
    let runs: Vec<(String, String)> = RUN_KEYS.iter().flat_map(|k| parse_reg_run(&run("reg", &["query", k]))).collect();
    managed(&procs(), &services, &tasks, &runs, &|k| std::env::var(k).ok())
}

pub fn pid_on_port(port: u16) -> Option<u32> { parse_netstat(&run("netstat", &["-ano", "-p", "TCP"]), port) }

pub fn alive(pid: u32) -> bool { run("tasklist", &["/fi", &format!("PID eq {pid}"), "/fo", "csv", "/nh"]).contains(&format!("\"{pid}\"")) }

/// Ask it to stop; with `force`, stop it.
pub fn stop(pid: u32, force: bool) -> bool {
    let p = pid.to_string();
    let mut a = vec!["/pid", p.as_str()]; if force { a.push("/f"); }
    run("taskkill", &a); true
}
