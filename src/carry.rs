//! Your AI lives on (LAYERS rule 10): nothing OpenRappter learns about the person lives only inside OpenRappter.
//! Their chats, preferences, notes and decisions are kept in the global Brainstem's own data folder
//! (`<brainstem data>/kept/`), as the plain JSON, JSONL and text files they already are, with a README that says
//! what each one is. The keeper backs that folder up and carries it to a new machine, so removing OpenRappter, or
//! any AI tool beside it, loses nothing. `restore` brings it all back into a new OpenRappter home.
//!
//! Secrets never go there: sign-ins, tokens, keys and account files are skipped by name.
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

/// What is kept, as (path under the OpenRappter home, what it is). Folders are kept whole.
pub const KEPT: &[(&str, &str)] = &[
    ("chats", "Every talk, one Brainstem chat file per day (JSON)."),
    ("companions", "Each companion's running history (JSONL)."),
    ("memory", "Notes the AI keeps about you, one plain-text notebook per mind."),
    ("record", "The record of what happened and what you saw (JSONL frames)."),
    ("habits", "Routines you set up (JSON)."),
    ("receipts", "Receipts for what was done for you (JSON)."),
    ("settings.json", "Your preferences (JSON)."),
    ("boards/answered.json", "Decisions you made (JSON)."),
    ("needs", "Questions you were asked and how you answered (JSON)."),
    ("rappter", "Your rappter's soul (Markdown) and its starter cards."),
];

/// Names that may hold a secret. Never kept.
fn secret(name: &str) -> bool {
    let n = name.to_lowercase();
    ["token", "secret", "password", ".env", "session", "cookie", ".key", "credential"].iter().any(|s| n.contains(s))
}

/// The kept folder inside the Brainstem's data.
pub fn kept_dir() -> PathBuf { crate::brainstem::data_dir().join("kept") }

fn copy_tree(from: &Path, to: &Path, n: &mut usize) -> std::io::Result<()> {
    if from.is_file() {
        if secret(&from.file_name().unwrap_or_default().to_string_lossy()) { return Ok(()); }
        let same = fs::metadata(to).ok().zip(fs::metadata(from).ok()).map(|(a, b)| a.len() == b.len() && fs::read(to).ok() == fs::read(from).ok()).unwrap_or(false);
        if !same {
            if let Some(p) = to.parent() { fs::create_dir_all(p)?; }
            let tmp = to.with_extension("kept-tmp");
            fs::copy(from, &tmp)?;
            fs::rename(&tmp, to)?;
            *n += 1;
        }
        return Ok(());
    }
    if from.is_dir() {
        for e in fs::read_dir(from)?.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name.ends_with(".tmp") || name.ends_with(".lock") || name.ends_with(".sock") || secret(&name) { continue; }
            if e.file_type().map(|t| t.is_symlink()).unwrap_or(true) { continue; }
            copy_tree(&e.path(), &to.join(&name), n)?;
        }
    }
    Ok(())
}

/// Copy everything the person's AI knows from an OpenRappter home into `kept`. Returns how many files changed.
pub fn mirror(home: &Path, kept: &Path) -> std::io::Result<usize> {
    let mut n = 0;
    for (rel, _) in KEPT { copy_tree(&home.join(rel), &kept.join(rel), &mut n)?; }
    let readme = format!("# Kept\n\nYour AI lives on. These are your chats, preferences, notes and decisions, in plain files you own.\n\
        Any app or AI can read them; nothing here needs OpenRappter. Secrets are never kept here.\n\n{}\n",
        KEPT.iter().map(|(p, w)| format!("- `{p}`: {w}")).collect::<Vec<_>>().join("\n"));
    if fs::read_to_string(kept.join("README.md")).ok().as_deref() != Some(readme.as_str()) { fs::create_dir_all(kept)?; fs::write(kept.join("README.md"), readme)?; }
    let index = json!({"schema": "kept/1", "formats": "plain JSON, JSONL and text", "kept": KEPT.iter().map(|(p, w)| json!({"path": p, "what": w})).collect::<Vec<_>>()});
    let body = serde_json::to_vec_pretty(&index).unwrap_or_default();
    if fs::read(kept.join("index.json")).ok() != Some(body.clone()) { fs::write(kept.join("index.json"), body)?; }
    Ok(n)
}

/// Bring kept things back into an OpenRappter home (a new install, or after an uninstall). Never overwrites a file
/// the home already has with other contents. Returns how many files came back.
pub fn restore(kept: &Path, home: &Path) -> std::io::Result<usize> {
    let mut n = 0;
    fn back(from: &Path, to: &Path, n: &mut usize) -> std::io::Result<()> {
        if from.is_file() {
            if !to.exists() { if let Some(p) = to.parent() { fs::create_dir_all(p)?; } fs::copy(from, to)?; *n += 1; }
            return Ok(());
        }
        if from.is_dir() { for e in fs::read_dir(from)?.flatten() { back(&e.path(), &to.join(e.file_name()), n)?; } }
        Ok(())
    }
    for (rel, _) in KEPT { back(&kept.join(rel), &home.join(rel), &mut n)?; }
    Ok(n)
}

/// `openrappter carry [--restore]`.
pub fn cli(home: &Path, args: &[String]) -> i32 {
    let kept = kept_dir();
    if args.iter().any(|a| a == "--restore") {
        return match restore(&kept, home) { Ok(n) => { println!("Brought back {n} things you'd kept."); 0 } Err(e) => { eprintln!("{e}"); 1 } };
    }
    match mirror(home, &kept) {
        Ok(n) => { println!("Your AI lives on: {n} things newly kept in your Brainstem's data ({}).", kept.display()); 0 }
        Err(e) => { eprintln!("{}: {e}", crate::brainstem::DOWN_LINE); 1 }
    }
}
