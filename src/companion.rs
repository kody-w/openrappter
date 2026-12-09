//! What happens to an ask before it reaches the mind: naming the creature and "remember that ..." are done here, on
//! this computer, at once; every other ask is sent with the creature's name and the owner's facts in front.
use crate::factbook::FactBook;
use std::path::Path;

#[derive(Debug, Clone, PartialEq)]
pub enum Turn {
    /// Done here; this is the answer.
    Local(String),
    /// Send this to the mind.
    Mind(String),
}

/// `message` is what the creature would send; the person's own words are the part before the note on answer length.
pub fn before_ask(home: &Path, message: &str) -> Turn {
    // A new install offers the GitHub Copilot sign-in once, beside its first answer, as the regular Brainstem does.
    match local_or_mind(home, message) {
        Turn::Local(t) => Turn::Local(match crate::builtins::first_offer(home) { Some(o) => format!("{t} {o}"), None => t }),
        Turn::Mind(m) => { let _ = crate::builtins::first_offer(home); Turn::Mind(m) }
    }
}

fn local_or_mind(home: &Path, message: &str) -> Turn {
    let asked = message.split("\n\nAnswer in under").next().unwrap_or(message);
    // The time and the date come from this device's clock, never a model (it has none and would guess).
    if let Some(t) = crate::still::clock(asked, crate::driver::clock_words()) { return Turn::Local(t); }
    if let Some(n) = crate::name::from_words(asked) {
        let kept = crate::name::set(home, &n).is_ok();
        return Turn::Local(match crate::name::get(home) { Some(n) if kept => format!("I'm {n} now."), _ => "I couldn't keep that name.".into() });
    }
    // The five built-ins answer here, with no account and no mind; with an account pool, every ask goes through switch.
    if let Some(said) = crate::builtins::answer(home, asked) { return Turn::Local(said); }
    let book = FactBook::for_this_mind(home);
    if let Some(said) = crate::factbook::from_words(&book, asked) { return Turn::Local(said); }
    Turn::Mind(format!("{}{}{message}", crate::name::line(home), book.preamble()))
}
