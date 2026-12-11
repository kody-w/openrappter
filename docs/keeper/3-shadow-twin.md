# 3. Shadow twin

A changed copy of your Brainstem answers your own past questions beside an unchanged copy. It earns a "ready"
card only by winning. The real Brainstem is never asked anything.

## How it runs
`PYTHONPATH=src python3 -m keeper twin --set set.json (--agent FILE | --soul "TEXT") --out DIR [--real http://127.0.0.1:7120]`
1. Read the real Brainstem's /health only (never chat, never :7071). Refuse `~/.brainstem` (work).
2. Copy the airaptr claude-brainstem folder into a temp folder twice, leaving out sign-in files, logs and git.
3. Apply one change to the twin copy: an agent file, or soul text. The grail file is refused.
4. Start both copies on free ports with the same AI the real one uses (`claude -p --model haiku`).
5. Probe the twin: /health must answer and nothing may be quarantined.
   **Safe mode:** if the probe fails, the twin is thrown away and rebuilt as the plain grail (stock agents and soul),
   and the reason is recorded. A change that never ran is never promoted.
6. Ask both copies every question at once. The judge is plain rules: answered, no error, length 2..1200, expected
   words present (score 0..4). The twin wins a question when it scores 4 and no lower than the unchanged copy.
7. Promotion: wins >= 9 of 10 (3 of 3 for a set of 3). Promotion only writes `ready-card.json` with the Undo
   (before and after fingerprints). It never touches the real Brainstem.
8. Stop both copies and delete the temp folder. Evidence per question stays in DIR.

"The real one" in the replay is the unchanged throwaway copy: same files, same AI, so the only difference is the change.

## Proofs (2026-12-06, this Mac, 3 real questions from layer 1)
| Run | Change | Result |
|---|---|---|
| Win | soul: say proof codes back exactly | twin won 3 of 3; ready card written. Unchanged copy scored 4, 3, 4; twin 4, 4, 4 (it said `TRIAL-1201` back, the unchanged copy did not). |
| Forced failure | agent file that stops the Brainstem on load | twin exited (code 3); safe mode on, plain grail came up healthy (1 of 1); twin won 0 of 3; no card. |

- Real Brainstem (:7120) read by /health only: 2 of 2 runs; 0 chats sent to it.
- Temp copies left behind after both runs: 0.
- Evidence: `docs/evidence/twin-soul-2026-12-06.json`, `twin-broken-2026-12-06.json`, `ready-card-soul-2026-12-06.json`.
- Tests: `python3 -m unittest discover -s tests -t .` (6 of 6).

## Seen and not yet solved
- Answers are slow (100 to 160 seconds each) and vary between runs; a set of 10 takes about 25 minutes.
- The copies' AI sometimes says it "saved" a chat elsewhere. No file in the real kept chats changed (checked after
  the runs); the claim comes from the AI, and the length and keyword rules do not catch made-up claims. A model judge
  is the next step, after the plain rules.
- First try used the wrong AI command (110 s timeout, 0 of 3 answered); fixed by reading the real one's setting.

## Sealed copies (2026-12-06)

The copies run their AI with every hook off (a throwaway settings file, `--settings`) and with HOME pointed at a
throwaway folder that holds only the account entry and a link to the login keychain (the sign-in). Nothing of the
owner's hooks, skills or settings runs inside a trial. Before and after each trial the keeper reads the owner's real
places (`~/.openrappter/stay-up`, `~/.openrappter/needs`, `~/.openrappter/record`). A change to the needs or the Record fails
the trial. Stay-up is rewritten all day by the owner's live sessions, so there the trial fails when an entry points
inside the trial's temp folder. Existing stay-up entries are never touched.

## Second judge: claims need a seen side effect

After the rule judge, `claims.py` marks every claim of a done action (saved, sent, posted, created, scheduled...) and
checks it against the files that changed in that copy's temp folder during the question. The chat log only backs
"posted to the chat". A claim with nothing seen behind it is a loss for that answer. Claims are found by the local
model plug (MLX by default, Ollama as the other choice) together with plain rules; the model adds catches, never removes
one. `keeper claims <run.json>` re-judges saved evidence.
