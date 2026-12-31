//! Layers: extra abilities that sit on top of OpenRappter and can be taken off again.
//! OpenRappter itself knows nothing about what a layer does. A layer is a folder with a `layer.json` naming the
//! moments it joins and the file that answers them; OpenRappter calls that file as a separate program (its own
//! Python when it carries one), one JSON in, one JSON out, with a time limit. Remove the folder and OpenRappter is
//! exactly as it was. A layer that fails, is slow or answers nonsense is skipped for that moment, never fatal.
//!
//! The moments (this list is the whole contract, versioned by CONTRACT):
//! - `tick`        once a minute.            in `{home, user_home, hour}`   out `{say: [lines]}`
//! - `before_ask`  before words go to a mind. in `{home, words}`            out `{words}`
//! - `after_reply` after a mind answers.      in `{home, words, reply}`     out `{reply}`
//! - `hungry`      the mind is not signed in. in `{home, words}`            out `{text}`
//!
//! Where layers live: `~/.openrappter/layers/<name>/` (your own) and `~/.openrappter/paid-layers/<name>/<version>/`
//! (downloaded from public releases; see premium::refresh_layers).

use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The version of the moments above. A layer names the contract it was built for and is skipped if it differs.
pub const CONTRACT: u32 = 1;
pub const MOMENTS: [&str; 4] = ["tick", "before_ask", "after_reply", "hungry"];

#[derive(Clone, Debug)]
pub struct Layer { pub name: String, pub dir: PathBuf, pub run: PathBuf, pub moments: Vec<String> }

/// Every layer on this computer, in name order. Only ones built for this contract, with a file that exists.
pub fn found(home: &Path) -> Vec<Layer> {
    let kids = |p: PathBuf| std::fs::read_dir(p).map(|d| d.filter_map(Result::ok).map(|e| e.path()).collect::<Vec<_>>()).unwrap_or_default();
    // Your own layers, then each downloaded layer's current version (paid-layers/<name>/current names the version folder).
    let mut dirs = kids(home.join("layers"));
    dirs.extend(kids(home.join("paid-layers")).into_iter().filter_map(|l| std::fs::read_to_string(l.join("current")).ok().map(|v| l.join(v.trim()))));
    let mut out = vec![];
    for d in dirs {
        let Some(v) = std::fs::read_to_string(d.join("layer.json")).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) else { continue };
        if v["contract"].as_u64() != Some(CONTRACT as u64) { continue; }
        let Some(run) = v["run"].as_str().filter(|r| !r.contains("..") && !r.starts_with('/')).map(|r| d.join(r)) else { continue };
        if !run.exists() { continue; }
        let mut moments: Vec<String> = v["moments"].as_array().map(|a| a.iter().filter_map(|m| m.as_str()).filter(|m| MOMENTS.contains(m)).map(str::to_string).collect()).unwrap_or_default();
        // A downloaded layer joins only the moments the person allowed (your own layers are yours: always allowed).
        let name = v["name"].as_str().unwrap_or("layer").to_string();
        if d.starts_with(home.join("paid-layers")) { let ok = allowed(home, &name); moments.retain(|m| ok.contains(m)); }
        out.push(Layer { name, dir: d, run, moments });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// The bundled Python inside one kernel bundle dir, if it is there (Windows bundles carry python\\python.exe).
pub fn bundle_python(bundle: &Path) -> Option<PathBuf> {
    let p = if cfg!(windows) { bundle.join("python").join("python.exe") } else { bundle.join("python").join("bin").join("python3") };
    p.exists().then_some(p)
}

/// The names tried on the computer, in order (OPENRAPPTER_PYTHON first). Windows adds the `py` launcher and `python`.
pub fn candidates() -> Vec<String> {
    let mut c: Vec<String> = std::env::var("OPENRAPPTER_PYTHON").ok().into_iter().collect();
    if cfg!(windows) { c.extend(["py", "python", "python3"].map(String::from)); }
    else { c.extend(["python3", "/usr/bin/python3", "/opt/homebrew/bin/python3", "python"].map(String::from)); }
    c
}

/// The one Python finder: the app's own bundle, else the first candidate that runs as Python 3.8+. Probed once, cached.
pub fn find_python() -> Option<PathBuf> {
    static FOUND: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);   // "none" is asked again: its own may come
    let mut found = FOUND.lock().unwrap_or_else(|e| e.into_inner());
    if found.is_none() { *found = (|| {
        if let Some(p) = crate::mind::app_kernel_dir().and_then(|d| bundle_python(&d.join(format!("bundle-{}", if cfg!(target_arch = "aarch64") { "arm64" } else { "x86_64" })))) { return Some(p); }
        if let Some(p) = crate::own_brainstem::python(&crate::record::default_home()) { return Some(p); }
        candidates().into_iter().filter(|p| !crate::own_brainstem::only_a_window(p)).find(|p| crate::procs::spawn_again(Command::new(p).args(["-B", "-I", "-c"]).arg("import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)")   // -B: Apple's Python would leave a cache in the home
            .stdout(Stdio::null()).stderr(Stdio::null())).and_then(|mut c| c.wait().ok()).map(|s| s.success()).unwrap_or(false)).map(PathBuf::from)
    })(); }
    found.clone()
}

/// The Python a layer runs with: the one finder's answer, else a plain name to try.
pub fn python() -> PathBuf { find_python().unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "python" } else { "python3" })) }

/// Every Python child starts here: UTF-8 mode (`-X utf8`, which `-I` does not ignore, unlike the env) then isolated
/// (`-I`). The env is set too for any grandchild. Without it Windows reads and prints in cp1252 and 'Café' or '✓' fail.
pub fn py_cmd(python: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut c = Command::new(python);
    c.args(["-X", "utf8", "-I", "-B"]).env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8");
    c
}

/// Ask one layer about one moment. None when it is not there for that moment, fails, is late, or answers nonsense.
pub fn ask(layer: &Layer, moment: &str, input: &Value, limit: Duration) -> Option<Value> {
    if !layer.moments.iter().any(|m| m == moment) { return None; }
    let mut child = crate::procs::spawn_again(crate::procs::own_group(py_cmd(python()).arg(&layer.run).arg(moment).current_dir(&layer.dir))
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()))?;
    // Write and read on threads so a layer that never reads, or answers more than a pipe holds, cannot outlast the limit.
    let mut stdin = child.stdin.take()?;
    let body = input.to_string();
    std::thread::spawn(move || { let _ = stdin.write_all(body.as_bytes()); });
    let stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || { let mut out = String::new(); stdout.take(1 << 20).read_to_string(&mut out).ok().map(|_| out) });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(s)) if s.success() => { crate::procs::stop(&mut child); break }
            Ok(Some(_)) | Err(_) => { crate::procs::stop(&mut child); return None }
            Ok(None) if start.elapsed() > limit => { crate::procs::stop(&mut child); return None; }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
        }
    }
    let out = reader.join().ok()??;
    serde_json::from_str::<Value>(out.trim()).ok().filter(Value::is_object)
}

/// Once a minute: every layer's lines, in layer order.
pub fn tick(home: &Path, user_home: &Path, hour: u32) -> Vec<String> {
    let input = json!({"home": home, "user_home": user_home, "hour": hour});
    found(home).iter().filter_map(|l| ask(l, "tick", &input, Duration::from_secs(10)))
        .flat_map(|v| v["say"].as_array().cloned().unwrap_or_default()).filter_map(|s| s.as_str().map(str::to_string)).collect()
}

/// A layer's tick line as a quiet suggestion: it waits in the box, never pops open or speaks, and goes stale in an
/// hour. The same words keep one card, so a line said every minute does not pile up, and "Later" puts it away.
pub fn suggestion(line: &str, created: f64) -> crate::needs::Need {
    let slug: String = line.chars().filter(|c| c.is_ascii_alphanumeric()).take(40).collect::<String>().to_lowercase();
    crate::needs::Need::new(&format!("habit-{slug}"), line, vec![crate::needs::NeedOption::new("OK"), crate::needs::NeedOption::new("Later")])
        .source("habit").created(created)
}

/// Before words go to a mind: each layer may rewrite them, in turn.
pub fn before_ask(home: &Path, words: &str) -> String {
    found(home).iter().fold(words.to_string(), |w, l| ask(l, "before_ask", &json!({"home": home, "words": w}), Duration::from_secs(10))
        .and_then(|v| v["words"].as_str().map(str::to_string)).unwrap_or(w))
}

/// After a mind answers: each layer may rewrite the reply, in turn.
pub fn after_reply(home: &Path, words: &str, reply: &str) -> String {
    found(home).iter().fold(reply.to_string(), |r, l| ask(l, "after_reply", &json!({"home": home, "words": words, "reply": r}), Duration::from_secs(10))
        .and_then(|v| v["reply"].as_str().map(str::to_string)).unwrap_or(r))
}

/// The mind is not signed in: the first layer with an answer gives it.
pub fn hungry(home: &Path, words: &str) -> Option<String> {
    found(home).iter().find_map(|l| ask(l, "hungry", &json!({"home": home, "words": words}), Duration::from_secs(30))
        .and_then(|v| v["text"].as_str().map(str::to_string)))
}


// ── What each downloaded layer is allowed to do ────────────────────────────────────────────────────────────────────
// Like a phone asking before an app reads your photos: a downloaded layer names the moments it wants; it joins only the
// ones you allowed, once. A later version that wants more asks again; until then it keeps what was allowed.

fn allowed_file(home: &Path) -> PathBuf { home.join("layers-allowed.json") }

/// The moments the person allowed for one downloaded layer.
pub fn allowed(home: &Path, name: &str) -> Vec<String> {
    std::fs::read(allowed_file(home)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v[name].as_array().cloned()).unwrap_or_default().iter().filter_map(|m| m.as_str().map(str::to_string)).collect()
}

/// Allow these moments for one downloaded layer (adds to what was allowed).
pub fn allow(home: &Path, name: &str, moments: &[String]) -> std::io::Result<()> {
    let mut v = std::fs::read(allowed_file(home)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
    let mut have = allowed(home, name);
    for m in moments { if MOMENTS.contains(&m.as_str()) && !have.contains(m) { have.push(m.clone()); } }
    v[name] = json!(have);
    let f = allowed_file(home); let tmp = f.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&v).unwrap_or_default())?; std::fs::rename(tmp, f)
}

/// Downloaded layers that want something not yet allowed: (name, the moments still to ask about).
pub fn waiting(home: &Path) -> Vec<(String, Vec<String>)> {
    let kids = std::fs::read_dir(home.join("paid-layers")).map(|d| d.filter_map(Result::ok).map(|e| e.path()).collect::<Vec<_>>()).unwrap_or_default();
    let mut out = vec![];
    for l in kids {
        let Some(d) = std::fs::read_to_string(l.join("current")).ok().map(|v| l.join(v.trim())) else { continue };
        let Some(v) = std::fs::read_to_string(d.join("layer.json")).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) else { continue };
        if v["contract"].as_u64() != Some(CONTRACT as u64) { continue; }
        let name = v["name"].as_str().unwrap_or("layer").to_string();
        let have = allowed(home, &name);
        let want: Vec<String> = v["moments"].as_array().map(|a| a.iter().filter_map(|m| m.as_str()).filter(|m| MOMENTS.contains(m) && !have.iter().any(|h| h == m)).map(str::to_string).collect()).unwrap_or_default();
        if !want.is_empty() { out.push((name, want)); }
    }
    out.sort();
    out
}

/// One moment in plain words: what allowing it lets the layer do.
pub fn plain(moment: &str) -> &'static str {
    match moment {
        "tick" => "speak up on its own now and then",
        "before_ask" => "read and change what you ask before it's sent",
        "after_reply" => "read and change my answers before you see them",
        "hungry" => "answer for me when I'm not signed in",
        _ => "something new",
    }
}

/// The "allow" card: one per layer, naming each thing in plain words. Its id names what it asks, so a later
/// version that wants more asks again.
pub fn allow_card(name: &str, want: &[String]) -> crate::needs::Need {
    let mut n = crate::needs::Need::new(&format!("layer-allow-{name}-{}", want.join("+")), &format!("The {name} add-on would like to"),
        vec![crate::needs::NeedOption::new("Allow").action(&format!("layer-allow:{name}:{}", want.join(","))), crate::needs::NeedOption::new("Not now")]);
    n.ctx = Some(want.iter().map(|m| format!("\u{2022} {}", plain(m))).collect::<Vec<_>>().join("\n") + "\nIt can't do anything else, and you can take it off any time.");
    n
}

#[cfg(test)]
mod pipe_tests {
    use super::*;
    fn layer(code: &str) -> (Layer, PathBuf) {
        let d = std::env::temp_dir().join(format!("orl-pipe-{}-{}", std::process::id(), code.len()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("run.py"), code).unwrap();
        (Layer { name: "t".into(), dir: d.clone(), run: d.join("run.py"), moments: vec!["tick".into()] }, d)
    }
    #[test]
    fn big_answer_is_not_lost() {
        let (l, d) = layer("import json,sys\nsys.stdin.read()\nprint(json.dumps({'say':['x'*200000]}))\n");
        let t = Instant::now();
        // A lost or stuck pipe runs into the limit and comes back empty; a busy machine only makes it slower.
        let limit = Duration::from_secs(60);
        let v = ask(&l, "tick", &json!({}), limit);
        assert!(v.is_some(), "200 KB answer lost");
        assert!(t.elapsed() < limit, "took {:?}", t.elapsed());
        let _ = std::fs::remove_dir_all(d);
    }
    #[test]
    fn big_input_to_deaf_layer_keeps_limit() {
        let (l, d) = layer("import time\ntime.sleep(300)\n#deaf\n");
        let t = Instant::now();
        let limit = Duration::from_secs(1);
        let v = ask(&l, "tick", &json!({"w": "y".repeat(300_000)}), limit);
        assert!(v.is_none());
        // Limit plus room for a loaded machine, far under the 300 s the layer would hold a stuck write.
        assert!(t.elapsed() < limit + Duration::from_secs(60), "took {:?}", t.elapsed());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn one_python_finder_for_layers_and_jobs() {
        let j = crate::jobs::python().map(PathBuf::from);
        match j { Some(p) => assert_eq!(python(), p), None => assert_eq!(python(), PathBuf::from(if cfg!(windows) { "python" } else { "python3" })) }
    }

    #[cfg(windows)]
    #[test]
    fn windows_candidates_include_py_and_python() {
        let c = candidates();
        assert!(c.iter().any(|x| x == "py") && c.iter().any(|x| x == "python"), "{c:?}");
    }

    #[test]
    fn bundle_python_path_per_os() {
        let d = std::env::temp_dir().join(format!("or-pybundle-{}", std::process::id()));
        let want = if cfg!(windows) { d.join("python").join("python.exe") } else { d.join("python").join("bin").join("python3") };
        assert_eq!(bundle_python(&d), None);
        std::fs::create_dir_all(want.parent().unwrap()).unwrap();
        std::fs::write(&want, b"").unwrap();
        assert_eq!(bundle_python(&d), Some(want));
        let _ = std::fs::remove_dir_all(d);
    }
}
