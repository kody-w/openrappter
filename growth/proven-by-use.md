# A build counts as proven only after a member was awake and worked with it

## Why
Machines that must be dependable take a build only after another has proven it (`onlyProven`, docs/update.md). Proven means today that a member
ran it for `soakMinutes` by the clock. docs/update.md says it itself: a member that sleeps through most of it still counts. So a
build nobody has used can reach every machine that relies on that word.

## Done when
- Only time in which the member was awake counts toward `soakMinutes`. A test with a sleep in between shows it.
- In that time the gateway did its work with this build at least once: it opened its database, read its memory and listed its abilities, by asking itself
  after the restart. This needs no model, costs nothing and changes nothing. A test shows that a build where one of them fails is not proven.
- A gateway that ended without being asked to during the trial starts the trial again. When it happens a second time, the member puts the build back in the way it does
  today, with the same card. A test shows both.
- A member that says "proven" in the old way is still understood by the new one, and the other way round. A test shows both.
- While a build is on trial, `openrappter update --check` says how much of the trial is done and what is missing.
- `docs/update.md` says what proven means now, and the point about sleep leaves "Not proven yet".

## Leave alone
- The settings `mode`, `onlyProven` and `soakMinutes`, their defaults, and who may change them.
- The order in which members take a build, and the day after which nobody waits any longer.
- `openrappter update` by hand goes at once, as always.
- What a person said or stored is never used for the trial, shown or passed on.
