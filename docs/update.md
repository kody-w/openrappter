# Updating

One command updates a machine, and a pack keeps itself on one build without anyone carrying it round.

```
raptr update            # take the newest build
raptr update --check    # only say whether one is out
raptr update --rollback # return to the build before the last update
```

## What `update` does

It does what a careful person does by hand, in this order, and stops at the first thing that is not right:

1. Looks for a newer build. A build is always one exact commit: on the `main` channel the newest commit of the public
   main branch, on `stable` the newest release tag on it. The app's releases (4.x) lie in the same repository
   and are left out.
2. Leaves a copy with its own commits, or with edits the new build would overwrite, exactly as it is and says so.
   Your work is never reset. Local edits that don't collide are kept as they are.
3. Checks that no worker holds the gateway or the install ([leases](side-by-side.md)) and that no open card needs the
   gateway alive.
4. Builds the new commit **beside** the running copy (a staging checkout under `update/stage` in the home folder).
   A build that fails changes nothing. `better-sqlite3` has a built part that can be missing while everything else
   runs, so the updater also opens an in-memory database. If the running copy cannot, the new build gets a fresh
   install of its dependencies; if that does not help, the update says so, builds again with the ones it had and
   goes on. A build is refused when the running copy opens a database and the new build's own install does not. A
   module that is there but does not load in the Node running the command, or is kept in a folder for another Node
   version, causes no reinstall: the gateway may run on that other Node.
   When the gateway is known to run with another version of Node than the command, the whole update is done with the
   gateway's: what it installs and starts has to fit that one.
   A module left from a Node that was upgraded away is repaired like a missing one.
5. Asks every paired machine two things and remembers the answers: does it answer us, and can it reach us
   (it calls back and says).
6. Takes the gateway lease, fast-forwards the checkout to the commit it built, and swaps the built files in. The
   previous build stays on disk as `typescript/dist.previous`.
7. Restarts the gateway, if it was running, after telling the paired machines that it goes silent for that.
8. Watches the restarted gateway (90 seconds unless `--soak` says otherwise): it must report the new build, keep
   answering on the pack port, and not freeze for five seconds or more (a minute, where the running build itself froze
   within the last day: that machine is busy, not broken by the update). A gateway that already ran without its LAN
   listener before the update, because another program such as the Mac app holds the port, is watched by itself
   instead: a new build is not put back for what was missing before it.
9. Asks every paired machine the same two things again. **Nothing that worked before may have stopped working.**
10. If step 7, 8 or 9 fails it puts the previous build back, restarts, and raises a card saying what was undone and
    why. That build is not tried again on this machine until a newer one is out (or `--force`).

A build this machine cannot take for a reason of its own (the dependencies do not install, the database module does not
open in the new build, the system refuses a file or folder, the files cannot be moved into place) is not held against the
build, and the running one stays. The machine may try it again by itself after two hours, and `raptr update` tries
it at once, without `--force`. A build that does not compile counts as a bad one. A build already found bad here stays
bad when a try with `--force` fails for a reason of this machine.

The control panel (the web page on the gateway's port) is built into `typescript/dist/ui`, so it moves and goes back with the
build. If this machine cannot build it, the page of before is kept and the update goes on; `npm run build:page` in
`typescript/` builds it later.

`raptr update --to <commit>` takes that build instead of the newest one. It must be part of the channel, and a copy
never goes back this way (`--rollback` does that).

Every step is written to `update/journal.jsonl` in the home folder with the exact commits.

`--force` overrides a gateway lease, an open gateway card, or an earlier failed try of the same build. It does not
override your local work.

## The pack converges by itself

While a machine is idle, [homeostasis](homeostasis.md) looks for a newer build every six hours, or every hour where
`mode` is `auto` and `onlyProven` is off: that machine goes first and sets the pace. What it then does
is set once per machine in `config.json`:

```json
{ "update": { "mode": "ask", "channel": "main", "soakMinutes": 30, "minFreeGB": 1, "onlyProven": false } }
```

| mode | what happens when a newer build is out |
| --- | --- |
| `ask` (default) | one card per build: "Update RAPPTER-2 to build 1f393559?" Update / Not now / Always, once proven |
| `auto` | the machine updates itself |
| `off` | nothing; run `raptr update` yourself |

By itself a machine takes a build only with `minFreeGB` of memory free, 1 GB unless you say otherwise. A yes on a card does
not wait for that.

Members take a build **one at a time**:

- With `onlyProven` a machine is never the first: it takes a build only after another one has run it for `soakMinutes`, also when
  that one is out of reach. Set it on every machine where nothing new should be tried, such as an employer's PC, and leave it
  off on at least one. `raptr update` by hand goes at once, as always. When the member that goes first has taken
  nothing for three hours, the waiting line of the others names it, says since when, and gives its reason if it told one.
- Among the others the member with the lowest id goes first. Each next member waits until every member before it has run the build for
  `soakMinutes`.
- Nobody moves while another member is still trying that build, and a member finishes its own trial before it moves on.
- A build that a member has run for `soakMinutes` comes before a newer one nobody has. Main can move on during a trial;
  the others then still get the build that was tried, and the first member tries the next. Each member tells the pack
  which builds it has proven.
- If any member put a build back, or it did not compile there, no other member takes it. Each says so in Heal's
  waiting list. When a member could not take a build for a reason of its own, the others take it without waiting for it.
- A member that does not move (its owner has not answered, a laptop is in use or asleep) holds the others for three hours, no longer.

So a bad build stops at the first machine, which undoes it by itself, and the rest of the pack never sees it.

"Always, once proven" sets `mode` to `auto` and `onlyProven` to `true` on that machine, so one tap on the phone is enough. It is offered
only while another member goes first, and a stand-in's answer never does it. Set both back in `config.json`.

"Not now" is remembered for that build; the next build asks again. `raptr doctor` shows where the machine
stands: the build it runs, whether a newer one is out, and any build it put back. It also fails when `better-sqlite3`
cannot open a database, and names the repair (`npm rebuild better-sqlite3 --ignore-scripts=false`: without
the flag, npm's `ignore-scripts` setting makes a rebuild print success and build nothing).

## Agent files need no restart

The agent files in `~/.openrappter/body/` are read anew for every message. So a newer one need not wait for a build: `Renew`, itself one
of these files, brings it in while the gateway runs.

```
raptr "Renew look"      # what is newer in the repository
raptr "Renew take"      # put it in; it asks you first
raptr "Renew back"      # return to the versions from before
```

While idle, the gateway looks every six hours and asks with one card for each set of files. "Always" on that card, or `update.agents: "auto"`, takes
newer versions of the agents you have without asking, every hour. It still asks about a new agent, about a file with another agent in it, and about one
whose list of what it asks you first (`asks_first`) gets shorter. It compares that list, not what the code does: for that there are only the project's tests. `mode: "auto"` alone does not: that is a yes to builds, which go one machine at a time, and agent files come to each
machine by itself. `update.agents` can be `ask`, `auto` or `off`, and when it is set it counts for agent files whatever `mode`, `onlyProven` and `channel` say.

- The files are those of the newest commit of the main branch whose tests are green, and only when this build is older than that commit. They are compared with what the repository lists for it. Each has to load in a run
  of its own and still hold the agents that the old one had. One that does not is left out, and the old one stays.
- A file you changed or took out stays so. A restart, or a build from before, does not bring an older one back, and `Renew back` leads to what was there before `Renew`, also after several; a build that has gone past it brings its own.
  Auto-approve (`raptr needs auto on`) does not answer these cards, and outside OpenRappter's own host `Renew` takes nothing.
  In a copy without git, such as one from npm, nobody can tell which of the two is newer: a file that `Renew` took there is renewed by `Renew` alone.
- Left out, `update.agents` means none with `mode: "off"`, with `onlyProven`, on the `stable` channel and for a copy from npm. A copy with its own commits never takes any by itself.
- It is for agent files only. A change to OpenRappter's own program (`typescript/`) still comes as a build, with the short restart above.

## What it needs

- A copy installed by the installer (a git checkout). A copy with no checkout is told to run the installer again.
  It never takes a build by itself, so it tells the pack that it is updated by hand, and no member waits for it.
- No task that runs there. A restart would cut it off, so a build waits until it ends. After an hour the machine says so to
  the pack, and goes on looking after itself. After three hours no member waits for it any more.
- git, node and npm on the path, as the installer set them up.
- A gateway run from source (`npm run dev`, a workbench) never updates itself, and tells the pack so in the same way.
  `raptr pack` on that machine does not know it, and still shows the machine itself as one that follows.

## An update that is cut short

The system can end an updater when memory is short, somebody can close its window, or the power goes.

- While it builds, nothing has changed yet. The next update starts anew.
- Before the checkout moves, the updater writes down in `update/state.json` from which build to which. The built files hold
  the commit they were made from (`dist/.build`). When the two do not agree and no updater is at work, the files are
  still the old ones: `raptr update --check` says so by naming the build that really runs, and the next update puts the
  new ones in.
- Before the gateway stops, the updater starts a small helper (`bin/finish-update.cjs`). It does nothing while the updater
  lives. When that is gone without a word, it frees the leases the updater held, waits for the old gateway to end and starts
  the gateway again. One that still runs the build from before is restarted, once no other worker has reserved it and no open
  card needs it. It starts none beside one that is still coming up. It writes to `logs/finish-update.log`. A gateway you stop
  yourself stays stopped. `--rollback` has the same helper.

Not covered: a `--rollback` that dies between the checkout and the files, which `raptr update` puts right only by taking
the newest build again once there is a newer one; and a power cut in the instant between moving the old files away and the new ones in, when nothing is left to put them
right. Then `typescript/dist` is missing, and the previous build lies in `typescript/dist.previous`; rename it.

## Not proven yet

- A trial is measured by the clock. A member that sleeps through most of it still counts as having run the build.
- A gateway run by systemd on Linux: the self-started update runs as its own transient unit (`systemd-run --user`)
  so that stopping the service does not stop the updater. Written from the documentation, not yet run on a machine.
- Windows: see the pull request for the first real run.

## Slow machines

Starting and watching are timed apart. After the restart the new build has five
minutes to answer on the pack port; a large home can take two. A gateway process
left behind from before the restart is not taken for the new one: when no other
comes up, the updater starts the gateway itself after seconds. The watch (90
seconds unless `--soak` says otherwise) begins when it first answers. Before
moving anything the updater asks the gateway several times and looks at its
port, so a machine that is busy from the build is not taken for one with no
gateway.

The same goes for the other members. One that is busy may not answer for a minute;
the updater asks again for up to three. If a member stays silent and is still
silent once the previous build is back, it was not the build: the others are not
told to avoid it, and this machine may try it again after two hours.

Two members can update at the same moment. So a member tells the paired ones
before it restarts for an update, or to undo one. For five minutes after that its
silence is not known instead of lost to a member that is checking a build: the
updater asks up to nine more times before it starts to count. A build is never
called good while a member that answered before is silent, and one that does cut a
member off is still put back, some minutes later. A member that answers and says
it cannot call back counts at once. A paired member that is itself restarting
cannot hear this yet; the updater waits for it, two minutes at most. Not
announced are a gateway restarted by hand and members on a build from before
this; their silence counts from the start.
