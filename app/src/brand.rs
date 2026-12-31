//! The name people see. The program, its folder (`OpenRappter.app`), its bundle id and its home folder keep the old
//! name so an installed copy updates in place; only the words on screen change.
pub const NAME: &str = "OpenRappter";
pub const TAGLINE: &str = "The AI that eats other AIs. Specialization is for insects.";
/// The family saying (brand/FAMILY.md). It always comes first, before the tagline.
pub const SAYING: &str = "Your AI lives on.";
/// The credit line: credit points down only, to what OpenRappter is built on (brand/STACK.md).
pub const CREDIT: &str = "Built on RAPP \u{b7} Brainstem inside \u{b7} RarKeeper inside";

/// What "About" says: who it is and what the pack words mean, in plain words.
pub fn about() -> String {
    format!("{SAYING}\n{TAGLINE}\n\nThe alpha is the helper you talk to. Scouts go out and do the work, watchers check it, and the den \
             is this computer. Everything it learns about you is kept in your Brainstem in plain files you own, so removing this \
             app loses nothing.\n\n{CREDIT}\nVersion {}", crate::version::VERSION)
}
