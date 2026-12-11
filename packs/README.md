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
| **Company** | Founder, Builder, Checker, Launcher, Ops | an idea and one chat bot | One sentence in: a prototype whose tests pass, a launch plan, AI-drafted posts (never sent) and a claims ledger (n checked / m rejected). Every refusal is shown as `REJECTED: ...`. |
| **Content** | Director, Writer, Narrator, Editor, Scrubber | wanting to show what your AIs did | After any pack run: a narrated, captioned clip (30 s vertical + a longer horizontal cut) of your AIs at work and the checker catching a mistake; private data scrubbed, labelled AI-generated, exported only, never uploaded. |

Company Pack: *Turn any idea into an AI company. Every unicorn starts as an egg 🦖🥚* (`hatch` makes the pack).

### Company Pack guardrails

- **Claims ledger.** Every output (CLAIMS.md, PLAN.md, each outbox draft) ends with its run's ledger line,
  `n checked / m rejected`, and LEDGER.md lists every check. A refusal, such as `REJECTED: link 404` or
  `REJECTED: number unsupported`, is a `rejected` event in `synapse.log` and the Checker's book, so the Pack view
  shows it. The ledger never claims "0 lies". It only counts what was checked.
- **Done-gate.** Before a run is `done`, the Verifier checks that the prototype's files exist, runs the tests
  itself and probes every http(s) URL in the produced files. Any failure keeps the run `not done`.
- **Budget.** Each run has a cap: `$2` and 30 minutes by default (`--budget-usd`, `--budget-minutes`). A
  `cost.meter` event is logged after each call, and the live meter prints after each step. The run stops hard
  before a call would pass the cap, and the ledger records the spend and the reason it stopped.
- **Drafts only.** The Founder room (the founder-twin) is internal only: any send/post/email action is refused
  and logged. The Launcher's posts are stamped AI-drafted and saved unsent in `outbox/`. Health, finance,
  earnings, testimonial and "#1" claims in the pitch or drafts are flagged as refusals.
- **Board report.** `pack.py board` builds the week's report from the run ledgers only: what's real
  (verified), what was refused, what's next, and the spend.

## Measured time to wow

Fresh, empty `HOME`, `pack.py try <pack>`, timed from the command starting (install included) to the wow
moment, on an Apple M4 Max laptop (2026-12-11), each pack installed after the one above it:

| Pack | Time to wow | Whole first run |
|---|---|---|
| Dev | 0.18 s | 0.26 s |
| Research | 0.05 s | 0.05 s |
| Daily Ops | 0.06 s | 0.07 s |
| Personal Twin | 0.04 s | 0.05 s |
| Launch | 0.03 s | 0.03 s |
| Company | 0.45 s | 0.45 s |
| Content (clip of the Company run) | 1.02 s | 1.02 s |
| Content with no earlier run (films the Dev Pack first) | 1.24 s | 1.24 s |

The Content Pack's clips: 25.4 s vertical and 58.9 s horizontal from the Company run. The horizontal cut is as
long as the run's real footage (capped at 5 minutes); it is never padded.

Company Pack time to first prototype (the Checker has run the prototype's tests and they pass). Measured
over 5 runs on a fresh, empty `HOME` each time, using `pack.py hatch` with the default pitch, install included,
on an Apple M4 Max with Python 3.9.6 (2026-12-11). Runs: 0.212, 0.209, 0.204, 0.257 and 0.218 s.
**p50 0.21 s, p90 0.26 s** (nearest rank). Time to wow, including the done-gate and ledger, was p50 0.45 s and p90 0.51 s.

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
| Content | Scrubber | your private words (one per line), removed from every export | what the Founder may answer from |

## Layout

- `pack.py`: install, import, first runs, timing.
- `<pack>/pack.json`: rooms, souls, agents, import, the 3 first-run steps and the wow step.
- `<pack>/souls/*.md`: one soul per room (its first line is the tile title in the Pack view).
- `agents/*_agent.py`: neutral single-file agents (standard library only), copied into each room that uses them.
- Exams: `python3 tests/packs_test.py` (every agent alone, then every pack end to end with HOME redirected).
