# Pack

Open **Pack** in the web dashboard (`/pack`). `openrappter pack` shows your computers and what waits for you, and `openrappter pack --all` everything below.
Use `openrappter pack --json` for the same snapshot as the authenticated
gateway method `pack.status` (no arguments). The CLI reads local state
directly; it doesn't need a running local gateway.

The page checks every 15 seconds. If a refresh fails, it labels the last
snapshot and keeps it on screen. These are the links **from this machine**,
not a map of every possible connection.

- **Paddocks** — This machine's call sign, OS, version, saved LAN setting
  and gateway autostart setting. LAN on doesn't prove a listener is running.
  Each paired machine shows a short fingerprint and, when available, the
  OS and version from its authenticated hello. Last seen is a successful
  probe now or the last recorded pull, not an estimate of uptime.
  [Absorb](absorb.md) adds counts of agents, skills, organs and repos,
  **new to you**, the last decision, available versions, repository
  comparisons and routes such as **from RAPPTER-3 via RAPPTER-2**.
  Unknown holdings mean no inventory has arrived yet.
- **[Workbenches](side-by-side.md)** — Who is working where, their branch
  and intent. A bench without a beat for 30 minutes shows as quiet.
- **Gates** — Open means a paired machine answered directly (`inbound`).
  Pull-only means it didn't answer but checked in within 90 seconds.
  Locked means offline from here, including when local LAN is off.
  An open gate doesn't grant approval to run tasks.
- **Ranger visits** — Hands-on steps by machine. Waiting means delivery
  isn't confirmed. An unavailable list isn't an empty list: known local
  steps still appear. Use `openrappter visit list --all` for IDs and
  `openrappter visit done <id>` to close a step. Keep secrets out of visits.
- **Radio** — Count of open [approval cards](needs.md) here, including
  relayed cards. The snapshot doesn't include card contents or answer them.
- **Hatchery** — Copy one installer command to the new machine on a trusted
  LAN. Keep the existing member's gateway running with LAN on. Compare
  both fingerprints before allowing the [join](lan.md#joining).

The snapshot contains `local`, `peers` (with `status` and `lastSeen` in
Unix milliseconds or `null`), `benches`, `visits`, `unavailable` (call signs whose
visit lists couldn't be read), `openCards` and `hatchery` (commands by OS).

## Find across the pack

Use **Find** on `/pack` or run:

```sh
openrappter pack find weather --kind repo --wait 35 --notify
openrappter pack find --answers <id>
```

Each member searches its own [holdings](absorb.md) once. All words must
match across the name, description, checkout name or normalized origin.
The question can travel three pairings. `on C via B` means B reports C's
answer, not that you are paired with C. Find sends metadata, not files,
history or memory entries. It never folds. Unapproved owners are marked
**use there only**; material hidden by the holder stays hidden.

After direct replies, `--wait` allows extra seconds for check-ins.
Keep the gateways running: questions and replies wait for the next
check-in in either direction. The printed ID retrieves later answers;
`--notify` requests at most one late-answer card. The page refreshes
pending answers every 15 seconds without asking again.

**Waiting** means a route exists. **Known, no route** means a visit or
holding mentions a machine beyond the reachable pairings. Check the
listed visit or join command. A newly paired member known to the
question can pick it up at check-in. Ability hints are suggestions,
not proof of connectivity or permission to act.

## Machines and helpers

"Pack" here means the machines linked over LAN. OpenRappter's helper pack (one raptor that answers, helpers behind it,
rooms such as personal, work and venture) lives inside each machine: in this view a paddock is a machine, and the
helpers and rooms it runs are the animals in that paddock. Showing each paddock's rooms is the next step.
