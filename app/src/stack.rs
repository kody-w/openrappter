//! The stack under OpenRappter (LAYERS.md): RAPP, the Brainstem and RarKeeper. OpenRappter requires them, so it
//! ensures them before it starts and heals them while it runs (rule 3): when one stops answering it shows one plain
//! line, asks the keeper's own `ensure` to bring it back, and carries on by itself. It never starts a Brainstem itself
//! and never does the keeper's job.
//!
//! Also the command words for the layer work: `mcp`, `connect`, `disconnect`, `migrate`, `carry`, `keep`, `handoff`,
//! `stack` and `about`.
use serde_json::json;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The one status line to show, if any: the lowest layer that's down speaks first.
pub fn line(brainstem_up: bool, keeper_up: bool) -> Option<&'static str> {
    if !brainstem_up { Some(crate::brainstem::DOWN_LINE) } else if !keeper_up { Some(crate::keeper::DOWN_LINE) } else { None }
}

fn status_file(home: &Path) -> PathBuf { home.join("stack.json") }

/// Look once, heal what's down, and write `<home>/stack.json` (the line the face shows). Returns the line, if any.
pub fn check_and_heal(home: &Path, heal_wait: Duration) -> Option<&'static str> {
    let mut keeper_up = crate::keeper::state().up();
    if !keeper_up && crate::keeper::program().is_some() { keeper_up = crate::keeper::heal().is_ok() && crate::keeper::state().up(); }
    let mut brainstem_up = crate::brainstem::state().up();
    let shown = line(brainstem_up, keeper_up);
    write_status(home, shown);
    if !brainstem_up { brainstem_up = crate::brainstem::heal(heal_wait); }
    let now = line(brainstem_up, keeper_up);
    write_status(home, now);
    now
}

fn write_status(home: &Path, l: Option<&str>) {
    let _ = std::fs::create_dir_all(home);
    let v = json!({"line": l, "at": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)});
    let tmp = status_file(home).with_extension("json.tmp");
    if std::fs::write(&tmp, v.to_string()).is_ok() { let _ = std::fs::rename(&tmp, status_file(home)); }
}

/// The line written last, for the face.
pub fn shown(home: &Path) -> Option<String> {
    std::fs::read_to_string(status_file(home)).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v["line"].as_str().map(String::from))
}

/// The app's keeper thread: every `every`, check the stack and heal it, bring the keeper's questions in as cards, and
/// keep what the person's AI knows in the Brainstem's data. Quiet; never takes focus; never crashes the app.
pub fn keep_in_step(home: PathBuf, every: Duration) {
    std::thread::spawn(move || {
        let mut round = 0u64;
        loop {
            let _ = std::panic::catch_unwind(|| {
                let _ = check_and_heal(&home, Duration::from_secs(90));
                // First run: the person gets their rappter (made through the keeper; an existing RAR is theirs already).
                // In the background only into a home RAR that is already there: the keeper's own first-run setup
                // (`init`, which also connects other AIs) runs only when the person asks (`openrappter rappter`, the installer).
                if crate::rappter::recorded(&home).is_none() && crate::keeper::program().is_some() && matches!(crate::rappter::home_rar(), Ok(Some(_))) {
                    let _ = crate::rappter::ensure(&home);
                }
                if let Ok(qs) = crate::keeper::questions() {
                    crate::keeper::sync_cards(&home.join("needs"), &qs, &|id, label| crate::keeper::decide(id, label).is_ok());
                }
                if round.is_multiple_of(10) && crate::brainstem::data_dir().parent().map(|p| p.is_dir()).unwrap_or(false) {
                    let _ = crate::carry::mirror(&home, &crate::carry::kept_dir());
                }
            });
            round += 1;
            std::thread::sleep(every);
        }
    });
}

fn about_text() -> String {
    let b = match crate::brainstem::health() { Ok(h) => format!("Brainstem {} (running)", h.version), Err(_) => crate::brainstem::DOWN_LINE.to_string() };
    let k = if crate::keeper::program().is_some() { "RarKeeper (installed)".to_string() } else { "RarKeeper (not installed yet)".to_string() };
    let r = crate::rappter::recorded(&crate::needs::home().join(".openrappter")).and_then(|v| v["rar"].as_str().map(String::from))
        .map(|r| format!("Your rappter: {r}")).unwrap_or_else(|| "Your rappter: not made yet (openrappter rappter)".into());
    format!("{}\n{} {}\n{}\n{}\n\n{r}\n{b}\n{k}", crate::brand::SAYING, crate::brand::NAME, crate::version::VERSION, crate::brand::TAGLINE, crate::brand::CREDIT)
}

/// The layer words. None: not one of these.
pub fn cli(args: &[String]) -> Option<i32> {
    let word = args.get(1)?.as_str();
    let home = crate::needs::home().join(".openrappter");
    Some(match word {
        "mcp" => crate::mcp::serve(),
        "connect" | "disconnect" => crate::connect::cli(args),
        "migrate" => crate::migrate::cli(&home, args),
        "carry" => crate::carry::cli(&home, args),
        "handoff" => crate::beside::cli(args),
        "cards" => crate::cards::cli(&home, args),
        "about" => { println!("{}", about_text()); 0 }
        "rappter" => match crate::rappter::ensure(&home) { Ok(s) => { println!("{}", crate::rappter::line(&s)); 0 } Err(e) => { eprintln!("{e}"); 3 } },
        "contract" => { println!("{}", serde_json::to_string_pretty(&crate::mcp::contract()).unwrap_or_default()); 0 }
        "stack" => {
            let l = check_and_heal(&home, Duration::from_secs(if args.iter().any(|a| a == "--no-wait") { 0 } else { 90 }));
            if args.iter().any(|a| a == "--json") { println!("{}", json!({"line": l, "brainstem": crate::brainstem::url(), "keeper": crate::keeper::program()})); }
            else { println!("{}", l.unwrap_or("All set. Your AI lives on.")); }
            if l.is_some() { 3 } else { 0 }
        }
        "keep" => {
            let rest: Vec<&str> = args.iter().skip(2).map(String::as_str).collect();
            match rest.first().copied() {
                Some("undo") => match crate::keeper::undo(rest.get(1).copied()) { Ok(_) => { println!("Undone."); 0 } Err(crate::keeper::KeeperError::Missing) => { eprintln!("{}", crate::keeper::DOWN_LINE); 3 } Err(e) => { eprintln!("{e:?}"); 1 } },
                _ => match crate::keeper::keep() {
                    Ok(k) => { for l in crate::keeper::keep_lines(&k) { println!("{l}"); } if let Some(u) = k.undo { println!("(undo: openrappter keep undo {u})"); } 0 }
                    Err(_) => { println!("{}", crate::keeper::DOWN_LINE); 3 }
                },
            }
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// The face shows the line written last, and nothing once all is well again.
    #[test]
    fn the_face_reads_the_line_written_last() {
        let h = std::env::temp_dir().join(format!("orp-stack-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&h);
        assert!(shown(&h).is_none());
        write_status(&h, line(false, true));
        assert_eq!(shown(&h).as_deref(), Some(crate::brainstem::DOWN_LINE));
        write_status(&h, line(true, false));
        assert_eq!(shown(&h).as_deref(), Some(crate::keeper::DOWN_LINE));
        write_status(&h, line(true, true));
        assert!(shown(&h).is_none() && !status_file(&h).with_extension("json.tmp").exists());
        std::fs::write(status_file(&h), "{broken").unwrap();
        assert!(shown(&h).is_none());
        let _ = std::fs::remove_dir_all(&h);
    }
}
