//! What needs no AI (deck card "Some Things Need No AI"): "open my downloads", "open Spotify", and a file by what is known of it (that_file.rs). The door answers it before any
//! AI is asked (one_mind.rs), so it works without internet and at once. Only a whole sentence that can mean one thing is
//! taken; everything else goes on as before. Two of one name: it asks which, and opens neither.
use std::path::{Path, PathBuf};

/// The folders everybody has: what they are called, and where they are.
const KNOWN: &[(&[&str], &str)] = &[
    (&["downloads", "download"], "Downloads"), (&["desktop", "schreibtisch"], "Desktop"), (&["documents", "dokumente"], "Documents"),
    (&["pictures", "bilder"], "Pictures"), (&["movies", "filme"], "Movies"), (&["home", "benutzerordner"], ""),
];

#[derive(Debug, PartialEq)]
pub enum Does { Open(PathBuf, String), Which(String) }

/// What stands after "open" in a sentence that asks for nothing else, in small letters.
pub fn to_open(asked: &str) -> Option<String> {
    let l = asked.trim().trim_end_matches(['.', '!', '?']).to_lowercase();
    if l.len() > 80 || l.contains(['\n', '"', '/', '\\', ',', ';', ':']) { return None; }
    let l = ["please ", "bitte ", "can you ", "could you ", "kannst du "].iter().fold(l.as_str(), |l, p| l.strip_prefix(p).unwrap_or(l));
    let l = [" please", " bitte", " for me"].iter().fold(l, |l, p| l.strip_suffix(p).unwrap_or(l));
    let rest = ["open ", "launch ", "öffne "].iter().find_map(|p| l.strip_prefix(p)).or_else(|| l.strip_suffix(" öffnen"))?.trim();
    let rest = ["my ", "the ", "meine ", "meinen ", "mein ", "die ", "den ", "das "].iter().find_map(|p| rest.strip_prefix(p)).unwrap_or(rest);
    Some(rest.to_string())
}

/// What the sentence asks to open: its name, whether it says that it is a folder, and in which known folder.
fn wanted(asked: &str) -> Option<(String, bool, Option<&'static str>)> {
    let rest = to_open(asked)?; let rest = rest.as_str();
    let (rest, place) = match rest.rsplit_once(" in ") {
        Some((name, at)) => { let at = at.strip_prefix("my ").or(at.strip_prefix("the ")).unwrap_or(at); (name, Some(known(at.strip_suffix(" folder").unwrap_or(at))?)) }
        None => (rest, None),
    };
    let named = ["folder ", "ordner "].iter().find_map(|p| rest.strip_prefix(p)).or_else(|| [" folder", " ordner", "-ordner"].iter().find_map(|p| rest.strip_suffix(p)));
    let name = named.unwrap_or(rest).trim();
    (!name.is_empty()).then(|| (name.to_string(), named.is_some() || place.is_some(), place))
}
pub fn known(name: &str) -> Option<&'static str> { KNOWN.iter().find(|(n, _)| n.contains(&name)).map(|(_, at)| *at) }

/// What lies in a folder under this name, in any case of letters.
fn called(dir: &Path, name: &str) -> Vec<PathBuf> {
    std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path())
        .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase() == name)).collect()
}

/// The programs of this name: "word" is Microsoft Word, when there is no other Word.
fn programs(dirs: &[PathBuf], name: &str) -> Vec<PathBuf> {
    let all: Vec<(String, PathBuf)> = dirs.iter().flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten()).map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "app")).filter_map(|p| Some((p.file_stem()?.to_string_lossy().to_lowercase(), p.clone()))).collect();
    let whole: Vec<PathBuf> = all.iter().filter(|(n, _)| n == name).map(|(_, p)| p.clone()).collect();
    if !whole.is_empty() { return whole.into_iter().take(1).collect(); }   // the first place wins, as for the Mac itself
    all.into_iter().filter(|(n, _)| ["microsoft ", "google ", "adobe "].iter().any(|v| n.strip_prefix(v) == Some(name))).map(|(_, p)| p).collect()
}

/// What to do with the sentence, or None: then it is a question like any other.
pub fn plan(asked: &str, home: &Path, apps: &[PathBuf]) -> Option<Does> {
    let (name, folder, place) = wanted(asked)?;
    if place.is_none() { if let Some(at) = known(&name) {
        let p = home.join(at);
        return p.is_dir().then(|| Does::Open(p, if at.is_empty() { "Your home folder".into() } else { at.into() }));
    } }
    let found = if folder {
        // Only when a folder is meant are the names in these places looked at.
        let places: Vec<&str> = match place { Some(p) => vec![p], None => vec!["Desktop", "Documents", "Downloads", ""] };
        places.into_iter().flat_map(|p| called(&home.join(p), &name)).filter(|p| p.is_dir()).collect()
    } else { programs(apps, &name) };
    let word = |p: &Path| p.file_stem().filter(|_| !folder).or(p.file_name()).unwrap_or_default().to_string_lossy().into_owned();
    match &found[..] {
        [] => None,
        [one] => Some(Does::Open(one.clone(), word(one))),
        more => {
            let at: Vec<String> = more.iter().map(|p| if !folder { word(p) } else { match p.parent().filter(|d| *d != home).and_then(|d| d.file_name()) { Some(d) => d.to_string_lossy().into_owned(), None => "your home folder".into() } }).collect();
            let (last, first) = at.split_last()?;
            Some(Does::Which(if folder { format!("There are {} folders called {}: in {} and in {last}. Which one? Say \"open {} in {last}\".", more.len(), word(&more[0]), first.join(", in "), word(&more[0])) }
                else { format!("Which one, {} or {last}?", first.join(", ")) }))
        }
    }
}

/// Opens it with whatever the person's computer opens such a thing with.
pub fn open(p: &Path) -> bool {
    let with = if cfg!(target_os = "macos") { "/usr/bin/open" } else if cfg!(windows) { "explorer" } else { "xdg-open" };
    let went = std::process::Command::new(with).arg(p).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
    // Explorer says 1 also when it opened the folder.
    went.is_ok_and(|s| s.success() || cfg!(windows))
}

/// The answer, when it needed no AI; what it opened is open then.
pub fn answer(asked: &str) -> Option<String> {
    if let Some(said) = crate::spoke_first::answer(asked) { return Some(said); }
    let home = PathBuf::from(std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?);
    let apps: Vec<PathBuf> = if cfg!(target_os = "macos") { ["/Applications", "/System/Applications", "/System/Applications/Utilities"].iter().map(PathBuf::from).chain([home.join("Applications")]).collect() } else { vec![] };
    Some(match plan(asked, &home, &apps).or_else(|| crate::that_file::plan(asked, &home, crate::jobs::now()))? {
        Does::Which(words) => words,
        Does::Open(p, name) => {
            if !crate::no_ui::allow_or_say(&format!("opened {}", p.display())) { return Some(format!("{name} is open.")); }
            if open(&p) { format!("{name} is open.") } else { format!("{name} didn't open. Your computer refused it.") }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn world(name: &str) -> (PathBuf, Vec<PathBuf>) {
        let h = std::env::temp_dir().join(format!("at-once-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        for d in ["Downloads", "Desktop/Invoices", "Documents/Invoices", "Documents/Trip", "Apps/Spotify.app", "Apps/Microsoft Word.app", "Apps/Google Maps.app", "Apps/Microsoft Maps.app", "Apps/Notes.app"] { std::fs::create_dir_all(h.join(d)).unwrap(); }
        let a = vec![h.join("Apps")]; (h, a)
    }
    #[test]
    fn a_folder_and_a_program_open_without_an_ai() {
        let (h, a) = world("open");
        for (asked, at) in [("open my downloads", "Downloads"), ("Open Downloads.", "Downloads"), ("Downloads öffnen", "Downloads"), ("can you open the downloads folder please?", "Downloads"),
            ("open the Trip folder", "Documents/Trip"), ("open Invoices in Documents", "Documents/Invoices"), ("open spotify", "Apps/Spotify.app"), ("Öffne Word", "Apps/Microsoft Word.app"), ("launch Notes", "Apps/Notes.app")] {
            match plan(asked, &h, &a) { Some(Does::Open(p, _)) => assert_eq!(p, h.join(at), "{asked}"), x => panic!("{asked}: {x:?}") }
        }
        let _ = std::fs::remove_dir_all(h);
    }
    #[test]
    fn two_of_one_name_are_asked_about() {
        let (h, a) = world("two");
        let Some(Does::Which(w)) = plan("open the folder invoices", &h, &a) else { panic!() };
        assert_eq!(w, "There are 2 folders called Invoices: in Desktop and in Documents. Which one? Say \"open Invoices in Documents\".");
        let Some(Does::Which(w)) = plan("open maps", &h, &a) else { panic!() };
        assert!(w.starts_with("Which one, ") && w.contains("Google Maps") && w.contains("Microsoft Maps"), "{w}");
        let _ = std::fs::remove_dir_all(h);
    }
    #[test]
    fn everything_else_is_a_question_like_any_other() {
        let (h, a) = world("else");
        for asked in ["open", "open the letter from yesterday", "open my downloads and tell me what is in there", "open downloads, then sort it", "what is in my downloads?", "how do I open spotify?", "open a bank account",
            "open frobnicate", "open the frobnicate folder", "open trip", "open ../secrets", "open /etc", "should I open Notes", "show me my downloads"] {
            assert_eq!(plan(asked, &h, &a), None, "{asked}");
        }
        let _ = std::fs::remove_dir_all(h);
    }
}
