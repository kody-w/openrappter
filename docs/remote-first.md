# Remote-first design

> "Always assume I am remote in the design so we aren't biased to hardware access always but just at small periods
> that we have to queue and plan for jobs when I do have temporary hardware access." (the owner, 2026-12-20)

OpenRappter is designed for an owner who is **away from every machine** most of the time, with short windows at one
of them now and then. On the night this was written, every blocker was something only a person at a screen could do:
an Allow card on a Mac, a firewall click on a MacBook, a sign-in on a Windows PC. The owner was in a car.

## The rules

1. **Every consent, sign-in and pairing step has a path the owner can finish remotely, and the answer is still their
   own.** Approval cards reach the phone through `needs.notify` (see [needs.md](needs.md)); the owner's reply answers
   the card. A machine without a notifier can use `openrappter needs relay <paired-name>` to reach one that has
   it. Only the [stand-in](stand-in.md) may answer for the owner, and only inside its scope: the pack's
   fixed rules for routine, undoable cards, or a stand-in the owner named. The owner can turn it off and
   can replace any answer it gave.
2. **Nothing waits silently on a screen.** A waiting task says who must act and where. A card nobody answered says it
   timed out, not that it was declined.
3. **Steps that truly need hands are queued, not asked one at a time.** A firewall click, an admin (UAC/sudo) prompt,
   a reboot, a cable: `openrappter visit add "<step>" --machine <name> --why "<what it unblocks>"`. Everything else
   keeps working around it.
4. **Visits are batched per machine and shown when someone is there.** The gateway notices someone sitting down after
   30+ minutes away (macOS input idle time; Linux with `xprintidle`) and raises one card listing that machine's
   visits, which also reaches the phone. "Done" closes them all.
5. **Prefer outbound connections and pull over inbound listeners.** Firewalls block inbound by default; a machine
   that can only call out should still receive its work. Any device that can
   call out can be asked. Nothing joins without the owner's card: a
   [Hatch invitation](lan.md#recruiting-a-hatch-linked-device) asks first on
   the device, then the member asks separately before admitting it.
6. **Software queues its own visits.** When `openrappter hatch up` finds the firewall blocking its interpreter, it
   queues the exact step instead of failing.
7. **Everything shown to the owner reads in one phone column.** Cards, pages and reports are read on a phone: no
   wide diagrams or tables that need sideways scrolling; short lines, numbered options, the action first.

## Commands

    openrappter onboard --remote     # or: openrappter login --remote
    openrappter lan pair-code --notify
    openrappter join [host]           # compare both fingerprints on the cards
    openrappter gateway autostart status
    openrappter visit add "Allow python3.11 in the firewall" --machine kodys-macbook-pro --why "Hatch inbound"
    openrappter visit list            # here and sent from here
    openrappter visit list --all      # here and each paired machine
    openrappter visit done <id>

Visits live in `~/.openrappter/visits.json` (mode 0600). Use a paired
[call sign](lan.md#visits) to send a step. The list says “waiting to reach”
until delivery. Mark it done at the target, by ID or on the presence card,
to close it on both machines. Unknown names stay local.

Remote sign-in prints GitHub's URL and device code and posts both to a short-lived card. Leave the command running
and approve on GitHub from your phone. Replying "I approved it" only acknowledges the card; GitHub must grant access.
The CLI saves the credentials locally and closes the card on completion, denial or expiry.
The [join installers](lan.md#joining) pair first so the member can relay the GitHub sign-in card. They start
Brainstem without its separate device prompt, then run `login --remote --if-needed --share-brainstem`.
An existing Brainstem sign-in is borrowed in place. Otherwise the CLI shares the OpenRappter sign-in with
the local Brainstem. If GitHub expires a pending grant, the installer closes the old card before retrying once.

The [join installers](../README.md#add-a-machine-to-your-pack) enable `openrappter gateway autostart on`
for the current user (macOS LaunchAgent, Linux systemd user unit, or hidden Windows Startup launcher).
A gateway that crashes is started again: by launchd, by systemd, and on Windows by a small process of its own
(`typescript/bin/keep-gateway.mjs`), after 5 seconds, then less and less often. One that was stopped stays stopped.
`openrappter gateway start` starts the configured service and waits for the gateway and enabled LAN listener.

For paired machines on different networks, [carriers and negotiated channels](carriers.md)
let small requests and approvals travel without opening a public port.

## Known gaps (fix in this direction)

- A fresh machine has no trusted relay until pairing succeeds. Preconfigure `needs.notify` or a
  watcher to see the joiner's fingerprints on the phone; otherwise read them from the installing
  terminal. Never forward a device code to an unpaired LAN host.
- macOS may require Local Network access or an inbound firewall click. Windows can defer the inbound
  rule to a visit. Linux needs a working `systemctl --user` session. Missing Git, Python 3.11+, build tools
  or OS package permissions may need local setup before rerunning the installer.
- [LAN tasks](lan.md#firewalled-peers) and [Hatch messages](organs.md#hatch-pull) work by outbound pull
  (rule 5). Existing Hatch installations need a one-time organ update.
- [Approval relay](lan.md#approval-relay) needs a working route in both directions before expiry.
  A one-way LAN connection with pull or a carrier can provide that route.
- A pull-only machine can receive visits, but `visit list --all` can only
  query machines reachable directly. It reports any it couldn't reach.
- Windows has no presence signal yet.
