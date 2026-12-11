# Personal Twin Pack

**Drafts in your voice, and asks only what your notes don't say.** For people who want an assistant that writes
like them and does not make things up.

| Room | Job |
|---|---|
| Voice | Learns your greeting, sign-off, sentence length and facts from your notes and sent messages; drafts replies. |
| Notes | Keeps your notes and every answer you give it. |

## First run

```bash
python3 packs/pack.py try personal-twin
```

1. The Voice reads the sample notes and past messages.
2. A message with several questions arrives. The Voice drafts the reply and flags the one question the notes don't
   answer.
3. You answer it once; the Notes room keeps it, and the redraft has nothing left to ask.

## Bring your own writing

```bash
python3 packs/pack.py install personal-twin --import ~/my-writing
```

The more of your own writing, the closer the voice. It stays on your computer.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
