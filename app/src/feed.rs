//! The first win. The first time its mind is ready, the creature puts up one card, "Feed me something", built
//! from what is on this computer, so the person sees how to give it more and gets one real result at once:
//! - another Brainstem (estate.rs): use it, or copy its abilities;
//! - Claude Code, Codex or GitHub Copilot CLI here: give them the `openrappter-jobs` skill, so they can take the
//!   person's waiting jobs (`--next-job`), through the shelf that gives skills (with its own Undo);
//! - with other AIs here, and the gateway to do it: find their agents and skills and make rappters of them;
//! - always: "Try one now", which runs a real ability that needs nothing (what fills the disk).
//! Offered once (settings "fed").
use serde_json::json;
use std::path::Path;

pub const JOBS_SKILL: &str = include_str!("../skills/openrappter-jobs/SKILL.md");
const JOBS: &str = "openrappter-jobs";
pub const TRY_NOW: &str = "what fills my disk";
/// In words the gateway does without an AI (typescript/src/estate/wished.ts).
pub const ORGANIZE: &str = "Find all my agents and skills and organize them";

/// The helper tools here that read skills: exactly the ones the shelf would give the skill to.
pub fn skill_readers(user_home: &Path) -> Vec<String> {
    let mut v: Vec<String> = crate::shelf::tools(user_home).into_iter().map(|(label, _)| label).collect();
    v.dedup();
    v
}

/// The card: its words and buttons, from what is here.
pub fn card(stems: &[crate::estate::Stem], readers: &[String], organizes: bool) -> crate::needs::Need {
    use crate::needs::{Need, NeedOption};
    let mut opts = vec![];
    if organizes && !(stems.is_empty() && readers.is_empty()) { opts.push(NeedOption::new("Find and organize all my agents").action(&format!("ask:{ORGANIZE}"))); }
    if let Some(s) = stems.iter().max_by_key(|s| s.abilities) {
        let (verb, label) = if s.signed_in { ("use", format!("Use my Brainstem ({} abilities)", s.abilities)) } else { ("copy", format!("Copy my Brainstem's {} abilities", s.abilities)) };
        opts.push(NeedOption::new(&label).action(&format!("estate:{verb}:{}", s.port)));
    }
    if !readers.is_empty() {
        let who = if readers.len() == 1 { readers[0].clone() } else { format!("{} and {}", readers[..readers.len() - 1].join(", "), readers[readers.len() - 1]) };
        opts.push(NeedOption::new(&format!("Let {who} take my jobs")).action("feed:helpers:"));
    }
    opts.push(NeedOption::new("Try one now").action(&format!("ask:{TRY_NOW}")));
    if let Some(first) = opts.first_mut() { *first = first.clone().rec(); }
    opts.push(NeedOption::new("Not now").action("feed:no:"));
    let words = if stems.is_empty() && readers.is_empty() {
        "I'm ready. Want to see me do something real? I can show you what fills your disk.".to_string()
    } else {
        "I'm ready. Feed me something, and I can do more for you:".to_string()
    };
    Need::new("feed-me", &words, opts).source("openrappter-feed").created(crate::jobs::now())
}

/// The gateway does it, so it has to be there, and the person has to let their questions go to it.
fn can_organize(home: &Path) -> bool { !crate::gateway::careful(home) && crate::gateway::in_use(home) }

/// Put the card up, once. Returns whether it did.
pub fn offer(home: &Path, stems: &[crate::estate::Stem], readers: &[String]) -> bool {
    if crate::settings::get(home, "fed").is_some() { return false; }
    let _ = crate::settings::set(home, "fed", Some(json!(crate::jobs::now())));
    crate::needs::NeedsQueue::new(Some(home.join("needs"))).add(&card(stems, readers, can_organize(home)));
    true
}

/// In the app: wait until the mind is ready, then offer (in the background; never in tests).
pub fn offer_when_ready(home: std::path::PathBuf, ready: impl Fn() -> bool + Send + 'static) {
    std::thread::spawn(move || {
        if crate::settings::get(&home, "fed").is_some() { return; }
        while !ready() { std::thread::sleep(std::time::Duration::from_secs(3)); }
        let (stems, readers) = (crate::estate::look(&home), skill_readers(&crate::needs::home()));
        // On a new computer the gateway is still on its way: the card waits for it a little, not for ever.
        let until = std::time::Instant::now() + std::time::Duration::from_secs(180);
        while !(stems.is_empty() && readers.is_empty()) && crate::gateway::on(&home) && !crate::gateway::careful(&home) && !can_organize(&home) && std::time::Instant::now() < until { std::thread::sleep(std::time::Duration::from_secs(3)); }
        offer(&home, &stems, &readers);
    });
}

/// Give the jobs skill straight to every helper's skills folder (the folders the shelf gives to), marked as given
/// so the shelf's own Undo takes it back. It is never kept on the creature's own shelf: there it would be handed
/// back to helpers inside every job as instructions. A helper's own skill of that name is never replaced.
/// Returns (given now, already there).
pub fn give_jobs_skill(home: &Path, user_home: &Path) -> (usize, usize) {
    let (mut n, mut had) = (0, 0);
    for (_, folder) in crate::shelf::tools(user_home) {
        let to = folder.join(JOBS);
        if to.exists() { had += 1; continue; }
        let ok = std::fs::create_dir_all(&to).is_ok() && std::fs::write(to.join("SKILL.md"), JOBS_SKILL).is_ok()
            && std::fs::write(to.join(crate::shelf::MARK), json!({"by": "openrappter", "given": crate::jobs::now(), "source": "openrappter-jobs (carried in the app)"}).to_string()).is_ok();
        if ok { n += 1; }
    }
    if n > 0 { let _ = crate::record::log_in(home, &crate::record::Event::new("you", "skills", &format!("Gave the jobs skill to {n} helper(s)")).undo(&format!("openrappter --take-back {JOBS}"))); }
    (n, had)
}

/// A press on the card. None when it is not a feed action.
pub fn apply(home: &Path, user_home: &Path, action: &str) -> Option<String> {
    let rest = action.strip_prefix("feed:")?;
    match rest.split(':').next().unwrap_or("") {
        "helpers" => {
            let (n, had) = give_jobs_skill(home, user_home);
            let words = match (n, had) {
                (0, 0) => "I couldn't find a helper's skills folder to put it in.".to_string(),
                (0, _) => "Your helpers already have it. Ask one to \"take my OpenRappter jobs\".".to_string(),
                _ => format!("Done: {n} helper{} can take your jobs now. Ask one to \"take my OpenRappter jobs\".", if n == 1 { "" } else { "s" }),
            };
            use crate::needs::{Need, NeedOption, NeedsQueue};
            let mut opts = vec![NeedOption::new("Thanks").action("feed:no:")];
            if n > 0 { opts.insert(0, NeedOption::new("Undo").action(&format!("shelf:take-back:{JOBS}"))); }
            NeedsQueue::new(Some(home.join("needs"))).add(&Need::new(&format!("feed-done-{}", crate::jobs::now() as u64), &words, opts).source("openrappter-feed").created(crate::jobs::now()));
            Some(words)
        }
        _ => Some("Okay. Say \"feed me\" any time.".into()),
    }
}

/// Asks that mean "show me how to feed you".
pub fn is_feed_ask(asked: &str) -> bool {
    let l: String = asked.to_lowercase().chars().filter(|c| c.is_alphanumeric() || c.is_whitespace()).collect();
    let l = l.split_whitespace().collect::<Vec<_>>().join(" ");
    ["feed me", "feed me something", "what can i feed you", "how do i feed you"].contains(&l.as_str())
}

/// "Feed me": the card again, with what is here now.
pub fn answer(home: &Path) -> String {
    let _ = crate::settings::set(home, "fed", None);
    offer(home, &crate::estate::look(home), &skill_readers(&crate::needs::home()));
    "I put up a card with what you can feed me right now.".into()
}
