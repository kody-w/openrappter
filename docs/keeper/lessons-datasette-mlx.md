# Lessons from Datasette and MLX for the keeper

Free tuition: Simon Willison's Datasette and `llm` tools, and Apple's MLX, already paid for these lessons.

## Show the exact change before it runs

Datasette's write API and its plugins show the SQL or the row a write will make before you confirm it, so nobody approves
a change they cannot see. The keeper now does the same on every card: each card carries a `change` list (operation, exact
path, what goes in) and its one-line text names the first write and how many more. A split card lists the Undo file, the
two new folders and the exact `## Specialist` line added to each soul. A merge card lists every chat and agent file that
will be copied into the parent and the folder that will be set aside. The morning card lists each file that was written
and the exact instruction text, with its Undo file. A twin's ready card names the file (`soul.md` or the agent file) and
what it adds. The core's card reader ignores the extra `change` field, so old apps keep working.

## Pending cards survive restarts

Datasette keeps its state in a file you can open, not in a running process. Keeper cards are the same: one JSON file per
card in `~/.openrappter/needs/`, answered by a sibling `.answer.json`. Nothing lives only in memory, so a restart of the
keeper or the app finds every pending card exactly as it was. Cards are now written whole (a temp file, then a rename), so
a crash mid-write can never leave half a card. A test reads a card back fresh from disk, as a restart would.

## The model is a plug, and it stays on the machine

`llm` taught that the model should be a setting, not code: one command line, many models behind plugins. The keeper's
local model plug (`src/keeper/local_model.py`) picks MLX through `llm-mlx` on Apple silicon or Ollama, set by
`KEEPER_MODEL=mlx:<model>` or `~/.openrappter/keeper/model.json`. MLX runs only from the keeper's own venv
(`~/.openrappter/keeper/venv`), never system Python. Only local plugs are accepted; a cloud plug is refused, because the
cloud is allowed only through the veil. The veil's second look and the shadow twin's claim judge both use this plug.

## Small local models need a check behind them

A 3B model on a laptop is fast and private but makes mistakes, so its answers are never trusted alone. The veil keeps
only names the model quotes exactly from the text, and the claim judge keeps only claims whose exact words are in the
answer and are not hedged. When the model is down, plain rules run instead and the record says so. The model can add
catches; it can never quietly remove one.

## Claims need evidence (the claim judge)

In the win run, both copies said they had "saved" or "posted" things the trial never saw happen, and the rule judge
could not tell. The second judge marks every claim of a done action and checks it against what the trial actually saw
change: files written in that copy's temp folder. A claim with no seen effect is a loss for that answer, so a twin can
no longer win by sounding sure.
