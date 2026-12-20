# Family brand rules (the same in every layer's repo)

## The saying: **Your AI lives on.**
Your AI is your soul file, your agents, your memory and your RARs. All of it is plain files in the open RAPP standard, and
you own them. Apps, models and AI tools can come and go, and your AI keeps living. Every layer keeps this promise, and
every layer uses the same words for it: **"Your AI lives on."** This is the family saying. Each product may also have its
own tagline, which comes second.

These are the layer rules (LAYERS.md) applied to the brand. Any product in the stack can follow them without knowing
what is built on top of it.

## 1. Credit points down only
- A product may credit what it is **built on**: "Built on RAPP", "Built on Brainstem", "with RarKeeper inside".
- It **never mentions, links to, pictures or promotes** a product built on top of it. That covers the README, the site,
  CLI output, help text, MCP tool descriptions, logos and screenshots.
- *Gate:* the brand lint greps each repo's user-facing text and assets for upper-layer names and fails the build.

## 2. Every layer is a whole product
Each layer has its own name, mark, one-line pitch, one-line install, landing page and README. Each reads as complete
with nothing above it, because it is complete.

## 3. People see the top name; credits sit underneath
On a machine with the full stack, people see the top product's name. The layers below show up only as small credits
("Built on …", "… inside") and in `about` screens, never as a second app to learn.

## 4. One family look
- **Shared neutrals in every layer:** Night `#0E1726`, Paper `#F6F3EA`, Moss `#3FA796` (healthy), Ember `#E5553B`
  (needs you), Slate `#8A94A6`.
- **One accent per product, used once per screen.** RarKeeper's accent is Lantern `#F5A524`. Each product picks its own
  accent in its own BRAND.md.
- **Mark grammar:** a rounded-square tile in Night with one simple white figure and one accent dot. A credit badge shows
  the lower layer's mark at smaller size, never merged into the upper layer's mark.
- **Type:** system UI for words and ui-monospace for commands. No web fonts.
- **RAPP** (the standard) and **Brainstem (Grail)** keep their own identities. We credit them and never restyle them: build around, not in.

## 5. One voice
Every layer speaks the same way: calm, plain, one sentence, says what it already did, and gives a receipt and an undo.
It asks only for real choices, as one sentence plus buttons. Jargon is only for `--json` and docs for AIs.

## 6. Status speaks for the layer, not about the one above
When a lower layer needs attention, it says so in its own words on its own channel (for example a `needs` queue).
The layer above decides how to show it. A lower layer never says "open X" to name the app above it.
