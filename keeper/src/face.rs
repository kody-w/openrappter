//! The needs queue: how RarKeeper reaches a person when something truly needs them (a real choice, a sign-in).
//! Questions wait in `~/.rar-keeper/needs.json`; any face picks them up (`needs --json`, or the `needs` MCP tool),
//! asks the person, and answers with `decide`. RarKeeper never knows or cares which face that is.
//!
//! Every need is one plain sentence plus buttons, recommended answer first.

use crate::util::{self, Ctx};
use crate::{Args, Out};
use serde_json::{json, Value};

/// Put a question on the queue. `key` keeps one open question per topic (a newer one replaces the older).
pub fn ask(ctx: &Ctx, key: &str, sentence: &str, buttons: &[(&str, Option<String>)]) -> Option<String> {
    if ctx.dry_run {
        return None;
    }
    let id = format!("{key}-{}", util::now_secs());
    let mut asked = std::fs::read_to_string(ctx.p("logs/asked.jsonl")).unwrap_or_default();
    asked.push_str(&format!("{}\n", json!({"at": util::iso(util::now_secs()), "key": key})));
    let _ = ctx.write_bytes(&ctx.p("logs/asked.jsonl"), asked.as_bytes());
    let need = json!({"id": id, "key": key, "asked": util::iso(util::now_secs()), "sentence": sentence,
        "buttons": buttons.iter().map(|(l, a)| json!({"label": l, "then": a})).collect::<Vec<_>>()});
    let mut all = util::read_json(&ctx.p("needs.json")).unwrap_or_else(|| json!({"open": []}));
    if let Some(list) = all["open"].as_array_mut() {
        list.retain(|d| d["key"] != key);
        list.push(need);
    }
    let _ = ctx.write_json(&ctx.p("needs.json"), &all);
    Some(id)
}

/// `needs`: what's waiting for the person. Exit 3 when something is waiting, so a face knows to ask.
pub fn cmd_needs(ctx: &Ctx, _args: &Args) -> Out {
    let all = util::read_json(&ctx.p("needs.json")).unwrap_or_else(|| json!({"open": []}));
    let open: Vec<Value> = all["open"].as_array().cloned().unwrap_or_default();
    if open.is_empty() {
        return Out::ok("Nothing needs you.", json!({"open": []}));
    }
    let lines: Vec<String> = open
        .iter()
        .map(|d| {
            format!(
                "{}  [{}]",
                d["sentence"].as_str().unwrap_or(""),
                d["buttons"]
                    .as_array()
                    .map(|b| b.iter().filter_map(|x| x["label"].as_str()).collect::<Vec<_>>().join("]  ["))
                    .unwrap_or_default()
            )
        })
        .collect();
    Out { text: lines.join("\n"), data: json!({"open": open}), code: 3 }
}
/// `decide <id> <button>`: the person's answer, passed on by their AI. Runs the button's follow-up command, if any.
pub fn cmd_decide(ctx: &Ctx, args: &Args) -> Out {
    let (Some(id), Some(choice)) =
        (args.cmd.get(1).cloned().or(args.opt("id").map(String::from)), args.cmd.get(2).cloned().or(args.opt("choice").map(String::from)))
    else {
        return Out::err(2, "decide takes the decision id and the button label, e.g. decide signin-123 \"Sign in\".");
    };
    let mut all = util::read_json(&ctx.p("needs.json")).unwrap_or_else(|| json!({"open": []}));
    let Some(list) = all["open"].as_array_mut() else { return Out::err(2, "Nothing is waiting with that id.") };
    let Some(i) = list.iter().position(|d| d["id"].as_str() == Some(id.as_str())) else {
        return Out::err(2, "Nothing is waiting with that id.");
    };
    let d = list.remove(i);
    let then = d["buttons"]
        .as_array()
        .and_then(|b| b.iter().find(|x| x["label"].as_str().map(|l| l.eq_ignore_ascii_case(&choice)).unwrap_or(false)))
        .and_then(|b| b["then"].as_str().map(String::from));
    if !ctx.dry_run {
        let _ = ctx.write_json(&ctx.p("needs.json"), &all);
    }
    let mut result = json!({"id": id, "choice": choice, "then": then});
    if let Some(cmd) = then.as_deref().and_then(|t| t.strip_prefix("run:")) {
        let raw: Vec<String> = cmd.split_whitespace().map(String::from).collect();
        let a = Args::parse(&raw);
        let o = crate::run(ctx, &raw[0], &a);
        result["result"] = crate::envelope(&raw[0], &o);
        return Out::ok(o.text, result);
    }
    Out::ok("Got it.", result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ctx(name: &str) -> Ctx {
        let state =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/unit-tmp").join(format!("rk-face-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&state);
        Ctx { home: state.clone(), state, offline: true, dry_run: false, no_brainstem: true, yes: false }
    }
    #[test]
    fn needs_queue_round_trip() {
        let c = ctx("q");
        assert_eq!(cmd_needs(&c, &Args::default()).code, 0, "empty queue: nothing needs you");
        let id = ask(&c, "signin", "Sign in again?", &[("Sign in", Some("open:x".into())), ("Later", None)]).unwrap();
        ask(&c, "signin", "Sign in again, please?", &[("Sign in", None)]);
        let n = cmd_needs(&c, &Args::default());
        assert_eq!(n.code, 3, "something waits for a person");
        assert_eq!(n.data["open"].as_array().unwrap().len(), 1, "one open question per topic");
        assert!(n.text.contains("[Sign in]"));
        let _ = id;
        let open_id = n.data["open"][0]["id"].as_str().unwrap().to_string();
        let a = Args::parse(&["decide".into(), open_id.clone(), "Sign in".into()]);
        let d = cmd_decide(&c, &a);
        assert!(d.code == 0 || d.code == 3, "{}", d.text);
        assert_eq!(cmd_needs(&c, &Args::default()).code, 0, "answered questions leave the queue");
        let bad = cmd_decide(&c, &Args::parse(&["decide".into(), "nope".into(), "x".into()]));
        assert_ne!(bad.code, 0);
    }
}
