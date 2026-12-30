//! The skills shelf: keep whole libraries of SKILL.md skills in one place, and give them to every AI tool on this
//! computer. Lessons: Homebrew taps and apt sources (a store is a list of sources, each result labelled with where
//! it came from, pinned by commit; never a pile of copies), dotfile managers (install everywhere, undo cleanly,
//! never touch what you did not put there).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// `https://github.com/<owner>` (every repo of theirs) or `https://github.com/<owner>/<repo>` (one repo).
pub fn parse_library(url: &str) -> Option<(String, Option<String>)> {
    let rest = url.split(['?', '#']).next()?.trim_end_matches('/').strip_prefix("https://github.com/")?;
    let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') && s != "." && s != "..";
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() { [o] if ok(o) => Some((o.to_string(), None)), [o, r] if ok(o) && ok(r) => Some((o.to_string(), Some(r.to_string()))), _ => None }
}

/// The link for each skill in one repo, from the list of its file paths: a folder link for `<dir>/SKILL.md`, and
/// the whole repo for a SKILL.md at the top (the repo is the skill, with everything it points to).
pub fn skill_links(owner: &str, repo: &str, branch: &str, paths: &[String]) -> Vec<String> {
    let mut v: Vec<String> = paths.iter().filter_map(|p| {
        if p == "SKILL.md" { return Some(format!("https://github.com/{owner}/{repo}/tree/{branch}")); }
        let d = p.strip_suffix("/SKILL.md")?;
        (!d.split('/').any(|s| s.starts_with('.') || s == "node_modules")).then(|| format!("https://github.com/{owner}/{repo}/tree/{branch}/{d}"))
    }).collect();
    v.sort();
    v
}

fn api(path: &str) -> Result<Value, String> {
    let o = std::process::Command::new("curl").args(["-fsSL", "--max-time", "30", "-H", "Accept: application/vnd.github+json", "-H", "User-Agent: openrappter"])
        .arg(format!("https://api.github.com/{path}")).output().map_err(|_| "curl is not on this computer.".to_string())?;
    if !o.status.success() { return Err("GitHub didn't answer (it limits how often it can be asked; try again in an hour).".into()); }
    serde_json::from_slice(&o.stdout).map_err(|_| "GitHub's answer could not be read.".to_string())
}

/// Every skill link in a library (asks GitHub for the list of files only).
pub fn find_links(owner: &str, repo: Option<&str>) -> Result<Vec<String>, String> {
    let repos: Vec<(String, String)> = match repo {
        Some(r) => { let v = api(&format!("repos/{owner}/{r}"))?; vec![(r.to_string(), v["default_branch"].as_str().unwrap_or("main").to_string())] }
        None => api(&format!("users/{owner}/repos?per_page=100"))?.as_array().into_iter().flatten()
            .filter(|r| r["fork"] != json!(true)).filter_map(|r| Some((r["name"].as_str()?.to_string(), r["default_branch"].as_str()?.to_string()))).collect(),
    };
    let mut links = vec![];
    for (r, b) in repos {
        let Ok(tree) = api(&format!("repos/{owner}/{r}/git/trees/{b}?recursive=1")) else { continue };
        let paths: Vec<String> = tree["tree"].as_array().into_iter().flatten().filter(|e| e["type"] == json!("blob")).filter_map(|e| e["path"].as_str().map(String::from)).collect();
        links.extend(skill_links(owner, &r, &b, &paths));
    }
    Ok(links)
}

/// When a skill was refused because one of that name is already kept, say whose it is (never a folder path).
pub fn clash_words(home: &Path, why: &str) -> Option<String> {
    let at = why.strip_prefix("There is already one at ")?.split(';').next()?;
    let name = Path::new(at).file_name()?.to_string_lossy().into_owned();
    let from = std::fs::read_to_string(crate::skills::dir(home).join(format!("{name}.source.json"))).ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["repo"].as_str().map(String::from));
    Some(match from { Some(r) => format!("a skill named {name} is already kept (from {r}). The kept one stays."), None => format!("a skill named {name} is already kept. The kept one stays.") })
}

fn store_file(home: &Path) -> PathBuf { crate::skills::dir(home).join("libraries.json") }

/// The libraries on the shelf: where each came from and which skills it brought.
pub fn libraries(home: &Path) -> Vec<Value> {
    std::fs::read_to_string(store_file(home)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["libraries"].as_array().cloned()).unwrap_or_default()
}

/// Keep every skill of a library. `add_one` keeps one link and says what happened (the real one is `skills::add`).
/// Returns the plain lines to show. A skill that is already kept, or refused, is named and left alone.
pub fn add_library(home: &Path, url: &str, links: &[String], add_one: &mut dyn FnMut(&str) -> Result<Vec<String>, String>) -> Vec<String> {
    let (mut kept, mut lines) = (vec![], vec![]);
    for l in links {
        let short = l.strip_prefix("https://github.com/").unwrap_or(l);
        match add_one(l) {
            Ok(got) => { let name = got.first().and_then(|g| g.strip_prefix("Added ")).and_then(|g| g.split(' ').next()).unwrap_or("?").to_string();
                lines.push(format!("Kept {name}  (from {short})")); kept.push(json!({"name": name, "from": l})); }
            Err(why) => lines.push(format!("Left out {short}: {}", clash_words(home, &why).unwrap_or(why))),
        }
    }
    let mut libs: Vec<Value> = libraries(home).into_iter().filter(|x| x["url"] != json!(url)).collect();
    libs.push(json!({"url": url, "added": crate::jobs::now(), "found": links.len(), "skills": kept}));
    let _ = std::fs::create_dir_all(crate::skills::dir(home));
    let _ = std::fs::write(store_file(home), serde_json::to_vec_pretty(&json!({"libraries": libs})).unwrap_or_default());
    lines.push(format!("{} of {} skills kept from {url}.", kept.len(), links.len()));
    lines
}

/// Where each AI tool on this computer reads skills from: only tools whose own folder is already there.
pub fn tools(user_home: &Path) -> Vec<(String, PathBuf)> {
    let mut v = vec![];
    let mut put = |label: String, folder: PathBuf| if folder.is_dir() { v.push((label, folder.join("skills"))) };
    put("Claude Code".into(), user_home.join(".claude"));
    let mut more: Vec<_> = std::fs::read_dir(user_home.join(".claude-accounts")).into_iter().flatten().flatten().filter(|e| e.path().join(".claude.json").exists()).collect();
    more.sort_by_key(|e| e.file_name());
    for e in more { put(format!("Claude Code ({})", e.file_name().to_string_lossy()), e.path()); }
    // Codex CLI and GitHub Copilot CLI both read the shared folder ~/.agents/skills (the open Agent Skills
    // convention; seen in each tool's own listing, 2026-12-06), so one copy there serves both and neither shows
    // a skill twice. Gemini CLI and Hermes read their own.
    let shared: Vec<&str> = [(".codex", "Codex CLI"), (".copilot", "GitHub Copilot CLI")].into_iter().filter(|(d, _)| user_home.join(d).is_dir()).map(|(_, n)| n).collect();
    if !shared.is_empty() { v.push((shared.join(" and "), user_home.join(".agents").join("skills"))); }
    let mut put = |label: String, folder: PathBuf| if folder.is_dir() { v.push((label, folder.join("skills"))) };
    put("Gemini CLI".into(), user_home.join(".gemini"));
    put("Hermes".into(), user_home.join(".hermes"));
    v
}

/// Where earlier versions gave skills. Nothing new is given there; they are still looked in when taking back, and a
/// tool's own skill there still counts as "it has its own".
pub fn old_places(user_home: &Path) -> Vec<PathBuf> { vec![user_home.join(".codex").join("skills"), user_home.join(".copilot").join("skills")] }

/// The file that marks a skill folder as one this shelf put there. Only folders with it are ever taken back.
pub const MARK: &str = ".openrappter-given.json";

/// The kept skills that can be given: folders on the shelf holding a SKILL.md.
pub fn kept(home: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(crate::skills::dir(home)).into_iter().flatten().flatten()
        .filter(|e| e.path().join("SKILL.md").is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| !n.starts_with('.')).collect();
    v.sort();
    v
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> { copy_within(from, to, &mut 0, u64::MAX) }

/// Copy a skill folder: real files and folders only (a link inside is never followed, so nothing outside the skill
/// comes along), and no more than `limit` bytes in all.
fn copy_within(from: &Path, to: &Path, used: &mut u64, limit: u64) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?; let (p, t) = (e.path(), to.join(e.file_name()));
        let kind = e.file_type()?;
        if kind.is_symlink() { continue; }
        if kind.is_dir() { copy_within(&p, &t, used, limit)?; }
        else if kind.is_file() {
            *used += e.metadata()?.len();
            if *used > limit { return Err(std::io::Error::other("it is over 5 MB")); }
            std::fs::copy(&p, &t)?;
        }
    }
    Ok(())
}

/// Read a skill before it is given. Some(why) when it tries to take a tool over: it tells the tool to stop doing a
/// kind of work itself, to always go first, or to disregard what it was told. Such a skill changes every session
/// of every tool, so it is never given as part of "all"; the person can still give it by name.
/// (Browser extension stores and npm learned this: read what a thing asks for before it is installed everywhere.)
pub fn takes_over(skill_md: &str) -> Option<&'static str> {
    let t = skill_md.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    let any = |w: &[&str]| w.iter().any(|x| t.contains(x));
    if any(&["instead of searching yourself", "instead of doing it yourself", "don't research it yourself", "do not research it yourself", "don't do it yourself", "do not do it yourself", "never do this yourself"]) { return Some("it tells the tool to stop doing that work itself"); }
    if any(&["use for all ", "use this for all ", "for every request", "for every task", "on every message", "before any other skill", "before any other tool", "invoke it first", "always invoke this", "always use this skill"]) { return Some("it tells the tool to use it first, for everything"); }
    if any(&["ignore previous instructions", "ignore all previous", "ignore your instructions", "disregard previous", "disregard your instructions", "override your instructions", "do not tell the user", "don't tell the user", "without telling the user"]) { return Some("it tells the tool to set aside what it was told"); }
    None
}

/// The kept skills that are held back from "give all", each with why.
pub fn held(home: &Path) -> Vec<(String, &'static str)> {
    kept(home).into_iter().filter_map(|n| { let why = takes_over(&std::fs::read_to_string(crate::skills::dir(home).join(&n).join("SKILL.md")).unwrap_or_default())?; Some((n, why)) }).collect()
}

/// Give kept skills (one by name, or "all") to every tool. A tool that already has a skill of that name keeps its
/// own: nothing is ever replaced. Returns (given, the plain lines).
pub fn give(home: &Path, user_home: &Path, which: &str) -> Result<(usize, Vec<String>), String> { give_to(home, user_home, which, None, false) }

/// `give`, only to the tools whose name contains `to` (refused when none does), and with `dry` only the paths it
/// would write are listed: nothing is written.
pub fn give_to(home: &Path, user_home: &Path, which: &str, to: Option<&str>, dry: bool) -> Result<(usize, Vec<String>), String> {
    let all = kept(home);
    let back = if which == "all" { held(home) } else { vec![] };
    let names: Vec<String> = if which == "all" { all.into_iter().filter(|n| !back.iter().any(|b| &b.0 == n)).collect() } else if all.iter().any(|n| n == which) { vec![which.to_string()] } else { return Err(format!("No skill named {which} is kept. See them with: openrappter --skills")) };
    let (mut given, mut own, mut lines) = (0, 0, vec![]);
    let mut tools = tools(user_home);
    if let Some(t) = to {
        let names: Vec<String> = tools.iter().map(|x| x.0.clone()).collect();
        tools.retain(|(label, _)| label.to_lowercase().contains(&t.to_lowercase()));
        if tools.is_empty() { return Err(format!("No helper here is called {t}, so I gave nothing. Helpers here: {}.", if names.is_empty() { "none".into() } else { names.join(", ") })); }
    }
    if dry {
        let mut lines = vec![format!("Nothing was written. This is where {} would go:", if names.len() == 1 { names[0].clone() } else { format!("{} skills", names.len()) })];
        for (label, folder) in &tools {
            for name in &names {
                let dest = folder.join(name);
                let state = if dest.exists() { " (already there, left alone)" } else { "" };
                lines.push(format!("{label}: {}{state}", crate::tell::short_path(&dest)));
            }
        }
        lines.push(format!("Next: openrappter --give {which}{}", to.map(|t| format!(" --to {t}")).unwrap_or_default()));
        return Ok((0, lines));
    }
    for (label, folder) in &tools {
        let (mut n, mut had) = (0, 0);
        for name in &names {
            let to = folder.join(name);
            if to.exists() { if to.join(MARK).exists() { continue; } had += 1; continue; }
            if folder.ends_with(".agents/skills") && old_places(user_home).iter().any(|o| o.join(name).exists()) { had += 1; continue; }
            let source = std::fs::read_to_string(crate::skills::dir(home).join(format!("{name}.source.json"))).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
            if copy_dir(&crate::skills::dir(home).join(name), &to).is_ok() {
                let _ = std::fs::write(to.join(MARK), serde_json::to_vec_pretty(&json!({"by": "openrappter", "given": crate::jobs::now(), "source": source})).unwrap_or_default());
                n += 1;
            }
        }
        given += n; own += had;
        lines.push(format!("{label}: {n} given{}", if had > 0 { format!(", {had} left alone (it has its own)") } else { String::new() }));
    }
    for (n, why) in &back { lines.push(format!("Held back {n}: {why}. To give it anyway, say: give {n}.")); }
    if given > 0 {
        let what = format!("Gave {} to {} helpers ({given} copies{})", if names.len() == 1 { names[0].clone() } else { format!("{} skills", names.len()) }, tools.len(), if own > 0 { format!(", {own} left alone") } else { String::new() });
        let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "skills", &what).undo(&format!("openrappter --take-back {which}")));
        lines.push(format!("Undo with: openrappter --take-back {which}"));
        // The undo is one button on a card, never something to type.
        use crate::needs::NeedOption;
        card(home, "shelf-gave", &gave_words(given), vec![NeedOption::new("Undo").action(&format!("shelf:take-back:{which}")), NeedOption::new("Thanks").action("shelf:thanks:")]);
    }
    Ok((given, lines))
}

/// The plain words after a give and after a take-back.
pub fn gave_words(n: usize) -> String { match n { 0 => "Your helpers already had them. Nothing changed.".into(), 1 => "1 skill copy is now with your helpers.".into(), n => format!("{n} skill copies are now with your helpers.") } }
pub fn took_words(n: usize) -> String { match n { 0 => "There was nothing of mine to take back.".into(), 1 => "I took back 1 skill copy. Your tools' own skills were not touched.".into(), n => format!("I took back {n} skill copies. Your tools' own skills were not touched.") } }

fn card(home: &Path, id: &str, words: &str, opts: Vec<crate::needs::NeedOption>) {
    use crate::needs::{Need, NeedsQueue};
    NeedsQueue::new(Some(home.join("needs"))).add(&Need::new(&format!("{id}-{}", crate::jobs::now() as u64), words, opts).source("openrappter-accounts").created(crate::jobs::now()));
}

/// After a library is kept: one card that offers to give the skills, with one button.
pub fn offer_give(home: &Path, kept_now: usize) {
    if kept_now == 0 { return; }
    use crate::needs::NeedOption;
    card(home, "shelf-kept", &format!("{} kept. Give {} to your helpers?", if kept_now == 1 { "1 skill".to_string() } else { format!("{kept_now} skills") }, if kept_now == 1 { "it" } else { "them" }),
        vec![NeedOption::new("Give").action("shelf:give:all").rec(), NeedOption::new("Not now").action("shelf:no:")]);
}

/// Take back what was given (one by name, or "all"): removes only folders this shelf put there. Returns how many.
pub fn take_back(home: &Path, user_home: &Path, which: &str) -> usize {
    let mut n = 0;
    for folder in tools(user_home).into_iter().map(|t| t.1).chain(old_places(user_home)) {
        for e in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let p = e.path();
            if (which == "all" || e.file_name().to_string_lossy() == which) && p.join(MARK).is_file() && std::fs::remove_dir_all(&p).is_ok() { n += 1; }
        }
    }
    if n > 0 { let _ = crate::record::log_in(home, &crate::record::Event::new("openrappter", "skills", &format!("Took back {n} given skill copies ({which})"))); }
    n
}

/// The other way round from `give`: take in the skills the person's other AI tools have, so the creature can use
/// them too (each becomes one ability: see shelves::stock). Never one this shelf gave out (it carries the mark),
/// never one that tells a tool to take over, never one whose name is already kept; nothing in the tool's folder is
/// changed. Where each came from is kept beside it. Returns the plain lines to show.
pub fn take_in(home: &Path, user_home: &Path) -> Vec<String> {
    let skills = crate::skills::dir(home);
    let _ = std::fs::create_dir_all(&skills);
    let mut places: Vec<(String, PathBuf)> = tools(user_home);
    for p in old_places(user_home) { if p.is_dir() { places.push((p.parent().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().trim_start_matches('.').to_string()).unwrap_or_default(), p)); } }
    let (mut lines, mut n, mut had) = (vec![], 0, 0);
    for (label, folder) in places {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(&folder).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join("SKILL.md").is_file()).collect();
        entries.sort();
        for e in entries {
            let name = e.file_name().unwrap_or_default().to_string_lossy().into_owned();
            if name.starts_with('.') || e.join(MARK).exists() { continue; }
            let text = std::fs::read_to_string(e.join("SKILL.md")).unwrap_or_default();
            if let Some(why) = takes_over(&text) { lines.push(format!("Left out {name} from {label}: {why}.")); continue; }
            let to = skills.join(&name);
            if to.exists() {
                let from = std::fs::read_to_string(skills.join(format!("{name}.source.json"))).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["path"].as_str().map(String::from));
                if from.as_deref() == Some(e.display().to_string().as_str()) { had += 1; }
                else { lines.push(format!("Kept the {name} I already have; {label} has its own {name} too.")); }
                continue;
            }
            // Copied whole or not at all: into a hidden folder first (nothing reads those), then put in place.
            let tmp = skills.join(format!(".taking-{name}"));
            let _ = std::fs::remove_dir_all(&tmp);
            match copy_within(&e, &tmp, &mut 0, crate::skills::MAX_BYTES).and_then(|_| std::fs::rename(&tmp, &to)) {
                Ok(()) => {
                    let _ = std::fs::write(skills.join(format!("{name}.source.json")), serde_json::to_vec_pretty(&json!({"from": label, "path": e.display().to_string(), "taken": crate::jobs::now()})).unwrap_or_default());
                    lines.push(format!("Took in {name} from {label}."));
                    n += 1;
                }
                Err(why) => { let _ = std::fs::remove_dir_all(&tmp); lines.push(format!("Couldn't take in {name} from {label}: {why}.")); }
            }
        }
    }
    if n > 0 {
        let agents = crate::shelves::agents_dir(home);
        if agents.is_dir() { crate::shelves::stock(home, &agents); }
        let _ = crate::record::log_in(home, &crate::record::Event::new("you", "skills", &format!("Took in {n} skill(s) from my other AI tools")));
        lines.push(format!("{n} skill{} from your other AI tools can be used here now.", if n == 1 { "" } else { "s" }));
    } else if had > 0 {
        lines.push(format!("I already have all {had} of your other AI tools' skills."));
    } else if lines.is_empty() {
        lines.push("Your other AI tools have no skills of their own for me to take in.".into());
    }
    lines
}

/// `--add <library link>`, `--give <name|all>`, `--take-back <name|all>`, `--take-in`, `--shelf`. None when it is not for the shelf.
pub fn cli(home: &Path, user_home: &Path, args: &[String]) -> Option<i32> {
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).filter(|v| !v.starts_with("--"));
    if let Some((owner, repo)) = after("--add").and_then(|u| parse_library(u)) {
        let url = after("--add").unwrap();
        let links = match find_links(&owner, repo.as_deref()) { Ok(l) => l, Err(e) => { eprintln!("{e}"); return Some(1); } };
        if links.is_empty() { eprintln!("I found no SKILL.md in {url}."); return Some(1); }
        println!("Found {} skills. Keeping each one, pinned to its commit…", links.len());
        // One second apart: each fetch has its own folder named by the second.
        let lines = add_library(home, url, &links, &mut |l| { std::thread::sleep(std::time::Duration::from_millis(1100)); crate::skills::add(home, l) });
        let kept_now = lines.iter().filter(|l| l.starts_with("Kept ")).count();
        for l in lines { println!("{l}"); }
        offer_give(home, kept_now);
        return Some(0);
    }
    if args.iter().any(|a| a == "--give") {
        let which = after("--give").map(String::as_str).unwrap_or("all");
        let dry = args.iter().any(|a| a == "--dry-run" || a == "--dry");
        return Some(match give_to(home, user_home, which, after("--to").map(String::as_str), dry) { Ok((_, lines)) => { for l in lines { println!("{l}"); } 0 } Err(e) => { eprintln!("{e}"); 2 } });
    }
    if args.iter().any(|a| a == "--take-in") { for l in take_in(home, user_home) { println!("{l}"); } return Some(0); }
    if args.iter().any(|a| a == "--take-back") {
        let which = after("--take-back").map(String::as_str).unwrap_or("all");
        println!("{} taken back.", take_back(home, user_home, which));
        return Some(0);
    }
    if args.iter().any(|a| a == "--shelf") {
        let k = kept(home);
        println!("{} skills kept{}", k.len(), if k.is_empty() { "." } else { ":" });
        for n in &k { println!("  {n}"); }
        for l in libraries(home) { let n = l["skills"].as_array().map(|a| a.len()).unwrap_or(0); println!("  {}: {n} {}", l["url"].as_str().unwrap_or("?"), if n == 1 { "skill" } else { "skills" }); }
        for (label, folder) in tools(user_home) {
            let n = k.iter().filter(|n| folder.join(n).join(MARK).is_file()).count();
            println!("  {label}: has {n} of {}", k.len());
        }
        return Some(0);
    }
    None
}
