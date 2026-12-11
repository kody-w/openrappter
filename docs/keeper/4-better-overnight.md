# 4. Better overnight

While you are away, the computer tries the waiting changes. In the morning there is one card:
"Your <name> got better at X of Y of your real questions." Keep / Undo.

## When it runs
Only when the machine is idle: little of the processor in use (30% or less) and no keyboard or mouse for 10 minutes.
It checks again every minute and gives up after 8 hours. Once running it lowers its own priority (nice on the Mac,
below-normal on Windows), never background mode.

- Mac: processor from `top` (the load average reads in the hundreds on this Mac and means nothing), keyboard from `ioreg`.
- Windows: processor from GetSystemTimes, keyboard from GetLastInputInfo.

## The card
One file a day, `~/.openrappter/needs/keeper-morning-<date>.json`, in the same shape the app reads
(`Needs.swift`: id, title, ctx, opts, source, created). Keep is the recommended choice; source is `keeper`, so it is
not a quiet suggestion that expires in an hour. X of Y counts only the changes that were kept.

## Run it
```
PYTHONPATH=src python3 -m keeper gate
PYTHONPATH=src python3 -m keeper overnight --home <temp home> --change change.json --name "Claude Code"
```

## Proofs (2026-12-06)
- Mac, temp home: the gate said not idle 3 of 3 checks (processor 45-63%, keys idle 0.1 min), ran nothing, wrote 0 files.
- Mac, gate opened by hand: ran at nice 19, kept 1 of 4, wrote 1 card: "Your Claude Code got better at 9 of 10 of your
  real questions." (stand-in score).
- Windows (a second computer on the network, only inside `%TEMP%\keeper-trial`, nothing stopped): tests 10 of 10; the real gate
  said idle (processor 0-1%, keys idle 1234 min); ran at below-normal, kept 1 of 4, wrote 1 card.
- Scores are from the stand-in trial until `replay-twin` lands.
