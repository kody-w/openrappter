//! The jobs from the command line, so they can be tried with no face:
//!   --job "<words>"                         queue one errand and run it now, the way the creature would
//!   --night-shift on|off|now [--folder D]   tidy one folder (Downloads unless told)
//!   --card <action> ["<label>"]             press a card button (jobs:undo:<id>, nightly:undo:<receipt>)
//!   --record [--since 7d] [--export F]      the Record: what happened, in plain words, or one JSON/.md file
//!   --call '<json>' | -                    run one agent's perform() with no model: {"agent","action","parameters","user_guid"}
//!   --call-list                             the agents a call may name
//!   --keep-chats [--since DAY] [--from D]   keep your Copilot chats as Brainstem chat files you own (chats/kept)
//! `--box <folder>/needs` points at another creature home, exactly as with --serve. The mind is `OPENRAPPTER_MIND`,
//! else the person's Brainstem (brainstem.rs).
use crate::driver::Brainstems;
use crate::jobs::{apply, run, JobBox};
use crate::needs::home as user_home;
use crate::nightly::{self, Nightly};
use std::path::PathBuf;

fn after<'a>(args: &'a [String], flag: &str) -> Option<&'a String> { args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)) }

fn mind() -> Brainstems {
    Brainstems::new(std::env::var("OPENRAPPTER_MIND").ok().into_iter().filter(|s| !s.is_empty()).chain([crate::mind::own_mind_url()]).collect())
}

fn full(p: &str) -> String { std::fs::canonicalize(p).map(|p| p.display().to_string()).unwrap_or_else(|_| p.to_string()) }

/// Some(exit code) when one of these flags was given.
pub fn cli(args: &[String]) -> Option<i32> {
    let home: PathBuf = after(args, "--box").map(PathBuf::from).and_then(|b| b.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| user_home().join(".openrappter"));
    let needs = home.join("needs");
    // The signed-in Brainstem is one optional mind: used only when asked for. Otherwise jobs wait for any mind.
    let use_brainstem = args.iter().any(|a| a == "--brainstem") || std::env::var("OPENRAPPTER_MIND").map(|s| !s.is_empty()).unwrap_or(false);
    let brain = mind();
    if let Some(code) = crate::eye::cli(&home, args) { return Some(code); }
    if let Some(code) = crate::call::cli(&home, args) { return Some(code); }
    if let Some(code) = crate::record::cli(&home, args) { return Some(code); }
    if let Some(code) = crate::kept::cli(&home, args) { return Some(code); }
    if let Some(code) = crate::estate::cli(&home, args) { return Some(code); }
    if let Some(code) = crate::trouble::cli(&home, args) { return Some(code); }
    if let Some(code) = crate::cli_link::cli(args) { return Some(code); }
    if args.iter().any(|a| a == "--skills") {
        let all = crate::skills::list(&home);
        if all.is_empty() { println!("No skills yet. Add one: openrappter --add <file or GitHub link>"); return Some(0); }
        let agents = crate::nightly::Nightly::load(&home).agents_in(&home);
        let place = |a: &crate::skills::Ability| -> String {
            if !a.usable { return format!("refused ({})", a.note); }
            match (a.kind, a.path.parent()) {
                (crate::skills::Kind::Agent, Some(d)) if d == agents => "ready".into(),
                (crate::skills::Kind::Agent, Some(d)) if d.parent() == Some(agents.as_path()) => format!("on a shelf ({})", d.file_name().unwrap_or_default().to_string_lossy()),
                (crate::skills::Kind::Agent, _) => "waiting for my Brainstem".into(),
                (crate::skills::Kind::RappSkill, _) => "checked skill".into(),
                (crate::skills::Kind::Skill, _) => "instructions".into(),
            }
        };
        let rows: Vec<(String, String)> = all.iter().map(|a| (place(a), a.name.clone())).collect();
        let count = |w: &str| rows.iter().filter(|(p, _)| p.starts_with(w)).count();
        println!("{} {}: {} ready, {} on a shelf (brought down when an ask needs them), {} from skills.", rows.len(), if rows.len() == 1 { "ability" } else { "abilities" }, count("ready"), count("on a shelf"), count("checked") + count("instructions"));
        for (p, n) in &rows { println!("  {n:<28} {p}"); }
        for line in crate::skills::clashes(&all) { println!("{line}"); }
        return Some(0);
    }
    // A single-file cartridge (rapp-html/1): checked first; added only with a yes for these very bytes.
    if let Some(from) = after(args, "--add").filter(|f| f.to_lowercase().split(['?', '#']).next().unwrap_or("").ends_with(".html")) {
        let yes = after(args, "--yes").map(String::as_str);
        let src = if from.starts_with("https://") {
            let incoming = crate::skills::dir(&home).join(".incoming").join(format!("{}", crate::jobs::now() as u64));
            match crate::skills::fetch(&incoming, from) { Ok((p, _)) => p, Err(e) => { eprintln!("{e}"); return Some(1); } }
        } else { std::path::PathBuf::from(from) };
        return Some(match crate::cartridge::add(&home, &src, from, yes) { Ok(lines) => { for l in lines { println!("{l}"); } 0 } Err(e) => { eprintln!("{e}"); 1 } });
    }
    if let Some(what) = after(args, "--share") {
        let to = std::env::current_dir().unwrap_or_else(|_| home.clone());
        return Some(match crate::cartridge::share(&home, what, &to) {
            Ok(p) => { println!("Packed into one cartridge: {}\nAnyone can open it in a browser to read and check it; any AI can add it with a yes.", p.display()); 0 }
            Err(e) => { eprintln!("{e}"); 1 }
        });
    }
    if let Some(from) = after(args, "--add") {
        let there = std::path::Path::new(from).canonicalize().ok().map(|p| std::path::PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\")));
        let theirs = there.filter(|p| !p.starts_with(&home) && (p.is_dir() || p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("SKILL.md"))));
        return Some(match theirs.map_or_else(|| crate::skills::add(&home, from), |p| crate::skills::add_mine(&home, &p)) { Ok(lines) => {
            let name = std::path::Path::new(from).parent().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| from.clone());
            let _ = crate::record::log_in(&home, &crate::record::Event::new("you", "skill", &format!("Added the skill {name}")).refs(&[crate::skills::dir(&home).display().to_string()]));
            for l in lines { println!("{l}"); } 0 } Err(e) => { eprintln!("{e}"); 1 } });
    }
    if args.iter().any(|a| a == "--next-job") {
        match crate::jobs::next_for_mind(&home) {
            Some(v) => { println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()); return Some(0); }
            None => { println!("{{\"id\": null, \"line\": \"No job is waiting.\"}}"); return Some(0); }
        }
    }
    if let Some(id) = after(args, "--job-answer") {
        let mut said = args.iter().position(|a| a == "--job-answer").and_then(|i| args.get(i + 2)).cloned().unwrap_or_default();
        // `-`: the answer comes on standard input, so no words ever have to be quoted on a command line.
        if said == "-" { said.clear(); use std::io::Read; let _ = std::io::stdin().read_to_string(&mut said); }
        return Some(match crate::jobs::answer_from_mind(&home, id, &said, &nightly::finish_draft) {
            Ok(v) => { println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()); 0 }
            Err(e) => { eprintln!("{e}"); 1 }
        });
    }
    if let Some(words) = after(args, "--job") {
        let boxed = JobBox::new(&home);
        let job = boxed.add(words, None);
        println!("queued {}", job.id);
        if !use_brainstem { println!("waiting for a mind: any helper can take it with `openrappter --next-job`"); return Some(0); }
        let job = run(&boxed, &needs, &brain, job);
        println!("{:?}: {}", job.state, job.line);
        for o in &job.outputs { println!("made {o}"); }
        println!("card {}", needs.join(format!("job-{}.json", job.id)).display());
        return Some(if job.state == crate::jobs::JobState::Done { 0 } else { 1 });
    }
    if let Some(what) = after(args, "--night-shift") {
        let mut n = Nightly::load(&home);
        if let Some(f) = after(args, "--folder") { n.shift.folder = Some(full(f)); }
        match what.as_str() {
            "on" | "off" => { n.shift.on = what == "on"; n.save(&home); println!("night shift {what}, folder {}", n.folder().display()); return Some(0); }
            "now" => {
                n.save(&home);
                return Some(match nightly::shift_now(&home) { Ok(l) => { println!("{l}"); 0 } Err(e) => { eprintln!("{e}"); 1 } });
            }
            _ => { eprintln!("--night-shift on|off|now"); return Some(2); }
        }
    }
    if let Some(action) = after(args, "--card") {
        let label = args.iter().position(|a| a == "--card").and_then(|i| args.get(i + 2)).filter(|s| !s.starts_with("--")).cloned().unwrap_or_default();
        return Some(match apply(&home, action, &label).or_else(|| nightly::apply(&home, action)) { Some(l) => { println!("{l}"); 0 } None => { eprintln!("Nothing to do for {action}"); 1 } });
    }
    None
}
