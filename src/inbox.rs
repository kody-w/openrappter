//! `openrappter inbox`: the finished drafts and plans waiting for a yes, read from the Record (the one event log).
//! An item is any pack, draft or plan event that saved files and has no "approved" event for the same files yet.
//!
//!   openrappter inbox                 list them, numbered, oldest first
//!   openrappter inbox approve <n>     say yes to item n (written to the Record; nothing is deleted)
//!   openrappter inbox edit <n>        open item n in $EDITOR (or say where it is), then approve it
//!   openrappter inbox discard <n>     set item n aside (its files stay)
//! <n> is the number shown, or the item's `id` from `--json` ({items:[{id,title,preview,draft,time,files}]}).
use crate::record::{self, Event};
use crate::tell::{json_wanted, short_path, Tell};
use serde_json::json;
use std::path::Path;

const KINDS: &[&str] = &["pack", "hatch", "draft", "plan", "later"];

/// The items waiting, oldest first.
pub fn waiting(home: &Path) -> Vec<Event> { sorted(home).0 }

/// (still waiting, later work approved in the last day). Later work stays in view, marked approved, for 24 hours
/// after the person says yes, so a visit later the same evening (or next morning) still shows what was done for them.
pub fn sorted(home: &Path) -> (Vec<Event>, Vec<Event>) {
    let cut = record::local(crate::jobs::now() - KEEP_SECS);
    let (mut out, mut kept): (Vec<Event>, Vec<Event>) = (vec![], vec![]);
    // In order: a newer run by the same helper on the same files replaces the older one, and an
    // answer (approved, discarded) takes its item away.
    for e in record::read_since(home, 3650.0 * 86400.0).events {
        if e.kind == "approved" || e.kind == "discarded" {
            if e.kind == "approved" && e.time >= cut {
                kept.extend(out.iter().filter(|o| o.refs == e.refs && o.kind == "later").cloned());
            }
            out.retain(|o| o.refs != e.refs);
            continue;
        }
        if !KINDS.contains(&e.kind.as_str()) || e.refs.is_empty() || !needs_a_yes(&e) { continue; }
        out.retain(|o| !(o.who == e.who && o.refs == e.refs));
        kept.retain(|o| !(o.who == e.who && o.refs == e.refs));
        out.push(e);
    }
    (out, kept)
}

/// How long approved later work stays on top of the inbox.
const KEEP_SECS: f64 = 24.0 * 3600.0;

/// Only finished work that something will be done with: not a run that stopped short, and not a read-only check.
fn needs_a_yes(e: &Event) -> bool {
    // The person asked for it later (`kind: "later"`): it waits for them, whatever it is.
    if e.kind == "later" { return true; }
    let what = e.what.to_lowercase();
    let who = e.who.to_lowercase();
    let partial = what.contains("not finished") || what.split("done: ").nth(1).is_some_and(|r| r.split_whitespace().nth(1) == Some("of") && !r.starts_with("all"));
    // A check that found no verdicts, or a reply that only asks for more, has nothing to approve.
    let empty = what.contains("0 verified, 0 contradicted") || what.contains("i need your") || what.contains("nothing to check");
    !(partial || empty || who.starts_with("test run") || who.starts_with("dev pack"))
}

/// Items waiting that are newer than `id` (an item's time); all of them when `id` is empty. For a "done" push.
pub fn since(home: &Path, id: &str) -> Vec<Event> { waiting(home).into_iter().filter(|e| e.time.as_str() > id).collect() }

fn when(e: &Event) -> String { format!("{} at {}", e.day(), e.time.get(11..16).unwrap_or("")) }

fn item_line(n: usize, e: &Event) -> String {
    let files: Vec<String> = e.refs.iter().map(|r| short_path(Path::new(r))).collect();
    let mut out = format!("{n}. {}: {}, {}. Saved to: {}", e.who.trim_end_matches(':'), e.what.trim_end_matches('.'), when(e), files.join(", "));
    // Only the result (first ref) is previewed; later refs are the person's own inputs.
    if let Some(r) = e.refs.first() {
        if let Some(lines) = peek(Path::new(r)) {
            out.push_str(&format!("\n   In {}:", short_path(Path::new(r))));
            for l in lines { out.push_str(&format!("\n   {l}")); }
        }
    }
    out
}

/// Secret pattern, same as fix-packs 078644f8 + bd405bd7: `\w*(secret|token|password|passwd|pwd|key|auth)\w*["']?\s*[:=]`,
/// `bearer\s+\S+`, xox[abprs]-, AKIA[0-9A-Z]{16}, [sr]k_(live|test)_, sk-, gh[pousr]_, github_pat_, -----BEGIN.
fn secret_line(line: &str) -> bool {
    let l = line.to_ascii_lowercase();
    let w = |c: char| c.is_alphanumeric() || c == '_';
    for word in ["secret", "token", "password", "passwd", "pwd", "key", "auth"] {
        for (i, _) in l.match_indices(word) {
            let rest = l[i + word.len()..].trim_start_matches(w);
            let rest = rest.strip_prefix(['"', '\'']).unwrap_or(rest);
            if rest.trim_start().starts_with([':', '=']) { return true; }
        }
    }
    let prefixes = ["xoxa-", "xoxb-", "xoxp-", "xoxr-", "xoxs-", "sk_live_", "sk_test_", "rk_live_", "rk_test_", "sk-",
        "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "-----begin"];
    if prefixes.iter().any(|k| l.contains(k)) { return true; }
    if l.match_indices("bearer").any(|(i, _)| { let r = &l[i + 6..]; r.starts_with(char::is_whitespace) && !r.trim_start().is_empty() }) { return true; }
    line.match_indices("AKIA").any(|(i, _)| { let t: Vec<char> = line[i + 4..].chars().take(16).collect(); t.len() == 16 && t.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) })
}

/// Text of a result file the packs wrote, with secret lines removed; None unless it passes every preview rule.
fn safe_text(p: &Path) -> Option<String> {
    let home = std::path::PathBuf::from(std::env::var_os("HOME")?).canonicalize().ok()?;
    let real = p.canonicalize().ok()?;
    let packs = home.join("OpenRappter").canonicalize().ok();
    let results = home.join(".openrappter/results").canonicalize().ok();
    let in_pack_dir = packs.is_some_and(|d| real.strip_prefix(d).is_ok_and(|rest| rest.components().count() >= 2));
    let in_results = results.is_some_and(|d| real.starts_with(d));
    if !real.is_file() || !(in_pack_dir || in_results) { return None; }
    let ext = real.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
    if !["md", "txt", "ics"].contains(&ext.as_str()) { return None; }
    if real.components().any(|c| c.as_os_str().to_string_lossy().to_lowercase().contains("token")) { return None; }
    if std::fs::metadata(&real).ok()?.len() > 1_000_000 { return None; }
    let bytes = std::fs::read(&real).ok()?;
    if bytes.contains(&0) { return None; }
    let text = String::from_utf8(bytes).ok()?;
    // The person's incoming "Message:" section is never shown: drop it through EOF (or up to a later "Draft:" in older files).
    let mut in_message = false;
    Some(text.lines().filter(|l| {
        let t = l.trim_start();
        if t.starts_with("Message:") { in_message = true; } else if t.starts_with("Draft:") { in_message = false; }
        !in_message && !secret_line(l)
    }).collect::<Vec<_>>().join("\n"))
}

/// First few non-blank lines of the result file, under the same rules as `safe_text`.
fn peek(p: &Path) -> Option<Vec<String>> {
    let text = safe_text(p)?;
    let lines: Vec<String> = text.lines().map(str::trim_end).filter(|l| !l.trim().is_empty())
        .take(3).map(|l| l.chars().take(100).collect()).collect();
    (!lines.is_empty()).then_some(lines)
}

pub fn list(home: &Path) -> Tell {
    let w = waiting(home);
    let data = json!({"items": w.iter().enumerate().map(|(i, e)| {
        let draft = e.refs.first().and_then(|r| safe_text(Path::new(r)));
        let preview: String = draft.as_deref().unwrap_or(&e.what).chars().take(200).collect();
        json!({"id": e.time, "n": i + 1, "title": format!("{}: {}", e.who.trim_end_matches(':'), e.what), "preview": preview, "draft": draft, "time": e.time,
            "files": e.refs.iter().map(|r| short_path(Path::new(r))).collect::<Vec<_>>()})}).collect::<Vec<_>>()});
    let kept = sorted(home).1;
    let mut data = data;
    data["kept"] = json!(kept.iter().map(|e| json!({"id": e.time, "title": format!("{}: {}", e.who.trim_end_matches(':'), e.what), "time": e.time,
        "files": e.refs.iter().map(|r| short_path(Path::new(r))).collect::<Vec<_>>()})).collect::<Vec<_>>());
    let earlier = (!kept.is_empty()).then(|| {
        let items: Vec<String> = kept.iter().map(|e| format!("{}: {} — {}", e.who.trim_end_matches(':'), e.what.trim_end_matches('.'),
            e.refs.iter().map(|r| short_path(Path::new(r))).collect::<Vec<_>>().join(", "))).collect();
        format!("Approved earlier, ready to use: {}", items.join("; "))
    });
    if w.is_empty() && earlier.is_some() {
        return Tell::new(earlier.as_deref().unwrap_or("")).line("Nothing new is waiting for your yes.").data(data);
    }
    if w.is_empty() {
        return Tell::new("Your inbox is empty: no drafts or plans are waiting for you.")
            .next("openrappter --say \"check proj/ and leave it for later\"").data(data);
    }
    let head = if w.len() == 1 { "1 draft or plan is waiting for you.".to_string() } else { format!("{} drafts and plans are waiting for you.", w.len()) };
    let t = match &earlier { Some(f) => Tell::new(f).line(&head), None => Tell::new(&head) };
    t.lines(w.iter().enumerate().map(|(i, e)| item_line(i + 1, e))).next("openrappter inbox approve 1").data(data)
}

fn pick(home: &Path, n: Option<&String>) -> Result<(usize, Event), Tell> {
    let w = waiting(home);
    let usage = Tell::new("Say which one by its number, like: openrappter inbox approve 1").next("openrappter inbox");
    let n: usize = match n {
        Some(s) if s.contains('T') => w.iter().position(|e| &e.time == s).map(|i| i + 1).unwrap_or(0),
        _ => n.and_then(|s| s.parse().ok()).ok_or(usage)?,
    };
    w.get(n.wrapping_sub(1)).cloned().map(|e| (n, e)).ok_or_else(|| {
        Tell::new(&format!("There is no item {n} in your inbox; it has {}.", w.len())).next("openrappter inbox")
    })
}

pub fn approve(home: &Path, n: Option<&String>) -> Result<Tell, Tell> {
    let (n, e) = pick(home, n)?;
    let yes = Event::new("you", "approved", &format!("Approved: {} {}", e.who, e.what)).refs(&e.refs);
    record::log_in(home, &yes).map_err(|err| Tell::new(&format!("I couldn't write that down: {err}")))?;
    let left = waiting(home).len();
    let mut t = Tell::new(&format!("Approved item {n}: {} {}.", e.who, e.what));
    if e.kind == "later" { t = t.line("It's also kept in your inbox until your next session (for a day), so you'll find it there next time."); }
    let mut t = t
        .line(&if left == 0 { "Nothing else is waiting.".to_string() } else { format!("{left} still waiting.") });
    for r in &e.refs { t = t.saved(Path::new(r)); }
    Ok(t.next(if left == 0 { "openrappter --record" } else { "openrappter inbox" }))
}

/// `edit <n>` opens $VISUAL/$EDITOR on a terminal; `edit <n> --text "<new words>"` (or `--text -` for standard input)
/// replaces the item's file right here; with neither, the current words are shown with how to replace them.
pub fn edit(home: &Path, n: Option<&String>, text: Option<String>) -> Result<Tell, Tell> {
    let (n, e) = pick(home, n)?;
    let file = e.refs.iter().find(|r| Path::new(r).is_file()).or(e.refs.first()).cloned().unwrap_or_default();
    if let Some(t) = text {
        if !Path::new(&file).is_file() { return Err(Tell::new(&format!("Item {n} has no file I can change.")).next("openrappter inbox")); }
        std::fs::write(&file, if t.ends_with('\n') { t } else { format!("{t}\n") }).map_err(|err| Tell::new(&format!("I couldn't change it: {err}")))?;
        let _ = record::log_in(home, &Event::new("you", "edited", &format!("Changed item {n}: {} {}", e.who, e.what)).refs(&e.refs));
        return Ok(Tell::new(&format!("Changed item {n}: {} {}.", e.who.trim_end_matches(':'), e.what.trim_end_matches('.'))).saved(Path::new(&file)).next(&format!("openrappter inbox approve {n}")));
    }
    let editor = std::env::var("VISUAL").or_else(|_| std::env::var("EDITOR")).ok().filter(|s| !s.trim().is_empty());
    let tty = std::io::IsTerminal::is_terminal(&std::io::stdin());
    let opened = match (&editor, tty, Path::new(&file).is_file()) {
        (Some(ed), true, true) => std::process::Command::new("sh").arg("-c").arg(format!("{ed} \"$1\"")).arg("sh").arg(&file).status().map(|s| s.success()).unwrap_or(false),
        _ => false,
    };
    let _ = record::log_in(home, &Event::new("you", "edited", &format!("Opened item {n} to edit: {} {}", e.who, e.what)).refs(&e.refs));
    if opened {
        return Ok(Tell::new(&format!("Edited item {n}: {} {}.", e.who, e.what)).saved(Path::new(&file)).next(&format!("openrappter inbox approve {n}")));
    }
    let now: Vec<String> = std::fs::read_to_string(&file).unwrap_or_default().lines().take(30).map(|l| format!("  {l}")).collect();
    Ok(Tell::new(&format!("Item {n} says now ({} {}):", e.who.trim_end_matches(':'), e.what.trim_end_matches('.'))).lines(now)
        .line(&format!("To change it here: openrappter inbox edit {n} --text \"your new words\" (or --text - to paste it in)."))
        .saved(Path::new(&file)).next(&format!("openrappter inbox approve {n}")))
}

pub fn discard(home: &Path, n: Option<&String>) -> Result<Tell, Tell> {
    let (n, e) = pick(home, n)?;
    record::log_in(home, &Event::new("you", "discarded", &format!("Set aside: {} {}", e.who, e.what)).refs(&e.refs))
        .map_err(|err| Tell::new(&format!("I couldn't write that down: {err}")))?;
    Ok(Tell::new(&format!("Set aside item {n}. Its files were not deleted.")).next("openrappter inbox"))
}

fn text_arg(args: &[String]) -> Option<String> {
    let t = args.iter().position(|a| a == "--text").and_then(|i| args.get(i + 1))?.clone();
    if t == "-" { let mut s = String::new(); std::io::Read::read_to_string(&mut std::io::stdin(), &mut s).ok()?; Some(s) } else { Some(t) }
}

/// `openrappter inbox [approve|edit <n>] [--json]`. Some(exit code) when the first word is `inbox`.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    if args.get(1).map(String::as_str) != Some("inbox") { return None; }
    if args.iter().any(|a| a == "--help" || a == "-h" || a == "help") {
        println!("{}", Tell::new("The inbox holds finished drafts and plans until you say yes.")
            .line("  openrappter inbox                 list them, numbered")
            .line("  openrappter inbox approve <n>     say yes to item n")
            .line("  openrappter inbox edit <n>        open item n to change it (or add --text \"new words\"), then approve it")
            .line("  openrappter inbox discard <n>     set item n aside (its files stay)")
            .line("Add --json to any of these for JSON.").next("openrappter inbox").plain());
        return Some(0);
    }
    let j = json_wanted(args);
    let text_at = args.iter().position(|a| a == "--text").map(|i| i + 1);
    let words: Vec<&String> = args.iter().enumerate().skip(2).filter(|(i, a)| !a.starts_with("--") && Some(*i) != text_at).map(|(_, a)| a).collect();
    let (t, code) = match words.first().map(|s| s.as_str()) {
        None | Some("list") => (list(home), 0),
        Some("approve") => match approve(home, words.get(1).copied()) { Ok(t) => (t, 0), Err(t) => (t, 2) },
        Some("edit") => match edit(home, words.get(1).copied(), text_arg(args)) { Ok(t) => (t, 0), Err(t) => (t, 2) },
        Some("discard") => match discard(home, words.get(1).copied()) { Ok(t) => (t, 0), Err(t) => (t, 2) },
        Some(other) => (Tell::new(&format!("Inbox can list, approve, edit or discard, not \"{other}\".")).next("openrappter inbox"), 2),
    };
    let acted = !matches!(words.first().map(|s| s.as_str()), None | Some("list"));
    if j && acted { println!("{}", json!({"ok": code == 0, "said": t.lines, "next": t.next})); } else { t.print(j); }
    Some(code)
}
