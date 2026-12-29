# A gateway that starts on a full disk can still be stopped

## Why
`node tests/trouble/day.mjs` found this one (tests/trouble/pending.txt). Only where no service runs the gateway: one that starts while the
disk is full cannot write `gateway-run.json`. The file of the run before stays, so stopping asks a run that is dead, waits three minutes,
and every update is put back until somebody ends the process by hand.

## Done when
- `node tests/trouble/day.mjs disk-start` passes with the real service and without one, and its line is gone from tests/trouble/pending.txt.
- A gateway that could not write down its run writes it as soon as there is room, and until then a stop still finds it. It never ends a
  process that is not this home's gateway. A test shows each.
- A gateway a person stopped with `openrappter gateway stop` stays stopped. A test shows it.

## Leave alone
- An update that is cut short, which is mended since (docs/update.md).
- The service files on machines that are set up already keep working as they are. Nothing asks the owner to install the service again.
