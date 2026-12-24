//! The rappter: the default AI OpenRappter gives a new person (and where its name comes from). A person's RAR is their
//! AI: soul, agents and memory in RAPP files they own. On first run, for someone with no RAR yet, OpenRappter asks the
//! keeper to make one (`rar-keeper init`), files the starter deck of RAR cards (`adopt`), puts it to use (`deck-use`)
//! and has the keeper keep it in the RAR (`carry export`). Someone who already has a RAR keeps theirs untouched.
//!
//! The Brainstem is the engine, not the experience: the rappter's personality never goes into it. Its soul lives here
//! (`<home>/rappter/soul.md`, kept with everything else in `.brainstem_data/kept/` and so in the RAR) and serves
//! as the soul of the person's own home in OpenRappter's mind (one_mind.rs).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const SOUL: &str = include_str!("../rappter/soul.md");

/// The rappter's soul file under an OpenRappter home.
pub fn soul_file(home: &Path) -> PathBuf { home.join("rappter").join("soul.md") }

fn marker(home: &Path) -> PathBuf { home.join("rappter.json") }

/// The person's rappter as recorded: their home RAR's id, and whether OpenRappter seeded it.
pub fn recorded(home: &Path) -> Option<Value> { std::fs::read_to_string(marker(home)).ok().and_then(|t| serde_json::from_str(&t).ok()) }

/// The home RAR from the keeper's `rars` (its id), if the person has one.
pub fn home_rar() -> Result<Option<String>, crate::keeper::KeeperError> {
    let e = crate::keeper::run(&["rars"], Duration::from_secs(60))?;
    Ok(e.data["rars"].as_array().into_iter().flatten().find(|r| r["home"] == json!(true)).and_then(|r| r["id"].as_str().map(String::from)))
}

/// The person's AI is already there when their home RAR holds cards or any agent besides the keeper's own. A home
/// RAR fresh from `rar-keeper init` holds exactly one agent (the keeper's) and no cards (recorded: rars,
/// deck-list.empty), so only then does the rappter hatch into it. A RAR whose agents aren't re-shelled as cards yet
/// still counts as an AI: nothing is ever added to someone's existing RAR.
pub fn holds_an_ai(home_row: &Value, deck_list: &Value) -> bool {
    deck_list["cards"].as_u64().unwrap_or(0) > 0 || home_row["agents"].as_u64().is_none_or(|n| n > 1)
}

fn home_rar_with_agents() -> Result<Option<String>, crate::keeper::KeeperError> {
    let e = crate::keeper::run(&["rars"], Duration::from_secs(60))?;
    let Some(row) = e.data["rars"].as_array().into_iter().flatten().find(|r| r["home"] == json!(true)).cloned() else { return Ok(None) };
    let list = crate::keeper::run(&["deck-list"], Duration::from_secs(60))?;
    Ok(holds_an_ai(&row, &list.data).then(|| row["id"].as_str().unwrap_or("your RAR").to_string()))
}

/// How a RAR is named to the person: an `owner/repo` as it is, a folder on this computer as "your RAR on this computer".
pub fn rar_name(id: &str) -> String { if id.starts_with("local:") || id.starts_with('/') || id.starts_with('~') { "your RAR on this computer".into() } else { id.into() } }

#[derive(Debug, PartialEq)]
pub enum Seeded { Already(String), Kept(String), New(String) }

/// First run: make sure the person has a rappter. Never replaces one that is there.
pub fn ensure(home: &Path) -> Result<Seeded, String> {
    if let Some(r) = recorded(home) { return Ok(Seeded::Already(r["rar"].as_str().unwrap_or("your RAR").to_string())); }
    // A home RAR that already holds agents is the person's AI: it is kept as it is. An empty one (just made by
    // `rar-keeper init`, as the installer does) gets the rappter.
    // `rar-keeper init` (the keeper's whole first-run setup) runs only for someone with no home RAR at all.
    if home_rar().map_err(|e| format!("{} ({e:?})", crate::keeper::DOWN_LINE))?.is_none() {
        crate::keeper::ensure().map_err(|e| format!("{} ({e:?})", crate::keeper::DOWN_LINE))?;
    }
    let had = home_rar_with_agents().map_err(|e| format!("{} ({e:?})", crate::keeper::DOWN_LINE))?;
    let rar = home_rar().ok().flatten().or(had.clone()).map(|r| rar_name(&r)).unwrap_or_else(|| "your RAR".into());
    let seeded = if had.is_none() {
        let dir = home.join("rappter");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        if !soul_file(home).exists() { std::fs::write(soul_file(home), SOUL).map_err(|e| e.to_string())?; }
        // The rappter hatches with its starter deck: each card filed into the RAR as it is, then the deck put to use
        // (the keeper sheds the bare agents into the Brainstem; OpenRappter never writes them there itself).
        let deck = dir.join("deck");
        std::fs::create_dir_all(&deck).map_err(|e| e.to_string())?;
        for (name, card) in crate::cards::STARTER {
            let f = deck.join(name);
            std::fs::write(&f, card).map_err(|e| e.to_string())?;
            crate::keeper::run(&["adopt", &f.to_string_lossy()], Duration::from_secs(120)).map_err(|e| format!("{e:?}"))?;
        }
        crate::keeper::run(&["deck-use", crate::cards::STARTER_DECK], Duration::from_secs(120)).map_err(|e| format!("{e:?}"))?;
        crate::keeper::run(&["carry", "export"], Duration::from_secs(300)).map_err(|e| format!("{e:?}"))?;
        true
    } else { false };
    let _ = std::fs::create_dir_all(home);
    let _ = std::fs::write(marker(home), json!({"rar": rar, "seeded_by_openrappter": seeded}).to_string());
    Ok(if seeded { Seeded::New(rar) } else { Seeded::Kept(rar) })
}

/// The plain line for the person.
pub fn line(s: &Seeded) -> String {
    match s {
        Seeded::Already(r) | Seeded::Kept(r) => format!("Your rappter lives in {r}."),
        Seeded::New(r) => format!("Your rappter is ready. It lives in {r}, in plain files you own. Your AI lives on."),
    }
}
