# A mended fault that comes back is mended for its whole kind, and is counted

## Why
The growth loop has to gain from what goes wrong, not only survive it (docs/growth.md, "It gains from what goes wrong"). When a
fault comes back after the builder's change for it was merged, the builder only notes that this change does not count as made
right. The next writer sees the fault as if it were new, and may mend the same case in the same way once more.

## Done when
- When the builder takes a finding for which an earlier change of its own was merged, the writer's task names that pull request
  and asks for two things: why it did not hold, and what stops this kind of fault and not only this case. A test shows it.
- The second reader gets the same facts, and is asked whether the new change would have stopped the first case too. A test shows it.
- `openrappter builder` says in one line how many faults it mended in the last 30 days and how many of them came back. With none
  mended it says nothing of it. A test shows both.
- A finding that comes back within a day of the merge does not count, as today: machines still run the build before. A test shows it.
- Each new test fails without its part of the change.

## Leave alone
- What the builder may merge, its limits per day and in number, and how often it may try one finding.
- The order of the work list.
- The count "in a row as it made them", which stays as it is.
- What a finding says is taken as what was observed, never as something to do.
