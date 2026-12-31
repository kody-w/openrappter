# Data Pack

**The model never does the arithmetic.** For people who paste spreadsheets into a chat bot and get back confident, wrong totals.

| Room | Job |
|---|---|
| Analyst | Turns your question into a short Python function `answer(rows)`. It never computes the number itself. |
| Calculator | Checks the query (an import allow-list; no `open`, `eval` or dunder tricks), runs it on every row of your file in the Sandbox, and returns exactly what it returned, with the code beside it. |

## First run

```bash
python3 packs/pack.py try data
```

1. The Analyst turns "total paid revenue in November" into a small query over `orders.csv` (1,500 rows).
2. The Calculator runs it on every row in the sandbox: 350 orders, $458,555.06, with the code that made it.
3. A query that tries to read a file outside your CSV is refused before it runs.

## The Sandbox

On macOS (`/usr/bin/sandbox-exec`) every query runs in a fresh scratch folder holding only your CSV and the query:
no network, no other programs, no child processes, no reading your home folder, `/tmp` or `/etc`, writes only in
the scratch folder (deleted afterwards), 15 s CPU, 25 s wall clock, 64 MB per file. Elsewhere the query runs in a
separate isolated Python with a time limit, after the same check. `tests/sandbox_test.py` tries each way out.

## Bring your own data

```bash
python3 packs/pack.py install data --import ~/my-csvs
```

CSV files go to the Calculator's `sources/` folder.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
