//! "Open the rappter": the one time the creature asks for what it needs on a Mac, and the one card it shows if it
//! later loses something. The owner's rule (2026-12-05): ask once, then never again; a lost permission is exactly one
//! card to fix it, never a broken feature. Pure logic here; the Mac face reads the real states and draws the screens.
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Perm { Microphone, Screen, Accessibility }

pub const ALL: [Perm; 3] = [Perm::Microphone, Perm::Screen, Perm::Accessibility];

impl Perm {
    /// The plain name, as System Settings shows it.
    pub fn name(self) -> &'static str {
        match self { Perm::Microphone => "Microphone", Perm::Screen => "Screen Recording", Perm::Accessibility => "Accessibility" }
    }
    /// What it lets the creature do, in plain words.
    pub fn lets_me(self) -> &'static str {
        match self {
            Perm::Microphone => "hear you when you hold the keys and talk",
            Perm::Screen => "look at your screen when you ask about what's on it",
            Perm::Accessibility => "hear the hold keys from any app, and type or click for you when you ask",
        }
    }
    /// The word used in `OPENRAPPTER_PERMS_FAKE` and in logs.
    pub fn key(self) -> &'static str { match self { Perm::Microphone => "mic", Perm::Screen => "screen", Perm::Accessibility => "ax" } }
    /// Where to fix it in System Settings.
    pub fn settings_url(self) -> &'static str {
        match self {
            Perm::Microphone => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
            Perm::Screen => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            Perm::Accessibility => "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
        }
    }
}

/// What the creature has right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Granted { pub mic: bool, pub screen: bool, pub ax: bool }

impl Granted {
    pub fn has(&self, p: Perm) -> bool { match p { Perm::Microphone => self.mic, Perm::Screen => self.screen, Perm::Accessibility => self.ax } }
    /// `OPENRAPPTER_PERMS_FAKE`: a comma list of what is granted ("mic,screen,ax", or "none").
    pub fn parse(s: &str) -> Granted {
        let has = |k: &str| s.split(',').any(|w| w.trim() == k);
        Granted { mic: has("mic"), screen: has("screen"), ax: has("ax") }
    }
}

/// The one screen or card to show, if any.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Show {
    /// Never opened: the one "Open the rappter" screen, listing all three.
    Open,
    /// Opened before, and this one is now missing: one card to fix it.
    Fix(Perm),
}

/// The whole rule: before opening, the one screen; after, never ask again, except one card for the first thing lost.
pub fn what_to_show(opened: bool, g: Granted) -> Option<Show> { what_to_show_unless(opened, g, &[]) }

/// The same, leaving out what the person put off with "Later" (until the app next starts). Every card has a Later.
pub fn what_to_show_unless(opened: bool, g: Granted, later: &[Show]) -> Option<Show> {
    // The microphone is optional: OpenRappter works fully without it, so a missing microphone never brings a card.
    let s = if !opened { Some(Show::Open) } else { ALL.iter().copied().filter(|p| *p != Perm::Microphone).find(|p| !g.has(*p)).map(Show::Fix) };
    s.filter(|s| !later.contains(s))
}

/// The fix card's title and line.
pub fn fix_words(p: Perm) -> (String, String) {
    let short = match p { Perm::Microphone => "hear you", Perm::Screen => "see your screen", Perm::Accessibility => "hear the hold keys" };
    (format!("I can't {short} any more"), format!("macOS turned off {} for me. Turn it back on and I'll {} again.", p.name(), p.lets_me()))
}

/// Opened is one small file: once it exists, the creature never shows the opening screen again.
pub fn opened(root: &Path) -> bool { root.join("opened").exists() }
pub fn mark_opened(root: &Path) -> std::io::Result<()> { std::fs::create_dir_all(root)?; std::fs::write(root.join("opened"), b"opened\n") }
