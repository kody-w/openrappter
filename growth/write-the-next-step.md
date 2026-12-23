# When no step of growth is left, the builder proposes the next one, and somebody else judges it

## Why
Every step in `growth/` is written by a session that somebody set up. When none is left, a builder with nothing to mend stands
still, and somebody has to notice and write one. "Stopped, waiting for a person" is a fault of the loop (docs/growth.md).
A copy that builds knows best what held it up. It should say what it needs next, and leave to others whether that is right.

## Done when
- With growth on, no open fault to build, no step on `main` that it may still take, and no step of its own waiting on GitHub, the
  builder has its writer choose one next step and opens a pull request that adds exactly one file, `growth/<name>.md`. A test shows
  this, and one for each of the four that it proposes nothing while that one does not hold.
- The step answers something that is written down: a line in `docs/` on `main` that says a thing is not there yet, or a finding, a miss or
  an ended build this machine remembers. The pull request names it. When the writer finds none, nothing is opened, and
  `openrappter builder` says so. A test shows both.
- The file passes the same reading as every step (`readStep`). The second reader gets it together with `docs/growth.md` and is asked
  the question behind every decision there, whether each thing under "Done when" can be shown by a test or a live run, and
  whether the thing exists already. An objection it keeps means that nothing is opened. A test shows each.
- It proposes at most once a day, and that counts in `perDay`. Each proposal is tied to the one source it names (the
  file and line in `docs/`, or the id of the finding, miss or build). When one was closed without a merge, nothing is proposed from that
  source again, in whatever words. Tests show both.
- The text goes through the same check for private text and the same cleaning of mentions as every pull request. A test shows it.
- `docs/builder.md` says in the part on steps of growth who may write one now, and how to turn it down.

## Leave alone
- What a step is and where it is read from. A proposal is not work until somebody else has merged it to `main`.
- The builder never merges a proposal, whatever `mergePaths`, `--merge` or `--proven` say. A test shows it.
- No step may ask for more power for AI: who may approve or merge, the switches, the limits, spending, publishing or deleting stay with
  the owner. The writer and the reader are both told so, and a change to those places is still held back as it is today.
- The builder choosing its own work is AI acting on more by itself (docs/growth.md, step 5), so it waited for the owner by name. The
  owner said yes on 23 December 2026 to this: the builder proposes its own next steps, and somebody else still judges and merges each
  one. The change that builds this says so in its first lines, and its reader checks that it stays within that. Anything wider waits
  for the owner again.
- No new switch: it is part of `--grow`, and off where that is off.
- Faults still come first, and nothing here makes up a fault.
