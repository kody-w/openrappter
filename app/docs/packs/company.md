# Company Pack

**Turn any idea into an AI company** — meaning a team of AI workers on your computer, not a business. *Every unicorn
starts as an egg 🦖🥚* is a joke: no promises about users, revenue or valuation.

| Room | Job |
|---|---|
| Founder | Turns your one sentence into an idea sheet and lists what it would have to ask you. |
| Builder | Writes a prototype that runs: app, tests, README. |
| Checker | Runs the tests itself, and marks every launch claim verified or unverified. |
| Launcher | A phased plan and launch drafts from the prototype's README. |
| Ops | Puts each phase on the calendar. |

## First run

```bash
python3 packs/pack.py hatch "A reading list for book clubs that picks the next book by vote."
```

What the pitch promises but the prototype doesn't do yet is marked UNVERIFIED. The prototype is a starting point,
not a finished product.

## Bring your own notes

```bash
python3 packs/pack.py install company --import ~/idea-notes
```

Notes about customers you talked to or numbers you have go to the Founder, who answers from them.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
