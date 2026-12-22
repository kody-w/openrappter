//! Cards and decks (RAPP L0 formats, see RAR's CONSTITUTION and `contracts/rapp.v1.md`).
//!
//! A card (`x_agent.py.card`) is an agent plus a `__card__` shell; a deck card (`x_agent.py.card.<Deck>`) also says
//! which deck it belongs to. A user's home RAR is a collection of cards, and a deck is a loadout. The Brainstem runs
//! only bare `.py` files, so loading a deck *sheds* its cards into the Brainstem's `agents/` folder; the Brainstem is
//! never changed and has no deck code.
//!
//! Card data comes from RAPP's own code: `rapp_sdk.py` from the RAR repo, pinned by commit and sha256 and run
//! unmodified through `cards/rapp_cards_shim.py` (mint, extract, seven words). Shedding is the text operation the
//! CONSTITUTION defines: drop the `__card__` assignment, keep everything else byte for byte.

use crate::util::{self, Ctx};
use crate::{brainstem, orphans, rars, Args, Out};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

/// RAPP's SDK, pinned (kody-w/RAR).
pub const RAPP_SDK_COMMIT: &str = "fb8d8c81f446df7904829225b997bb66d22f3d24";
pub const RAPP_SDK_SHA256: &str = "32bfe2b27357269671c3f0856eeb7a860e65d6a74da36f4af8e7324681e62f47";
const SHIM: &str = include_str!("../cards/rapp_cards_shim.py");

/// Where the pinned SDK is on this computer, fetching (and checking) it once if needed.
fn sdk(ctx: &Ctx) -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("RAR_KEEPER_RAPP_SDK") {
        return Ok(PathBuf::from(p));
    }
    let cached = ctx.cache().join(format!("rapp_sdk-{}.py", &RAPP_SDK_COMMIT[..12]));
    if util::sha256_file(&cached).as_deref() == Some(RAPP_SDK_SHA256) {
        return Ok(cached);
    }
    // A local RAR checkout at the pinned content works too, with no network.
    for (_, rar) in rars::load(ctx) {
        if let Some(dir) = rars::checkout(&rar) {
            let p = dir.join("rapp_sdk.py");
            if util::sha256_file(&p).as_deref() == Some(RAPP_SDK_SHA256) {
                ctx.write_bytes(&cached, &std::fs::read(&p).map_err(|e| e.to_string())?)?;
                return Ok(cached);
            }
        }
    }
    if ctx.offline {
        return Err("RAPP's card code isn't on this computer yet and RarKeeper is offline".into());
    }
    let curl = util::which("curl").ok_or("curl is needed to fetch RAPP's card code")?;
    let url = format!("https://raw.githubusercontent.com/kody-w/RAR/{RAPP_SDK_COMMIT}/rapp_sdk.py");
    let r = util::run(Command::new(curl).args(["-fsSL", &url]), Duration::from_secs(120));
    if !r.ok {
        return Err(format!("couldn't fetch RAPP's card code: {}", r.err.trim()));
    }
    if util::sha256(r.out.as_bytes()) != RAPP_SDK_SHA256 {
        return Err("RAPP's card code doesn't match its pinned checksum; not using it".into());
    }
    ctx.write_bytes(&cached, r.out.as_bytes())?;
    Ok(cached)
}

/// Ask RAPP's card code something (see the shim's docstring).
fn shim(ctx: &Ctx, cmd: &str, req: &Value) -> Result<Value, String> {
    let sdk = sdk(ctx)?;
    let shim = ctx.cache().join("rapp_cards_shim.py");
    if std::fs::read_to_string(&shim).ok().as_deref() != Some(SHIM) {
        util::write_atomic(&shim, SHIM.as_bytes())?;
    }
    let py = util::which("python3").or_else(|| util::which("python")).ok_or("Python is needed for cards")?;
    let mut child = Command::new(py)
        .arg(&shim)
        .arg(&sdk)
        .arg(cmd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    use std::io::Write;
    child.stdin.take().ok_or("no stdin")?.write_all(req.to_string().as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("RAPP's card code failed: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("")));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("RAPP's card code answered oddly: {e}"))
}

/// The bare agent inside a card: the `__card__ = {...}` assignment removed, everything else unchanged.
pub fn shed(text: &str) -> String {
    match crate::rapp::literal_span(text, "__card__") {
        Some((start, end)) => {
            let mut s = text[..start].trim_end_matches([' ', '\n']).to_string();
            s.push('\n');
            let rest = text[end..].trim_start_matches('\n');
            if !rest.is_empty() {
                s.push('\n');
                s.push_str(rest);
            }
            s
        }
        None => text.to_string(),
    }
}

/// Seeds are up to 70 bits, so they're compared as exact decimal text, never as floats.
fn seed_is(v: &Value, seed: &str) -> bool {
    if let Some(s) = v.as_str() {
        return s == seed;
    }
    let text = v.to_string();
    v.is_number() && text == seed
}

pub fn has_card(text: &str) -> bool {
    crate::rapp::literal_span(text, "__card__").is_some()
}

/// `x_agent.py.card.Genesis` -> ("x_agent", Some("Genesis")); `x_agent.py.card` -> ("x_agent", None).
pub fn card_name(file: &str) -> Option<(String, Option<String>)> {
    let (stem, rest) = file.split_once(".py.card")?;
    let deck = rest.strip_prefix('.').filter(|d| !d.is_empty()).map(String::from);
    (rest.is_empty() || deck.is_some()).then(|| (stem.to_string(), deck))
}

/// Re-shell agents that have no card (RAPP mints one from the manifest). Returns path -> card text, or the reason
/// there's none (for example, no manifest). Files that already wear a card are returned as they are.
pub fn reshell(ctx: &Ctx, paths: &[PathBuf]) -> BTreeMap<PathBuf, Result<String, String>> {
    let mut out = BTreeMap::new();
    if paths.is_empty() {
        return out;
    }
    let req = json!({"paths": paths.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>()});
    let answer = match shim(ctx, "cards", &req) {
        Ok(a) => a,
        Err(e) => {
            for p in paths {
                out.insert(p.clone(), Err(e.clone()));
            }
            return out;
        }
    };
    for c in answer["cards"].as_array().into_iter().flatten() {
        let p = PathBuf::from(c["path"].as_str().unwrap_or(""));
        let src = std::fs::read_to_string(&p).unwrap_or_default();
        let r = if c["had_card"] == true {
            Ok(src)
        } else if c["card"].is_object() {
            shim(ctx, "shell", &json!({"source": src, "card": c["card"]}))
                .and_then(|t| t["text"].as_str().map(String::from).ok_or_else(|| "no text".into()))
        } else {
            Err(c["problem"].as_str().unwrap_or("no card").to_string())
        };
        out.insert(p, r);
    }
    out
}

fn home_dir(ctx: &Ctx) -> Result<PathBuf, String> {
    rars::home(ctx).and_then(|(_, _, f)| f).ok_or_else(|| "You don't have a RAR yet. Run rar-keeper init and I'll make one.".into())
}

/// Every card in the home RAR, with its deck (if any).
pub fn all_cards(ctx: &Ctx) -> Vec<(PathBuf, String, Option<String>)> {
    let Ok(dir) = home_dir(ctx) else { return vec![] };
    let mut v = vec![];
    let mut stack = vec![dir];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            let n = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if n != ".git" {
                    stack.push(p);
                }
                continue;
            }
            if let Some((stem, deck)) = card_name(&n) {
                v.push((p, stem, deck));
            }
        }
    }
    v.sort();
    v
}

pub fn cmd_deck(ctx: &Ctx, args: &Args) -> Out {
    match args.cmd.get(1).map(String::as_str) {
        Some("use") => match args.cmd.get(2).cloned().or_else(|| args.opt("deck").map(String::from)) {
            Some(d) => deck_use(ctx, &d),
            None => Out::err(2, "Say which deck: rar-keeper deck use <Deck>."),
        },
        _ => deck_list(ctx),
    }
}

pub fn deck_list(ctx: &Ctx) -> Out {
    let cards = all_cards(ctx);
    let mut decks: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (_, stem, deck) in &cards {
        if let Some(d) = deck {
            decks.entry(d.clone()).or_default().push(stem.clone());
        }
    }
    let active = util::read_json(&ctx.p("deck.json")).and_then(|v| v["active"].as_str().map(String::from));
    // RAR cards kept in this computer's Brainstem homes (found by the last full sweep); carry takes them along.
    let kept: Vec<String> = util::read_json(&ctx.p("orphans.json"))
        .and_then(|r| r["rar_cards"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .filter(|p| Path::new(p).is_file())
        .collect();
    let loose = cards.iter().filter(|(_, _, d)| d.is_none()).count();
    let text = if decks.is_empty() {
        format!("Your RAR holds {} cards and no decks yet.", cards.len())
    } else {
        let list: Vec<String> = decks
            .iter()
            .map(|(d, c)| format!("{d} ({} cards){}", c.len(), if active.as_deref() == Some(d) { ", in use" } else { "" }))
            .collect();
        format!("Your RAR holds {} cards. Decks: {}.", cards.len(), list.join(", "))
    };
    let text = if kept.is_empty() {
        text
    } else {
        let names: Vec<String> = kept
            .iter()
            .filter_map(|p| Path::new(p).file_name().map(|n| n.to_string_lossy().trim_end_matches(".card.html").to_string()))
            .collect();
        format!("{text} Kept in your Brainstems: {} RAR card{} ({}).", kept.len(), if kept.len() == 1 { "" } else { "s" }, names.join(", "))
    };
    Out::ok(
        text,
        json!({"cards": cards.len(), "loose_cards": loose, "active": active, "rar_cards": kept.iter().map(|p| ctx.show(Path::new(p))).collect::<Vec<_>>(),
        "decks": decks.iter().map(|(d, c)| json!({"deck": d, "cards": c})).collect::<Vec<_>>()}),
    )
}

/// Can these agents be loaded? Asked before anything changes, so that a file in the way never stops a load half way.
fn can_load(ctx: &Ctx, items: &[(String, String)]) -> Result<(), String> {
    let dir = brainstem::agents_dir(ctx);
    if !dir.is_dir() {
        return Err(format!("{} isn't there", ctx.show(&dir)));
    }
    items.iter().try_for_each(|(stem, _)| util::read_if_there(&dir.join(format!("{stem}.py"))).map(|_| ()))
}

/// Write bare agents into the Brainstem's agents folder, keeping whatever they replace so it can be undone.
fn load_into_brainstem(ctx: &Ctx, items: &[(String, String)], keep: &Path) -> Result<(Vec<Value>, Vec<Value>), String> {
    can_load(ctx, items)?;
    let dir = brainstem::agents_dir(ctx);
    let (mut written, mut kept) = (vec![], vec![]);
    for (stem, bare) in items {
        let to = dir.join(format!("{stem}.py"));
        if let Some(old) = util::read_if_there(&to)? {
            if old == bare.as_bytes() {
                written.push(json!({"path": to, "sha256": util::sha256(bare.as_bytes()), "was_there": true}));
                continue;
            }
            let k = keep.join(format!("{stem}.py"));
            util::write_atomic(&k, &old)?;
            kept.push(json!({"path": to, "kept": k}));
        }
        util::write_atomic(&to, bare.as_bytes())?;
        written.push(json!({"path": to, "sha256": util::sha256(bare.as_bytes())}));
    }
    Ok((written, kept))
}

fn deck_use(ctx: &Ctx, deck: &str) -> Out {
    let cards: Vec<_> = all_cards(ctx).into_iter().filter(|(_, _, d)| d.as_deref() == Some(deck)).collect();
    if cards.is_empty() {
        return Out::err(2, format!("There's no deck called {deck} in your RAR. rar-keeper deck list shows them."));
    }
    let (items, skipped) = deck_items(&cards);
    if items.is_empty() {
        return Out {
            text: format!("None of the {deck} deck's cards can run in your Brainstem, so nothing changed."),
            data: json!({"deck": deck, "loaded": 0, "skipped": skipped}),
            code: 1,
        };
    }
    if ctx.dry_run {
        return Out::ok(
            format!("Would load the {deck} deck ({} agents) into your Brainstem.", items.len()),
            json!({"deck": deck, "agents": items.iter().map(|(s, _)| s).collect::<Vec<_>>(), "skipped": skipped, "dry_run": true}),
        );
    }
    if let Err(e) = can_load(ctx, &items) {
        return Out::err(1, format!("Couldn't load the deck: {e}. Nothing changed."));
    }
    // The deck in use before this one: its agents come out, unless the new deck has them too.
    let prev = util::read_json(&ctx.p("deck.json")).unwrap_or_else(|| json!({}));
    let keep = util::free_path(ctx.p("decks").join(util::stamp(util::now_secs())));
    let mut removed = vec![];
    for w in prev["written"].as_array().into_iter().flatten() {
        let p = PathBuf::from(w["path"].as_str().unwrap_or(""));
        let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        if w["was_there"] == true || items.iter().any(|(s, _)| *s == stem) {
            continue;
        }
        if util::sha256_file(&p).as_deref() == w["sha256"].as_str() {
            if let Ok(b) = std::fs::read(&p) {
                let k = keep.join("unloaded").join(p.file_name().unwrap_or_default());
                let _ = util::write_atomic(&k, &b);
                removed.push(json!({"path": p, "kept": k}));
                let _ = std::fs::remove_file(&p);
            }
        }
    }
    let (written, kept) = match load_into_brainstem(ctx, &items, &keep) {
        Ok(x) => x,
        Err(e) => return Out::err(1, format!("Couldn't load the deck: {e}")),
    };
    let _ = ctx.write_json(&ctx.p("deck.json"), &json!({"active": deck, "at": util::iso(util::now_secs()), "written": written}));
    let mut said = format!("Loaded the {deck} deck: {} agents are in your Brainstem now.", written.len());
    if !skipped.is_empty() {
        said.push_str(&format!(" {} cards were left out because they can't run there.", skipped.len()));
    }
    said.push_str(" (undo: rar-keeper undo --last)");
    let id = orphans::record(
        ctx,
        "deck-use",
        &said,
        json!({"deck": deck, "previous": prev, "written": written, "kept": kept, "removed": removed, "skipped": skipped}),
    );
    Out::ok(
        said,
        json!({"id": id, "deck": deck, "loaded": written.len(), "written": written, "replaced": kept, "unloaded": removed, "skipped": skipped}),
    )
}

/// A deck's cards as (stem, bare agent) ready for the Brainstem, and the ones that aren't, with why. A deck card must
/// wear a `__card__` shell, and the agent inside must follow RAPP, so the Brainstem (which loads `*_agent.py`) runs it.
fn deck_items(cards: &[(PathBuf, String, Option<String>)]) -> (Vec<(String, String)>, Vec<Value>) {
    let (mut items, mut skipped) = (vec![], vec![]);
    for (p, stem, _) in cards {
        let Ok(text) = std::fs::read_to_string(p) else {
            skipped.push(json!({"card": p, "agent": stem, "problems": ["it can't be read"]}));
            continue;
        };
        let mut problems = vec![];
        if !has_card(&text) {
            problems.push("it has no __card__".to_string());
        }
        let bare = shed(&text);
        problems.extend(crate::rapp::problems(&bare, stem));
        if problems.is_empty() {
            items.push((stem.clone(), bare));
        } else {
            skipped.push(json!({"card": p, "agent": stem, "problems": problems}));
        }
    }
    (items, skipped)
}

/// What an undo did besides putting things back.
#[derive(Default)]
pub struct Undone {
    /// Files that had changed since: where each was, and where its copy is.
    pub changed: Vec<Value>,
    /// Files an older RarKeeper replaced without keeping the old copy, so they stay as they are.
    pub lost: Vec<PathBuf>,
    /// A RAR folder that was moved aside.
    pub rar: Option<PathBuf>,
}

/// Every file a logged change wrote, replaced or took out.
pub fn touched(e: &Value) -> Vec<PathBuf> {
    ["written", "kept", "removed"]
        .iter()
        .flat_map(|k| e[*k].as_array().into_iter().flatten())
        .filter_map(|v| v["path"].as_str())
        .chain(e["card_file"].as_str())
        .map(PathBuf::from)
        .collect()
}

/// The one undo for whatever was put into a home, code and memory alike (`deck-use`, `summon`, `carry-restore`): take
/// out what was written and put back what it replaced. A file that changed since (a memory grows, an agent is edited)
/// is copied aside first. Nothing is touched until every old copy is read and every changed file is safe.
pub fn undo(ctx: &Ctx, e: &Value) -> Result<Undone, String> {
    let list = |key: &str| e[key].as_array().cloned().unwrap_or_default();
    let path = |v: &Value| PathBuf::from(v.as_str().unwrap_or(""));
    // What each file goes back to: its old bytes, or nothing when it is new.
    let mut back: BTreeMap<PathBuf, Option<Vec<u8>>> =
        list("written").iter().filter(|w| w["was_there"] != true).map(|w| (path(&w["path"]), None)).collect();
    // An older RarKeeper noted a new card on its own.
    if let Some(card) = e["card_file"].as_str() {
        back.insert(PathBuf::from(card), None);
    }
    let mut done = Undone::default();
    for k in list("kept").iter().chain(list("removed").iter()) {
        let from = path(&k["kept"]);
        if from == path(&k["path"]) {
            back.remove(&from);
            done.lost.push(from);
            continue;
        }
        let old = std::fs::read(&from).map_err(|err| format!("the old copy {} can't be read ({err})", ctx.show(&from)))?;
        back.insert(path(&k["path"]), Some(old));
    }
    let wrote: BTreeMap<PathBuf, String> =
        list("written").iter().map(|w| (path(&w["path"]), w["sha256"].as_str().unwrap_or("").to_string())).collect();
    let aside = util::free_path(ctx.p("undone").join(e["id"].as_str().unwrap_or("undo")));
    for (p, old) in &back {
        let Some(now) = util::read_if_there(p)? else { continue };
        if wrote.get(p) == Some(&util::sha256(&now)) || old.as_ref() == Some(&now) {
            continue;
        }
        let copy = aside.join(under(&ctx.home, p));
        util::write_atomic(&copy, &now)?;
        done.changed.push(json!({"path": p, "kept": copy}));
    }
    for (p, old) in &back {
        match old {
            Some(old) => util::write_atomic(p, old)?,
            None if p.exists() => std::fs::remove_file(p).map_err(|err| format!("{}: {err}", ctx.show(p)))?,
            None => {}
        }
    }
    if e["action"] == "deck-use" {
        if e["previous"].is_object() && !e["previous"].as_object().map(|o| o.is_empty()).unwrap_or(true) {
            let _ = ctx.write_json(&ctx.p("deck.json"), &e["previous"]);
        } else {
            let _ = std::fs::remove_file(ctx.p("deck.json"));
        }
    }
    Ok(done)
}

/// Where a kept copy of `p` goes inside a folder of copies: its path from the home folder, or its whole path without
/// the root. Never absolute, because joining an absolute path would name `p` itself.
pub fn under(home: &Path, p: &Path) -> PathBuf {
    p.strip_prefix(home).unwrap_or(p).components().filter(|c| matches!(c, std::path::Component::Normal(_))).collect()
}

/// `summon <seed | seven words>`: find the card in the RARs you follow, check its sha256, file it in your RAR as a
/// card, then load it into your Brainstem.
pub fn cmd_summon(ctx: &Ctx, args: &Args) -> Out {
    let said = args.rest(1);
    let said = said.trim();
    if said.is_empty() {
        return Out::err(2, "Say a card's seed or its seven words: rar-keeper summon FORGE ANVIL BLADE RUNE SHARD SMELT TEMPER.");
    }
    let seed = if said.chars().all(|c| c.is_ascii_digit()) {
        said.to_string()
    } else {
        match shim(ctx, "seed", &json!({"words": said})) {
            Ok(v) => v["seed"].as_str().unwrap_or("").to_string(),
            Err(e) => return Out::err(2, format!("Those words aren't a card's seven words ({e}).")),
        }
    };
    let found = match rars::each(ctx, None, "all") {
        Ok(x) => x,
        Err(e) => return Out::err(1, e),
    };
    let mut hit = None;
    for (rid, rar, reg) in found {
        let Ok(reg) = reg else { continue };
        for a in reg["agents"].as_array().into_iter().flatten() {
            let same = seed_is(&a["_seed"], &seed) || a["_seed_aliases"].as_array().into_iter().flatten().any(|s| seed_is(s, &seed));
            if same {
                hit = Some((rid.clone(), rar.clone(), a.clone()));
                break;
            }
        }
        if hit.is_some() {
            break;
        }
    }
    let Some((rid, rar, entry)) = hit else {
        return Out { text: "No RAR you follow has a card with that seed.".into(), data: json!({"seed": seed, "found": false}), code: 1 };
    };
    let name = entry["name"].as_str().unwrap_or("").to_string();
    let file = match rars::agent_file(ctx, &rid, &rar, &entry) {
        Ok(f) => f,
        Err(e) => return Out::err(1, format!("I found {name} but couldn't get it safely: {e}.")),
    };
    let src = std::fs::read_to_string(&file).unwrap_or_default();
    // Its card: the shell it already wears, the RAR's own card for it, or one minted by RAPP.
    let card_text = if has_card(&src) {
        src.clone()
    } else {
        let holo = rars::read(ctx, &rar, "cards/holo_cards.json").ok().and_then(|(b, _)| serde_json::from_slice::<Value>(&b).ok());
        let short = name.trim_end_matches("_agent");
        let card = holo.as_ref().and_then(|h| [name.as_str(), short].iter().find_map(|k| h.get(*k).cloned()));
        match card {
            Some(c) => shim(ctx, "shell", &json!({"source": src, "card": c}))
                .ok()
                .and_then(|t| t["text"].as_str().map(String::from))
                .unwrap_or(src.clone()),
            None => reshell(ctx, std::slice::from_ref(&file)).remove(&file).and_then(|r| r.ok()).unwrap_or(src.clone()),
        }
    };
    let stem = file.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let publisher = name.split('/').next().filter(|p| p.starts_with('@')).unwrap_or("@summoned");
    if ctx.dry_run {
        return Out::ok(
            format!("Would summon {name} from {rid} (checked) and load it into your Brainstem."),
            json!({"seed": seed, "name": name, "rar": rid, "dry_run": true}),
        );
    }
    let card_file = match home_dir(ctx) {
        Ok(d) if ctx.config()["file_by"] != "pr" => d.join("cards").join(publisher).join(format!("{stem}.py.card")),
        _ => ctx.p("cards").join(publisher).join(format!("{stem}.py.card")),
    };
    let items = [(stem.clone(), shed(&card_text))];
    if let Err(e) = can_load(ctx, &items) {
        return Out::err(1, format!("I found {name}, but couldn't load it: {e}. Nothing changed."));
    }
    let keep = util::free_path(ctx.p("summoned").join(util::stamp(util::now_secs())));
    // A card that is there already is replaced only once its old copy is kept.
    let mut kept_card = vec![];
    let card_existed = match util::read_if_there(&card_file) {
        Ok(None) => false,
        Ok(Some(old)) => {
            if old != card_text.as_bytes() {
                let copy = keep.join("card").join(card_file.file_name().unwrap_or_default());
                if let Err(e) = util::write_atomic(&copy, &old) {
                    return Out::err(1, e);
                }
                kept_card.push(json!({"path": card_file, "kept": copy}));
            }
            true
        }
        Err(e) => return Out::err(1, e),
    };
    if let Err(e) = util::write_atomic(&card_file, card_text.as_bytes()) {
        return Out::err(1, e);
    }
    // Commit only into your RAR's own repo, never into some repo that happens to sit above the file.
    let own = home_dir(ctx).ok().and_then(|d| util::repo_root(&d).filter(|r| *r == d));
    if let Some(d) = own.filter(|d| card_file.starts_with(d)) {
        util::git(&d, &["add", &card_file.to_string_lossy()]);
        util::git(&d, &["commit", "-q", "-m", &format!("Summon {name} from {rid}")]);
    }
    let (mut written, mut kept) = match load_into_brainstem(ctx, &items, &keep) {
        Ok(x) => x,
        Err(e) => return Out::err(1, format!("Filed the card, but couldn't load it: {e}")),
    };
    let loaded = json!(written);
    if !kept_card.is_empty() || !card_existed {
        written.push(json!({"path": card_file, "sha256": util::sha256(card_text.as_bytes())}));
    }
    kept.extend(kept_card);
    let said = format!(
        "Summoned {} from {rid}: checked, filed as a card in your RAR, and loaded into your Brainstem. (undo: rar-keeper undo --last)",
        entry["display_name"].as_str().unwrap_or(&name)
    );
    let id = orphans::record(ctx, "summon", &said, json!({"seed": seed, "name": name, "rar": rid, "written": written, "kept": kept}));
    Out::ok(
        said,
        json!({"id": id, "seed": seed, "name": name, "rar": rid, "sha256": entry["_sha256"], "card": ctx.show(&card_file), "loaded": loaded}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shedding_drops_only_the_card() {
        let bare = "import x\n\nclass A:\n    pass\n";
        let card = format!("{bare}\n\n__card__ = {{'name': 'A', 'art': '}}{{', 'n': {{'k': 1}}}}\n");
        assert_eq!(shed(&card), bare);
        assert_eq!(shed(bare), bare, "a bare agent is unchanged");
        let middle = "a = 1\n__card__ = {'x': 1}\nb = 2\n";
        assert_eq!(shed(middle), "a = 1\n\nb = 2\n");
    }
    #[test]
    fn a_kept_copy_never_lands_on_the_file_itself() {
        let home = Path::new("/h");
        assert_eq!(under(home, Path::new("/h/a/soul.md")), PathBuf::from("a/soul.md"));
        assert_eq!(under(home, Path::new("/srv/agents/x_agent.py")), PathBuf::from("srv/agents/x_agent.py"));
    }
    #[test]
    fn card_file_names() {
        assert_eq!(card_name("w_agent.py.card"), Some(("w_agent".into(), None)));
        assert_eq!(card_name("w_agent.py.card.Genesis"), Some(("w_agent".into(), Some("Genesis".into()))));
        assert_eq!(card_name("w_agent.py"), None);
    }
}

/// Fuzzing (ENGINEERING.md §4): untrusted agent and card files must never panic the parsers, and shedding is
/// idempotent and never grows a file. Deterministic (xorshift), so a failure always reproduces.
#[cfg(test)]
mod fuzz {
    use super::*;
    fn next(s: &mut u64) -> u64 {
        *s ^= *s << 13;
        *s ^= *s >> 7;
        *s ^= *s << 17;
        *s
    }
    const PIECES: &[&str] = &[
        "__card__",
        " = ",
        "{",
        "}",
        "'",
        "\"",
        "\\",
        "\n",
        "__manifest__",
        "class X",
        "Agent(BasicAgent):",
        "def perform(",
        "#",
        "é",
        "{'a': '}'}",
        "\"\"\"",
        "rapp-agent/1.0",
        "\"name\": \"@me/x_agent\"",
        "\t",
        "]",
        "[",
        ":",
        ",",
        "\u{0}",
        "🦖",
    ];
    #[test]
    fn parsers_survive_random_files() {
        let mut s = 0x9E37_79B9_7F4A_7C15u64;
        for _ in 0..20_000 {
            let n = (next(&mut s) % 40) as usize;
            let text: String = (0..n).map(|_| PIECES[(next(&mut s) % PIECES.len() as u64) as usize]).collect();
            let once = shed(&text);
            assert_eq!(shed(&once), once, "shedding is idempotent: {text:?}");
            assert!(once.len() <= text.len() + 1, "shedding never grows a file: {text:?}");
            let _ = crate::rapp::problems(&text, "x_agent");
            let _ = has_card(&text);
            let _ = card_name(&text);
        }
    }
}
