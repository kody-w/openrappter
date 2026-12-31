# The stack

**Your AI lives on.** Your soul, agents, memory and decisions live in open RAPP formats you own, in your Brainstem and
your RAR. Apps, models and AI tools can come and go, OpenRappter included, and your AI keeps living.

## Your rappter
Your RAR **is** your AI: its soul, agents and memory, in RAPP files you own. The default AI is a **rappter**, which is
where the name OpenRappter comes from. On first run, for someone with no RAR yet, OpenRappter asks RarKeeper to make one
and seeds it with the rappter's default soul (`rappter/soul.md`) and starter agents (`openrappter rappter`). If you
already have a RAR, that RAR is your rappter and nothing in it is replaced. On screen it is always "your rappter".

Four products, one family. Each is whole on its own with the layers under it (LAYERS.md); people see the top name,
and the layers below show up only as small credits. Repos: REPOS.md.

| Layer | Product | Mark | One line | Credited as |
|---|---|---|---|---|
| L3 | **OpenRappter** | Night tile, white raptor head, Listening Blue dot (`brand/logo-mark.svg`) | The face for your rappter: chat, cards and decisions, beside every other AI you use. The AI that eats other AIs. Specialization is for insects. | the name people see |
| L2 | **RarKeeper** | Night tile, white key ring, Lantern dot | The keeper: files every agent, runs your Brainstem, and keeps your AI portable. Everything in its place. | "RarKeeper inside" |
| L1 | **Brainstem** | its own (Grail); never restyled | The engine: chat plus agents, on your computer. | "Brainstem inside" |
| L0 | **RAPP** | its own; never restyled | The standard: the agent.py contract, the `rapp-agent/1.0` manifest and the RAR registry format. | "Built on RAPP" |

## OpenRappter's credit line
`Built on RAPP · Brainstem inside · RarKeeper inside` — shown under the tagline on the about screen, in the README and
on the installer's last line, always after **Your AI lives on.**

## How the products credit each other (down only)
- OpenRappter credits RAPP, Brainstem and RarKeeper.
- RarKeeper credits Brainstem and RAPP ("Built on Brainstem · speaks RAPP"), and never names OpenRappter.
- Brainstem and RAPP credit nothing above them.

## What lives where (rule 10)
| What | Where it is kept | Format |
|---|---|---|
| Agents | the Brainstem's `agents/` folder, filed into your RAR by RarKeeper | RAPP agent.py |
| Soul and memory | the Brainstem's own files and `.brainstem_data/` | the Brainstem's files |
| Chats, preferences, notes and decisions from OpenRappter | `.brainstem_data/kept/` (`openrappter carry`) | plain JSON, JSONL and text, with a README |
| Everything, portable | `rar-keeper carry export` / `carry restore` | one bundle, no secrets |
