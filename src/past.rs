//! Back and Forward through past asks, the way a browser steps through pages. Read from the chat files the
//! creature already keeps (`chats/openrappter-<day>.json`, one ask and its answer per pair of turns).
//! Nothing new is stored: this only reads.

use serde_json::Value;
use std::path::Path;

#[derive(Clone, Debug, PartialEq)]
pub struct Turn { pub asked: String, pub said: String, pub at: String, pub check: bool }

/// Every past ask, oldest first, across the newest `days` day files.
pub fn read(chats: &Path, days: usize) -> Vec<Turn> {
    let mut files: Vec<_> = std::fs::read_dir(chats).map(|d| d.filter_map(Result::ok).map(|e| e.path())
        .filter(|p| p.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with("openrappter-") && n.ends_with(".json")).unwrap_or(false)).collect()).unwrap_or_default();
    files.sort();
    let skip = files.len().saturating_sub(days);
    let mut out = vec![];
    for f in &files[skip..] {
        let Some(v) = std::fs::read(f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
        let turns = v["turns"].as_array().cloned().unwrap_or_default();
        let mut i = 0;
        while i + 1 < turns.len() {
            let (u, r) = (&turns[i], &turns[i + 1]);
            if u["role"] == "user" && r["role"] == "assistant" {
                let asked = u["content"].as_str().unwrap_or("").trim().to_string();
                if !asked.is_empty() { out.push(Turn { asked, said: r["content"].as_str().unwrap_or("").to_string(), at: u["timestamp"].as_str().unwrap_or("").to_string(), check: u["from"] == "check" }); }
                i += 2;
            } else { i += 1; }
        }
    }
    mark_bursts(&mut out);
    out
}

/// Seconds since 1970 for "YYYY-MM-DDTHH:MM:SS...", None when it will not read.
pub fn secs(at: &str) -> Option<i64> {
    let n = |r: std::ops::Range<usize>| at.get(r).and_then(|x| x.parse::<i64>().ok());
    let (y, m, d, hh, mm, ss) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    let y2 = if m <= 2 { y - 1 } else { y }; let era = y2.div_euclid(400); let yoe = y2 - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1; let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some((era * 146097 + doe - 719468) * 86400 + hh * 3600 + mm * 60 + ss)
}

/// Old files carry no tag: the same words asked again within 60 seconds is a check firing, not a person. Every ask
/// in such a burst is marked. A tag already written is kept.
pub fn mark_bursts(turns: &mut [Turn]) {
    let t: Vec<Option<i64>> = turns.iter().map(|x| secs(&x.at)).collect();
    let mut hit = vec![false; turns.len()];
    for i in 0..turns.len() { for j in i + 1..turns.len() {
        if let (Some(a), Some(b)) = (t[i], t[j]) { if (b - a).abs() <= 60 && turns[i].asked == turns[j].asked { hit[i] = true; hit[j] = true; } }
    } }
    for (x, h) in turns.iter_mut().zip(hit) { if h || names_a_check_folder(&x.asked) { x.check = true; } }
}

/// An ask that names a throwaway check folder (a proof's temp copy) came from a check, not a person.
pub fn names_a_check_folder(asked: &str) -> bool {
    asked.starts_with("[Copilot") || ["/private/tmp/", "/scratchpad/", "/var/folders/"].iter().any(|p| asked.contains(p))
}

/// An answer that only says no AI could be reached, put in plain words for the list.
pub fn no_answer(said: &str) -> bool {
    ["Your accounts have no free help left, and no helper", "I couldn't reach my thinking part", "I can't think of an answer right now"].iter().any(|p| said.starts_with(p))
}

/// One line in the past-asks list: the same words asked on one day shown once.
#[derive(Clone, Debug, PartialEq)]
pub struct Row { pub asked: String, pub said: String, pub day: String, pub times: usize, pub turn: usize }

/// The list, newest first. Repeats on the same day collapse to one row (the newest answer). Asks from checks are
/// left out unless `tests` is true. Read-only: nothing is removed from the files.
pub fn rows(turns: &[Turn], tests: bool) -> Vec<Row> {
    let mut out: Vec<Row> = vec![];
    for (i, t) in turns.iter().enumerate().rev() {
        if t.check && !tests { continue; }
        let day = t.at.get(0..10).unwrap_or("").to_string();
        if let Some(r) = out.iter_mut().find(|r| r.day == day && r.asked == t.asked) { r.times += 1; continue; }
        out.push(Row { asked: t.asked.clone(), said: t.said.clone(), day, times: 1, turn: i });
    }
    out
}

pub const PER_PAGE: usize = 8;
/// How many pages `n` rows make (at least one, so an empty list still shows).
pub fn pages(n: usize) -> usize { n.div_ceil(PER_PAGE).max(1) }
/// The rows on page `p` (0 = newest).
pub fn page(rows: &[Row], p: usize) -> &[Row] { let s = (p * PER_PAGE).min(rows.len()); &rows[s..(s + PER_PAGE).min(rows.len())] }

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/// "Today", "Yesterday" or "Dec 8" for a day stamp, seen from `today`.
pub fn day_label(day: &str, today: &str) -> String {
    if day == today { return "Today".into(); }
    if let (Some(a), Some(b)) = (secs(&format!("{day}T00:00:00")), secs(&format!("{today}T00:00:00"))) { if b - a == 86400 { return "Yesterday".into(); } }
    match (day.get(5..7).and_then(|m| m.parse::<usize>().ok()), day.get(8..10).and_then(|d| d.parse::<u32>().ok())) {
        (Some(m), Some(d)) if (1..=12).contains(&m) => format!("{} {d}", MONTHS[m - 1]), _ => "Earlier".into() }
}

/// The list heading: "Your asks today: 14", or "Your asks: 40" when nothing was asked today.
pub fn list_heading(rows: &[Row], today: &str) -> String {
    let n: usize = rows.iter().filter(|r| r.day == today).map(|r| r.times).sum();
    if n > 0 { format!("Your asks today: {n}") } else { format!("Your asks: {}", rows.iter().map(|r| r.times).sum::<usize>()) }
}

/// One line of words cut to `n` characters, with "…" when cut.
pub fn one_line(s: &str, n: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= n { flat } else { format!("{}\u{2026}", flat.chars().take(n.saturating_sub(1)).collect::<String>()) }
}

/// The short line under an ask: the answer's start, and "asked 5 times" when it repeats.
pub fn preview(r: &Row) -> String {
    let p = if no_answer(&r.said) { "No answer: the AI was not reachable then".to_string() } else { one_line(&r.said, 90) };
    if r.times > 1 { format!("{p} (asked {} times)", r.times) } else { p }
}

/// The page as plain text, the way the card shows it: heading, day groups, rows, paging.
pub fn render(rows: &[Row], p: usize, today: &str, hidden: usize) -> String {
    let mut out = vec![list_heading(rows, today)];
    let mut last = String::new();
    for r in page(rows, p) {
        if r.day != last { out.push(format!("-- {} --", day_label(&r.day, today))); last = r.day.clone(); }
        out.push(format!("* {}", one_line(&r.asked, 60)));
        out.push(format!("    {}", preview(r)));
    }
    out.push(format!("Page {} of {}", p + 1, pages(rows.len())));
    if hidden > 0 { out.push(format!("{hidden} test asks hidden")); }
    out.join("\n")
}

/// The history page's data (the frame's JSON payload): the heading, this page's rows grouped by day, paging, the
/// test-ask toggle, and the opened ask when there is one. Each row's `n` is its key for the seal.
pub fn data(turns: &[Turn], p: usize, tests: bool, open: Option<usize>, today: &str) -> serde_json::Value {
    let rows = rows(turns, tests);
    let n = pages(rows.len());
    let p = p.min(n - 1);
    let hidden = if tests { 0 } else { turns.iter().filter(|t| t.check).count() };
    let list: Vec<serde_json::Value> = page(&rows, p).iter().map(|r| serde_json::json!({
        "n": r.turn, "asked": one_line(&r.asked, 120), "preview": preview(r), "day": day_label(&r.day, today), "times": r.times })).collect();
    let opened = open.and_then(|i| turns.get(i).map(|t| serde_json::json!({"n": i, "asked": t.asked, "said": t.said, "day": day_label(t.at.get(0..10).unwrap_or(""), today)})));
    serde_json::json!({"heading": list_heading(&rows, today), "rows": list, "page": p + 1, "pages": n,
        "older": p + 1 < n, "newer": p > 0, "tests": tests, "hidden": hidden, "open": opened,
        "empty": rows.is_empty() && hidden == 0})
}

/// The seal keys the data says to show, in order: the opened ask alone, or the page's rows.
pub fn keys(d: &serde_json::Value) -> Vec<String> {
    if let Some(n) = d["open"]["n"].as_u64() { return vec![n.to_string()]; }
    d["rows"].as_array().map(|a| a.iter().filter_map(|r| r["n"].as_u64().map(|n| n.to_string())).collect()).unwrap_or_default()
}

/// "Back" and "Forward" from position `i` in `n` turns (n-1 = newest). None when there is nowhere to go.
pub fn back(i: usize) -> Option<usize> { i.checked_sub(1) }
pub fn forward(i: usize, n: usize) -> Option<usize> { (i + 1 < n).then_some(i + 1) }

/// The plain heading for a turn: "Ask 3 of 12, Dec 8" (the day only; files are kept per day).
pub fn heading(i: usize, n: usize, at: &str) -> String {
    const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let when = match (at.get(5..7).and_then(|m| m.parse::<usize>().ok()), at.get(8..10).and_then(|d| d.parse::<u32>().ok())) {
        (Some(m), Some(d)) if (1..=12).contains(&m) => format!(", {} {d}", M[m - 1]), _ => String::new() };
    format!("Ask {} of {n}{when}", i + 1)
}

/// The saved chats that ship inside the app: the basics, answered with no model (Shared Presents).
pub fn starter() -> Vec<Turn> {
    let v: serde_json::Value = serde_json::from_str(include_str!("../starter/openrappter-starter.json")).unwrap_or_default();
    let t = v["turns"].as_array().cloned().unwrap_or_default();
    t.chunks(2).filter_map(|p| match p { [u, a] if u["role"] == "user" && a["role"] == "assistant" =>
        Some(Turn { asked: u["content"].as_str()?.into(), said: a["content"].as_str()?.into(), at: u["timestamp"].as_str().unwrap_or("").into(), check: false }), _ => None }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn t(asked: &str, at: &str) -> Turn { Turn { asked: asked.into(), said: format!("answer to {asked}"), at: at.into(), check: false } }

    #[test]
    fn copilot_asks_are_test_asks_and_failures_read_plainly() {
        let mut turns = vec![t("[Copilot, handling a card for Sam] Install Node?", "2026-12-12T10:00:00Z"), t("weather", "2026-12-12T11:00:00Z")];
        turns[1].said = "Your accounts have no free help left, and no helper is on this computer.".into();
        mark_bursts(&mut turns);
        assert!(turns[0].check && !turns[1].check);
        let r = rows(&turns, false);
        assert_eq!(r.len(), 1);
        assert_eq!(preview(&r[0]), "No answer: the AI was not reachable then");
    }

    #[test]
    fn groups_newest_first_and_collapses_repeats_per_day() {
        let turns = vec![t("hi", "2026-12-08T10:00:00Z"), t("weather", "2026-12-09T09:00:00Z"), t("weather", "2026-12-09T12:00:00Z"), t("weather", "2026-12-09T15:00:00Z"), t("time", "2026-12-10T08:00:00Z")];
        let r = rows(&turns, false);
        assert_eq!(r.iter().map(|x| (x.asked.as_str(), x.times)).collect::<Vec<_>>(), vec![("time", 1), ("weather", 3), ("hi", 1)]);
        assert_eq!(r[1].turn, 3, "the newest of the repeats is the one opened");
        assert!(preview(&r[1]).ends_with("(asked 3 times)"));
        assert_eq!(day_label("2026-12-10", "2026-12-10"), "Today");
        assert_eq!(day_label("2026-12-09", "2026-12-10"), "Yesterday");
        assert_eq!(day_label("2026-12-08", "2026-12-10"), "Dec 8");
        assert_eq!(day_label("2026-11-30", "2026-12-01"), "Yesterday");
        assert_eq!(list_heading(&r, "2026-12-10"), "Your asks today: 1");
        assert_eq!(list_heading(&r, "2026-12-11"), "Your asks: 5");
    }

    #[test]
    fn same_words_on_two_days_stay_two_rows() {
        let r = rows(&[t("hi", "2026-12-08T10:00:00Z"), t("hi", "2026-12-09T10:00:00Z")], false);
        assert_eq!(r.len(), 2);
    }

    #[test]
    fn pages_of_eight() {
        let turns: Vec<Turn> = (0..19).map(|i| t(&format!("q{i}"), &format!("2026-12-09T10:{i:02}:00Z"))).collect();
        let r = rows(&turns, false);
        assert_eq!(pages(r.len()), 3);
        assert_eq!(page(&r, 0).len(), 8); assert_eq!(page(&r, 2).len(), 3); assert_eq!(page(&r, 9).len(), 0);
        assert_eq!(page(&r, 0)[0].asked, "q18");
        assert_eq!(pages(0), 1);
        assert!(render(&r, 0, "2026-12-09", 0).starts_with("Your asks today: 19\n-- Today --\n* q18"));
    }

    #[test]
    fn checks_hidden_by_default_and_shown_on_toggle() {
        let mut turns = vec![t("hi", "2026-12-09T10:00:00Z"), t("ping", "2026-12-09T11:00:00Z"), t("ping", "2026-12-09T11:00:30Z"), t("ping", "2026-12-09T13:00:00Z")];
        turns.push(Turn { check: true, ..t("tagged", "2026-12-09T14:00:00Z") });
        mark_bursts(&mut turns);
        assert_eq!(turns.iter().map(|x| x.check).collect::<Vec<_>>(), vec![false, true, true, false, true], "a ping two hours later is a person");
        let shown = rows(&turns, false);
        assert_eq!(shown.iter().map(|x| (x.asked.as_str(), x.times)).collect::<Vec<_>>(), vec![("ping", 1), ("hi", 1)]);
        let all = rows(&turns, true);
        assert_eq!(all.iter().map(|x| (x.asked.as_str(), x.times)).collect::<Vec<_>>(), vec![("tagged", 1), ("ping", 3), ("hi", 1)]);
        assert_eq!(turns.len(), 5, "nothing is removed");
        let mut tmp = vec![t("check /private/tmp/x/customers.csv", "2026-12-09T10:00:00Z"), t("check my sheet", "2026-12-09T11:00:00Z")];
        mark_bursts(&mut tmp);
        assert_eq!(tmp.iter().map(|x| x.check).collect::<Vec<_>>(), vec![true, false]);
    }

    #[test]
    fn reads_the_check_tag_and_old_bursts_from_files() {
        let d = std::env::temp_dir().join(format!("past-test-{}", std::process::id())); let _ = std::fs::create_dir_all(&d);
        let doc = serde_json::json!({"turns": [
            {"role": "user", "content": "real", "timestamp": "2026-12-09T10:00:00Z"}, {"role": "assistant", "content": "a"},
            {"role": "user", "content": "probe", "timestamp": "2026-12-09T10:01:00Z", "from": "check"}, {"role": "assistant", "content": "a"},
            {"role": "user", "content": "burst", "timestamp": "2026-12-09T10:02:00Z"}, {"role": "assistant", "content": "a"},
            {"role": "user", "content": "burst", "timestamp": "2026-12-09T10:02:10Z"}, {"role": "assistant", "content": "a"}]});
        std::fs::write(d.join("openrappter-2026-12-09.json"), doc.to_string()).unwrap();
        let turns = read(&d, 30);
        assert_eq!(turns.iter().map(|x| x.check).collect::<Vec<_>>(), vec![false, true, true, true]);
        assert_eq!(rows(&turns, false).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn data_names_the_page_rows_and_their_keys() {
        let turns: Vec<Turn> = (0..10).map(|i| t(&format!("q{i}"), &format!("2026-12-09T10:{i:02}:00Z"))).collect();
        let d = data(&turns, 0, false, None, "2026-12-10");
        assert_eq!(d["heading"], "Your asks: 10"); assert_eq!(d["pages"], 2); assert_eq!(d["older"], true);
        assert_eq!(d["rows"][0]["day"], "Yesterday");
        assert_eq!(keys(&d), (2..10).rev().map(|i| i.to_string()).collect::<Vec<_>>());
        let d2 = data(&turns, 5, false, None, "2026-12-10");
        assert_eq!(d2["page"], 2, "a page past the end shows the last page"); assert_eq!(keys(&d2), vec!["1", "0"]);
        assert_eq!(keys(&data(&turns, 0, false, Some(3), "2026-12-10")), vec!["3"]);
    }

    #[test]
    fn one_line_cuts_and_flattens() {
        assert_eq!(one_line("a\n  b", 10), "a b");
        assert_eq!(one_line("abcdefghijk", 5), "abcd\u{2026}");
        assert_eq!(secs("1970-01-02T00:00:01Z"), Some(86401));
    }
}
