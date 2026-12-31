# Research Pack

**Every claim is cited to your sources or flagged.** For people coming from a chat bot that answers confidently
with no sources.

| Room | Job |
|---|---|
| Researcher | Finds the source passages (file and line) and splits a draft answer into claims. |
| Fact Checker | Marks each claim verified, contradicted (for example, a wrong year) or unsupported. |
| Summarizer | Writes the answer from verified claims only and lists what it could not verify. |

## First run

```bash
python3 packs/pack.py try research
```

## Bring your own sources

```bash
python3 packs/pack.py install research --import ~/notes
```

Notes, saved articles and exported docs (`.md`, `.markdown`, `.txt`, `.json`) go to the Researcher's `sources/`.
Nothing else is read.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
