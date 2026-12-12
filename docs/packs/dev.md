# Dev Pack

**A builder that never grades its own homework.** For people coming from a single coding agent.

| Room | Job |
|---|---|
| Builder | Writes the change and says it is written, not yet verified. |
| Checker | Re-runs the tests itself and says VERIFIED or NOT VERIFIED, naming the failing test and handing over its traceback. On macOS the tests run in the Sandbox: a copy of your workspace, no network, no access to your other files, a fixed hash seed and a time limit. |
| Memory Keeper | Keeps the lessons and conventions it should recall next time. |

## First run

```bash
python3 packs/pack.py try dev
```

1. The Builder writes a small URL slug helper and its tests.
2. The Checker re-runs the tests: NOT VERIFIED, with the failing test named. The pack caught its own bug.
3. The Builder fixes the cause, the Checker re-runs: VERIFIED. The Memory Keeper saves the lesson.

## Bring your own notes

```bash
python3 packs/pack.py install dev --import ~/my-notes
```

Project conventions, past lessons, or agent instruction files exported as Markdown go to the Memory Keeper.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
