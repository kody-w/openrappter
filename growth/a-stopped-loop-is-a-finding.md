# When the loop itself is stopped, that becomes a finding

## Why
The owner on 23 December 2026: "we should look at the growth loop as basically the anti-fragile loop". Each thing that breaks
should leave the loop harder to break. For that it has to notice what stops itself. That day the builder on one machine was refused
by GitHub (401) at every look, and a fix with all checks green stood still because the merge was refused elsewhere. The builder
wrote the first only to `logs/builder.log`; it is a finding because somebody added it by hand (`note`, 8dda76fc57de).

## Done when
- A new kind of finding, `loop`, is filed when the builder could not do the same step for the same reason three times in a row, over an
  hour or longer: look at GitHub, push, or open a pull request. A test shows it, and one shows that a single failure files nothing.
- It is also filed when a pull request of this builder has had every check green and no objection for six hours and is still open. A
  test shows it, and one shows that an objection, a hold or a change that waits for the owner by name files nothing.
- What passes by itself files nothing: no network, a limit on how often GitHub may be asked, or GitHub being down. A test shows each.
- The same cause is one finding with one id, however often it is seen, and it closes by itself when the step works again or the pull
  request is merged or closed. Tests show both.
- What only a person can mend (a sign-in, a permission, a refusal) is never given to a writer, on this
  machine or, with `faults` set to `pack`, on another member's. The finding says in one plain sentence
  what to do, `openrappter builder` shows it first, and other work that does not need that step goes on. A test shows each.
- The text goes through the same cleaning of private text as every finding. A test shows it with a token in the error.
- `docs/findings.md` has the new kind in its table.

## Leave alone
- A refusal is an answer. Nothing here tries another way round a safety check, a permission or a no from the owner; it is
  written down, and it waits.
- What that note asks for beyond this, such as what `openrappter doctor` says of the sign-in, stays with the note.
- Who may approve or merge, the switches, the limits, spending, sign-in and publishing. No new switch.
- Reaching the limit for the day is no fault, and files nothing.
- Checks that run by the clock on GitHub have a step of their own (`a-red-night-is-a-finding`).
- Counting whether the loop gets stronger, and faults that come back after a fix, have steps of their own.
- Nothing is posted to GitHub.
