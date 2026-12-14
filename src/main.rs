//! rar-keeper: everything in its place. One headless binary that files every agent and Brainstem on a computer into
//! a RAR, looks after the global Brainstem, and plugs into any AI over MCP. It is layer L1 (LAYERS.md): it needs
//! nothing above it and uses the Brainstem (L0) only through its published interface.
//!
//! Every command prints one short plain line for people, or a stable envelope with `--json` for AIs:
//! `{"schema":"rar-keeper/1","command":..,"ok":..,"exit":..,"data":{..}}`.
//! Exit codes: 0 ok · 1 error · 2 bad usage · 3 needs a person · 4 unfiled agents found (with --strict).

mod brainstem;
mod cards;
mod carry;
mod commands;
mod connect;
mod face;
mod mcp;
mod orphans;
mod rapp;
mod rars;
mod serve;
mod setup;
mod util;

use serde_json::{json, Value};
use util::Ctx;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const SCHEMA: &str = "rar-keeper/1";
/// The family saying comes first everywhere; the product tagline second (brand/FAMILY.md).
pub const SAYING: &str = "Your AI lives on.";
pub const TAGLINE: &str = "Everything in its place.";

/// What a command hands back: plain words for people, data for AIs, and an exit code.
pub struct Out {
    pub text: String,
    pub data: Value,
    pub code: i32,
}

impl Out {
    pub fn ok(text: impl Into<String>, data: Value) -> Out {
        Out { text: text.into(), data, code: 0 }
    }
    pub fn err(code: i32, text: impl Into<String>) -> Out {
        let t = text.into();
        Out { data: json!({"error": t}), text: t, code }
    }
}

/// The parsed command line: the words, and the `--name value` / `--flag` options.
#[derive(Default, Clone, Debug)]
pub struct Args {
    pub cmd: Vec<String>,
    pub opts: std::collections::BTreeMap<String, String>,
    pub json: bool,
}

impl Args {
    pub fn parse(raw: &[String]) -> Args {
        let mut a = Args::default();
        let mut i = 0;
        while i < raw.len() {
            let w = &raw[i];
            if let Some(name) = w.strip_prefix("--") {
                if let Some((k, v)) = name.split_once('=') {
                    a.opts.insert(k.into(), v.into());
                } else if FLAGS.contains(&name) {
                    a.opts.insert(name.into(), "true".into());
                } else if i + 1 < raw.len() && !raw[i + 1].starts_with("--") {
                    a.opts.insert(name.into(), raw[i + 1].clone());
                    i += 1;
                } else {
                    a.opts.insert(name.into(), "true".into());
                }
            } else {
                a.cmd.push(w.clone());
            }
            i += 1;
        }
        a.json = a.flag("json");
        a
    }
    pub fn flag(&self, k: &str) -> bool {
        self.opts.get(k).map(|v| v != "false" && v != "0").unwrap_or(false)
    }
    pub fn opt(&self, k: &str) -> Option<&str> {
        self.opts.get(k).map(|s| s.as_str())
    }
    /// The words after the command (and sub-command), joined: a query, a path, a question.
    pub fn rest(&self, skip: usize) -> String {
        self.cmd.iter().skip(skip).cloned().collect::<Vec<_>>().join(" ")
    }
}

const FLAGS: &[&str] =
    &["json", "dry-run", "no-brainstem", "no-service", "strict", "all", "last", "yes", "private", "force", "quiet", "no-pr"];

fn main() {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    let args = Args::parse(&raw);
    let mut ctx = Ctx::from_env();
    ctx.dry_run = args.flag("dry-run");
    ctx.no_brainstem |= args.flag("no-brainstem");
    ctx.yes = args.flag("yes");
    if args.cmd.first().map(|s| s.as_str()) == Some("mcp") {
        std::process::exit(mcp::serve_stdio(&ctx));
    }
    let name = args.cmd.first().cloned().unwrap_or_else(|| "summary".into());
    let out = run(&ctx, &name, &args);
    emit(&name, &args, &out);
    std::process::exit(out.code);
}

/// Print a result the way the caller asked: plain words, or the JSON envelope.
pub fn emit(name: &str, args: &Args, out: &Out) {
    if args.json {
        println!("{}", serde_json::to_string_pretty(&envelope(name, out)).unwrap_or_default());
    } else if !out.text.is_empty() {
        if out.code == 0 || out.code == 3 || out.code == 4 {
            println!("{}", out.text);
        } else {
            eprintln!("{}", out.text);
        }
    }
}

pub fn envelope(name: &str, out: &Out) -> Value {
    json!({"schema": SCHEMA, "command": name, "ok": out.code == 0 || out.code == 4, "exit": out.code, "data": out.data})
}

/// Run one command by name. Unknown words print help and exit 0 (the RAR contract for standalone runs).
pub fn run(ctx: &Ctx, name: &str, args: &Args) -> Out {
    let first_use = !matches!(
        name,
        "help"
            | "version"
            | "--help"
            | "-h"
            | "brainstem"
            | "init"
            | "doctor"
            | "uninstall"
            | "mcp"
            | "connect"
            | "disconnect"
            | "log"
            | "undo"
            | "needs"
            | "decide"
    );
    if first_use {
        setup::migrate_state(ctx);
    }
    // Ensure, then heal (LAYERS.md rule 3): RarKeeper requires the Brainstem, so it makes sure one is there and
    // answering before it starts. If that fails it says so in one line and carries on; only ask/do need its answer.
    if first_use && !ctx.no_brainstem && !ctx.dry_run && (!brainstem::present(ctx) || brainstem::health(ctx).is_none()) {
        let r = brainstem::ensure(ctx);
        if r.code == 1 {
            eprintln!("{}", r.text);
        }
    }
    match name {
        "help" | "--help" | "-h" => commands::help(args),
        "version" | "--version" | "-V" => Out::ok(
            format!("Your AI lives on. RarKeeper {VERSION}: everything in its place. Built on Brainstem · speaks RAPP."),
            json!({"version": VERSION, "saying": SAYING, "tagline": TAGLINE, "built_on": ["Brainstem"], "speaks": ["RAPP"]}),
        ),
        "rars" => rars::cmd_rars(ctx, args),
        "discover" => rars::cmd_discover(ctx, args),
        "follow" => rars::cmd_watch(ctx, args, "follow"),
        "mute" => rars::cmd_watch(ctx, args, "mute"),
        "unmute" => rars::cmd_watch(ctx, args, "neutral"),
        "summary" => rars::cmd_summary(ctx, args),
        "list" | "search" => rars::cmd_list(ctx, args),
        "show" => rars::cmd_show(ctx, args),
        "changes" => rars::cmd_changes(ctx, args),
        "installed" => rars::cmd_installed(ctx, args),
        "federation" => rars::cmd_federation(ctx, args),
        "dedupe" => rars::cmd_dedupe(ctx, args),
        "progress" => rars::cmd_progress(ctx, args),
        "orphans" => orphans::cmd_orphans(ctx, args),
        "adopt" => orphans::cmd_adopt(ctx, args),
        "undo" => orphans::cmd_undo(ctx, args),
        "log" => orphans::cmd_log(ctx, args),
        "brainstem" => brainstem::cmd(ctx, args),
        "ask" => brainstem::cmd_ask(ctx, &args.rest(1)),
        "serve" => serve::cmd_serve(ctx, args),
        "service" => serve::cmd_service(ctx, args),
        "morning" => serve::cmd_morning(ctx, args),
        "digest" => serve::cmd_digest(ctx, args),
        "connect" => connect::cmd_connect(ctx, args, true),
        "disconnect" => connect::cmd_connect(ctx, args, false),
        "init" => setup::cmd_init(ctx, args),
        "doctor" => setup::cmd_doctor(ctx, args),
        "uninstall" => setup::cmd_uninstall(ctx, args),
        "update-self" => setup::cmd_update_self(ctx, args),
        "new-rar" => setup::cmd_new_rar(ctx, args),
        "publish" => setup::cmd_publish(ctx, args),
        "do" => commands::cmd_do(ctx, args),
        "carry" => carry::cmd(ctx, args),
        "deck" => cards::cmd_deck(ctx, args),
        "deck-list" => cards::deck_list(ctx),
        "deck-use" => {
            let mut a = args.clone();
            a.cmd = vec!["deck".into(), "use".into()].into_iter().chain(args.cmd.iter().skip(1).cloned()).collect();
            cards::cmd_deck(ctx, &a)
        }
        "summon" => cards::cmd_summon(ctx, args),
        "needs" => face::cmd_needs(ctx, args),
        "decide" => face::cmd_decide(ctx, args),
        _ => commands::help(args),
    }
}
