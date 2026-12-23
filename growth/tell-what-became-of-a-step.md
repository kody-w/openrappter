# A step of growth that did not work out says so on GitHub, with the reason

## Why
Whoever chooses the steps sits elsewhere, often in the cloud, and sees only GitHub. When the builder finds that a step cannot
be done or is done already, or gives up on it, the reason stays in `build/state.json` on that machine. The file in `growth/` then
looks as if nobody had begun, nobody learns why it failed, and another machine tries the same thing again.
A body that builds itself has to learn from what did not work, without a person carrying the news.

## Done when
- After a step ends without a pull request, because the writer says no change is right or because no good change came out after all
  rounds, there is one open issue in the repository that names the file in `growth/`, says which of the two it was, and gives the reason. A test shows both.
- Only what says something about the step opens an issue. When the machine, the network or the assistant failed, also after the writer
  began, no issue is opened and other machines may still try. A test shows both.
- The reason went through the same check for private text and the same cleaning of mentions as the text of a pull request. When it
  names something private, the issue says only that the reason stays on the machine. A test shows it.
- The same step never gets a second open issue, also when two machines tried it. Only issues by the account the builder works with
  count for this. A test shows both.
- A machine that finds such an open issue for a step, written by the account it works with itself, leaves that step and may take the
  next one. An issue by anybody else does not hold a step back. A test shows both.
- When GitHub cannot be reached for it, the step still ends as before and the reason stays in the memory as today. A test shows it.
- `docs/builder.md` says in the part on steps of growth where to read what became of one, and that closing the issue and changing the
  first line of the step gives it another try.

## Leave alone
- Faults: what becomes of a finding stays where it is today, and gets no issue.
- A build that was stopped by hand, or that ended before the writer began, gets no issue.
- What a step is and where it is read from: only from `growth/` on main. An issue never becomes work.
- Who may merge, the switches, and what counts as a try.
- Nothing is closed, changed or deleted on GitHub by this; it only opens an issue.
