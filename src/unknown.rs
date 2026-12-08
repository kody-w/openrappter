//! A word the app does not know never opens the creature. Before this, `openrappter --help` (or any mistyped word)
//! fell through every door and started a second face on the screen.

/// Every word some part of the app reads. A test checks this list against the code, so a new word cannot be forgotten.
pub const KNOWN: &[&str] = &["--account","--accounts","--add","--agents","--apply","--at-sign-in","--box","--brainstem","--caller","--card","--chats","--check","--depth","--details","--doing","--drop","--dry","--env-from","--export","--find","--folder","--format","--give","--go","--home","--hook","--host","--job","--job-answer","--json","--kernel","--knock","--label","--launchd","--layer","--logs","--loop","--max-time","--model","--next-job","--night-school","--night-shift","--no-cone","--no-open","--open","--out","--port","--query","--record","--record-lines","--root","--say","--send","--serve","--shelf","--since","--site","--skills","--speak","--unwatch","--watch","--watch-now","--watches","--speak-to","--statusline","--take-back","--tidy","--to","--undo","--uninstall","--update","--version","--wait","--waiting","--zygote"];

/// None: carry on. Some((code, words)): say the words and leave with that code.
pub fn check(args: &[String]) -> Option<(i32, String)> {
    for a in args.iter().skip(1) {
        if a == "--help" || a == "-h" || a == "help" { return Some((0, help())); }
        let word = a.split('=').next().unwrap_or(a);
        if word.starts_with("--") && word.len() > 2 && !KNOWN.contains(&word) {
            return Some((2, format!("I don't know \"{word}\", so I did nothing.\n\n{}", help())));
        }
    }
    None
}

/// Reached only when no part of the app took the words. The creature opens for a plain start, or with the few words
/// its face reads; any other known word in a mix nobody handles (like `--send --waiting`) does nothing.
pub fn stray(args: &[String]) -> Option<String> {
    const FACE: &[&str] = &["--box", "--serve", "--at-sign-in"];
    let odd: Vec<&str> = args.iter().skip(1).map(|a| a.split('=').next().unwrap_or(a)).filter(|w| w.starts_with("--") && !FACE.contains(w)).collect();
    if odd.is_empty() { None } else { Some(format!("I couldn't do anything with \"{}\", so I did nothing.\n\n{}", odd.join(" "), help())) }
}

pub fn help() -> String {
    ["OpenRappter is a creature on your screen: open the app and ask it in plain words.", "A few things it can also do from here:",
     "  --find       every AI on this computer", "  --tidy       what is left running, with an Undo", "  --record     what happened",
     "  --shelf      the skills it keeps", "  --doing      what each AI is doing now", "  --version    which build this is"].join("\n")
}
