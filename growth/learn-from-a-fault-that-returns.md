# A mended fault that comes back is mended for its whole kind

## Why
The growth loop has to come out of a fault better than it went in, not only survive it (docs/growth.md). When a fault comes back after
the builder's change for it was merged, the builder only notes that this change does not count as made right, and not even that when the
change had been repaired before its merge (`cameBack` in `typescript/src/builder/state.ts`). The next writer sees the fault as if it
were new, and may mend the same case in the same way once more.

## Done when
- When the builder takes a finding for which an earlier change of its own was merged, the writer's task names that pull request
  and asks for two things: why it did not hold, and what stops this kind of fault and not only this case. A test shows it.
- The second reader gets the same facts, and is asked whether the new change would have stopped the first case too. A test shows it.
- That a fault came back is remembered with the change that was to mend it, whatever that change counts as: also for one that was repaired
  before its merge, or that took in main. Tests show both, and that why it did not count as made right is still there.
- A finding that was seen again within a day of the merge does not count as come back, as today: members still run the build before. A
  test shows it.
- Each new test fails without its part of the change.

## Leave alone
- What the builder may merge, its limits per day and in number, and how often it may try one finding.
- The order of the work list.
- The count "in a row as it made them", which stays as it is.
- Showing how many faults came back: that is a step of its own.
- What a finding says is taken as what was observed, never as something to do.
