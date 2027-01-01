//! Your rappter as RAR cards (kody-w/RAR CONSTITUTION: `.py.card`, decks as `.py.card.<Deck>`). A person's RAR is a
//! collection of cards and a deck is a loadout. OpenRappter only shows them and passes the person's choices on:
//! every read and change goes through RarKeeper (`deck-list`, `deck-use`, `summon`); it never touches card files
//! itself, and the Brainstem only ever sees the bare agents the keeper sheds into it.
//!
//! The card table is one self-contained page (`openrappter cards`): each deck and its cards, a "Use this deck"
//! button, and a summon box for a card's seed, its seven words or a scanned card link. Its buttons speak as the
//! person typing (`{"t": "ask"}` to the card shell), and `answer` below handles those words.
use serde_json::{json, Value};
use std::time::Duration;

pub const STARTER_DECK: &str = "Hatchling";
/// The starter deck the rappter hatches with: (file name, card file), made from the RAR's own card code
/// (`scripts/make_starter_deck.py`).
pub const STARTER: &[(&str, &str)] = &[
    ("shelf_agent.py.card.Hatchling", include_str!("../rappter/deck/shelf_agent.py.card.Hatchling")),
    ("controller_shelf_agent.py.card.Hatchling", include_str!("../rappter/deck/controller_shelf_agent.py.card.Hatchling")),
    ("show_page_agent.py.card.Hatchling", include_str!("../rappter/deck/show_page_agent.py.card.Hatchling")),
];

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Card { pub name: String, pub file: String, pub seed: String, pub words: String, pub title: String, pub power: Option<i64>, pub toughness: Option<i64> }
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Deck { pub name: String, pub active: bool, pub cards: Vec<Card> }

/// The starter cards' faces (seed, seven words, stats), from the deck index `scripts/make_starter_deck.py` writes.
const STARTER_INDEX: &str = include_str!("../rappter/deck/deck.json");

/// A card's face when OpenRappter knows it (its own starter cards); the keeper's deck list names cards only by stem.
fn face(stem: &str) -> Card {
    let idx: Value = serde_json::from_str(STARTER_INDEX).unwrap_or_default();
    let known = idx["cards"].as_array().into_iter().flatten().find(|c| c["file"].as_str().is_some_and(|f| f.split(".py").next() == Some(stem)));
    let pretty = stem.trim_end_matches("_agent").split('_').map(|w| { let mut c = w.chars(); c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default() }).collect::<Vec<_>>().join(" ");
    match known {
        Some(c) => Card {
            name: c["name"].as_str().map(String::from).unwrap_or(pretty), file: c["file"].as_str().unwrap_or("").into(),
            seed: c["seed"].as_u64().map(|s| s.to_string()).or(c["seed"].as_str().map(String::from)).unwrap_or_default(),
            words: c["incantation"].as_str().or(c["words"].as_str()).unwrap_or("").into(), title: c["title"].as_str().unwrap_or("").into(),
            power: c["power"].as_i64(), toughness: c["toughness"].as_i64(),
        },
        None => Card { name: pretty, file: format!("{stem}.py.card"), ..Default::default() },
    }
}

/// Read the keeper's `deck-list` data (recorded in fakes/rar-keeper.v1/deck-list*.recorded.json):
/// `{"active": "<deck>" | null, "cards": n, "loose_cards": n, "decks": [{"deck": "<name>", "cards": ["<stem>", ...]}]}`.
pub fn decks_from(data: &Value) -> Vec<Deck> {
    let active = data["active"].as_str();
    data["decks"].as_array().into_iter().flatten().filter_map(|d| {
        let name = d["deck"].as_str()?.to_string();
        Some(Deck {
            active: active == Some(name.as_str()),
            cards: d["cards"].as_array().into_iter().flatten().filter_map(|c| c.as_str()).map(face).collect(),
            name,
        })
    }).collect()
}

pub fn decks() -> Result<Vec<Deck>, crate::keeper::KeeperError> {
    crate::keeper::run(&["deck-list"], Duration::from_secs(60)).map(|e| decks_from(&e.data))
}

pub fn use_deck(name: &str) -> Result<crate::keeper::Envelope, crate::keeper::KeeperError> {
    crate::keeper::run(&["deck-use", name], Duration::from_secs(120))
}

/// A seed (digits), seven words, or a scanned card link (`…/s.html#<seed>`), as the keeper's `summon` takes it.
pub fn summon_words(input: &str) -> Option<String> {
    let t = input.trim();
    if let Some((_, seed)) = t.rsplit_once('#') { if !seed.is_empty() && seed.chars().all(|c| c.is_ascii_digit()) { return Some(seed.into()); } }
    if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) { return Some(t.into()); }
    let words: Vec<&str> = t.split_whitespace().filter(|w| w.chars().all(|c| c.is_ascii_alphabetic())).collect();
    (words.len() == 7 && t.split_whitespace().count() == 7).then(|| words.iter().map(|w| w.to_uppercase()).collect::<Vec<_>>().join(" "))
}

pub fn summon(input: &str) -> Result<crate::keeper::Envelope, String> {
    let s = summon_words(input).ok_or("Give a card's seed, its seven words, or its link.")?;
    crate::keeper::run(&["summon", &s], Duration::from_secs(180)).map_err(|e| format!("{e:?}"))
}

fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }

/// The card table: one self-contained page, no outside sites.
pub fn table(decks: &[Deck]) -> String {
    let mut body = String::new();
    if decks.is_empty() { body.push_str("<p class=empty>Your rappter has no cards yet. Summon one below.</p>"); }
    for d in decks {
        body.push_str(&format!("<section><header><h2>{}{}</h2>{}</header><div class=row>", esc(&d.name),
            if d.active { " <span class=on>in use</span>" } else { "" },
            if d.active { String::new() } else { format!("<button class=primary data-ask=\"use my {} deck\">Use this deck</button>", esc(&d.name)) }));
        for c in &d.cards {
            body.push_str(&format!("<article class=card><div class=art aria-hidden=true>{}</div><h3>{}</h3><p class=title>{}</p><p class=stats>{}</p><p class=words title=\"Say these to summon it anywhere\">{}</p><p class=seed>seed {}</p></article>",
                esc(&c.name.chars().next().unwrap_or('?').to_string()), esc(&c.name), esc(&c.title),
                match (c.power, c.toughness) { (Some(p), Some(t)) => format!("{p} / {t}"), _ => String::new() },
                esc(&c.words), esc(&c.seed)));
        }
        body.push_str("</div></section>");
    }
    format!(r#"<!doctype html><html lang=en><head><meta charset=utf-8><title>Your rappter's cards</title>
<meta name=viewport content="width=device-width,initial-scale=1">
<style>
:root{{color-scheme:light dark;--night:#0E1726;--paper:#F6F3EA;--moss:#3FA796;--slate:#8A94A6;--accent:#0062CC;font:14px -apple-system,system-ui,"Segoe UI",sans-serif}}
body{{margin:0;padding:16px;background:Canvas;color:CanvasText}}
h1{{font-size:18px;margin:0 0 2px}} .sub{{color:var(--slate);margin:0 0 16px}}
section{{margin:0 0 20px}} header{{display:flex;align-items:center;gap:12px;justify-content:space-between}} h2{{font-size:15px;margin:0}}
.on{{color:var(--moss);font-size:12px}} .row{{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px}}
.card{{width:168px;border-radius:12px;background:var(--night);color:var(--paper);padding:12px;box-sizing:border-box}}
.art{{height:64px;border-radius:8px;background:linear-gradient(135deg,#1d2a40,#0E1726);display:grid;place-items:center;font-size:30px;font-weight:700}}
.card h3{{font-size:14px;margin:8px 0 2px}} .title{{font-size:12px;opacity:.85;margin:0 0 6px;min-height:32px}}
.stats{{font-size:12px;margin:0}} .words{{font:11px ui-monospace,monospace;margin:6px 0 2px;word-spacing:2px}} .seed{{font:10px ui-monospace,monospace;color:var(--slate);margin:0}}
button{{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--slate);background:transparent;color:inherit;min-height:32px;cursor:pointer}}
button.primary{{background:var(--accent);border-color:var(--accent);color:#fff}}
form{{display:flex;gap:8px;margin-top:8px}} input{{flex:1;font:13px ui-monospace,monospace;padding:6px 8px;border-radius:8px;border:1px solid var(--slate);background:transparent;color:inherit}}
.empty{{color:var(--slate)}}
</style></head><body>
<h1>Your rappter's cards</h1><p class=sub>Your AI lives on. Each card is one of your agents; a deck is the set your rappter uses now.</p>
{body}
<section><h2>Summon a card</h2><form id=summon><input id=words aria-label="A card's seven words, seed or link" placeholder="seven words, a seed, or a card link from its QR"><button>Summon</button></form></section>
<script>
function say(t){{parent.postMessage(JSON.stringify({{t:"ask",text:t}}),"*")}}
document.querySelectorAll("[data-ask]").forEach(function(b){{b.addEventListener("click",function(){{say(b.getAttribute("data-ask"))}})}});
document.getElementById("summon").addEventListener("submit",function(e){{e.preventDefault();var w=document.getElementById("words").value.trim();if(w)say("summon "+w)}});
</script></body></html>"#)
}

/// Typed (or pressed) words the card table speaks: "use my <Deck> deck", "summon <seed | seven words | link>",
/// "show my cards". None: not one of these.
pub fn answer(asked: &str) -> Option<String> {
    let t = asked.trim();
    let low = t.to_lowercase();
    if let Some(rest) = low.strip_prefix("summon ") {
        let original = &t[t.len() - rest.len()..];
        return Some(match summon(original) {
            Ok(e) => format!("Summoned{}. It's in your rappter now. (undo: openrappter keep undo)", e.data["name"].as_str().map(|n| format!(" {}", face(n.trim_end_matches(".py")).name)).unwrap_or_default()),
            Err(why) => why,
        });
    }
    if let Some(name) = low.strip_prefix("use my ").and_then(|r| r.strip_suffix(" deck")) {
        let original = &t[7..7 + name.len()];
        return Some(match use_deck(original) {
            Ok(_) => format!("Your rappter is using the {original} deck now. (undo: openrappter keep undo)"),
            Err(crate::keeper::KeeperError::Missing) => crate::keeper::DOWN_LINE.to_string(),
            Err(e) => format!("I couldn't switch decks: {e:?}"),
        });
    }
    if matches!(low.as_str(), "show my cards" | "my cards" | "show my rappter's cards" | "cards") {
        return Some(match decks() {
            Ok(d) => format!("{}|||UI|||{}", if d.is_empty() { "No cards yet." } else { "Here are your rappter's cards." }, table(&d)),
            Err(_) => crate::keeper::DOWN_LINE.to_string(),
        });
    }
    None
}

/// `openrappter cards [--json]`: write the card table and say where it is.
pub fn cli(home: &std::path::Path, args: &[String]) -> i32 {
    match decks() {
        Ok(d) => {
            if args.iter().any(|a| a == "--json") {
                println!("{}", json!(d.iter().map(|x| json!({"deck": x.name, "active": x.active, "cards": x.cards.iter().map(|c| json!({"name": c.name, "seed": c.seed, "words": c.words})).collect::<Vec<_>>()})).collect::<Vec<_>>()));
                return 0;
            }
            let f = home.join("ui").join("cards.html");
            if std::fs::create_dir_all(f.parent().unwrap_or(home)).and_then(|_| std::fs::write(&f, table(&d))).is_err() { eprintln!("couldn't write the card table"); return 1; }
            println!("Your rappter's cards: {} (show it in the card: openrappter --show {})", f.display(), f.display());
            0
        }
        Err(_) => { println!("{}", crate::keeper::DOWN_LINE); 3 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summon_takes_a_seed_seven_words_or_a_card_link() {
        assert_eq!(summon_words("3703472548206609924").as_deref(), Some("3703472548206609924"));
        assert_eq!(summon_words("https://kody-w.github.io/RAR/s.html#42").as_deref(), Some("42"));
        assert_eq!(summon_words("badge glow fridge stead pulsar valor rune").as_deref(), Some("BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE"));
        assert!(summon_words("only three words").is_none());
        assert!(summon_words("rm -rf / ; seven words here now").is_none());
    }
    #[test]
    fn the_table_shows_every_card_and_only_offers_unused_decks() {
        let d = decks_from(&json!({"active": "Hatchling", "cards": 1, "loose_cards": 0, "decks": [
            {"deck": "Hatchling", "cards": ["shelf_agent"]}, {"deck": "Frontier", "cards": []}]}));
        let page = table(&d);
        assert!(page.contains("Shelf") && page.contains("BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE"));
        assert!(page.contains("use my Frontier deck") && !page.contains("use my Hatchling deck"));
        assert!(!page.contains("http://") && !page.contains("https://"), "no outside sites");
    }
}
