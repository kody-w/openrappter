//! A reminder on the person's phone too: it goes into the Mac's own Reminders (native/Reminders.swift), and an iPhone with
//! the same iCloud account rings by itself. No server and no account of ours. macOS asks the person once, and only when
//! somebody wants it on the phone; without that yes the reminder stays here, and the calendar file is another way.
use crate::clock::Clock;
use serde_json::{json, Value};
use std::path::Path;

/// For trials and tests, a file in place of the Reminders: `OPENRAPPTER_REMINDERS_FAKE`. What it says of leave (`need`) stands in it.
fn put(v: &Value, ask: bool) -> Option<Value> {
    let Some(f) = std::env::var_os("OPENRAPPTER_REMINDERS_FAKE") else { return if cfg!(test) { None } else { crate::senses::remind(&v.to_string(), ask).and_then(|s| serde_json::from_str(&s).ok()) } };
    let mut all: Value = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
    if all["need"].is_string() { return Some(json!({"need": all["need"]})); }
    let mut one = v.clone(); let id = format!("r{}", all["put"].as_array().map_or(0, Vec::len) + 1); one["id"] = json!(id);
    if !all["put"].is_array() { all["put"] = json!([]); }
    all["put"].as_array_mut()?.push(one); std::fs::write(&f, all.to_string()).ok()?;
    Some(json!({"id": id, "list": "Reminders", "travels": all["here_only"] != true}))
}
/// What macOS is given for this one.
fn told(c: &Clock, now: &(String, String)) -> Value {
    let at = if c.due > 0.0 { crate::record::local(c.due)[..19].replace('T', " ") } else { format!("{} {}:00", c.next(now), c.time) };
    json!({"what": c.words.lines().next().unwrap_or("").trim().chars().take(400).collect::<String>(), "at": at, "weekdays": c.days, "month": c.month, "year": !c.year.is_empty()})
}
/// Puts it there: its name in the Reminders, and what to tell the person.
pub fn remind(c: &Clock, now: &(String, String), ask: bool) -> Result<(String, String), String> {
    const HERE: &str = "It is only on this computer.";
    let v = put(&told(c, now), ask).unwrap_or_else(|| json!({"need": "app"}));
    if let Some(id) = v["id"].as_str() {
        let list = v["list"].as_str().unwrap_or("");
        return Ok((id.into(), if v["travels"] == true { format!("It stands in their list \"{list}\" in Reminders too. An iPhone with the same iCloud account rings by itself.") }
            else { "It stands in Reminders on this Mac, but their lists stay on this Mac, so the phone does not get it. Reminders must be turned on for iCloud, in System Settings under their name.".to_string() }));
    }
    Err(match v["need"].as_str() {
        Some("person") => format!("{HERE} macOS asks the person first whether I may use their Reminders, and nobody is here now."),
        Some("answer") => format!("{HERE} macOS is asking them right now whether I may use their Reminders. When they have answered, stop this one and make it again."),
        Some("settings") => format!("{HERE} I may not use their Reminders. If they want it: System Settings, Privacy & Security, Reminders, turn on OpenRappter. Don't ask twice. The other way to their phone is the Calendar ability with remind_minutes."),
        Some(_) => format!("{HERE} I can use the Reminders only as the app on a Mac. The other way to their phone is the Calendar ability with remind_minutes."),
        None => format!("{HERE} The Reminders did not take it. The other way to their phone is the Calendar ability with remind_minutes."),
    })
}
/// It was stopped here, so the phone need not ring either. True when it is gone there.
pub fn forget(id: &str) -> bool {
    if id.is_empty() { return false; }
    if let Some(f) = std::env::var_os("OPENRAPPTER_REMINDERS_FAKE") {
        let mut all: Value = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
        if let Some(v) = all["put"].as_array_mut() { v.retain(|r| r["id"] != id); }
        std::fs::write(&f, all.to_string()).is_ok()
    } else { !cfg!(test) && crate::senses::unremind(id) }
}
/// This one on the phone too, from the LongJob ability. What to tell the person.
pub fn also(home: &Path, c: &Clock, now: &(String, String), ask: bool) -> String {
    match remind(c, now, ask) { Ok((id, words)) => { crate::clock::on_phone(home, &c.id, &id); words } Err(e) => e }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_reminder_goes_to_the_phone_and_leaves_it_again() {
        let h = std::env::temp_dir().join(format!("phone-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h); std::fs::create_dir_all(h.join("mind")).unwrap();
        let f = h.join("reminders.json"); std::env::set_var("OPENRAPPTER_REMINDERS_FAKE", &f);
        let read = || serde_json::from_slice::<Value>(&std::fs::read(&f).unwrap()).unwrap()["put"].clone();
        let now = ("2026-12-24".to_string(), "10:00".to_string());
        let make = |time: &str, days: &str, date: &str| crate::clock::only_say(&h, crate::clock::plan(&h, "Pay the rent", None, "", &crate::clock::When { time, days, date }, &now).unwrap()).unwrap();
        let once = make("18:00", "", ""); assert!(also(&h, &once, &now, true).contains("iPhone"));
        assert_eq!((read()[0]["what"].as_str(), read()[0]["at"].as_str(), &read()[0]["weekdays"], &read()[0]["year"]), (Some("Pay the rent"), Some("2026-12-24 18:00:00"), &json!([]), &json!(false)));
        also(&h, &make("8", "Monday, Thursday", ""), &now, true); assert_eq!((read()[1]["at"].as_str(), &read()[1]["weekdays"]), (Some("2026-12-28 08:00:00"), &json!([1, 4])));
        also(&h, &make("9", "last day of the month", ""), &now, true); assert_eq!((read()[2]["at"].as_str(), &read()[2]["month"]), (Some("2026-12-31 09:00:00"), &json!([31])));
        let soon = crate::clock::soon(&h, "Bread", None, "", "20").unwrap(); also(&h, &soon, &now, true); assert_eq!(read()[3]["at"].as_str().unwrap().len(), 19, "{}", read()[3]);
        // Stopped here, it is gone there; the others stay.
        assert!(crate::clock::stop(&h, &once.id)); assert_eq!(read().as_array().unwrap().len(), 3); assert!(read().as_array().unwrap().iter().all(|r| r["id"] != "r1"));
        // Without leave it stays here, and the words say so.
        for (need, w) in [("person", "nobody is here"), ("answer", "right now"), ("settings", "System Settings"), ("app", "Calendar ability")] { std::fs::write(&f, json!({"need": need}).to_string()).unwrap(); let c = make("19", "", ""); assert!(also(&h, &c, &now, true).contains(w)); assert!(crate::clock::get(&h, &c.id).unwrap().phone.is_empty()); }
        std::fs::write(&f, r#"{"here_only": true}"#).unwrap(); assert!(also(&h, &make("19", "", ""), &now, true).contains("does not get it"));
        std::env::remove_var("OPENRAPPTER_REMINDERS_FAKE"); let _ = std::fs::remove_dir_all(&h);
    }
}
