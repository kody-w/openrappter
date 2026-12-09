//! The name the owner gave the creature. Kept in the settings; told to the mind before every ask.
//! Carried over from the Mac app's CreatureName.swift.
use serde_json::json;
use std::path::Path;

const KEY: &str = "creatureName";

pub fn get(home: &Path) -> Option<String> {
    let n = std::env::var("OPENRAPPTER_NAME").ok()
        .or_else(|| crate::settings::get(home, KEY).and_then(|v| v.as_str().map(String::from)))
        .unwrap_or_default().trim().to_string();
    (!n.is_empty()).then_some(n)
}

/// Keep the name (one line, 40 letters at most). An empty name takes it away.
pub fn set(home: &Path, name: &str) -> std::io::Result<()> {
    let n: String = name.trim().replace('\n', " ").chars().take(40).collect();
    crate::settings::set(home, KEY, (!n.is_empty()).then(|| json!(n)))
}

/// The line put before an ask: empty until the owner names it.
pub fn line(home: &Path) -> String {
    get(home).map(|n| format!("(Your owner named you {n}. It is your name: answer to it and use it when asked who you are. You are still the OpenRappter creature in the notch.)\n")).unwrap_or_default()
}

/// "Call yourself Pip", "your name is Pip", "I'll call you Pip": the name asked for, or None.
pub fn from_words(words: &str) -> Option<String> {
    let mut w = words.trim();
    for lead in ["please ", "from now on, ", "from now on ", "ok ", "okay "] {
        if w.to_lowercase().starts_with(lead) { w = w[lead.len()..].trim_start(); }
    }
    let low = w.to_lowercase();
    for p in ["call yourself ", "your name is ", "your new name is ", "i'll call you ", "i will call you ", "i'm calling you ",
              "change your name to ", "rename yourself to ", "rename yourself ", "you are now called ", "you're now called "] {
        if low.starts_with(p) {
            let n = w[p.len()..].trim().trim_end_matches(['.', '!', '?']).trim().trim_matches(['"', '\'']).trim();
            return (!n.is_empty()).then(|| n.to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn other_ways_of_naming() {
        assert_eq!(from_words("Please change your name to Juniper.").as_deref(), Some("Juniper"));
        assert_eq!(from_words("from now on call yourself Moss").as_deref(), Some("Moss"));
        assert_eq!(from_words("Rename yourself to Fern!").as_deref(), Some("Fern"));
        assert_eq!(from_words("Call yourself Pip").as_deref(), Some("Pip"));
        assert_eq!(from_words("please tell me the weather"), None);
        assert_eq!(from_words("What is your name?"), None);
    }
}
