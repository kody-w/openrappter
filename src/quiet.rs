//! Quiet cards: three cards in a row closed without a look means "stop popping up". After that, cards wait for the
//! person instead: nothing shows by itself, and a click on the creature shows what is waiting, one at a time. Doing
//! anything in a card (a button, an answer) is a look and starts the count again. Quiet stays until the person turns
//! pop-ups back on from the creature's menu. Kept in `<home>/quiet.json`, so it survives a restart.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Closed this many times in a row without a look: quiet.
pub const IN_ROW: u32 = 3;

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct Quiet {
    /// Cards that showed by themselves and were closed without a look, in a row.
    pub in_row: u32,
    /// Cards wait for a click on the creature instead of showing by themselves.
    pub quiet: bool,
}

fn file(home: &Path) -> PathBuf { home.join("quiet.json") }

impl Quiet {
    pub fn load(home: &Path) -> Self {
        std::fs::read(file(home)).ok().and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or(Self { quiet: true, in_row: 0 })
    }
    pub fn save(&self, home: &Path) { let _ = std::fs::create_dir_all(home); let _ = std::fs::write(file(home), serde_json::to_vec(self).unwrap_or_default()); }
    /// A card that showed by itself was closed without a look. True when this one made it quiet.
    pub fn dismissed(&mut self) -> bool {
        self.in_row = self.in_row.saturating_add(1);
        let now = !self.quiet && self.in_row >= IN_ROW;
        if now { self.quiet = true; }
        now
    }
    /// The person did something in a card: the count starts again (quiet stays as it is: they chose when to look).
    pub fn engaged(&mut self) { self.in_row = 0; }
    /// The person turned pop-ups back on.
    pub fn resume(&mut self) { *self = Self::default(); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_closed_in_a_row_make_it_quiet_and_a_look_starts_the_count_again() {
        let mut q = Quiet::default();
        assert!(!q.dismissed() && !q.dismissed());
        q.engaged();
        assert!(!q.dismissed() && !q.dismissed() && !q.quiet, "a look between closes starts the count again");
        assert!(q.dismissed() && q.quiet, "the third in a row");
        assert!(!q.dismissed(), "quiet once, not again");
        q.engaged();
        assert!(q.quiet, "looking at what waited does not bring pop-ups back");
        q.resume();
        assert_eq!(q, Quiet::default());
    }

    #[test]
    fn quiet_survives_a_restart() {
        let h = std::env::temp_dir().join(format!("quiet-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        let mut initial = Quiet::load(&h);
        assert!(initial.quiet);
        initial.resume();
        initial.save(&h);
        assert!(!Quiet::load(&h).quiet);
        let mut q = Quiet::default(); for _ in 0..IN_ROW { q.dismissed(); } q.save(&h);
        assert!(Quiet::load(&h).quiet);
        let _ = std::fs::remove_dir_all(&h);
    }
}
