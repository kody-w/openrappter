# Output and the event log: one API for every lane

## The event log is the Record

There is one log: `~/.openrappter/record/YYYY-MM-DD.jsonl` (or `$OPENRAPPTER_HOME/record/`). Each line is one JSON event:

    {"time": "2026-12-11T21:58:00-05:00", "who": "Daily Ops Pack", "what": "ran Daily Ops Pack on ~/todo.txt",
     "kind": "pack", "undo": "", "refs": ["/full/path/of/each/saved/file"]}

Lines are only ever appended. Nothing rewrites or deletes them. Do not start a second log.

- Rust: `openrappter::record::log_in(&home, &Event::new(who, kind, what).refs(&files))`
- Python (packs): `record_run(...)` in `packs/pack.py`. It writes the same line, and it also writes `pack.run`
  (with `saved` and `next`) to `onboarding/log.jsonl`.

These kinds are used: `pack`, `hatch`, `draft` and `plan` (inbox items when `refs` is set and the work is finished), `later` (anything the person asked to have later: always an inbox item when `refs` is set, even a read-only check), `check` (read-only results, never an inbox item), `skill`, `approved`,
`edited` and `discarded` (inbox answers; `refs` are the same as the item's), plus the older `job`, `card`, `tidy`,
`permission`, `find` and `helper`.

These commands read the log: `--record [--since 7d] [--json]`, `--doing [--json]`, `--welcome stats [--json]` and
`openrappter inbox`.

## Inbox

    openrappter inbox [--json]            -> {"items": [{"id", "n", "title", "preview", "draft", "time", "files"}]}
    openrappter inbox approve|edit|discard <n|id> [--json]   -> {"ok": true, "said": [...], "next": "..."}

Rust: `inbox::waiting(&home)`, `inbox::since(&home, last_id)` (new items for a "done" push), `approve`, `edit`, `discard`.

## The output formatter: `openrappter::tell::Tell`

    Tell::new("Plain sentence.").line("Another.").saved(&path).next("openrappter inbox").print(json_wanted(&args));

By default it prints plain sentences, then `Saved to: ~/short/path`, then `Next: <command>`. With `--json` it prints
`{"said", "saved", "next"}`, or your own `.data(json)`. `short_path` turns `$HOME` into `~` and never shows a room's
long id: it links `~/.openrappter/rooms/<pack>-<role>` to the real folder and prints that path. It uses no tables and
no emoji, and puts one idea on each line.

Python lanes use the same layout: print sentences, then `Saved to: ...`, then `Next: ...`, and print JSON only for `--json`.
