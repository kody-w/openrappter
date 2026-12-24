# rar-keeper.v1 recorded fake

`*.recorded.json` are envelopes recorded from the real `rar-keeper` program in an empty throwaway HOME
(`RAR_KEEPER_NO_BRAINSTEM=1 RAR_KEEPER_OFFLINE=1`, never `service`), by `scripts/record_keeper.sh`
(`RK=<path to rar-keeper> sh scripts/record_keeper.sh`). Paths inside that HOME are written as `~`.

The recording walks the flow OpenRappter drives: `init` → `rars` → `deck-list` (empty) → `adopt` a starter card
(`*.py.card.Hatchling`) → `deck-list` → `deck-use Hatchling` → `deck-list` (active) → `deck-use` of an unknown deck →
`log` → `undo --last` → `summon` (offline, so it is refused) → `orphans` → `needs` → `doctor` → `version`.

What the recordings show, and OpenRappter relies on (`tests/keeper_contract.rs`):

- `deck-list` → `data: {"active": "<deck>" | null, "cards": n, "loose_cards": n, "decks": [{"deck": "<name>", "cards": ["<agent stem>", ...]}]}`
  (the provider's `cli.examples.deck-list` reads the same). Cards are named by stem only; OpenRappter shows its own
  starter cards with their faces from `rappter/deck/deck.json`.
- A fresh home RAR already holds one agent (the keeper's own) and **no cards**, so "has an AI already" is judged by
  `deck-list.cards > 0`, not by agent count.
- `adopt <path>` files a card only when the path is under the keeper's scan roots (the home folder), byte for byte.
- `deck-use <Deck>` → `{deck, id, loaded, written: [{path, sha256}], replaced, unloaded}`; an unknown deck exits 2.
- `summon <seed | seven words>` (words may be one argument) → `{id, seed, name, rar, sha256, card, loaded}`; it needs
  RAPP's card code or the network, so the offline recording is the exit-2 refusal. The success shape is from the
  provider's source and is what `fakes/fake_rar_keeper.py` answers.
- `orphans` rows name the file by `origin` (there is no `path`).

`fakes/fake_rar_keeper.py` replays the read-only recordings and keeps state for the rest in the same shapes;
`the_fake_keeper_answers_in_the_recorded_shapes` fails if it drifts from them.
