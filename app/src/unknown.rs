//! A word the app does not know never opens the creature. Before this, `openrappter --help` (or any mistyped word)
//! fell through every door and started a second face on the screen.

/// Every word some part of the app reads. A test checks this list against the code, so a new word cannot be forgotten.
pub const KNOWN: &[&str] = &["--eye","--may-see","--let-read","--for-later","--did","--where-kept","--login","--look-up","--page-in","--find-in","--read-on","--form","--dates","--show-where","--mark","--press","--paper","--sound","--in","--only","--phone","--photo","--words-in","--file-away","--picture-in","--overview","--alike","--photos-in","--pdf-unseen","--herd-ask","--restore","--no-wait","--all","--connect","--sign-in","--signin","--account","--accounts","--add","--agents","--apply","--at","--at-sign-in","--date","--days","--box","--brainstem","--code","--call","--call-list","--caller","--card","--chats","--check","--depth","--details","--doing","--drop","--dry","--estate","--event","--every","--env-from","--export","--find","--folder","--format","--from","--from-claude","--give","--later","--text","--dry-run","--help","--go","--home","--hook","--host","--job","--job-answer","--json","--keep-chats","--kernel","--knock","--label","--launchd","--layer","--logs","--loop","--max-time","--mind-serve","--back","--grow","--pack","--play","--hatch","--deck","--lead","--here-mind","--model","--next-job","--night-school","--night-shift","--no-cone","--no-open","--open","--out","--port","--query","--record","--record-lines","--root","--say","--send","--serve","--share","--shelf","--since","--site","--skills","--speak","--unwatch","--watch","--watch-now","--watches","--speak-to","--statusline","--take-back","--tidy","--tidy-offers","--ai-leftovers","--tidy-report","--tidy-map","--to","--undo","--uninstall","--unlock-check","--stack","--stack-off","--pair-link","--summon-serve","--context","--shadow-check","--teach-round","--distro-out","--distro-key","--privacy-score","--summon-distro","--update","--version","--wait","--waiting","--yes","--zygote","--report","--cli","--take-in","--show","--hold","--release","--holds","--who","--why","--force","--reason","--max-age","--verify","--sha256","--install","--file","--welcome","--feedback","--pack","--task","--score","--try"];

/// None: carry on. Some((code, words)): say the words and leave with that code.
pub fn check(args: &[String]) -> Option<(i32, String)> {
    if let Some(i) = args.iter().position(|a| a == "--say") {
        if args.get(i + 1).map(|w| w.trim().is_empty() || w.starts_with("--")).unwrap_or(true) {
            return Some((2, SAY_HOW.to_string()));
        }
    }
    // What follows `--grow source <folder>` is another program's command.
    for a in args.iter().skip(1).take_while(|a| *a != "--grow") {
        if a == "--help" || a == "-h" || a == "help" {
            if args.iter().any(|w| w == "--welcome") { return Some((0, WELCOME_HELP.to_string())); }
            if args.iter().any(|w| w == "--feedback") { return None; }
            return Some((0, help()));
        }
        let word = a.split('=').next().unwrap_or(a);
        if word.starts_with("--") && word.len() > 2 && !KNOWN.contains(&word) {
            let w = word.to_lowercase();
            if ["sign", "log", "auth"].iter().any(|k| w.contains(k)) && word != "--logs" {
                return Some((2, format!("I don't know \"{word}\", so I did nothing. Did you mean: openrappter login")));
            }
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

pub const WELCOME_HELP: &str = "Pick a starter pack, watch it work, then hatch it. Each step writes a page you can open.
  openrappter --welcome                          the starter packs
  openrappter --welcome pick <help> <from> [--file <file or folder>]   I pick one for you
  openrappter --welcome watch <pack>             watch it on a sample task (nothing is hatched)
  openrappter --welcome hatch <pack>             hatch it
  openrappter --welcome add <pack>               add another pack
  openrappter --welcome swap <pack>              swap to a different pack
  openrappter --welcome import <path>...         bring your notes (then: import yes or import no)
  openrappter --welcome ask <words>              ask in your own words
  openrappter --welcome stats [--json]           pack runs, time to the first wow, what is waiting
Next: openrappter --welcome";

const SAY_HOW: &str = "Put what you want to ask after --say, like: openrappter --say \"what time is it?\"";

pub fn help() -> String {
    let head = format!("{}: {}", crate::brand::NAME, crate::brand::TAGLINE);
    [head.as_str(), "It lives on your screen: open the app and ask it in plain words.", "A few things it can also do from here:",
     "  --find       every helper on this computer",
     "  login (or --login)  sign in to GitHub Copilot from here (a short code to type on github.com)",
     "  --estate     other Brainstems here; --estate use or copy <port> takes one in",
     "  --tidy       what is left running, with an Undo",
     "  --pack       your other computers: who is here (--pack join, --pack ask <name>)",
     "  --lead <shape> <job>  give a job to your other computers (hive, pack, flock or swarm)",
     "  --grow       what it mended by itself (--grow off, --grow now)",
     "  --record     what happened",
     "  inbox        drafts and plans waiting for your yes (inbox approve 1, inbox edit 1)",
     "  --shelf      the skills it keeps",
     "  --doing      what each helper is doing now",
     "  --welcome    pick a starter pack, watch it, hatch it (--welcome stats: your time to the first wow)",
     "  --say \"...\"  ask it once, from here",
     "  --skills     the skills it has",
     "  --add <link> learn a skill from a file or GitHub link (a .html cartridge is checked first)",
     "  --share <ability>  pack one ability into one .html cartridge to pass on",
     "  --take-in    use the skills your other AI tools have",
     "  --give all   give your skills to your other AI tools (--to <tool>, --dry-run first; --take-back all undoes it)",
     "  --feedback   your own notes on how it went, kept here (--feedback help)",
     "  --next-job   the oldest job waiting for a helper",
     "  --job-answer <id> '<words>'  finish that job",
     "  --report     something is wrong: a report with nothing private in it, to send on GitHub",
     "  --hold <thing> --who <w> --why <y>  say you are changing it (--release, --holds)",
     "  --verify <file> --sha256 <hex>  check a file's fingerprint (--install <file> --to <folder>)",
     "  --cli        use me from a terminal by name (openrappter)",
     "  --uninstall  take it off this computer (keeps what it saved)",
     "  --version    which build this is"].join("\n")
}

#[cfg(test)]
mod say_words {
    use super::*;
    fn a(v: &[&str]) -> Vec<String> { v.iter().map(|s| s.to_string()).collect() }
    #[test]
    fn say_with_nothing_after_says_how() {
        let (code, words) = check(&a(&["openrappter", "--say"])).unwrap();
        assert_eq!(code, 2);
        assert!(words.contains("openrappter --say \""));
        assert!(check(&a(&["openrappter", "--say", "  "])).is_some());
        assert!(check(&a(&["openrappter", "--say", "hello"])).is_none());
        assert!(help().contains("--say"));
    }
}

/// What a plain start (no command) says on a system with no face built in.
pub fn plain_start(os: &str) -> String {
    let first = match os { "windows" => "This face is for Windows.", "macos" => "On a Mac, the OpenRappter app is the face.", _ => "There is no face for this system yet; on a Mac the OpenRappter app is the face." };
    format!("{first} `--serve` runs the front door with no face; `--say '<words>'` talks to its Brainstem once.")
}
