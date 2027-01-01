//! OpenRappter on Windows: an icon by the clock, one small card when something needs you, and a box to type to it
//! when you click the icon. A card never takes the keyboard from what you are doing; clicking the icon does,
//! because then you asked for it.
#![cfg_attr(windows, windows_subsystem = "windows")]

/// `--knock '<one request>'`: knock on a door of the OpenRappter already running here and print its reply.
/// For callers that cannot speak the socket themselves.
fn knock() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(request) = args.iter().position(|a| a == "--knock").and_then(|i| args.get(i + 1)) else { return false };
    use std::io::Write;
    let reply = openrappter::line::call(&openrappter::line::default_socket(), request).unwrap_or_else(|_| r#"{"ok":false,"error":"OpenRappter is not running on this computer"}"#.to_string());
    let _ = writeln!(std::io::stdout(), "{}", reply.trim());
    true
}

/// The one log a person can find: `~/.openrappter/logs/openrappter.log`, one plain line per event.
fn log_line(what: &str) {
    let dir = openrappter::needs::home().join(".openrappter").join("logs");
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    openrappter::logcap::append_line(&dir.join("openrappter.log"), &format!("{secs} {what}"), openrappter::logcap::LIMIT);
}

/// `--logs`: print where the log is (first line), then its last 20 lines.
fn logs() -> bool {
    if !std::env::args().any(|a| a == "--logs") { return false; }
    let path = openrappter::needs::home().join(".openrappter").join("logs").join("openrappter.log");
    println!("{}", path.display());
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    for l in &lines[lines.len().saturating_sub(20)..] { println!("{l}"); }
    true
}

/// `--update`: look for a newer ready-made download (uses the GitHub `gh` tool).
/// `--update --check` only says "up to date <tag>" or "newer <tag>". Without `--check`, on Mac and Linux it
/// downloads the newer one and puts it in place of this program. Your saved things are never touched.
/// The newest release tag. Public: read from the web address GitHub redirects /releases/latest to.
/// Private builds (synapse) keep the signed-in gh tool, because their downloads need a sign-in.
fn latest_tag(repo: &str) -> Option<String> {
    if cfg!(feature = "synapse") {
        return std::process::Command::new("gh").args(["release", "view", "-R", repo, "--json", "tagName", "-q", ".tagName"]).output()
            .ok().filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).filter(|t| !t.is_empty());
    }
    let out = std::process::Command::new("curl").args(["-sI", "-o", "/dev/null", "-w", "%{redirect_url}"]).arg(format!("https://github.com/{repo}/releases/latest")).output().ok()?;
    openrappter::version::tag_from_redirect(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(target_os = "macos")]
fn fetch(repo: &str, tag: &str, asset: &str, dir: &std::path::Path) -> bool {
    if cfg!(feature = "synapse") {
        return std::process::Command::new("gh").args(["release", "download", tag, "-R", repo, "-p", asset, "-D"]).arg(dir).status().map(|s| s.success()).unwrap_or(false);
    }
    std::process::Command::new("curl").args(["-sfL", "-o"]).arg(dir.join(asset)).arg(format!("https://github.com/{repo}/releases/download/{tag}/{asset}"))
        .status().map(|s| s.success()).unwrap_or(false)
}

/// Replace OpenRappter.app with the one in release `tag`'s .dmg, only if Gatekeeper accepts it as notarized.
#[cfg(target_os = "macos")]
fn update_app(repo: &str, tag: &str, app: &std::path::Path) -> Result<(), String> {
    use std::process::Command;
    let run = |c: &mut Command| c.status().map(|s| s.success()).unwrap_or(false);
    let v = tag.trim_start_matches('v');
    let dir = std::env::temp_dir().join(format!("openrappter-update-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    let dmg = format!("OpenRappter-{v}.dmg");
    let out = (|| {
        if !fetch(repo, tag, &dmg, &dir) { return Err("couldn't download it".to_string()); }
        let ok = Command::new("spctl").args(["-a", "-t", "open", "--context", "context:primary-signature", "-vv"]).arg(dir.join(&dmg)).output()
            .map(|o| String::from_utf8_lossy(&o.stderr).contains("source=Notarized Developer ID")).unwrap_or(false);
        if !ok { return Err("the download isn't notarized by Apple".into()); }
        let mnt = dir.join("mnt");
        if !run(Command::new("hdiutil").args(["attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint"]).arg(&mnt).arg(dir.join(&dmg))) { return Err("couldn't open the download".into()); }
        let staged = app.with_extension("new.app");
        openrappter::swap::clear(&staged);
        let copied = run(Command::new("ditto").arg(mnt.join("OpenRappter.app")).arg(&staged));
        let _ = run(Command::new("hdiutil").args(["detach", "-quiet"]).arg(&mnt));
        if !copied { openrappter::swap::clear(&staged); return Err("couldn't copy the new app".into()); }
        let done = openrappter::swap::try_new(&openrappter::record::default_home(), &staged, app, tag);
        openrappter::swap::clear(&staged);
        done
    })();
    let _ = std::fs::remove_dir_all(&dir);
    out
}

/// `--shadow-check <n> [home]`: the match score on the last n real asks: each past model answer against what the
/// offline path would have said without it (never copying that answer). Writes shadow lines to that home's Record.
fn shadow_check() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(i) = args.iter().position(|a| a == "--shadow-check") else { return false };
    let n: usize = args.get(i + 1).and_then(|x| x.parse().ok()).unwrap_or(50);
    let home = args.get(i + 2).map(std::path::PathBuf::from).unwrap_or_else(openrappter::record::default_home);
    let _ = openrappter::still::engine(&home, "");   // makes sure the engine and free apps are written out
    let turns = openrappter::past::read(&home.join("chats"), 60);
    for t in turns.iter().rev().take(n) { openrappter::shadow::record(&home, &t.asked, &t.said); }
    let (m, of) = openrappter::shadow::score(&home, "2000-01-01");
    println!("offline matched the model on {m} of {of} asks");
    true
}

/// `--teach-round <mind url> [home] [cap] [more agent folders...]`: one teaching round with a model; prints one line.
fn teach_round() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(i) = args.iter().position(|a| a == "--teach-round") else { return false };
    let mind = args.get(i + 1).cloned().unwrap_or_else(openrappter::brainstem::url);
    let home = args.get(i + 2).map(std::path::PathBuf::from).unwrap_or_else(openrappter::record::default_home);
    let cap = args.get(i + 3).and_then(|x| x.parse().ok()).unwrap_or(5);
    let extra: Vec<std::path::PathBuf> = args.iter().skip(i + 4).map(std::path::PathBuf::from).collect();
    let r = openrappter::shadow::teach_round(&home, &mind, cap, &extra);
    println!("sealed {} -> {} of {} (the score that counts); shown {} -> {} of {}; new {}, merged {}, undone {}, refused {}",
        r.sealed_before, r.sealed_after, r.sealed_of, r.shown_before, r.shown_after, r.shown_of, r.kept, r.merged, r.undone, r.refused);
    true
}

/// `--distro-out <rappid> <name> <out folder> [home]`: write a key as a RAR stack folder (details stripped).
/// `--summon-distro <stack name or base address> [home]`: fetch, check fingerprints, replay, keep what passes.
fn distro_cmd() -> bool {
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--distro-out") {
        let (Some(r), Some(n), Some(out)) = (args.get(i + 1), args.get(i + 2), args.get(i + 3)) else { eprintln!("--distro-out <rappid> <name> <out folder> [home]"); return true };
        let home = args.get(i + 4).map(std::path::PathBuf::from).unwrap_or_else(openrappter::record::default_home);
        match openrappter::distro::export(&home, r, n, &n.replace('-', " "), "Saved chats that work with no model.", std::path::Path::new(out)) {
            Ok(d) => println!("{}", d.display()), Err(e) => println!("Not shared: {e}") }
        return true;
    }
    if args.iter().any(|a| a == "--privacy-score") {
        let file = args.iter().position(|a| a == "--privacy-score").and_then(|i| args.get(i + 1)).filter(|a| !a.starts_with("--"));
        let rules = file.and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_else(|| serde_json::from_str(openrappter::distro::PRIVACY_RULES).unwrap_or_default());
        let ((s, sn), (z, zn)) = openrappter::distro::privacy_score_with(&rules);
        let cases: serde_json::Value = serde_json::from_str(openrappter::distro::PRIVACY_CASES).unwrap_or_default();
        let missed: Vec<String> = cases["shown"].as_array().into_iter().flatten().filter_map(|c| {
            let out = openrappter::distro::plain_ask_with(c["text"].as_str()?, &rules);
            let ok = c["must_remove"].as_array()?.iter().all(|r| !out.contains(r.as_str().unwrap_or("\u{0}")))
                && c["must_keep"].as_array()?.iter().all(|k| out.contains(k.as_str().unwrap_or("")));
            (!ok).then(|| format!("{} -> {}", c["text"].as_str().unwrap_or(""), out))
        }).collect();
        println!("{}", serde_json::json!({"shown": s, "shown_of": sn, "sealed": z, "sealed_of": zn, "shown_missed": missed}));
        return true;
    }
    if let Some(i) = args.iter().position(|a| a == "--distro-key") {
        let (Some(n), chats) = (args.get(i + 1), args.iter().skip(i + 2).map(String::as_str).collect::<Vec<_>>()) else { eprintln!("--distro-key <name> <saved chat>..."); return true };
        match openrappter::distro::new_key(&openrappter::record::default_home(), "kody-w", n, &chats) { Ok(r) => println!("{r}"), Err(e) => println!("No key: {e}") }
        return true;
    }
    let Some(i) = args.iter().position(|a| a == "--summon-distro") else { return false };
    let Some(what) = args.get(i + 1) else { eprintln!("--summon-distro <name or address> [home]"); return true };
    let home = args.get(i + 2).map(std::path::PathBuf::from).unwrap_or_else(openrappter::record::default_home);
    let reg = std::env::var("OPENRAPPTER_RAR").unwrap_or_else(|_| "https://kody-w.github.io/RAR".into());
    let Some(base) = openrappter::distro::resolve(what, &reg) else { println!("Not summoned: I don't know that chant"); return true };
    match openrappter::distro::summon(&home, &base) {
        Ok(s) => println!("kept {} of {} saved chats as {}{}", s.kept, s.kept + s.refused.len(), s.rappid,
            if s.refused.is_empty() { String::new() } else { format!(" (refused: {})", s.refused.join(", ")) }),
        Err(e) => println!("Not summoned: {e}") }
    true
}

/// The app this program is in.
#[cfg(target_os = "macos")]
fn this_app() -> Option<std::path::PathBuf> {
    std::env::var("OPENRAPPTER_UPDATE_APP").ok().map(std::path::PathBuf::from).or_else(|| openrappter::swap::app_of(&std::env::current_exe().ok()?))
}
#[cfg(target_os = "macos")]
fn open_app(app: &std::path::Path) {
    if !openrappter::no_ui::allowed() { return; }
    // Right after the old one ended macOS can still refuse to start it (error -600): tried again, or a good update would be taken back.
    for _ in 0..8 {
        if std::process::Command::new("/usr/bin/open").arg(app).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success()) { return; }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
}
/// End the app that is open from this very folder (its face, not the program doing the update).
#[cfg(target_os = "macos")]
fn quit_app(app: &std::path::Path) {
    if !openrappter::no_ui::allowed() { return; }
    let program = openrappter::swap::program(app).display().to_string();
    let Ok(o) = std::process::Command::new("/bin/ps").args(["-axo", "pid=,command="]).output() else { return };
    for l in String::from_utf8_lossy(&o.stdout).lines() {
        let Some((pid, command)) = l.trim().split_once(' ') else { continue };
        // Its face, and the parts of it that serve without one: they are the old program too.
        let mine = command.trim().strip_prefix(program.as_str()).is_some_and(|rest| rest.is_empty() || ["serve", "mind-serve"].iter().any(|w| rest.trim_start().strip_prefix("--").is_some_and(|r| r.split(' ').next() == Some(*w))));
        if mine && pid != std::process::id().to_string() { let _ = std::process::Command::new("/bin/kill").arg(pid).status(); }
    }
    std::thread::sleep(std::time::Duration::from_millis(800));
}

/// The new app has to show that it works (its own mind answers); else the old one comes back.
#[cfg(target_os = "macos")]
fn try_it(app: &std::path::Path, name: &str) -> bool {
    println!("{name} is in place. Trying it.");
    quit_app(app);
    let stays = openrappter::swap::watch(&openrappter::record::default_home(), app, std::time::Duration::from_secs(120), open_app, quit_app);
    let said = if stays { format!("{name} works. The one from before is kept: openrappter --update --back") } else { format!("{name} did not work here, so the app you had is back.") };
    log_line(&said); println!("{said}");
    stays
}

fn update() -> bool {
    let args: Vec<String> = std::env::args().collect();
    if !args.iter().any(|a| a == "--update") { return false; }
    const REPO: &str = "kody-w/openrappter";
    #[cfg(target_os = "macos")]
    if args.iter().any(|a| a == "--back") {
        let Some(app) = this_app() else { eprintln!("This is not running from an app, so there is nothing to go back to."); std::process::exit(1) };
        quit_app(&app);
        match openrappter::swap::back(&openrappter::record::default_home(), &app, "the person asked") {
            Ok(()) => { log_line("went back to the app from before the update"); println!("The app from before the update is back."); open_app(&app); }
            Err(e) => { eprintln!("Nothing was changed: {e}."); std::process::exit(1); }
        }
        return true;
    }
    // An app the person already has on this computer, put in place of this one: `--update --from <OpenRappter.app>`.
    #[cfg(target_os = "macos")]
    if let Some(from) = args.iter().position(|a| a == "--from").and_then(|i| args.get(i + 1)) {
        let Some(app) = this_app() else { eprintln!("This is not running from an app, so there is nothing to replace."); std::process::exit(1) };
        let staged = app.with_extension("new.app");
        openrappter::swap::clear(&staged);
        if !std::path::Path::new(from).join("Contents/MacOS").is_dir() { eprintln!("Nothing was changed: hand me the whole app, a folder that ends in .app."); std::process::exit(1); }
        let copied = std::process::Command::new("/usr/bin/ditto").arg(from).arg(&staged).status().is_ok_and(|s| s.success())
            && std::process::Command::new("/usr/bin/codesign").args("--verify --deep --strict".split(' ')).arg(&staged).status().is_ok_and(|s| s.success());
        let done = if copied { openrappter::swap::try_new(&openrappter::record::default_home(), &staged, &app, "The app you gave me") } else { Err("that is not a whole app".into()) };
        openrappter::swap::clear(&staged);
        if let Err(e) = done { eprintln!("Nothing was changed: {e}."); std::process::exit(1); }
        if !try_it(&app, "The app you gave me") { std::process::exit(1); }
        return true;
    }
    // Proofs: OPENRAPPTER_UPDATE_FROM=<version> acts as that older version; OPENRAPPTER_UPDATE_APP=<path> updates that app.
    let mine = std::env::var("OPENRAPPTER_UPDATE_FROM").map(|v| format!("v{}", v.trim_start_matches('v'))).unwrap_or_else(|_| format!("v{}", env!("CARGO_PKG_VERSION")));
    // Public: plain web downloads (no sign-in, no extra tools; curl ships with macOS and Windows 10+).
    let latest = latest_tag(REPO);
    let Some(latest) = latest else { eprintln!("Could not reach the downloads. Check the internet connection and try again."); std::process::exit(1) };
    if !openrappter::version::is_newer(&latest, &mine) { println!("up to date {mine} (newest published: {latest})"); return true; }
    println!("newer {latest} (this is {mine})");
    if args.iter().any(|a| a == "--check") { return true; }
    #[cfg(target_os = "macos")]
    {
        let Ok(me) = std::env::current_exe() else { std::process::exit(1) };
        // Inside OpenRappter.app: replace the whole notarized app from the release's .dmg (swapping only the program
        // would break its signature, and with it the microphone permission). The old app is kept beside it until the
        // new one is in place; your saved things and set-ups (~/.openrappter) are never touched.
        let app = std::env::var("OPENRAPPTER_UPDATE_APP").ok().map(std::path::PathBuf::from)
            .or_else(|| openrappter::swap::app_of(&me));
        if let Some(app) = app {
            match update_app(REPO, &latest, &app) {
                Ok(()) => { try_it(&app, &latest); }
                Err(e) => { eprintln!("The update did not finish; nothing was changed. ({e})"); std::process::exit(1); }
            }
            return true;
        }
        let dir = std::env::temp_dir().join(format!("openrappter-update-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let ok = fetch(REPO, &latest, "openrappter-mac-universal.tar.gz", &dir)
            && std::process::Command::new("tar").arg("xzf").arg(dir.join("openrappter-mac-universal.tar.gz")).arg("-C").arg(&dir).status().map(|s| s.success()).unwrap_or(false)
            && std::fs::rename(dir.join("openrappter"), &me).is_ok();
        let _ = std::fs::remove_dir_all(&dir);
        if ok { log_line(&format!("updated to {latest}")); println!("Updated to {latest}."); } else { eprintln!("The update did not finish; nothing was changed."); std::process::exit(1); }
    }
    #[cfg(windows)]
    println!("Download openrappter-windows-x64.zip from release {latest} and replace openrappter.exe.");
    #[cfg(not(any(windows, target_os = "macos")))]
    println!("Rebuild openrappter from release {latest} for this platform. Nothing was changed.");
    true
}

/// `--at-sign-in on|off`: start OpenRappter (with no face, `--serve`) every time you sign in, or stop doing that.
/// Mac: a LaunchAgent file in ~/Library/LaunchAgents. Windows: the usual sign-in list for your account.
/// `--dry` writes or removes the file but does not tell the system (for checks).
fn at_sign_in() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(want) = args.iter().position(|a| a == "--at-sign-in").map(|i| args.get(i + 1).map(String::as_str) == Some("on")) else { return false };
    let dry = args.iter().any(|a| a == "--dry");
    let Ok(me) = std::env::current_exe() else { std::process::exit(1) };
    #[cfg(windows)]
    {
        let run = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let mut c = std::process::Command::new("reg");
        if want { c.args(["add", run, "/v", "OpenRappter", "/t", "REG_SZ", "/d", &format!("\"{}\"", me.display()), "/f"]); } else { c.args(["delete", run, "/v", "OpenRappter", "/f"]); }
        if !dry { let _ = c.output(); }
    }
    #[cfg(not(windows))]
    {
        let label = "com.airaptr.openrappter";
        let dir = openrappter::needs::home().join("Library").join("LaunchAgents");
        let plist = dir.join(format!("{label}.plist"));
        let domain = format!("gui/{}", unsafe { getuid() });
        if want {
            let _ = std::fs::create_dir_all(&dir);
            let log = openrappter::needs::home().join(".openrappter").join("logs").join("openrappter.out");
            let body = format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>{label}</string>
<key>ProgramArguments</key><array><string>{}</string><string>--serve</string></array>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>{}</string><key>StandardErrorPath</key><string>{}</string>
</dict></plist>
"#, me.display(), log.display(), log.display());
            if std::fs::write(&plist, body).is_err() { eprintln!("Could not write {}", plist.display()); std::process::exit(1); }
            if !dry { let _ = std::process::Command::new("launchctl").args(["bootstrap", &domain]).arg(&plist).output(); }
        } else {
            if !dry { let _ = std::process::Command::new("launchctl").args(["bootout", &format!("{domain}/{label}")]).output(); }
            let _ = std::fs::remove_file(&plist);
        }
    }
    log_line(if want { "set to start at sign-in" } else { "no longer starts at sign-in" });
    println!("{}", if want { "OpenRappter will start when you sign in." } else { "OpenRappter will not start when you sign in." });
    true
}
#[cfg(not(windows))]
extern "C" { fn getuid() -> u32; }

/// `--uninstall`: take OpenRappter off this computer and keep everything it saved (`~/.openrappter`: talks, cards,
/// doors, its Brainstem). Removes the start-at-sign-in entry on Windows and, where the system allows, this program.
fn uninstall() -> bool {
    if !std::env::args().any(|a| a == "--uninstall") { return false; }
    let dry = std::env::args().any(|a| a == "--dry");   // tests: no launchctl, no registry, and the program stays
    #[cfg(windows)]
    if !dry { let _ = std::process::Command::new("reg").args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "OpenRappter", "/f"]).output(); }
    #[cfg(not(windows))]
    {
        // Both start-at-sign-in entries: the app's own and its Brainstem's. Stop each, then remove its file.
        let dir = openrappter::needs::home().join("Library").join("LaunchAgents");
        let domain = format!("gui/{}", unsafe { getuid() });
        for label in ["com.airaptr.openrappter", openrappter::mind::SERVICE_LABEL] {
            if !dry { let _ = std::process::Command::new("launchctl").args(["bootout", &format!("{domain}/{label}")]).output(); }
            let _ = std::fs::remove_file(dir.join(format!("{label}.plist")));
        }
    }
    let me = std::env::current_exe().ok();
    #[cfg(not(windows))]
    let gone = !dry && me.as_ref().map(|p| std::fs::remove_file(p).is_ok()).unwrap_or(false);
    #[cfg(windows)]
    let gone = false;   // Windows cannot delete a running program; the line below says which file to delete.
    if !dry && openrappter::cli_link::remove(&openrappter::needs::home()) { println!("Took away the openrappter command."); }
    let kept = openrappter::needs::home().join(".openrappter");
    if gone { println!("OpenRappter is removed."); } else if let Some(p) = me { println!("Delete this file to finish: {}", p.display()); }
    println!("Kept everything it saved: {}", kept.display());
    true
}

/// `--unlock-check`: legacy status flag. No account or network check.
#[cfg(target_os = "macos")]
fn stack_command() -> bool {
    if !std::env::args().any(|a| a == "--unlock-check" || a == "--stack" || a == "--stack-off") { return false; }
    use openrappter::premium as p;
    let home = p::PaidHome::of_this_device();
    let args: Vec<String> = std::env::args().collect();
    let dir = p::stacks_dir(&home);
    if let Some(n) = args.iter().position(|a| a == "--stack").and_then(|i| args.get(i + 1)) {
        match p::choose_stack(&p::Curl, &dir, n) { Ok(d) => println!("Set up for {d}."), Err(e) => { println!("{e}"); return true; } }
    }
    if let Some(n) = args.iter().position(|a| a == "--stack-off").and_then(|i| args.get(i + 1)) {
        println!("{}", if p::drop_stack(&dir, n) { format!("No longer set up for {n}.") } else { format!("Wasn't set up for {n}.") });
    }
    if args.iter().any(|a| a == "--stack" || a == "--stack-off") {
        for (name, result) in p::refresh_layers(&p::Curl, &home, openrappter::jobs::now()) {
            if let Err(e) = result { eprintln!("{name}: {e}"); }
        }
    } else {
        println!("OpenRappter is free. No payment or activation is required.");
    }
    let on: Vec<String> = openrappter::layers::found(&openrappter::needs::home().join(".openrappter")).iter().map(|l| l.name.clone()).collect();
    println!("layers on: {}", if on.is_empty() { "none".to_string() } else { on.join(", ") });
    true
}
#[cfg(not(target_os = "macos"))]
fn stack_command() -> bool { false }

/// `--say '<words>'`: one real talk to this computer's Brainstem from the command line, saved with the other talks.
/// Tries `OPENRAPPTER_MIND`, then the person's Brainstem (brainstem.rs). Exit 1 if no Brainstem answers.
fn minds_are_ours() -> bool { std::env::var("OPENRAPPTER_MIND").map_or(true, |s| s.is_empty()) }
fn say() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(words) = args.iter().position(|a| a == "--say").and_then(|i| args.get(i + 1)) else { return false };
    use openrappter::driver::{save_turn_from, sent_by_check, Brainstems, MindLink};
    let mut minds = Brainstems::new(std::env::var("OPENRAPPTER_MIND").ok().into_iter().filter(|s| !s.is_empty()).chain([openrappter::mind::own_mind_url()]).collect());
    // The mind the person chose (another Brainstem, or a helper like Copilot CLI) answers here too.
    if std::env::var("OPENRAPPTER_MIND").map(|s| s.is_empty()).unwrap_or(true) { minds.choice = Some(openrappter::needs::home().join(".openrappter")); }
    let home = openrappter::needs::home().join(".openrappter");
    // The app is not open: this command opens the same mind for its one answer.
    let expected = openrappter::mind::own_mind_url() != openrappter::mind::NO_MIND || std::env::var_os("OPENRAPPTER_OWN_MIND").is_some();
    if expected { minds.start = Some(Box::new(openrappter::one_mind::wake)); }
    // A computer with nothing to think with: this command fetches it first, as the app does.
    let fetch = || if expected && minds_are_ours() && openrappter::own_brainstem::needed(&openrappter::record::default_home()) { if let Err(e) = openrappter::own_brainstem::get_now(&openrappter::record::default_home()) { eprintln!("I can't think yet: {e}"); } };
    // A tool's own answer (the notebook, the front desk) never carries the sign-in offer; it waits for an ordinary turn.
    let mut tool = false;
    let mut down = false;
    let reply = if openrappter::login::is_sign_in_ask(words) {
        let t = openrappter::login::how_to_sign_in(openrappter::login::signed_in_stem(&home));
        Ok(openrappter::creature::MindReply { text: t.clone(), senses: Default::default(), session_id: None, raw: t, agent_logs: String::new() })
    } else { match openrappter::companion::before_ask(&home, words) {
        openrappter::companion::Turn::Local(said) => {
            tool = true;
            // A step that comes with a page (onboard.rs): the page is kept as a file and its path said.
            let (mut text, page) = openrappter::onboard::split(&said);
            if let Some(p) = page { let f = openrappter::onboard::dir(&home).join("pages").join("last.html"); if std::fs::create_dir_all(f.parent().unwrap()).and_then(|_| openrappter::kept::write_private(&f, p.as_bytes())).is_ok() { text = format!("{text}\nPage: {}", f.display()); } }
            Ok(openrappter::creature::MindReply { text: text.clone(), senses: Default::default(), session_id: None, raw: text, agent_logs: String::new() })
        }
        // No Brainstem anywhere: answer with no model, as the app does (the time, the date, past answers), and a
        // miss names the first step a new person takes: Sign in.
        // Plain work, "what's ready for me?" and "approve it" need no mind: the front desk does them here.
        openrappter::companion::Turn::Mind(m) => match openrappter::front_desk::say(words) {
            Some(text) => { tool = true; Ok(openrappter::creature::MindReply { text: text.clone(), senses: Default::default(), session_id: None, raw: text, agent_logs: String::new() }) }
            None => match { fetch(); minds.find() } {
                // Its Brainstem was expected and isn't answering: the one plain line first, then what it can say without it.
                Err(openrappter::creature::CreatureFailure::Unavailable) => { down = expected; Ok(openrappter::driver::offline_reply(words, false)) }
                found => found.and_then(|_| minds.chat(&m, None, &[])),
            },
        },
    } };
    match reply {
        Ok(r) => {
            // After an uninstall the folder is gone: write nothing back (no log, no chat), so nothing is left behind.
            if !home.exists() { println!("{}", r.text); return true; }
            log_line("talked to its Brainstem");
            // A new install with no Copilot sign-in offers it once, beside its first answer, as the regular Brainstem does.
            // Never beside a tool's own answer ("That line is plain."): the offer waits for the next ordinary turn.
            // From a terminal, the sign-in step is a command, never a menu: one line, with the exact command.
            let signed_out = r.text.trim() == openrappter::still::SIGN_IN_GUI;
            let said = if signed_out { openrappter::login::signed_out_for(words, openrappter::login::signed_in_stem(&home)) } else { r.text.clone() };
            let said = if down { format!("{}. {said}", openrappter::brainstem::DOWN_LINE) } else { said };
            let offer = if tool || signed_out || openrappter::login::is_sign_in_ask(words) || openrappter::builtins::is_direct(words) { None } else { openrappter::builtins::first_offer(&home, &said) };
            let mut text = match offer { Some(o) => format!("{said} {o}"), None => said };
            // No model answering: every reply says so in one plain line (rule 3741). With a model, none do, and the gateway says itself when it has none.
            if !signed_out && !openrappter::login::is_sign_in_ask(words) && openrappter::gateway::health(&home).is_none() && !openrappter::builtins::model_connected(&home) { text = openrappter::builtins::with_marker(&text); }
            save_turn_from(&openrappter::needs::home().join(".openrappter").join("chats"), r.session_id.as_deref(), words, &text, sent_by_check(), &r.agent_logs); println!("{text}");
        }
        Err(e) => { log_line(&format!("no Brainstem answered ({e:?})")); eprintln!("{}", openrappter::jobs::say_failure(&e)); std::process::exit(1); }
    }
    true
}

#[cfg(not(windows))]
fn main() {
    quiet_when_cut_short();
    openrappter::own_brainstem::path_first(&openrappter::record::default_home());
    if let Some(code) = openrappter::here_mind::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    // Asked by a copy that runs already (mac_opening.rs): macOS tells a program about the screen only when it starts.
    #[cfg(target_os = "macos")]
    if std::env::args().nth(1).as_deref() == Some("--may-see") { println!("{}", if mac::opening::may_see() { "yes" } else { "no" }); return; }
    if let Some(code) = openrappter::given::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::page_in::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::did::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::filing::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::read_before::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::given::find_cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::show_where::command(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::let_read::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::press::command(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::dates::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::forms::paper_cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::forms::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::look_up::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if std::env::args().any(|a| a == "--version") { println!("{}", openrappter::version::header()); return; }
    // The layer words (stack.rs): mcp, connect, disconnect, migrate, carry, keep, handoff, stack, about.
    if let Some(code) = openrappter::stack::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    // Holds and fingerprint checks answer first and fast: other programs call them in their own hot paths.
    if let Some(code) = openrappter::hold::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::verify::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    // Read-only measure for tidy: answered before anything else, so it never makes or touches ~/.openrappter.
    if let Some(code) = openrappter::space::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::space::leftovers_cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::report::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::report::map_cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::feedback::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::inbox::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::one_mind::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::play::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::herd::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if stack_command() { return; }
    // First start: the standard controllers home and its registry, made once, never overwritten.
    let _ = openrappter::mind::controllers_home(&openrappter::needs::home().join(".openrappter"));
    if std::env::args().any(|a| a == "--pair-link") { println!("{}", openrappter::summon::pair_link(openrappter::summon::port(), &openrappter::summon::key(&openrappter::record::default_home()))); return; }
    if std::env::args().any(|a| a == "--summon-serve") { let _ = openrappter::summon::serve(openrappter::record::default_home(), openrappter::summon::port()); return; }
    if let Some(code) = openrappter::login::cli(&openrappter::needs::home().join(".openrappter"), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some((code, words)) = openrappter::unknown::check(&std::env::args().collect::<Vec<_>>()) { if code == 0 { println!("{words}"); } else { eprintln!("{words}"); } std::process::exit(code); }
    // The creature's own agent files call this same program: tell them where it is.
    if let Ok(me) = std::env::current_exe() {
        // An update cut short: put the set-aside app back, or clear a leftover copy.
        if let Some(app) = openrappter::swap::app_of(&me) { if openrappter::swap::recover(&app) { log_line("put the app back after an update was cut short"); }
            // Only the app itself counts as a start, not a word typed in a terminal.
            #[cfg(target_os = "macos")]
            if std::env::args().len() == 1 && openrappter::swap::starting(&openrappter::record::default_home(), &app) { log_line("the new app did not work; the one from before is back"); open_app(&app); std::process::exit(0); }
        }
        std::env::set_var("OPENRAPPTER_BIN", me);
    }
    if let Some(code) = openrappter::grow::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::hive::cli(&openrappter::needs::home().join(".openrappter"), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::tidy::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::accounts::cli(&openrappter::needs::home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::ui_page::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::onboard::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::quotes::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::doing::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::voice::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::watch::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::shelf::cli(&openrappter::record::default_home(), &openrappter::needs::home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::find::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::jobs_cli::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::front_desk::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::front_desk::greet(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if knock() || say() || uninstall() || logs() || shadow_check() || teach_round() || distro_cmd() || update() || at_sign_in() { return; }
    if let Some(words) = openrappter::unknown::stray(&std::env::args().collect::<Vec<_>>()) { eprintln!("{words}"); std::process::exit(2); }
    if std::env::args().any(|a| a == "--serve") { serve(); }
    else if cfg!(target_os = "macos") {
        #[cfg(target_os = "macos")]
        mac::run();
    }
    else { println!("{}", openrappter::unknown::plain_start(std::env::consts::OS)); }
}

/// The front door with no face, for a desktop that has none yet: the doors answer on the socket file, a knock from a
/// new caller becomes a card in the needs box, and the creature talks to its mind and saves each talk. Nothing is
/// shown; whatever shows cards on this device (a phone page, a later face) reads the same box.
/// `--box <folder>` points at another needs box, exactly as on Windows.
#[cfg(not(windows))]
fn serve() {
    use openrappter::doors::{Approval, DoorAllowList, DoorServer, Record};
    use openrappter::driver::{Brainstems, Driver};
    use openrappter::line::DoorLine;
    use openrappter::needs::home;
    use std::{path::PathBuf, sync::Arc, time::Duration};
    let args: Vec<String> = std::env::args().collect();
    let given = args.iter().position(|a| a == "--box").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let root = given.as_ref().and_then(|b| b.parent().map(|p| p.to_path_buf())).unwrap_or_else(|| home().join(".openrappter"));
    let needs = given.unwrap_or_else(|| root.join("needs"));
    let _ = std::fs::create_dir_all(&needs);
    let record = if root == home().join(".openrappter") { Record::of_this_device() } else { Record::in_dir(&root) };
    let server = DoorServer::new(DoorAllowList::new(root.join("doors-allow.json")), record.clone());
    let ask = Approval::new(needs.clone(), Duration::from_secs(120), record);
    server.set_approve(move |c, door| ask.ask(c, door));
    openrappter::device::install(&server);
    let _line = DoorLine::start(server, &root.join("doors.sock"));
    let mut minds = Brainstems::new(std::env::var("OPENRAPPTER_MIND").ok().into_iter().filter(|s| !s.is_empty()).chain([openrappter::mind::own_mind_url()]).collect());
    if std::env::var("OPENRAPPTER_MIND").map(|s| s.is_empty()).unwrap_or(true) { minds.start = Some(Box::new(openrappter::one_mind::wake)); std::thread::spawn(openrappter::one_mind::wake); }
    // Ensure, then heal: the stack under OpenRappter is checked now and kept in step while it runs.
    openrappter::stack::keep_in_step(root.clone(), Duration::from_secs(30));
    let _creature = Driver::start(Arc::new(minds), needs, root.join("chats"), Arc::new(|| {}));
    openrappter::cpu_guard::watch(|| { log_line("over 20% of the processor for a minute: switched myself off"); openrappter::cpu_guard::disable(&home()); std::process::exit(0); });
    println!("OpenRappter is answering at {}", root.join("doors.sock").display());
    log_line(&format!("started, answering at {}", root.join("doors.sock").display()));
    loop { std::thread::sleep(Duration::from_secs(3600)); }
}

#[cfg(target_os = "macos")]
#[path = "../mac_face.rs"]
mod mac;

#[cfg(windows)]
fn main() {
    openrappter::own_brainstem::path_first(&openrappter::record::default_home());
    if let Some(code) = openrappter::here_mind::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::given::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::page_in::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::did::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::filing::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::read_before::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::given::find_cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::show_where::command(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::let_read::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::press::command(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::dates::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::forms::paper_cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::forms::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::look_up::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if std::env::args().any(|a| a == "--version") { println!("{}", openrappter::version::header()); return; }
    // The layer words (stack.rs): mcp, connect, disconnect, migrate, carry, keep, handoff, stack, about.
    if let Some(code) = openrappter::stack::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    // Holds and fingerprint checks answer first and fast: other programs call them in their own hot paths.
    if let Some(code) = openrappter::hold::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::verify::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    // Read-only measure for tidy: answered before anything else, so it never makes or touches ~/.openrappter.
    if let Some(code) = openrappter::space::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::space::leftovers_cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::report::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::report::map_cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::feedback::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::inbox::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::one_mind::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::play::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::herd::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if stack_command() { return; }
    // First start: the standard controllers home and its registry, made once, never overwritten.
    let _ = openrappter::mind::controllers_home(&openrappter::needs::home().join(".openrappter"));
    if let Some(code) = openrappter::login::cli(&openrappter::needs::home().join(".openrappter"), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some((code, words)) = openrappter::unknown::check(&std::env::args().collect::<Vec<_>>()) { if code == 0 { println!("{words}"); } else { eprintln!("{words}"); } std::process::exit(code); }
    // The creature's own agent files call this same program: tell them where it is.
    if let Ok(me) = std::env::current_exe() { std::env::set_var("OPENRAPPTER_BIN", me); }
    if let Some(code) = openrappter::tidy::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::accounts::cli(&openrappter::needs::home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::ui_page::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::onboard::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::quotes::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::doing::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::voice::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::watch::cli(&openrappter::record::default_home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::shelf::cli(&openrappter::record::default_home(), &openrappter::needs::home(), &std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::find::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::jobs_cli::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::front_desk::cli(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if let Some(code) = openrappter::front_desk::greet(&std::env::args().collect::<Vec<_>>()) { std::process::exit(code); }
    if knock() || say() || uninstall() || logs() || shadow_check() || teach_round() || distro_cmd() || update() || at_sign_in() { return; }
    if let Some(words) = openrappter::unknown::stray(&std::env::args().collect::<Vec<_>>()) { eprintln!("{words}"); std::process::exit(2); }
    win::run();
}

#[cfg(windows)]
#[allow(non_snake_case, clippy::upper_case_acronyms)]
mod win {
    use openrappter::doors::{Approval, DoorAllowList, DoorServer, Record};
    use openrappter::line::DoorLine;
    use openrappter::creature::{CreatureEvent, Posture, TalkMode};
    use openrappter::driver::{Brainstems, Driver};
    use openrappter::needs::home;
    use openrappter::words::{for_this_device, plain};
    use std::sync::Arc;
    use std::cell::RefCell;
    use std::path::PathBuf;
    use std::ptr::null;
    use std::time::Duration;

    type H = isize;
    #[repr(C)] struct WNDCLASSW { style: u32, proc_: unsafe extern "system" fn(H, u32, usize, isize) -> isize, cls: i32, wnd: i32, inst: H, icon: H, cursor: H, back: H, menu: *const u16, name: *const u16 }
    #[repr(C)] struct MSG { hwnd: H, message: u32, w: usize, l: isize, time: u32, x: i32, y: i32 }
    #[repr(C)] #[derive(Default, Clone, Copy)] struct RECT { left: i32, top: i32, right: i32, bottom: i32 }
    #[repr(C)] struct GUID { a: u32, b: u16, c: u16, d: [u8; 8] }
    #[repr(C)] struct NOTIFYICONDATAW { size: u32, hwnd: H, id: u32, flags: u32, callback: u32, icon: H, tip: [u16; 128], state: u32, mask: u32, info: [u16; 256], version: u32, title: [u16; 64], info_flags: u32, guid: GUID, balloon: H }

    #[link(name = "user32")]
    extern "system" {
        fn RegisterClassW(c: *const WNDCLASSW) -> u16;
        fn CreateWindowExW(ex: u32, class: *const u16, name: *const u16, style: u32, x: i32, y: i32, w: i32, h: i32, parent: H, menu: H, inst: H, p: *const u8) -> H;
        fn DefWindowProcW(h: H, m: u32, w: usize, l: isize) -> isize;
        fn GetMessageW(m: *mut MSG, h: H, a: u32, b: u32) -> i32;
        fn TranslateMessage(m: *const MSG) -> i32;
        fn DispatchMessageW(m: *const MSG) -> isize;
        fn PostQuitMessage(c: i32);
        fn DestroyWindow(h: H) -> i32;
        fn ShowWindow(h: H, c: i32) -> i32;
        fn IsWindowVisible(h: H) -> i32;
        fn SetWindowPos(h: H, after: H, x: i32, y: i32, w: i32, hgt: i32, f: u32) -> i32;
        fn SetTimer(h: H, id: usize, ms: u32, f: *const u8) -> usize;
        fn SendMessageW(h: H, m: u32, w: usize, l: isize) -> isize;
        fn LoadIconW(i: H, n: *const u16) -> H;
        fn LoadCursorW(i: H, n: *const u16) -> H;
        fn SystemParametersInfoW(a: u32, b: u32, p: *mut RECT, f: u32) -> i32;
        fn AdjustWindowRectEx(r: *mut RECT, style: u32, menu: i32, ex: u32) -> i32;
        fn GetDC(h: H) -> H;
        fn ReleaseDC(h: H, dc: H) -> i32;
        fn DrawTextW(dc: H, t: *const u16, n: i32, r: *mut RECT, f: u32) -> i32;
        fn GetDpiForSystem() -> u32;
        fn GetSysColorBrush(i: i32) -> H;
        fn PostMessageW(h: H, m: u32, w: usize, l: isize) -> i32;
        fn GetWindowTextW(h: H, t: *mut u16, n: i32) -> i32;
        fn SetWindowTextW(h: H, t: *const u16) -> i32;
        fn SetFocus(h: H) -> H;
        fn SetForegroundWindow(h: H) -> i32;
        fn RegisterHotKey(h: H, id: i32, with: u32, key: u32) -> i32;
        fn GetAsyncKeyState(key: i32) -> i16;
        fn KillTimer(h: H, id: usize) -> i32;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateFontW(h: i32, w: i32, e: i32, o: i32, weight: i32, i: u32, u: u32, s: u32, cs: u32, op: u32, cp: u32, q: u32, pf: u32, face: *const u16) -> H;
        fn SelectObject(dc: H, o: H) -> H;
        fn SetBkMode(dc: H, m: i32) -> i32;
    }
    #[link(name = "shell32")]
    extern "system" { fn Shell_NotifyIconW(m: u32, d: *const NOTIFYICONDATAW) -> i32; }
    #[link(name = "kernel32")]
    extern "system" { fn GetModuleHandleW(n: *const u16) -> H; }

    const WM_DESTROY: u32 = 2; const WM_CLOSE: u32 = 0x10; const WM_COMMAND: u32 = 0x111; const WM_TIMER: u32 = 0x113; const WM_SETFONT: u32 = 0x30;
    const EM_SETSEL: u32 = 0xB1; const WM_TRAY: u32 = 0x8001; const WM_CHANGED: u32 = 0x8002; const WM_KEYDOWN: u32 = 0x100; const SW_SHOW: i32 = 5; const SEND: usize = 51; const WM_LBUTTONUP: isize = 0x202;
    const WM_HOTKEY: u32 = 0x312; const TALK: usize = 52; const HELD: usize = 2;   // the button, and the timer that sees the keys let go
    const WS_POPUP: u32 = 0x8000_0000; const WS_CAPTION: u32 = 0x00C0_0000; const WS_SYSMENU: u32 = 0x0008_0000; const WS_CHILD: u32 = 0x4000_0000; const WS_VISIBLE: u32 = 0x1000_0000;
    const WS_EX_TOOLWINDOW: u32 = 0x80; const WS_EX_TOPMOST: u32 = 8; const STYLE: u32 = WS_POPUP | WS_CAPTION | WS_SYSMENU; const EX: u32 = WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
    const SW_HIDE: i32 = 0; const SW_SHOWNOACTIVATE: i32 = 4; const SWP_NOACTIVATE: u32 = 0x10; const HWND_TOPMOST: H = -1;
    const DT_CALC: u32 = 0x400 | 0x10 | 0x800;   // work out the height, wrap words, no & shortcuts
    const SS_NOPREFIX: u32 = 0x80; const BS_DEFPUSHBUTTON: u32 = 1;
    const WM_CTLCOLORSTATIC: u32 = 0x138;
    /// Sizes are written for an ordinary screen and grown for a sharp one.
    fn px(n: i32) -> i32 { n * unsafe { GetDpiForSystem() } as i32 / 96 }
    fn width() -> i32 { px(380) }
    fn pad() -> i32 { px(22) }
    fn inner() -> i32 { width() - 2 * pad() }

    fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }

    struct App { creature: Driver, open: bool, shown: String, parts: Vec<H>, edit: H, big: H, small: H, hwnd: H, tip: String,
        /// The keys that are held to talk (senses.rs, `follow_keys`), whether they are this program's, and where the words appear.
        keys: std::sync::mpsc::Sender<(TalkMode, bool)>, mine: bool, line: H, held: bool,
        /// The card its buttons were drawn for.
        card: Option<openrappter::needs::Need>,
        /// Since when it stands there.
        came: Option<std::time::Instant>,
        /// The words in the box, kept while a card stands there, and whether they are being written.
        draft: String, writing: openrappter::steady::Writing }
    impl App {
        /// Its line, naming the keys only when they are its own: another program may have them.
        fn says(&self, line: &str) -> String { let l = plain(&for_this_device(line)); if self.mine { l } else { l.replace("Hold Ctrl, Alt and Space", "Press Talk") } }
    }
    thread_local! { static APP: RefCell<Option<App>> = const { RefCell::new(None) }; }

    fn tray(hwnd: H, message: u32, tip: &str) {
        let mut d: NOTIFYICONDATAW = unsafe { std::mem::zeroed() };
        d.size = std::mem::size_of::<NOTIFYICONDATAW>() as u32; d.hwnd = hwnd; d.id = 1; d.flags = 1 | 2 | 4; d.callback = WM_TRAY;
        d.icon = unsafe { LoadIconW(0, 32512 as *const u16) };
        for (i, c) in tip.encode_utf16().take(127).enumerate() { d.tip[i] = c; }
        unsafe { Shell_NotifyIconW(message, &d); }
    }

    fn text_height(hwnd: H, font: H, text: &str) -> i32 {
        unsafe {
            let dc = GetDC(hwnd); let old = SelectObject(dc, font);
            let mut r = RECT { left: 0, top: 0, right: inner(), bottom: 0 };
            DrawTextW(dc, wide(text).as_ptr(), -1, &mut r, DT_CALC);
            SelectObject(dc, old); ReleaseDC(hwnd, dc); r.bottom.max(px(18))
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn part(a: &mut App, ex: u32, class: &str, text: &str, style: u32, y: i32, h: i32, id: isize, font: H) -> H {
        unsafe {
            let c = CreateWindowExW(ex, wide(class).as_ptr(), wide(text).as_ptr(), WS_CHILD | WS_VISIBLE | style, pad(), y, inner(), h, a.hwnd, id, GetModuleHandleW(null()), null());
            SendMessageW(c, WM_SETFONT, font as usize, 1); a.parts.push(c); c
        }
    }
    fn words(a: &mut App, text: &str, font: H, y: &mut i32, gap: i32) { let h = text_height(a.hwnd, font, text); part(a, 0, "STATIC", text, SS_NOPREFIX, *y, h, 0, font); *y += h + gap; }
    fn typed(a: &App) -> String {
        if a.edit == 0 { return String::new(); }
        let mut buf = [0u16; 2048]; let n = unsafe { GetWindowTextW(a.edit, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    /// Draw what the creature wants seen: a card that needs an answer, or (after a click on the icon) its line and
    /// a box to type in. Called whenever the creature says something changed.
    fn refresh(a: &mut App, focus: bool) {
        let mut v = a.creature.view();
        // U1 (steady.rs): another card does not take the place of the one they are looking at while that one still waits.
        let held = openrappter::steady::keep(&mut v, a.card.as_ref(), !focus && unsafe { IsWindowVisible(a.hwnd) } != 0) == openrappter::steady::Kept::Stays;
        // Nor of the box while they write in it. The words stay, whatever is drawn meanwhile.
        if a.edit != 0 { a.draft = typed(a); }
        // `open`: the X closes the box at once.
        let writing = a.edit != 0 && a.writing.keeps_out(&a.draft, v.need.as_ref(), std::time::Instant::now()) && a.open && !focus && a.card.is_none() && unsafe { IsWindowVisible(a.hwnd) } != 0;
        let held = held || writing;
        let tip = if held { "OpenRappter: another card waits behind this one" } else if v.need.is_some() { "OpenRappter: something needs you" } else { openrappter::brand::NAME };
        if tip != a.tip { tray(a.hwnd, 1, tip); a.tip = tip.into(); }
        if writing { return; }
        // The words appear as they are heard: only that line changes, so the button under it can be pressed meanwhile.
        let hearing = v.posture == Posture::Listening && v.need.is_none();
        let key = format!("{:?}|{}|{}|{}|{:?}", v.need.as_ref().map(|n| &n.id), if hearing { "" } else { &v.line }, a.open, v.accepts_input, v.posture);
        if key == a.shown && !focus { if hearing && a.line != 0 { let l = a.says(&v.line); unsafe { SetWindowTextW(a.line, wide(&l).as_ptr()); } } return; }
        // Proof only: what stands on the card, for whoever started it (`OPENRAPPTER_SAY_CARD`).
        if std::env::var("OPENRAPPTER_SAY_CARD").is_ok() { println!("card: {:?}: {}", v.posture, v.need.as_ref().map_or_else(|| a.says(&v.line), |n| for_this_device(&n.title))); }
        let keep = a.draft.clone();
        for p in a.parts.drain(..) { unsafe { DestroyWindow(p); } }
        a.shown = key; a.edit = 0; a.line = 0; 
        if a.card.as_ref().map(|c| &c.id) != v.need.as_ref().map(|n| &n.id) || unsafe { IsWindowVisible(a.hwnd) } == 0 { a.came = Some(std::time::Instant::now()); }
        a.card = v.need.clone();
        if v.need.is_none() && !a.open { unsafe { ShowWindow(a.hwnd, SW_HIDE); } return; }
        let mut y = px(20);
        if let Some(n) = &v.need {
            words(a, &for_this_device(&n.title), a.big, &mut y, px(10));
            if let Some(ctx) = openrappter::needs::told_here(&openrappter::record::default_home(), n) { words(a, &for_this_device(&ctx), a.small, &mut y, px(8)); }
            y += px(10);
            let first = n.opts.iter().position(|o| o.rec == Some(true)).unwrap_or(0);
            for (i, o) in n.opts.iter().enumerate() { part(a, 0, "BUTTON", &for_this_device(&o.label), if i == first { BS_DEFPUSHBUTTON } else { 0 }, y, px(38), 100 + i as isize, a.small); y += px(46); }
        } else {
            let line = a.says(&v.line);
            if hearing { a.line = part(a, 0, "STATIC", &line, SS_NOPREFIX, y, px(84), 0, a.big); y += px(94); part(a, 0, "BUTTON", "Done talking", BS_DEFPUSHBUTTON, y, px(38), TALK as isize, a.small); y += px(46); }
            else { words(a, &line, if v.posture == Posture::Thinking { a.small } else { a.big }, &mut y, px(10)); }
            if v.posture == Posture::Thinking { words(a, "Thinking\u{2026}", a.small, &mut y, px(8)); }
            if v.accepts_input {
                y += px(8);
                a.edit = part(a, 0x200, "EDIT", &keep, 0x80, y, px(32), 50, a.small); y += px(40);
                part(a, 0, "BUTTON", "Send", BS_DEFPUSHBUTTON, y, px(38), SEND as isize, a.small); y += px(46);
                part(a, 0, "BUTTON", "Talk", 0, y, px(38), TALK as isize, a.small); y += px(46);
            }
        }
        y += px(12);
        unsafe {
            let mut r = RECT { left: 0, top: 0, right: width(), bottom: y }; AdjustWindowRectEx(&mut r, STYLE, 0, EX);
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            let mut area = RECT::default(); SystemParametersInfoW(0x30, 0, &mut area, 0);
            SetWindowPos(a.hwnd, HWND_TOPMOST, area.right - w - px(16), area.bottom - h - px(16), w, h, SWP_NOACTIVATE);
            // It comes by itself: counted, on this computer only (spoke_first.rs).
            if let (Some(n), false, false, 0) = (&v.need, focus, a.open, IsWindowVisible(a.hwnd)) { openrappter::spoke_first::note(&openrappter::record::default_home(), &n.title, n.reminds()); }
            if focus { ShowWindow(a.hwnd, SW_SHOW); SetForegroundWindow(a.hwnd); } else { ShowWindow(a.hwnd, SW_SHOWNOACTIVATE); }
            if a.edit != 0 && (focus || !keep.is_empty()) { SetFocus(a.edit); SendMessageW(a.edit, EM_SETSEL, keep.encode_utf16().count(), keep.encode_utf16().count() as isize); }
        }
    }

    /// The card a press is for: the one that was drawn, while it still waits.
    fn on_screen(a: &App) -> Option<openrappter::needs::Need> {
        if openrappter::steady::unread(a.came.map(|t| t.elapsed())) { return None; }
        let v = a.creature.view();
        openrappter::steady::meant(a.card.as_ref(), v.need.as_ref(), &v.waiting)
    }

    fn send_typed(a: &mut App) {
        let text = typed(a).trim().to_string();
        if text.is_empty() { return; }
        unsafe { SetWindowTextW(a.edit, wide("").as_ptr()); }
        a.draft.clear();
        a.creature.send(CreatureEvent::Submit(TalkMode::Ask, text));
    }

    unsafe extern "system" fn proc_(h: H, m: u32, w: usize, l: isize) -> isize {
        let mut done = false;
        APP.with(|cell| if let Ok(mut g) = cell.try_borrow_mut() { if let Some(a) = g.as_mut() {
            match m {
                WM_CHANGED => { refresh(a, false); done = true; }
                WM_TIMER if w != HELD => { refresh(a, false); done = true; }
                WM_TRAY if l == WM_LBUTTONUP => { a.open = true; a.creature.send(CreatureEvent::ShowInput); refresh(a, true); done = true; }
                // The keys went down: it listens until they are let go. A short press goes on until the next one.
                WM_HOTKEY => { if !a.held { a.held = true; a.open = true; let _ = a.keys.send((TalkMode::Ask, true)); SetTimer(h, HELD, 30, null()); } done = true; }
                WM_TIMER if w == HELD => {
                    let down = |k: i32| GetAsyncKeyState(k) < 0;
                    if !(down(0x20) && down(0x11) && down(0x12)) { KillTimer(h, HELD); a.held = false; let _ = a.keys.send((TalkMode::Ask, false)); }
                    done = true;
                }
                WM_COMMAND if (w & 0xffff) == TALK => { let _ = a.keys.send((TalkMode::Ask, true)); let _ = a.keys.send((TalkMode::Ask, false)); done = true; }
                WM_COMMAND if (w & 0xffff) == SEND => { send_typed(a); done = true; }
                WM_COMMAND if (w & 0xffff) >= 100 => {
                    if let Some(n) = on_screen(a) { if let Some(o) = n.opts.get((w & 0xffff) - 100) { a.creature.send(CreatureEvent::Answer(n.clone(), o.clone())); } }
                    done = true;
                }
                // The X means "not now": a card steps aside and nothing is answered; the typing box just closes.
                WM_CLOSE => {
                    let v = a.creature.view();
                    match openrappter::steady::put_away(a.card.as_ref(), v.need.as_ref(), &v.waiting) { Some(n) => a.creature.send(CreatureEvent::Later(n)), None => { a.open = false; a.creature.send(CreatureEvent::DismissLine); } }
                    refresh(a, false); done = true;
                }
                _ => {}
            }
        }});
        if done { return 0; }
        if m == WM_CTLCOLORSTATIC { SetBkMode(w as H, 1); return GetSysColorBrush(5); }   // words sit straight on the white card
        if m == WM_DESTROY { tray(h, 2, ""); PostQuitMessage(0); return 0; }
        if m == WM_CLOSE { return 0; }
        DefWindowProcW(h, m, w, l)
    }

    /// Its own mind lives in this program (one_mind.rs).
    fn start_mind() -> bool { openrappter::one_mind::wake() }

    pub fn run() {
        super::log_line("started");
        // `--box <folder>` points at another needs box (for trying it out without touching the real one).
        let args: Vec<String> = std::env::args().collect();
        let given = args.iter().position(|a| a == "--box").and_then(|i| args.get(i + 1)).map(PathBuf::from);
        let root = given.as_ref().and_then(|b| b.parent().map(|p| p.to_path_buf())).unwrap_or_else(|| home().join(".openrappter"));
        let needs = given.unwrap_or_else(|| root.join("needs"));
        // The doors: a knock from a new caller becomes a card in the same box.
        let record = if root == home().join(".openrappter") { Record::of_this_device() } else { Record::in_dir(&root) };
        let server = DoorServer::new(DoorAllowList::new(root.join("doors-allow.json")), record.clone());
        let ask = Approval::new(needs.clone(), Duration::from_secs(120), record);
        server.set_approve(move |c, door| ask.ask(c, door));
        openrappter::device::install(&server);
        let _line = DoorLine::start(server, &root.join("doors.sock"));
        openrappter::spoke_first::begin(&openrappter::record::default_home());
        // The mind: the one named for this run, else this creature's own Brainstem, started if it is down.
        let mut minds = Brainstems::new(std::env::var("OPENRAPPTER_MIND").ok().into_iter().filter(|s| !s.is_empty()).chain([openrappter::mind::own_mind_url()]).collect());
        minds.start = Some(Box::new(start_mind));
        openrappter::stack::keep_in_step(root.clone(), Duration::from_secs(30));
        // Not pinned to one mind for this run: the chosen Brainstem comes first, and others here are offered once.
        if std::env::var("OPENRAPPTER_MIND").map(|s| s.is_empty()).unwrap_or(true) { minds.choice = Some(root.clone()); openrappter::estate::offer_on_load(root.clone()); }
        unsafe {
            let inst = GetModuleHandleW(null()); let class = wide("OpenRappterCard");
            let c = WNDCLASSW { style: 0, proc_, cls: 0, wnd: 0, inst, icon: LoadIconW(0, 32512 as *const u16), cursor: LoadCursorW(0, 32512 as *const u16), back: 6, menu: null(), name: class.as_ptr() };
            RegisterClassW(&c);
            let hwnd = CreateWindowExW(EX, class.as_ptr(), wide(openrappter::brand::NAME).as_ptr(), STYLE, 0, 0, width(), px(100), 0, 0, inst, null());
            let face = wide("Segoe UI");
            let big = CreateFontW(-px(20), 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 5, 0, face.as_ptr());
            let small = CreateFontW(-px(15), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, face.as_ptr());
            tray(hwnd, 0, openrappter::brand::NAME);
            let creature = Driver::start_with_hands(Arc::new(minds), needs, root.join("chats"), Arc::new(move || { PostMessageW(hwnd, WM_CHANGED, 0, 0); }), Arc::new(openrappter::driver::DeviceHands), Arc::new(openrappter::win_ears::WinSenses::default()));
            let keys = openrappter::senses::follow_keys(creature.teller(), creature.listening_probe());
            // Ctrl, Alt and Space, once for each press. Another program may have them: then there is the button.
            let mine = RegisterHotKey(hwnd, 1, 0x4000 | 2 | 1, 0x20) != 0;
            if !mine { super::log_line("another program has Ctrl, Alt and Space"); }
            if std::env::var("OPENRAPPTER_MIND").map(|s| s.is_empty()).unwrap_or(true) { openrappter::feed::offer_when_ready(root.clone(), creature.ready_probe()); }
            APP.with(|cell| { *cell.borrow_mut() = Some(App { creature, open: false, shown: String::new(), parts: vec![], edit: 0, big, small, hwnd, tip: String::new(), keys, mine, line: 0, held: false, card: None, came: None, draft: String::new(), writing: Default::default() }); });
            SetTimer(hwnd, 1, 2000, null());
            let mut m: MSG = std::mem::zeroed();
            while GetMessageW(&mut m, 0, 0, 0) > 0 {
                // Enter in the typing box sends, the way people expect.
                if m.message == WM_KEYDOWN && m.w == 0x0D {
                    let sent = APP.with(|cell| cell.try_borrow_mut().ok().and_then(|mut g| g.as_mut().map(|a| if a.edit != 0 && m.hwnd == a.edit { send_typed(a); true } else { false })).unwrap_or(false));
                    if sent { continue; }
                }
                TranslateMessage(&m); DispatchMessageW(&m);
            }
        }
    }
}

/// When the reader of our words goes away (`openrappter --find | head -2`), stop quietly, as every other command
/// does. Without this the app ended with a crash report about a broken pipe.
#[cfg(not(windows))]
fn quiet_when_cut_short() {
    extern "C" { fn signal(sig: i32, handler: usize) -> usize; }
    const SIGPIPE: i32 = 13; const DEFAULT: usize = 0;
    unsafe { signal(SIGPIPE, DEFAULT); }
}
