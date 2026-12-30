//! A quote counts only if it is in the source word for word. When the creature answers from the Record and puts a
//! line in quotes, that line must really be in the Record, or the answer is not shown.
//! The matching rules are icm-architect's own (scripts/quotes.py, MIT; court reporters got there first), used as they
//! are: letters and digits only, any case, pieces of a cut quote found in order, a cut may not drop a "not".
//! This file is the only place that knows them.
use std::path::Path;

/// Their `norm`: lower case, apostrophes dropped, everything that is not a letter or digit becomes one space.
pub fn norm(s: &str) -> String {
    let s = s.to_lowercase().replace('’', "'").replace('\'', "");
    s.chars().map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

const NEGATION: &[&str] = &["never", "not", "no", "none", "nothing", "nobody", "without", "cannot", "neither", "nor", "hardly",
    "cant", "dont", "doesnt", "didnt", "isnt", "arent", "wasnt", "werent", "wont", "wouldnt", "shouldnt", "couldnt"];

/// Every line the text puts in double quotes (straight or curly), on one line.
pub fn quoted(text: &str) -> Vec<String> {
    let t = text.replace(['“', '”'], "\"");
    let mut out = vec![];
    for line in t.lines() { let mut parts = line.split('"'); parts.next();
        while let (Some(q), Some(_)) = (parts.next(), parts.next()) { if !q.trim().is_empty() { out.push(q.to_string()); } } }
    out
}

/// Why one quote does not stand against the source, or None when it does. `source` is already `norm`ed.
pub fn wrong(quote: &str, source: &str) -> Option<String> {
    let pieces: Vec<String> = quote.replace('…', "...").split("...").map(norm).filter(|p| !p.is_empty()).collect();
    if pieces.len() > 1 && pieces.iter().any(|p| p.split(' ').count() < 2) { return Some("a piece of a cut quote is too short to check".into()); }
    let mut pos = 0;
    for (k, piece) in pieces.iter().enumerate() {
        let Some(i) = source[pos..].find(piece.as_str()).map(|i| i + pos) else { return Some(format!("not in the Record: {}", piece.chars().take(60).collect::<String>())) };
        // A piece must start and end on whole words.
        let edge = |at: usize| at == 0 || at >= source.len() || source.as_bytes()[at] == b' ' || source.as_bytes()[at - 1] == b' ';
        if !edge(i) || !edge(i + piece.len()) { return Some(format!("not in the Record: {}", piece.chars().take(60).collect::<String>())); }
        if k > 0 && source[pos..i].split(' ').any(|w| NEGATION.contains(&w)) { return Some("a cut drops a \"not\", which changes what was said".into()); }
        pos = i + piece.len();
    }
    None
}

/// The quotes in an answer that do not stand. Quotes of one or two words are names and button labels, not lines.
pub fn failing(answer: &str, source_text: &str) -> Vec<(String, String)> {
    let source = norm(source_text);
    quoted(answer).into_iter().filter(|q| norm(q).split(' ').count() >= 3).filter_map(|q| wrong(&q, &source).map(|why| (q, why))).collect()
}

/// The Record as the creature's mind is given it: one line per event, the words exactly as kept.
pub fn record_lines(home: &Path, secs: f64) -> String {
    crate::record::read_since(home, secs).events.iter().map(|e| format!("{} {}  {}: {}", e.day(), e.time.get(11..16).unwrap_or(""), e.who, e.what)).collect::<Vec<_>>().join("\n")
}

fn told(home: &Path) -> std::path::PathBuf { home.join("record").join(".told-mind") }

/// The mind was just handed Record lines: note when, so its next answer is checked.
pub fn mark_told(home: &Path) { let _ = std::fs::create_dir_all(home.join("record")); let _ = std::fs::write(told(home), format!("{}", crate::jobs::now())); }

pub const REFUSED: &str = "I started to quote your Record, but a line I wrote is not in it, so I am not showing that answer. Ask me again, or open the Record from my menu.";

/// The answer as it may be shown. If the mind read the Record during this ask (since `asked_at`) and then quoted a
/// line that is not in it, the answer is held back and the Record says so.
pub fn checked(home: &Path, answer: &str, asked_at: f64) -> String {
    let when = std::fs::read_to_string(told(home)).ok().and_then(|s| s.trim().parse::<f64>().ok()).unwrap_or(0.0);
    if when < asked_at { return answer.to_string(); }
    let bad = failing(answer, &record_lines(home, 3650.0 * 86400.0));
    if bad.is_empty() { return answer.to_string(); }
    let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "check", &format!("Held back an answer: {} quoted {} not in the Record", bad.len(), if bad.len() == 1 { "line was" } else { "lines were" })));
    REFUSED.to_string()
}

/// `--record-lines [7d|24h|30m]`: the lines for the creature's own mind (plumbing, never typed by a person).
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--record-lines")?;
    let secs = args.get(i + 1).and_then(|s| crate::record::since_secs(s)).unwrap_or(86400.0);
    let lines = record_lines(home, secs);
    mark_told(home);
    if lines.is_empty() { println!("Nothing is in the Record for that time."); return Some(0); }
    println!("These are the Record's own lines. If you repeat one, put it in double quotes exactly as written. Never put words in quotes that are not here.\n{lines}");
    Some(0)
}
