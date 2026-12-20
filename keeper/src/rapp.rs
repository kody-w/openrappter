//! RAPP (L0, the standard): a static check that an agent file follows it, as described in `contracts/rapp.v1.md`.
//! RarKeeper only reads the standard; it never changes it. Nothing here runs the agent: the file is read as text.
//!
//! A file that doesn't conform is still filed, unchanged, and marked `rapp: false` with the reasons.

use serde_json::{json, Value};

/// The keys every `rapp-agent/1.0` manifest has.
pub const REQUIRED: &[&str] = &["schema", "name", "version", "display_name", "description", "author", "tags", "category"];
pub const MANIFEST_SCHEMA: &str = "rapp-agent/1.0";

/// The reasons a file doesn't follow RAPP (empty when it does). `stem` is the file name without `.py`.
pub fn problems(text: &str, stem: &str) -> Vec<String> {
    let mut p = vec![];
    if !stem.ends_with("_agent") {
        p.push("its file name doesn't end in _agent.py".into());
    }
    let class = text.lines().find_map(|l| {
        let l = l.strip_prefix("class ")?;
        let name: String = l.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        (name.ends_with("Agent") && name != "BasicAgent").then(|| (name.clone(), l[name.len()..].trim_start().starts_with("(BasicAgent")))
    });
    match class {
        None => p.push("it has no class whose name ends in Agent".into()),
        Some((_, false)) => p.push("its agent class doesn't extend BasicAgent".into()),
        _ => {}
    }
    if !text.lines().any(|l| l.trim_start().starts_with("def perform(")) {
        p.push("it has no perform() method".into());
    }
    match manifest_block(text) {
        None => p.push("it has no __manifest__".into()),
        Some(m) => {
            let missing: Vec<&str> = REQUIRED.iter().copied().filter(|k| !has_key(m, k)).collect();
            if !missing.is_empty() {
                p.push(format!("its __manifest__ lacks {}", missing.join(", ")));
            }
            if has_key(m, "schema") && !m.contains(&format!("\"{MANIFEST_SCHEMA}\"")) && !m.contains(&format!("'{MANIFEST_SCHEMA}'")) {
                p.push(format!("its __manifest__ schema isn't {MANIFEST_SCHEMA}"));
            }
            if let Some(name) = string_value(m, "name") {
                let ok = name.starts_with('@') && name.split_once('/').map(|(_, s)| s == stem).unwrap_or(false);
                if !ok {
                    p.push(format!("its manifest name {name:?} isn't @publisher/{stem}"));
                }
            }
        }
    }
    p
}

/// `{"rapp": bool, "rapp_problems": [...]}` for a scan row or a filing.
pub fn verdict(data: &[u8], stem: &str) -> Value {
    let p = problems(&String::from_utf8_lossy(data), stem);
    json!({"rapp": p.is_empty(), "rapp_problems": p})
}

/// The text of the `__manifest__ = { ... }` literal, braces balanced (strings are skipped).
fn manifest_block(text: &str) -> Option<&str> {
    let (at, end) = literal_span(text, "__manifest__")?;
    Some(&text[at + text[at..end].find('{')?..end])
}

/// Byte span of a top-level `NAME = { ... }` assignment (from the start of its line to just after its closing brace
/// and line end), braces balanced and strings skipped. Used for `__manifest__` and for a card's `__card__` shell.
pub fn literal_span(text: &str, name: &str) -> Option<(usize, usize)> {
    let at = text
        .lines()
        .scan(0usize, |off, l| {
            let s = *off;
            *off += l.len() + 1;
            Some((s, l))
        })
        .find(|(_, l)| l.strip_prefix(name).map(|r| r.trim_start().starts_with('=')).unwrap_or(false))?
        .0;
    let open = at + text[at..].find('{')?;
    let (mut depth, mut quote): (i32, Option<char>) = (0, None);
    let mut prev = ' ';
    for (i, c) in text[open..].char_indices() {
        match quote {
            Some(q) => {
                if c == q && prev != '\\' {
                    quote = None;
                }
            }
            None => match c {
                '"' | '\'' => quote = Some(c),
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        let close = open + i + 1;
                        let end = text[close..].find('\n').map(|n| close + n + 1).unwrap_or(text.len());
                        return Some((at, end));
                    }
                }
                _ => {}
            },
        }
        prev = if prev == '\\' && c == '\\' { ' ' } else { c };
    }
    None
}

fn has_key(m: &str, k: &str) -> bool {
    m.contains(&format!("\"{k}\":")) || m.contains(&format!("\"{k}\" :")) || m.contains(&format!("'{k}':"))
}

fn string_value(m: &str, k: &str) -> Option<String> {
    for q in ['"', '\''] {
        let key = format!("{q}{k}{q}");
        if let Some(i) = m.find(&key) {
            let rest = m[i + key.len()..].trim_start().strip_prefix(':')?.trim_start();
            let open = rest.chars().next()?;
            if open != '"' && open != '\'' {
                return None;
            }
            return rest[1..].find(open).map(|e| rest[1..1 + e].to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    const GOOD: &str = "from agents.basic_agent import BasicAgent\n__manifest__ = {\n    \"schema\": \"rapp-agent/1.0\", \"name\": \"@me/hello_agent\", \"version\": \"1.0.0\",\n    \"display_name\": \"Hello\", \"description\": \"Says {hi}.\", \"author\": \"me\", \"tags\": [], \"category\": \"core\",\n}\n\nclass HelloAgent(BasicAgent):\n    def perform(self, **kw):\n        return 'hi'\n";

    #[test]
    fn a_conformant_agent_passes() {
        assert!(problems(GOOD, "hello_agent").is_empty(), "{:?}", problems(GOOD, "hello_agent"));
    }

    #[test]
    fn each_rule_is_reported() {
        assert!(problems(&GOOD.replace("(BasicAgent)", "(object)"), "hello_agent").iter().any(|p| p.contains("extend BasicAgent")));
        assert!(problems(&GOOD.replace("def perform(", "def run("), "hello_agent").iter().any(|p| p.contains("perform()")));
        assert!(problems(&GOOD.replace("\"category\": \"core\",", ""), "hello_agent").iter().any(|p| p.contains("lacks category")));
        assert!(problems(&GOOD.replace("rapp-agent/1.0", "other/2"), "hello_agent").iter().any(|p| p.contains("schema")));
        assert!(problems(GOOD, "bye_agent").iter().any(|p| p.contains("@publisher/bye_agent")));
        assert!(problems("def perform(): pass\n", "x").len() >= 3);
    }
}
