//! What the window can do itself, told to the gateway with each question (docs/one-product.md, step 3). The gateway thinks; when
//! a question needs one of these, it gives the question back, and this program's own mind answers it with the ability.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Our own, in the words by which a question finds them. `""`: the gateway has its own for it.
const OURS: [(&str, &str); 26] = [
    ("calendar_agent.py", "What is on in their own calendar, whether they are free, and putting dates into it."),
    ("chance_agent.py", "Draw lots, teams, an order, dice, a coin or a number by real chance."),
    ("change_file_agent.py", "Change a Word, Excel, PowerPoint or text file they gave or that was made for them."),
    ("controller_shelf_agent.py", "Run a controller they built on this computer for one of their programs."),
    ("draft_mail_agent.py", "Write a mail or an answer to one: it stands ready, and they send it themselves."),
    ("file_away_agent.py", "Rename their files or move them into folders. They see the list first and say yes."),
    ("files_agent.py", ""),
    ("find_agent.py", "Find a fact, a figure or a thing of their own life or work in their own files: contracts, bills, letters, lists, notes, tables."),
    ("this_computer_agent.py", "How much room there is on this computer's disk, and how full its battery is."),
    ("keep_an_eye_agent.py", "Keep an eye on something: an ability looks again and again by itself and tells them when something is wrong; what is being watched, and stopping it."),
    ("fill_form_agent.py", "Fill in a form of theirs, a PDF or a scan."),
    ("lead_agent.py", "Give a job to their other computers and bring the answers back."),
    ("long_job_agent.py", "A reminder or timer that rings here or on their phone; a job that takes long, comes again at a time, or runs when something lands in a folder; how such jobs stand, changing or stopping one."),
    ("make_file_agent.py", "Make a file they can open and pass on: Word, Excel, PowerPoint, PDF, text, a text read aloud, a photo or a film made smaller."),
    ("past_talks_agent.py", "What the two of you said, found or decided in earlier talks."),
    ("photo_agent.py", "Change or mend their photos, a collage, or a picture of words such as an invitation."),
    ("press_button_agent.py", "Press a button or do a step in the program they have open in front of them."),
    ("purpose_agent.py", "They say what you are for, or give you a name."),
    ("read_file_agent.py", "Read a PDF, photo, Word or Excel file, text or recording they gave you."),
    ("shelf_agent.py", "Keep skills from a link or a SKILL.md, give them to their other AI tools, and what their AI accounts have left."),
    ("show_page_agent.py", "Show a picture, chart, table, timer, form or small game right under the answer."),
    ("show_where_agent.py", "Show where a button, switch or menu is in the program they have open, with a mark on it."),
    ("take_back_agent.py", "What you did for them lately, and taking any of it back."),
    ("tidy_agent.py", "Tidy a folder into dated, typed folders, or put it back as it was."),
    ("web_agent.py", ""),
    ("work_it_out_agent.py", "Exact figures out of their files (sums, averages, comparing lists), and running the tests of their code."),
];
/// The Brainstem's own, whose work the gateway does.
const ITS_OWN: [&str; 4] = ["basic_agent.py", "context_memory_agent.py", "manage_memory_agent.py", "learn_new_agent.py"];
/// As many as the gateway takes, and as many letters for each.
const MOST: usize = 60;
const LONG: usize = 300;

/// What a file says about itself first: `"description": "..."`, or the first line of one in brackets.
fn about(text: &str) -> Option<String> {
    let rest = text[text.find("\"description\"")? + 13..].trim_start().strip_prefix(':')?.trim_start().trim_start_matches('(').trim_start();
    let q = rest.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let words = rest[1..].lines().next()?.split(q).next()?.trim_end_matches('\\').trim();
    (!words.is_empty()).then(|| words.chars().take(LONG).collect())
}

fn apart(name: &str) -> String {
    name.chars().flat_map(|c| [c.is_ascii_uppercase().then_some(' '), Some(if c == '_' || c == '-' { ' ' } else { c })]).flatten().collect::<String>().trim().to_string()
}
/// The same lines are judged once: they come with every question.
fn judged(lines: &[String], may_go: impl Fn(&[&str]) -> Option<Vec<bool>>) -> Vec<bool> {
    static LAST: std::sync::Mutex<(Vec<String>, Vec<bool>)> = std::sync::Mutex::new((vec![], vec![]));
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if last.0 != lines {
        let Some(may) = may_go(&lines.iter().map(String::as_str).collect::<Vec<_>>()) else { return vec![] };
        *last = (lines.to_vec(), may);
    }
    last.1.clone()
}

/// The abilities that are loaded here now, those in `dirs`, as the gateway wants them. `may_go`: which of these lines, by which
/// learned ones tell what they are for, hold nothing private.
pub fn here(dirs: &[PathBuf], may_go: impl Fn(&[&str]) -> Option<Vec<bool>>) -> Vec<Value> {
    let mut out: Vec<Value> = vec![];
    for (dir, one) in dirs.iter().flat_map(|d| crate::shelves::list(d).into_iter().filter(|a| a.shelf.is_none()).map(move |a| (d, a))) {
        if ITS_OWN.contains(&one.file.as_str()) { continue; }
        let at: PathBuf = Path::join(dir, &one.file);
        let words = match OURS.iter().find(|(f, _)| *f == one.file) {
            Some((_, "")) => continue,
            Some((_, w)) => w.to_string(),
            None if crate::shelves::shell(&at) => continue,
            None => match std::fs::read_to_string(&at).ok().as_deref().and_then(about) { Some(w) => w, None => continue },
        };
        let plain = one.name.len() <= 64 && one.name.starts_with(|c: char| c.is_ascii_alphabetic()) && one.name.chars().all(|c| c.is_ascii_alphanumeric() || "_-".contains(c));
        if plain && out.iter().all(|o| o["name"] != one.name.as_str()) { out.push(json!({"name": one.name, "description": words})); }
    }
    let (mut out, learned): (Vec<Value>, Vec<Value>) = out.into_iter().partition(|o| OURS.iter().any(|(_, w)| o["description"] == *w));
    if !learned.is_empty() {
        // Its name tells something, too: `DoctorVisits` is read as two words.
        let lines: Vec<String> = learned.iter().map(|o| format!("{}: {}", apart(o["name"].as_str().unwrap_or("")), o["description"].as_str().unwrap_or(""))).collect();
        let may = judged(&lines, may_go);
        out.extend(learned.iter().zip(may).filter(|(_, m)| *m).map(|(o, _)| o.clone()));
    }
    out.truncate(MOST);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_hand_of_ours_is_told_or_left_out_on_purpose() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("agents");
        let files: Vec<String> = crate::shelves::list(&dir).into_iter().map(|a| a.file).collect();
        // The herd's file lies in the person's own home and says it itself.
        for f in &files { assert!(f == "herd_agent.py" || OURS.iter().any(|(o, _)| o == f), "{f}: say here what it is for, or that the gateway has its own"); }
        for (f, w) in OURS { assert!(files.iter().any(|x| x == f) && w.len() <= LONG, "{f}"); }
        let told = here(&[dir], |l| Some(vec![true; l.len()]));
        assert_eq!(told.len(), files.len() - 2);
        assert!(told.iter().any(|h| h["name"] == "Herd" && h["description"].as_str().unwrap().starts_with("Ask one or more")));
    }
    #[test]
    fn a_learned_one_says_it_itself_and_one_that_says_nothing_is_not_told() {
        let dir = std::env::temp_dir().join(format!("hands-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Resting")).unwrap();
        for (f, t) in [("tide_agent.py", "self.name = 'Tide'\nx = {'name': 'Tide', \"description\": (\n   'When the sea is high. ' \n 'More.')}"), ("mute_agent.py", "self.name = 'Mute'"), ("odd_agent.py", "self.name = 'Two words'\n\"description\": \"x\""),
            ("learn_new_agent.py", "self.name = 'LearnNew'\n\"description\": \"x\""), ("Resting/slow_agent.py", "self.name = 'Slow'\n\"description\": \"x\"")] { std::fs::write(dir.join(f), t).unwrap(); }
        assert!(here(&[dir.clone()], |_| None).is_empty(), "nobody could say whether it may go");
        assert_eq!(here(&[dir.clone(), dir.clone()], |l| Some(vec![true; l.len()])), [json!({"name": "Tide", "description": "When the sea is high."})]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
