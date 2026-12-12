# OpenRappter Packs

A pack is a ready set of Brainstems that work together: each one is its own room (a Synapse home with its own
soul, agents and memory), and you can watch them hand work to each other in the Pack view. Every pack comes
with a 3-step first run that ends in one "wow" moment, timed.

```sh
python3 packs/pack.py list
python3 packs/pack.py try dev                    # install + first run
python3 packs/pack.py hatch "A reading list for book clubs that picks the next book by vote."
python3 packs/pack.py clip                       # a captioned clip of your last pack run (export only)
python3 packs/pack.py install research --import ~/notes   # bring your own notes
```

Rooms go under `~/.openrappter/synapse/homes/<guid>/` (change with `--root`). Events go to
`<root>/synapse/synapse.log` and each room's book to `<root>/synapse/books/<guid>.json`, which is what the Pack
view reads. The first runs use only Python's standard library: no model, no network, no account.

| Pack | Rooms | For people coming from | The wow |
|---|---|---|---|
| **Dev** | Builder, Checker, Memory Keeper | a single coding agent | The Checker re-runs the tests itself and says NOT VERIFIED, naming the failing test, before you saw the bug. |
| **Research** | Researcher, Fact Checker, Summarizer | a chat bot with no sources | Each claim comes back verified (file:line), contradicted ("source says 2021, not 2020") or unsupported. |
| **Daily Ops** | Triage, Planner, Reminder | a personal agent that forgets | Day 2 starts with day 1's unfinished items and the reminder you set yesterday. |
| **Personal Twin** | Voice, Notes | a chat bot that guesses | A reply in your greeting/sign-off from your notes; the one question your notes don't answer is asked, not guessed. |
| **Launch** | Strategist, Channel Planner, Fact Checker, Scheduler | a chat bot that writes hype | Drop in a README: a phased plan, Show HN/PH/X/Reddit drafts, every claim marked verified or unverified, posts with unverified claims held. |
| **Company** | Founder, Builder, Checker, Launcher, Ops | an idea and one chat bot | One sentence in: a prototype whose tests pass, a launch plan, and a claims sheet. What the pitch promises but the prototype doesn't do yet is marked UNVERIFIED. |
| **Data** | Analyst, Calculator | pasting a spreadsheet into a chat bot | The Analyst writes a small query, the Calculator runs it on all 1,500 rows in a sandbox and gives the exact total with the code beside it; a query that reaches outside the file is refused. |
| **Content** | Director, Writer, Narrator, Editor, Scrubber | wanting to show what your AIs did | After any pack run: a narrated, captioned clip (30 s vertical + a longer horizontal cut) of your AIs at work and the checker catching a mistake; private data scrubbed, labelled AI-generated, exported only, never uploaded. |

Company Pack: *Turn any idea into an AI company. Every unicorn starts as an egg 🦖🥚* (`hatch` makes the pack).

## Time to wow (scripted, not measured)

These numbers are scripted, not measured: they come from one scripted run and are not on the release claims list.

Fresh, empty `HOME`, `pack.py try <pack>`, timed from the command starting (install included) to the wow
moment, on an Apple M4 Max laptop (2026-12-11), each pack installed after the one above it:

| Pack | Time to wow | Whole first run |
|---|---|---|
| Dev | 0.18 s | 0.26 s |
| Research | 0.05 s | 0.05 s |
| Daily Ops | 0.06 s | 0.07 s |
| Personal Twin | 0.04 s | 0.05 s |
| Launch | 0.03 s | 0.03 s |
| Company | 0.16 s | 0.16 s |
| Content (clip of the Company run) | 1.02 s | 1.02 s |
| Content with no earlier run (films the Dev Pack first) | 1.24 s | 1.24 s |

The Content Pack's clips: 25.4 s vertical and 58.9 s horizontal from the Company run. The horizontal cut is as
long as the run's real footage (capped at 5 minutes); it is never padded.

These are the scripted first runs (sample inputs shipped in each pack's `sample/`, or your README/pitch for
Launch and Company). When a model drives the same rooms in a real chat, each step adds that model's answer time.

## Bring your own notes

`--import PATH` takes a file or a folder and copies only `.md`, `.markdown`, `.txt` and `.json` files into the
pack's import room; nothing else is read. Markdown becomes one note per paragraph or list item (the heading is
kept as a tag); JSON may be a list of strings, a list of `{"text": ...}` objects, or a key/value object.

| Pack | Import goes to | Used as |
|---|---|---|
| Dev | Memory Keeper | lessons and conventions it recalls |
| Research | Researcher `sources/` | the sources claims are checked against |
| Daily Ops | Reminder | your task lists and notes |
| Personal Twin | Voice `notes/` | your voice (greeting, sign-off) and the facts it may use |
| Launch | Fact Checker `sources/` | the evidence a launch claim must cite |
| Company | Founder |
| Data | Calculator `sources/` | your CSV files (`.csv` is also taken for this pack) the Calculator runs queries on |
| Content | Scrubber | your private words (one per line), removed from every export | what the Founder may answer from |

## Layout

- `pack.py`: install, import, first runs, timing.
- `<pack>/pack.json`: rooms, souls, agents, import, the 3 first-run steps and the wow step.
- `<pack>/souls/*.md`: one soul per room (its first line is the tile title in the Pack view).
- `agents/*_agent.py`: neutral single-file agents (standard library only), copied into each room that uses them.
- Exams: `python3 tests/packs_test.py` (every agent alone, then every pack end to end with HOME redirected).
