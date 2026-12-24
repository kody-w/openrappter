# ADR 0004: Nothing about the person lives only in OpenRappter

- Status: accepted (2026-12-14). LAYERS rule 10, the family saying "Your AI lives on."
- Decision: chats, preferences, notes, the record and decisions are mirrored, as the plain JSON/JSONL/text files they
  already are, into the Brainstem's own data folder (`.brainstem_data/kept/`, with a README and `index.json`). The
  keeper backs that folder up and carries it. Secrets are never copied. `openrappter carry --restore` brings them back.
- Consequences: uninstalling OpenRappter loses nothing (tested in `tests/layers.rs`).
