//! One gentle card a day, so the creature comes to its owner (the companion-app lesson: "it texts you first"), with a
//! one-press way to stop them. Morning only, never twice a day, off until the owner turns it on. From CheckIn.swift.
use crate::needs::{Need, NeedOption, NeedsQueue};
use serde_json::json;
use std::path::Path;

/// The "Stop these" button's action.
pub const OFF: &str = "setting:checkin-off";

/// Off until the owner turns it on: nothing is scheduled that they did not ask for.
pub fn on(home: &Path) -> bool { crate::settings::get(home, "checkinOn").and_then(|v| v.as_bool()).unwrap_or(false) }
pub fn turn_on(home: &Path) -> std::io::Result<()> { crate::settings::set(home, "checkinOn", Some(json!(true))) }
pub fn turn_off(home: &Path) -> std::io::Result<()> { crate::settings::set(home, "checkinOn", Some(json!(false))) }

/// Due from 9 to 11 in the morning, once a day, when on.
pub fn due(on: bool, last_day: Option<&str>, today: &str, hour: u32) -> bool { on && (9..12).contains(&hour) && last_day != Some(today) }

pub fn card(today: &str, created: f64, name: Option<&str>) -> Need {
    let title = format!("Good morning{}. Pick today's one thing together?", name.map(|n| format!(", it's {n}")).unwrap_or_default());
    Need::new(&format!("checkin-{today}"), &title, vec![
        NeedOption::new("Yes").rec().action("ask:Good morning. Help me pick the one thing that matters most today. Ask me one short question first."),
        NeedOption::new("Not today"),
        NeedOption::new("Stop these").action(OFF),
    ]).source("checkin").created(created)
}

/// Look once: when a check-in is due, leave its card in the box and note the day. True when a card was left.
pub fn tick(home: &Path) -> bool {
    let (today, hour) = crate::nightly::local_now();
    let last = crate::settings::get(home, "checkinDay").and_then(|v| v.as_str().map(String::from));
    if !due(on(home), last.as_deref(), &today, hour) { return false; }
    let _ = crate::settings::set(home, "checkinDay", Some(json!(today)));
    NeedsQueue::new(Some(home.join("needs"))).add(&card(&today, crate::jobs::now(), crate::name::get(home).as_deref()));
    true
}
