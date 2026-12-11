# 1. Your life is the test

A change to your AI is judged on questions you really asked, not on made-up ones.

## What it does
`PYTHONPATH=src python3 -m keeper freeze --n 10 --out set.json` reads, without changing anything:
- the Record (`~/.openrappter/record/*.jsonl`, lines that are chats), and
- your kept chats (`~/.openrappter/chats/kept/*.json`, made by `openrappter --keep-chats` from your Copilot and Claude Code talks; `--since all` keeps all of them).

It keeps a question only when it is safe to ask again on a throwaway copy:
- it had an answer, and is short (300 letters or less);
- no secrets in the question or the answer (keys, tokens, passwords are dropped, never stored);
- it does not make the AI act in the world (browser, another computer, uploads, sending, deleting, links).

For each kept question it saves the old answer and the expected words: the proof codes (like `TRIAL-1201`) that
the question gave and the old answer said back. The judge checks for those.

## Proof (2026-12-06, this Mac)
- Seen: 45 real questions (44 chat files; the Record held 0 chat lines that day, only cards, finds and setup notes).
- Dropped: 8 with secret words, 32 not safe to replay (mostly browser and upload jobs).
- Frozen: 3 of 3 asked. The set is `docs/evidence/replay-set-2026-12-06.json`.
- Tests: `python3 -m unittest discover -s tests -t .` covers secrets dropped, action jobs dropped, Record lines read.

## Not yet
The Record does not yet carry chat lines; when the open core records them, they are read the same way.
