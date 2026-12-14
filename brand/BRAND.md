# RarKeeper brand

Follows the family rules in `brand/FAMILY.md`: credit points down only, and RarKeeper is built on Brainstem, which is built on RAPP.

## The idea
A **keeper** looks after a place so nobody else has to think about it: a lighthouse keeper, a groundskeeper, a librarian.
RarKeeper is the keeper of your AI home. It knows where every agent lives, puts new ones where they belong,
keeps your Brainstem running, and only knocks when something truly needs you.

**Family saying (always first):** Your AI lives on.
**RarKeeper tagline:** Everything in its place.
**Line for the README and the store:** Install once. Your agents, your Brainstem and your AIs stay organized by themselves.
**For AIs:** The one tool your AI calls to keep its user's agents organized.

## Name
- **Written:** RarKeeper, one word with a capital R and a capital K. The command is `rar-keeper`.
- **Spoken:** "rar keeper". RAR stands for RAPP Agent Registry. Explain it once, then just say "your RAR".
- **Never:** RAR Keeper, Rarkeeper, RK.

## Voice
Calm, plain and brief, like a good building manager's note on the fridge.

| Do | Don't |
|---|---|
| Say what it already did: "Filed 3 new agents. Undo?" | Ask the user to do work: "Please run adopt --all" |
| Use one sentence and stop | Write paragraphs or say "As an AI…" |
| Use everyday words: *filed, kept, back up, signed in* | Use jargon: *orphan reconciliation, sha drift, federation* (allowed only in `--json` and the docs for AIs) |
| Ask only for a real choice, as one sentence plus buttons | Show warnings that need no action |
| Keep receipts: every change has a line in `log` and an undo | Make silent changes nobody can see or reverse |

Words we use with people: **kept, filed, your RAR, your Brainstem, undo, all set.**
Words we keep for AIs and the docs: *orphan, adopt, registry, sha, drift, federation.*

### Sample lines
- After install: `All set. Your Brainstem is running and 12 agents are filed in your RAR. I'll keep it that way.`
- Something new: `Filed weather_agent.py in your RAR. (undo: rar-keeper undo --last)`
- A real decision: `Share weather_agent with the team RAR?  [Share]  [Keep it private]`
- A problem it fixed: `Your Brainstem stopped, so I restarted it. It's healthy again.`
- Needs the person: `Your Brainstem needs you to sign in again. It's one click: [Sign in]`

## Logo
**The mark:** a ring of keeper's keys. The ring is the registry; the one bright key is "this one is kept".
The ring is drawn as an open circle with three short ticks (agents) and one amber key head (kept).
- `brand/logo-mark.svg`: the mark alone, for app icons and favicons.
- `brand/logo.svg`: the mark plus the "RarKeeper" wordmark.
- Leave clear space around it equal to the key head's width. Minimum size is 16 px for the mark and 96 px wide for the full logo.

## Colour
| Name | Hex | Use |
|---|---|---|
| Night | `#0E1726` | Main background and text on paper |
| Lantern | `#F5A524` | The one accent: the key, primary buttons, "kept" |
| Paper | `#F6F3EA` | Light background and text on night |
| Moss | `#3FA796` | Healthy, filed, all set |
| Ember | `#E5553B` | Needs you (used sparingly) |
| Slate | `#8A94A6` | Secondary text |

Use Lantern for one thing per screen.

## Type
- **Headings:** system UI, weight 700, tight letter spacing.
- **Body:** system UI, weight 400, 1.5 line height.
- **Commands and output:** `ui-monospace, SFMono-Regular, Menlo`.
- No web fonts, so the site and the CLI look the same offline.

## What it is not
It is not a dashboard to babysit, not a package manager you drive by hand, and not one more app to open.
If someone has to open RarKeeper to get value, we have failed.
