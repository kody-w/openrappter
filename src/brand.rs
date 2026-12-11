//! The name people see. The program, its folder (`OpenRappter.app`), its bundle id and its home folder keep the old
//! name so an installed copy updates in place; only the words on screen change.
pub const NAME: &str = "OpenRappter Pack";
pub const TAGLINE: &str = "One raptor answers. A pack gets it done.";

/// What "About" says: who it is and what the pack words mean, in plain words.
pub fn about() -> String {
    format!("{TAGLINE}\n\nThe alpha is the helper you talk to. Scouts go out and do the work, watchers check it, and the den \
             is this computer, where everything it keeps stays.\n\nVersion {}", crate::version::VERSION)
}
