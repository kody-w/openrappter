# OpenRappter brand

**Your AI lives on.**

Follows the family rules in `brand/FAMILY.md`, which are the same in every layer's repo. The stack, its names and
how each is credited are in `brand/STACK.md`. The OpenRappter UI contract (Glance, Decide, Ask; rules U1 to U9,
kept in the owner's ops notes as `orp-climb/ui-contract.md`) still governs every screen.

## Order of words
1. The family saying, always first: **Your AI lives on.**
2. The product tagline, second: **The AI that eats other AIs. Specialization is for insects.** One raptr does everything. There is no raptr for code and no raptr for
   design: a skill is an agent.py that is loaded and let go again, and without it the plain Brainstem is left. No "for finance",
   "for business" or "for this app" either: whoever uses it or sells it has one name to know. The words name no other product.
3. The credit line, last and small: **Built on RAPP · Brainstem inside · RarKeeper inside**

This order holds in the README top line, the about screen (`openrappter about` and the app's About sheet), the
installer's last message and the MCP server's description (`openrappter mcp`).

## Name
- **Written:** OpenRappter (capital O, capital R, two p's). On screen, too (it was "OpenRappter Pack" in 3.8 and 3.9).
- **The command:** `openrappter`.
- **Never:** Open Rappter, Openrappter, ORP (ORP is fine inside the repo, never on screen).

## Your rappter
The person's AI is "your rappter" everywhere on screen (their RAR: soul, agents and memory). OpenRappter seeds a new one
(`rappter/soul.md` plus starter agents) through RarKeeper and never replaces one that is there.

## Two kinds of card
- **RAR cards** are agents in their card shell (`.py.card`, RAR CONSTITUTION); a deck is a loadout. Your rappter is a
  collection of RAR cards, shown on the card table (`openrappter cards`).
- **Decision cards** are the one-sentence-plus-buttons questions in Decide mode. Always say "decision card" for these,
  never just "card", so the two are never confused.

## Credit points down only
OpenRappter is the top layer, so it may name every layer below it (RAPP, Brainstem, RarKeeper) and credits them in
the credit line. It never restyles or renames them:
- The Brainstem keeps its own name, look and pages. OpenRappter never writes into the Brainstem's files except
  agent files through its `agents/` folder and the person's kept data in `.brainstem_data/kept/` (LAYERS rule 10).
- RAPP keeps its own name and formats; OpenRappter stores what it learns in them.
- `scripts/brand_lint.py` fails the build on anything that would rebrand or restyle the Brainstem or misname a layer.

## Colour
Shared neutrals (FAMILY.md): Night `#0E1726`, Paper `#F6F3EA`, Moss `#3FA796` (healthy), Ember `#E5553B` (needs you),
Slate `#8A94A6`.

| Name | Hex | Use |
|---|---|---|
| **Listening Blue** (OpenRappter's one accent) | `#0062CC` | The primary button on a card and the accent dot in the mark. Once per screen. |

Listening Blue is taken from OpenRappter's existing look: the tray face's `--tf-accent` (`ui/tray.html`), the
creature's "listening and speaking" mood colour (TRAY.md), darkened from `#0A84FF` so white text on it passes 4.5:1.

## Mark
`brand/logo-mark.svg`: a rounded-square Night tile, one white figure (the raptor's head, mouth open to talk) and one
Listening Blue dot. The credit badge (`brand/credit-badge.svg`) is text only and sits apart from the mark; the
lower layers' own marks are shown at a smaller size beside it, never merged into OpenRappter's.

## Voice
Calm, plain, one sentence. Say what was already done, with a receipt and an undo ("Moved 7 agents into your
Brainstem. Undo: openrappter migrate --undo …"). Ask only for real choices, as one sentence plus buttons. When a
layer below is down, one plain line says so ("Your Brainstem isn't running") while OpenRappter asks the keeper to
heal it; nothing else changes on screen (U1).
