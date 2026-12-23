# An update that is cut short, or a start on a full disk, leaves a member that takes the next update

## Why
`node tests/trouble/day.mjs` breaks an update off on purpose and found three things a member does not
survive (tests/trouble/pending.txt). An updater can die at any moment: the system ends it when memory is short, or the power goes.

1. The checkout names the new build before the built files are moved in. Cut short in between, the old files run, and every later update
   says "already on the newest build". That machine is never updated again and tells the pack a build it does not run.
2. The updater stops the gateway and starts the new one itself. Cut short in between, no gateway runs until somebody starts it.
3. Only where no service runs the gateway: one that starts while the disk is full cannot write `gateway-run.json`. The file of the run before stays, so stopping asks a run that
   is dead, waits three minutes, and every update is put back until somebody ends the process by hand.

## Done when
- `node tests/trouble/day.mjs update-builds update-moves update-restarts disk-start` passes with the real service and without one, and all
  three lines are gone from tests/trouble/pending.txt.
- A copy whose built files are of another build than its checkout is seen by the next update, `openrappter update --check` and doctor, and
  the next update puts it right without `--force`. A test shows it.
- After an updater died, the gateway answers again within two minutes with the build whose files lie there, with a service and without
  one. A test shows both.
- A gateway that could not write down its run writes it as soon as there is room, and until then a stop still finds it. It never ends a
  process that is not this home's gateway. A test shows each.
- A gateway a person stopped with `openrappter gateway stop` stays stopped. A test shows it.
- What a copy says of its build is what its files were built from. A test shows it for a copy cut short in between.
- `docs/update.md` says what happens to an update that is cut short.

## Leave alone
- An update that fails without being cut short goes back as today, with the same card and the same words.
- Local work in the checkout is never reset or overwritten.
- The service files on machines that are set up already keep working as they are. Nothing asks the owner to install the service again.
