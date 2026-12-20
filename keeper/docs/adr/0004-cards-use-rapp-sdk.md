# 4. Cards and decks use RAPP's own card code
Status: accepted

**Context.** RAR cards (`.py.card`, decks `.py.card.<Deck>`, seeds and seven words) are defined by RAPP (L0). The
Brainstem runs only bare `.py` files and has no deck code.
**Decision.** RarKeeper calls RAPP's `rapp_sdk.py` (pinned commit + sha256, unmodified) through a small shim for
minting, extracting and the seven words, and does only the two text operations the RAR CONSTITUTION defines: shed
(drop `__card__`) and re-shell (add it back). Loading a deck sheds its cards into the Brainstem's agents folder.
**Consequences.** One source of truth for cards; the Brainstem stays unchanged.
