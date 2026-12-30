//! "Open the letter from yesterday", "open the last PDF": a file by what is known of it (deck card "Some Things Need No AI").
//! Part of at_once.rs: no AI, no internet. It looks in Downloads, Desktop and Documents only, and only when a day, "the last"
//! or a whole file name is said. One fits: it opens. Several: it asks which. None: it is a question like any other.
//! Programs and scripts are never opened this way.
use crate::at_once::{known, Does};
use crate::record::at;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const PLACES: [&str; 3] = ["Downloads", "Desktop", "Documents"];
const TEXTS: &[&str] = &["docx", "doc", "pages", "odt", "rtf", "txt", "md"];
const PICTURES: &[&str] = &["jpg", "jpeg", "png", "heic", "gif", "tiff", "webp"];
const FILMS: &[&str] = &["mp4", "mov", "m4v"];
const TABLES: &[&str] = &["xlsx", "xls", "numbers", "csv", "ods"];
const SLIDES: &[&str] = &["pptx", "ppt", "key", "odp"];
const SOUNDS: &[&str] = &["mp3", "m4a", "wav", "aiff"];
const PDF: &[&str] = &["pdf"];
/// What a person calls a kind of file, which files that are, and what may stand in the name of one.
const KINDS: &[(&[&str], &[&[&str]], &[&str])] = &[
    (&["letter", "brief"], &[TEXTS, PDF], &["letter", "brief"]), (&["pdf", "pdf file"], &[PDF], &[]),
    (&["screenshot", "bildschirmfoto"], &[PICTURES], &["screenshot", "screen shot", "bildschirmfoto"]),
    (&["picture", "photo", "image", "bild", "foto"], &[PICTURES], &[]), (&["film", "video", "movie"], &[FILMS], &[]),
    (&["document", "word document", "word file", "text", "dokument"], &[TEXTS], &[]), (&["spreadsheet", "table", "excel file", "tabelle"], &[TABLES], &[]),
    (&["presentation", "slides", "präsentation"], &[SLIDES], &[]), (&["recording", "aufnahme", "song"], &[SOUNDS], &[]),
    (&["file", "download", "datei"], ALL, &[]),
];
const ALL: &[&[&str]] = &[TEXTS, PDF, PICTURES, FILMS, TABLES, SLIDES, SOUNDS];
const LAST: &[&str] = &["last", "latest", "newest", "most recent", "letzte", "letzten", "letztes", "neueste", "neuesten", "neuestes"];
const DAYS: &[(&str, &str)] = &[("monday", "montag"), ("tuesday", "dienstag"), ("wednesday", "mittwoch"), ("thursday", "donnerstag"), ("friday", "freitag"), ("saturday", "samstag"), ("sunday", "sonntag")];
/// Between the thing and its day: "the invoice I downloaded on Monday".
const BETWEEN: &[&str] = &["from", "of", "on", "i", "downloaded", "saved", "made", "wrote", "got", "changed", "edited", "that", "von", "vom", "am"];

struct Asked { what: String, last: bool, day: Option<String>, said: String, place: Option<&'static str> }

/// The day that is meant, as 2026-12-24. A weekday is the last one that is over; today's own name means today.
fn day(word: &str, now: f64, zone: i64) -> Option<String> {
    let back = |n: u32| at(now - f64::from(n) * 86400.0, zone).get(..10).map(String::from);
    match word {
        "today" | "heute" => back(0), "yesterday" | "gestern" => back(1),
        w => { let n = DAYS.iter().position(|d| d.0 == w || d.1 == w)? as u32 + 1; (0..7).filter_map(back).find(|d| crate::factbook::weekday(d) == n) }
    }
}

fn asked(sentence: &str, now: f64, zone: i64) -> Option<Asked> {
    let mut rest = crate::at_once::to_open(sentence)?;
    let place = rest.rsplit_once(" in ").and_then(|(a, at)| Some((a.to_string(), known(at.trim_start_matches("my ").trim_start_matches("the ").trim_end_matches(" folder")).filter(|p| PLACES.contains(p))?)));
    let place = place.map(|(a, p)| { rest = a; p });
    let mut a = Asked { what: String::new(), last: false, day: None, said: String::new(), place };
    let mut words: Vec<&str> = rest.split_whitespace().collect();
    if let Some(w) = words.first().and_then(|w| w.strip_suffix("'s").or(w.strip_suffix("’s"))) { if let Some(d) = day(w, now, zone) { a.day = Some(d); a.said = w.into(); words.remove(0); } }
    if a.day.is_none() { if let Some(d) = words.last().and_then(|w| day(w, now, zone)) {
        a.day = Some(d); a.said = words.pop()?.into();
        while words.len() > 1 && BETWEEN.contains(words.last()?) { words.pop(); }
    } }
    if let Some(l) = LAST.iter().find(|l| words.join(" ").starts_with(&format!("{l} "))) { a.last = true; words.drain(..l.split(' ').count()); }
    a.what = words.join(" ");
    (!a.what.is_empty()).then_some(a)
}

fn ending(p: &Path) -> String { p.extension().unwrap_or_default().to_string_lossy().to_lowercase() }
fn may_open(e: &str) -> bool { ALL.iter().any(|k| k.contains(&e)) }
fn name(p: &Path) -> String { p.file_name().unwrap_or_default().to_string_lossy().into_owned() }

/// The files in these folders, newest first. What is hidden, inside a program's own bundle or very deep is left out.
/// None: there was no time to see all of them, and then "the last one" would be a guess.
fn files(places: &[PathBuf], time: Duration) -> Option<Vec<(f64, PathBuf)>> {
    let (mut line, mut out, end) = (places.iter().map(|p| (p.clone(), 0)).collect::<Vec<_>>(), vec![], Instant::now() + time);
    while let Some((dir, deep)) = line.pop() {
        if Instant::now() >= end { return None; }
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let (p, Ok(kind)) = (e.path(), e.file_type()) else { continue };
            if name(&p).starts_with(['.', '~']) || name(&p) == "node_modules" { continue; }
            // Pages, Numbers and Keynote keep some documents as folders.
            if kind.is_dir() && !may_open(&ending(&p)) { if deep < 5 && p.extension().is_none_or(|x| x.len() > 5 || x.to_string_lossy().contains(' ')) { line.push((p, deep + 1)); } continue; }
            if kind.is_symlink() || !may_open(&ending(&p)) { continue; }
            let when = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0.0, |d| d.as_secs_f64());
            out.push((when, p));
        }
    }
    out.sort_by(|a, b| b.0.total_cmp(&a.0)); Some(out)
}

pub fn plan(sentence: &str, home: &Path, now: f64) -> Option<Does> {
    crate::at_once::to_open(sentence)?;
    // Asked once: it starts a program.
    let zone = crate::record::offset();
    let a = asked(sentence, now, zone)?;
    let whole = a.day.is_none() && !a.last;
    if whole && !may_open(&ending(Path::new(&a.what))) { return None; }
    let kind = KINDS.iter().find(|k| k.0.contains(&a.what.as_str())).filter(|_| !whole);
    let places: Vec<PathBuf> = match a.place { Some(p) => vec![p], None if a.what == "download" => vec!["Downloads"], None => PLACES.to_vec() }.into_iter().map(|p| home.join(p)).collect();
    let on = |f: &(f64, PathBuf)| a.day.as_deref().is_none_or(|d| at(f.0, zone).starts_with(d));
    let of_kind = |f: &(f64, PathBuf)| kind.is_none_or(|k| k.1.iter().any(|e| e.contains(&ending(&f.1).as_str())));
    let all: Vec<(f64, PathBuf)> = files(&places, Duration::from_secs(3))?.into_iter().filter(|f| on(f) && of_kind(f)).collect();
    let low = |f: &(f64, PathBuf)| name(&f.1).to_lowercase();
    let mut fit: Vec<(f64, PathBuf)> = match kind {
        _ if whole => all.into_iter().filter(|f| low(f) == a.what).collect(),
        None => all.into_iter().filter(|f| low(f).contains(&a.what)).collect(),
        // "The letter": the one that is called so. When none is, any that could be one, for a day; never "the last" of those.
        Some(k) => { let named: Vec<_> = all.iter().filter(|f| k.2.iter().any(|w| low(f).contains(w))).cloned().collect(); if named.is_empty() && (k.2.is_empty() || !a.last) { all } else { named } }
    };
    if a.last { fit.truncate(1); }
    let when = |t: f64| { let l = at(t, zone); let (d, h) = (l.get(..10).unwrap_or("").to_string(), l.get(11..16).unwrap_or("").to_string());
        if Some(&d) == day("today", now, zone).as_ref() { format!("from today, {h}") } else if Some(&d) == day("yesterday", now, zone).as_ref() { format!("from yesterday, {h}") } else { format!("from {d}") } };
    match &fit[..] {
        [] => None,
        [(_, p)] if whole => Some(Does::Open(p.clone(), name(p))),
        [(t, p)] => Some(Does::Open(p.clone(), format!("{} ({})", name(p), when(*t)))),
        more if whole => {
            let places: Vec<String> = more.iter().take(4).map(|(_, p)| p.strip_prefix(home).ok().and_then(|r| r.parent()).unwrap_or(Path::new("")).to_string_lossy().replace(['/', '\\'], " \u{203a} ")).collect();
            Some(Does::Which(format!("There are {} files called {}: in {}. Which one? Say \"the last {}\" for the newest.", more.len(), name(&more[0].1), places.join(" and in ") + if more.len() > 4 { " and elsewhere" } else { "" }, name(&more[0].1))))
        }
        more => {
            let list: Vec<String> = more.iter().take(5).map(|(_, p)| name(p)).collect(); let (end, first) = list.split_last()?;
            let rest = more.len() - list.len();
            Some(Does::Which(format!("There are {} from {}: {} and {end}{}. Which one? Say \"open {}\".", more.len(), a.said, first.join(", "), if rest > 0 { format!(", and {rest} more") } else { String::new() }, list[0])))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOON: f64 = 1798203600.0;   // Friday, 25 December 2026, about noon in Europe and morning in America
    fn world(n: &str) -> PathBuf {
        let h = std::env::temp_dir().join(format!("that-file-{n}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        for (f, days) in [("Documents/Post/Letter to Ben.docx", 1.0), ("Documents/Budget.xlsx", 1.0), ("Downloads/Rechnung Wasser.pdf", 1.0), ("Downloads/Tickets.pdf", 0.0), ("Downloads/old.pdf", 30.0), ("Desktop/Photo 1.jpg", 1.0), ("Desktop/Photo 2.jpg", 1.0),
            ("Downloads/setup.command", 0.0), ("Downloads/Tool.app/letter.txt", 1.0), ("Documents/.hidden/letter.docx", 1.0), ("Documents/Lease.pdf", 90.0), ("Downloads/Lease.pdf", 91.0), ("Pictures/letter.png", 1.0)] {
            let p = h.join(f); std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(&p, "x").unwrap();
            let t = std::time::UNIX_EPOCH + Duration::from_secs_f64(NOON - days * 86400.0);
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
        }
        h
    }
    #[test] fn a_file_opens_by_what_is_known_of_it() {
        let h = world("one");
        for (asked, at) in [("open the letter from yesterday", "Documents/Post/Letter to Ben.docx"), ("Please open yesterday's letter.", "Documents/Post/Letter to Ben.docx"), ("öffne den Brief von gestern", "Documents/Post/Letter to Ben.docx"),
            ("open the last pdf", "Downloads/Tickets.pdf"), ("open my latest download", "Downloads/Tickets.pdf"), ("open the pdf I downloaded yesterday", "Downloads/Rechnung Wasser.pdf"), ("open the rechnung from thursday", "Downloads/Rechnung Wasser.pdf"),
            ("open the newest spreadsheet", "Documents/Budget.xlsx"), ("open Photo 2.jpg", "Desktop/Photo 2.jpg"), ("open Lease.pdf in Documents", "Documents/Lease.pdf"), ("open the last lease", "Documents/Lease.pdf")] {
            match plan(asked, &h, NOON) { Some(Does::Open(p, _)) => assert_eq!(p, h.join(at), "{asked}"), x => panic!("{asked}: {x:?}") }
        }
        let Some(Does::Open(_, said)) = plan("open the letter from yesterday", &h, NOON) else { panic!() };
        assert!(said.starts_with("Letter to Ben.docx (from yesterday, "), "{said}");
        assert!(files(&[h.join("Documents")], Duration::ZERO).is_none(), "no time: no guess");
        let _ = std::fs::remove_dir_all(h);
    }
    #[test] fn several_are_asked_about_and_the_rest_is_a_question() {
        let h = world("many");
        let Some(Does::Which(w)) = plan("open the photo from yesterday", &h, NOON) else { panic!() };
        assert!(w.starts_with("There are 2 from yesterday: ") && w.contains("Photo 1.jpg") && w.contains("Say \"open Photo "), "{w}");
        let Some(Does::Which(w)) = plan("open lease.pdf", &h, NOON) else { panic!() };
        assert!(w.contains("2 files called Lease.pdf") && w.contains("in Documents") && w.contains("in Downloads"), "{w}");
        for asked in ["open the letter", "open setup.command", "open the last setup", "open the letter from monday", "open a bank account", "open the door yesterday", "open the presentation from today", "open the letter from yesterday and answer it", "open ../x.pdf"] {
            assert_eq!(plan(asked, &h, NOON), None, "{asked}");
        }
        let _ = std::fs::remove_dir_all(h);
    }
}
