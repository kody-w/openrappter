//! The command list (one table feeds `help`, `help --json` and the MCP tools) and `do`, which turns a plain
//! request into commands using the host Brainstem's reasoning.

use crate::util::Ctx;
use crate::{Args, Out};
use serde_json::{json, Value};

/// name, what it does (plain words for people), when an AI should call it, arguments (name, type, required, what),
/// and whether it can change anything.
pub struct Spec {
    pub name: &'static str,
    pub says: &'static str,
    pub when: &'static str,
    pub args: &'static [(&'static str, &'static str, bool, &'static str)],
    pub writes: bool,
}

const RAR: (&str, &str, bool, &str) = ("rar", "string", false, "limit to one RAR, e.g. owner/repo");
const QUERY: (&str, &str, bool, &str) = ("query", "string", false, "words to find an agent by name, tag or description");

pub const COMMANDS: &[Spec] = &[
    Spec { name: "summary", says: "What's in each of your RARs and what changed.", when: "The user asks what agents they have, or how their RARs look. Start here.", args: &[RAR], writes: false },
    Spec { name: "orphans", says: "Every Brainstem and agent on this computer, and which aren't filed in a RAR yet.", when: "The user asks whether everything is filed, or before cleaning up. Reports agents in no RAR (orphans), by sha256.", args: &[("roots", "string", false, "folders to scan, comma separated; default: home"), ("strict", "boolean", false, "exit 4 when anything is unfiled")], writes: false },
    Spec { name: "adopt", says: "File agents into your RAR (copied as they are; undo any time).", when: "The user made or found a new agent, or asks to file/organize/save agents. Files into the user's own RAR at once; a RAR they don't own gets a draft PR only after they say yes.", args: &[("path", "string", false, "one agent file to file"), ("all", "boolean", false, "file every unfiled agent"), ("no-pr", "boolean", false, "commit locally only")], writes: true },
    Spec { name: "undo", says: "Put back the last thing RarKeeper did, or a given one.", when: "The user wants to reverse a filing or a change. Every change has an id in `log`.", args: &[("id", "string", false, "the change id from `log`"), ("last", "boolean", false, "undo the most recent change")], writes: true },
    Spec { name: "log", says: "Everything RarKeeper filed or changed, and why.", when: "The user asks what RarKeeper did, or you need an id to undo.", args: &[("limit", "number", false, "how many recent entries; default 20")], writes: false },
    Spec { name: "list", says: "Find agents in your RARs.", when: "The user is looking for an agent by topic or name.", args: &[QUERY, RAR], writes: false },
    Spec { name: "search", says: "Same as list.", when: "Alias of list.", args: &[QUERY, RAR], writes: false },
    Spec { name: "show", says: "One agent in full: where it lives and whether it's installed here.", when: "The user asks about one specific agent.", args: &[("query", "string", true, "the agent's name or words that pick exactly one"), RAR], writes: false },
    Spec { name: "changes", says: "New, changed and removed agents in the RARs you follow since you last looked.", when: "The user asks what's new. Marks everything shown as seen.", args: &[RAR], writes: true },
    Spec { name: "installed", says: "Which RAR agents your Brainstems have, and whether they're current.", when: "The user asks what is installed or whether copies are up to date (drift).", args: &[RAR], writes: false },
    Spec { name: "rars", says: "The RARs RarKeeper keeps track of.", when: "The user asks which registries exist or are tracked.", args: &[RAR], writes: false },
    Spec { name: "discover", says: "Look for more RARs on this computer, on GitHub and through their upstreams.", when: "The user mentions a registry RarKeeper doesn't know, or asks to find RARs.", args: &[], writes: true },
    Spec { name: "follow", says: "Show a RAR's changes in your daily note.", when: "The user wants updates from a RAR.", args: &[("rar", "string", true, "which RAR")], writes: true },
    Spec { name: "mute", says: "Hide a RAR from lists and the daily note.", when: "The user doesn't care about a RAR.", args: &[("rar", "string", true, "which RAR")], writes: true },
    Spec { name: "unmute", says: "Show a muted RAR again.", when: "The user wants a muted RAR back.", args: &[("rar", "string", true, "which RAR")], writes: true },
    Spec { name: "dedupe", says: "Agents kept in more than one RAR, and which copy to keep.", when: "The user asks about duplicates. Read-only.", args: &[QUERY, RAR], writes: false },
    Spec { name: "federation", says: "How each RAR relates to its upstream.", when: "The user asks about upstream/instance RARs (federation).", args: &[RAR], writes: false },
    Spec { name: "progress", says: "How far each self-tracking agent in a trusted RAR has got.", when: "The user asks about progress of agents that track their own stages. Runs code only for trusted RARs.", args: &[QUERY, RAR], writes: false },
    Spec { name: "brainstem", says: "Your Brainstem: status, ensure, install, start, stop, restart, update, rollback, backup, ask.", when: "The user asks about their Brainstem, it seems down, or they want it updated or backed up. `brainstem ask` puts a question to it.", args: &[("action", "string", true, "status | ensure | install | start | stop | restart | update | rollback | backup | ask"), ("question", "string", false, "for ask")], writes: true },
    Spec { name: "ask", says: "Ask your Brainstem a question, with RarKeeper's facts attached.", when: "The user asks a question about their agents or RARs that needs reasoning, not a list.", args: &[("question", "string", true, "the question in plain words")], writes: false },
    Spec { name: "do", says: "Say what you want in plain words; RarKeeper plans it and does it.", when: "The user's request doesn't map to one command. Shows the plan first for anything outside the user's own RAR.", args: &[("request", "string", true, "what the user said")], writes: true },
    Spec { name: "morning", says: "The daily sweep: look for RARs, changes and unfiled agents, then a short note.", when: "The user asks to clean up or catch up.", args: &[], writes: true },
    Spec { name: "digest", says: "Post the short daily note now.", when: "The user wants today's note.", args: &[], writes: true },
    Spec { name: "serve", says: "The background keeper (runs at login).", when: "Not for AIs: the service runs it.", args: &[("once", "boolean", false, "one pass, then exit")], writes: true },
    Spec { name: "service", says: "The background keeper: status, start, stop.", when: "The user asks whether RarKeeper is running in the background.", args: &[("action", "string", true, "status | start | stop")], writes: true },
    Spec { name: "connect", says: "Add RarKeeper to your AIs (Copilot, Claude, Codex, Gemini, Cursor, Windsurf, Brainstem).", when: "The user wants another AI to use RarKeeper. `--dry-run` shows the exact config changes.", args: &[("ai", "string", false, "one AI, or --all"), ("all", "boolean", false, "every AI found")], writes: true },
    Spec { name: "disconnect", says: "Take RarKeeper out of your AIs' settings, exactly as they were.", when: "The user wants RarKeeper removed from an AI.", args: &[("ai", "string", false, "one AI, or --all"), ("all", "boolean", false, "every AI connected")], writes: true },
    Spec { name: "init", says: "Set everything up: Brainstem, your RAR, the keeper and your AIs.", when: "First run on a computer. Safe to run again.", args: &[("home-rar", "string", false, "owner/repo or a folder"), ("no-service", "boolean", false, "skip the background keeper"), ("no-brainstem", "boolean", false, "skip the Brainstem")], writes: true },
    Spec { name: "doctor", says: "Check everything is all set, with the north-star measures.", when: "Something seems wrong, or the user asks if all is well.", args: &[], writes: false },
    Spec { name: "new-rar", says: "Make a new RAR with RarKeeper built in.", when: "The user wants a new registry.", args: &[("name", "string", true, "the folder or repo name"), ("owner", "string", false, "the publisher name")], writes: true },
    Spec { name: "publish", says: "Put your local RAR on GitHub (private by default).", when: "The user wants their RAR on GitHub.", args: &[("private", "boolean", false, "private repo (default)")], writes: true },
    Spec { name: "update-self", says: "Update RarKeeper itself (checked before it swaps).", when: "The user asks to update RarKeeper.", args: &[], writes: true },
    Spec { name: "uninstall", says: "Remove RarKeeper and only the files it made. Your Brainstem and RARs stay.", when: "The user wants RarKeeper gone.", args: &[], writes: true },
    Spec { name: "carry", says: "Take your AI with you: your whole RAR plus your soul, memory and agents in one bundle (no secrets), restored anywhere.", when: "The user is moving computers, removing a tool, or wants to be sure nothing is lost. `carry export` makes the bundle; `carry restore <bundle|RAR>` brings it back and checks it answers.", args: &[("action", "string", true, "export | restore"), ("from", "string", false, "for restore: a bundle file, a RAR folder or owner/repo"), ("to", "string", false, "for export: where to write the bundle")], writes: true },
    Spec { name: "deck-list", says: "Your cards and decks.", when: "The user asks what cards or decks their AI has, or which deck is in use.", args: &[], writes: false },
    Spec { name: "deck-use", says: "Load a deck: its agents go into your Brainstem (undo any time).", when: "The user wants to switch what their AI can do to a named deck (a loadout of cards).", args: &[("deck", "string", true, "the deck's name, e.g. Genesis")], writes: true },
    Spec { name: "summon", says: "Bring in a card by its seed or seven words: checked, filed in your RAR, loaded.", when: "The user says a card's seven words, scans its seed, or asks to summon a card.", args: &[("words", "string", true, "the seven words, or the seed number")], writes: true },
    Spec { name: "needs", says: "Anything that needs you (a real choice or a sign-in).", when: "Check this at the start of a chat or whenever RarKeeper exits 3; ask the user the one sentence with its buttons, then call decide with their pick.", args: &[], writes: false },
    Spec { name: "decide", says: "Pass on your answer to a question RarKeeper asked.", when: "The user picked a button for one of the open decisions.", args: &[("id", "string", true, "the decision id"), ("choice", "string", true, "the button label they picked")], writes: true },
    Spec { name: "help", says: "This list.", when: "You need the command list or schemas.", args: &[], writes: false },
];

pub fn help(args: &Args) -> Out {
    let cmds: Vec<Value> = COMMANDS.iter().map(|c| json!({
        "name": c.name, "says": c.says, "when_to_use": c.when, "writes": c.writes,
        "args": c.args.iter().map(|(n, t, r, d)| json!({"name": n, "type": t, "required": r, "description": d})).collect::<Vec<_>>(),
    })).collect();
    let mut text = format!("{} RarKeeper: {}\nYour home RAR is your AI: its soul, agents and memory, in files you own. RarKeeper keeps every agent and Brainstem on this computer filed in it.\n\n", crate::SAYING, crate::TAGLINE);
    for c in COMMANDS {
        text.push_str(&format!("  {:<12} {}\n", c.name, c.says));
    }
    text.push_str("\nBuilt on Brainstem · speaks RAPP. Add --json to any command for machine-readable output. Exit codes: 0 ok, 1 error, 2 bad usage, 3 needs you, 4 unfiled agents (--strict).");
    let _ = args;
    Out::ok(
        text,
        json!({"version": crate::VERSION, "schema": crate::SCHEMA, "exit_codes": {"0": "ok", "1": "error", "2": "bad usage", "3": "needs a person", "4": "unfiled agents found (--strict)"}, "commands": cmds}),
    )
}

/// `do "<request>"`: ask the host Brainstem which commands fit, then run the ones that only touch the user's own
/// things. Anything else comes back as a plan to confirm (exit 3), never done silently.
pub fn cmd_do(ctx: &Ctx, args: &Args) -> Out {
    let request = args.rest(1);
    if request.trim().is_empty() {
        return Out::err(2, "Say what you want, e.g. rar-keeper do \"file my new agents\".");
    }
    let names: Vec<&str> = COMMANDS.iter().map(|c| c.name).filter(|n| !matches!(*n, "serve" | "do" | "uninstall" | "help")).collect();
    let prompt = format!(
        "You plan commands for RarKeeper. Commands: {}. Reply with ONLY a JSON array of objects {{\"command\": name, \"args\": [words], \"outside_own_rar\": true|false}} for this request: {}",
        names.join(", "), request);
    let plan_text = match crate::brainstem::chat(ctx, &prompt) {
        Ok(t) => t,
        Err(e) => {
            return Out {
                text: format!("This needs your Brainstem to plan it, and it didn't answer ({e})."),
                data: json!({"error": e, "needs": "brainstem"}),
                code: 3,
            }
        }
    };
    let plan: Vec<Value> = extract_json_array(&plan_text).unwrap_or_default();
    let plan: Vec<Value> = plan.into_iter().filter(|p| p["command"].as_str().map(|c| names.contains(&c)).unwrap_or(false)).collect();
    if plan.is_empty() {
        return Out {
            text: "I couldn't turn that into a plan. Try saying it another way.".into(),
            data: json!({"plan": [], "brainstem_said": plan_text}),
            code: 2,
        };
    }
    let risky = plan.iter().any(|p| {
        p["outside_own_rar"].as_bool().unwrap_or(true) && COMMANDS.iter().any(|c| Some(c.name) == p["command"].as_str() && c.writes)
    });
    let lines: Vec<String> = plan
        .iter()
        .map(|p| {
            format!(
                "rar-keeper {} {}",
                p["command"].as_str().unwrap_or(""),
                p["args"].as_array().map(|a| a.iter().filter_map(|w| w.as_str()).collect::<Vec<_>>().join(" ")).unwrap_or_default()
            )
            .trim()
            .to_string()
        })
        .collect();
    if (risky && !ctx.yes) || ctx.dry_run {
        return Out {
            text: format!("Here's the plan; say yes to go ahead:\n  {}", lines.join("\n  ")),
            data: json!({"plan": plan, "done": false, "needs": if ctx.dry_run { "nothing: dry run" } else { "a yes: this touches something outside your own RAR" }}),
            code: if ctx.dry_run { 0 } else { 3 },
        };
    }
    let mut results = vec![];
    let mut said = vec![];
    for p in &plan {
        let mut raw: Vec<String> = vec![p["command"].as_str().unwrap_or("").to_string()];
        raw.extend(p["args"].as_array().into_iter().flatten().filter_map(|w| w.as_str().map(String::from)));
        let a = Args::parse(&raw);
        let o = crate::run(ctx, &raw[0], &a);
        said.push(o.text.clone());
        results.push(crate::envelope(&raw[0], &o));
    }
    Out::ok(said.join("\n"), json!({"plan": plan, "done": true, "results": results}))
}

fn extract_json_array(s: &str) -> Option<Vec<Value>> {
    let start = s.find('[')?;
    let end = s.rfind(']')?;
    serde_json::from_str::<Value>(&s[start..=end]).ok()?.as_array().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_command_says_when_to_use_it() {
        for c in COMMANDS {
            assert!(!c.when.is_empty() && !c.says.is_empty(), "{}", c.name);
        }
    }
    #[test]
    fn plans_are_read_out_of_chatty_answers() {
        let v = extract_json_array("Sure! [{\"command\":\"summary\",\"args\":[],\"outside_own_rar\":false}] done").unwrap();
        assert_eq!(v[0]["command"], "summary");
    }
}
