//! The night shift (tidy one folder). It is off until the person
//! turns it on through a card; it runs inside the running creature between 1 and 5 at night, once a night, and
//! leave one card for the morning. The real work is in an agent file (tidy_agent.py), run alone.
//! Settings live in `<home>/nightly.json`.
use crate::driver::MindLink;
use crate::jobs::{now, run_agent};
use crate::needs::{home as user_home, Need, NeedOption, NeedsQueue};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Shift { #[serde(default)] pub on: bool, #[serde(default)] pub folder: Option<String>, #[serde(default)] pub last_night: Option<String> }
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Nightly {
    #[serde(default)] pub shift: Shift,
    /// The Brainstem agents folder (where its agent files live). Default: the creature's own Brainstem.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub agents: Option<String>,
    #[serde(default)] pub offered: bool,
}

impl Nightly {
    pub fn load(home: &Path) -> Self { std::fs::read(home.join("nightly.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
    pub fn save(&self, home: &Path) {
        let p = home.join("nightly.json"); let _ = std::fs::create_dir_all(home);
        let tmp = p.with_extension("tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap_or_default()).is_ok() { let _ = std::fs::rename(&tmp, &p); }
    }
    pub fn folder(&self) -> PathBuf { self.shift.folder.as_ref().map(PathBuf::from).unwrap_or_else(|| user_home().join("Downloads")) }
    pub fn agents(&self) -> PathBuf {
        self.agents.as_ref().map(PathBuf::from).unwrap_or_else(crate::brainstem::agents_dir)
    }
    /// The agents folder for an OpenRappter home: the one set here, else that home's Brainstem's (brainstem.rs).
    pub fn agents_in(&self, home: &Path) -> PathBuf {
        self.agents.as_ref().map(PathBuf::from).unwrap_or_else(|| crate::brainstem::agents_dir_for_home(home))
    }
}

/// Today's date and the hour, on this computer's clock.
pub fn local_now() -> (String, u32) {
    #[cfg(not(windows))]
    if let Ok(o) = std::process::Command::new("date").arg("+%Y-%m-%d %H").output() {
        let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
        if let Some((d, h)) = s.split_once(' ') { if let Ok(h) = h.parse() { return (d.into(), h); } }
    }
    let secs = now() as i64; let days = secs.div_euclid(86400);
    let z = days + 719468; let era = z.div_euclid(146097); let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153; let day = doy - (153 * mp + 2) / 5 + 1; let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    (format!("{year:04}-{month:02}-{day:02}"), (secs.rem_euclid(86400) / 3600) as u32)
}

/// Is it the night window, and has tonight's run not happened yet?
pub fn due(on: bool, last_night: &Option<String>, today: &str, hour: u32) -> bool { on && (1..5).contains(&hour) && last_night.as_deref() != Some(today) }

fn add_card(home: &Path, need: &Need) { NeedsQueue::new(Some(home.join("needs"))).add(need); }

/// Tidy the folder now. One proud card (Open, Undo) if anything was filed. Returns the plain line.
pub fn shift_now(home: &Path) -> Result<String, String> {
    let n = Nightly::load(home);
    let folder = n.folder();
    let receipts = home.join("receipts").join("tidy");
    let r = run_agent(home, "tidy_agent.py", &json!({"action": "tidy", "folder": folder, "receipts": receipts,
        "min_age_minutes": std::env::var("OPENRAPPTER_TIDY_MIN_AGE").ok().and_then(|s| s.parse::<f64>().ok()).unwrap_or(10.0)}))?;
    let line = r["line"].as_str().unwrap_or("").to_string();
    if r["ok"] != json!(true) { return Err(line); }
    let filed = r["filed"].as_u64().unwrap_or(0);
    if filed > 0 {
        let receipt = r["receipt"].as_str().unwrap_or("");
        let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "tidy", &line).undo(&format!("nightly:undo:{receipt}")).refs(&[receipt.to_string()]));
        let id = format!("night-shift-{}", Path::new(receipt).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
        add_card(home, &Need::new(&id, &line, vec![
            NeedOption::new("Open").action(&format!("open:{}", folder.display())),
            NeedOption::new("Undo").action(&format!("nightly:undo:{receipt}")),
            NeedOption::new("Thanks").action("nightly:thanks:"),
        ]).source("openrappter-nightly").created(now()));
    }
    Ok(line)
}

/// A borrowed mind's answer to a draft job.
#[allow(unused_variables)]
pub fn finish_draft(home: &Path, job: &crate::jobs::Job, said: &str) -> Result<String, String> {
    #[allow(unreachable_code)] Err("Nothing to finish for that job.".into())
}

/// Card actions the creature carries out itself (jobs and night cards).
pub fn is_own_card(action: &str) -> bool {
    #[allow(unused_mut)] let mut kinds = vec!["jobs:", "nightly:", "shelf:", "accounts:", "doing:", "estate:", "feed:"];
    kinds.iter().any(|k| action.starts_with(k))
}

/// What the person pressed on a night card. Returns the plain line to show.
pub fn apply(home: &Path, action: &str) -> Option<String> {
    let mut parts = action.splitn(3, ':');
    let (Some(kind), Some(verb), rest) = (parts.next(), parts.next(), parts.next().unwrap_or("")) else { return None };
    let mut n = Nightly::load(home);
    let r = match (kind, verb) {
        ("nightly", "undo") => {
            let l = run_agent(home, "tidy_agent.py", &json!({"action": "undo", "receipt": rest})).ok().and_then(|v| v["line"].as_str().map(String::from));
            if let Some(l) = &l { let _ = crate::record::log_in(home, &crate::record::Event::new("you", "tidy", &format!("Undid a tidy: {l}")).refs(&[rest.to_string()])); }
            l
        }
        // The skills shelf: one press gives, one press takes back. Nobody types anything.
        ("shelf", "give") => crate::shelf::give(home, &crate::needs::home(), if rest.is_empty() { "all" } else { rest }).ok().map(|(n, _)| crate::shelf::gave_words(n)),
        ("shelf", "take-back") => Some(crate::shelf::took_words(crate::shelf::take_back(home, &crate::needs::home(), if rest.is_empty() { "all" } else { rest }))),
        // A job an AI left running: one press stops it. Leaving it is also an answer.
        ("doing", "stop") => Some(crate::doing::stop(home, rest)),
        ("doing", "leave") => Some("Left running.".into()),
        ("nightly", "shift-on") => { n.shift.on = true; n.save(home); Some(format!("I'll tidy {} each night. Undo is always one press.", n.folder().display())) }
        _ => None,
    };
    r
}

/// The two offers, made once, after the creature has been around for a while. Both are off until the person says yes.
pub fn offer(home: &Path) {
    let mut n = Nightly::load(home);
    if n.offered { return; }
    n.offered = true; n.save(home);
    if !n.shift.on {
        add_card(home, &Need::new("night-offer-shift", "Want me to tidy your Downloads at night? Nothing is ever deleted, and Undo puts it all back.", vec![
            NeedOption::new("Turn on").action("nightly:shift-on:"), NeedOption::new("Not now").action("nightly:no:"),
        ]).source("openrappter-nightly").created(now()));
    }
}

/// One look at the clock: run whatever is due tonight. `busy` is told what is starting.
pub fn tick(home: &Path, link: &dyn MindLink, busy: &dyn Fn(&str)) -> bool {
    let mut ran = false;
    let (today, hour) = local_now();
    let mut n = Nightly::load(home);
    if due(n.shift.on, &n.shift.last_night, &today, hour) {
        n.shift.last_night = Some(today.clone()); n.save(home);
        busy("Busy on its own: tidying"); ran = true;
        let _ = shift_now(home);
    }
    let _ = (link, &today);
    ran
}
