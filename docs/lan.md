# Two OpenRappters on one Wi-Fi

LAN is off by default. It works with the TypeScript gateway and CLI, not the
Python runtime. Use a private network you trust. Nearby machines can see an
advertisement, and a name alone doesn't prove who owns a machine.

Across networks, [offer a pinned channel or configure a carrier](carriers.md).
Paired machines can lend a carrier without reading the messages.

## Joining

Use the [one-line installer](../README.md#your-computers-as-a-pack) or, with LAN
already on, run `openrappter join` on the new machine. Keep the member's gateway
running and reachable. Discovery selects a single other advertisement. To skip
Bonjour, use `openrappter join studio.local`, `openrappter join 192.168.1.20`
or `openrappter join 192.168.1.20:18791`. Rerunning against a paired member
checks the saved pin and token instead of asking again.

1. Read the joiner's **Joining** card or terminal. It shows both certificate
   fingerprints (first eight ID characters, in two groups of four).
2. On the intended member's **wants to join the pack** card, compare **both**
   fingerprints exactly, including case. Only then choose **Allow**. Choose
   **Not now** for anything unexpected. The request expires 24 hours after first contact.
   A machine that another member is already paired with is admitted by
   [the pack](stand-in.md#the-pack-answers-by-default) without your answer,
   unless you declined or unpaired it here before.

Leave `join` running. It polls the pinned member and reconnects after a gateway
restart. If interrupted, rerun it: the same machine gets the same decision,
not another request, for that day. `openrappter pack` on the member shows the
offered call sign, short fingerprint and time at the gate. The private
`lan/gate.json` binds the card to both full certificate IDs and the offer.
An answer after expiry or a pin change cannot admit a machine; a lapse notice
explains why. A fresh request needs a fresh fingerprint comparison.

Both machines need independent [card delivery](needs.md) to compare fingerprints
without the joiner's terminal. The installer pairs **before** GitHub sign-in.
If the joiner has no notifier or configured relay, it selects the paired member
as its [approval relay](#approval-relay) for sign-in and subsequent cards.
An unpaired LAN caller can read public identity and request a card, not answer it.
The member checks the caller's TLS certificate against the offer and accepts
one pending request, up to five per hour and three per source per hour per listener.
The joiner pins the endpoint it first contacted for the request. A rogue endpoint
can claim to be a member, so use a trusted address and don't rely on a name alone.
On approval each stores the other's pin and separate directional tokens, just as
with code pairing. Automatic joiners take the next number above both machines'
known peers; manual names stay fixed. Tasks still require their own approval.

The installer uses `lan on --remote`. On Windows it queues a missing Private
firewall rule as a visit instead of requesting elevation. [Outbound pull](#firewalled-peers)
works without this change. At least the member must accept the initial connection.

## Recruiting a Hatch-linked device

On a member with LAN enabled and its gateway running, check `openrappter pack`.
Hatch peers not yet in the pack appear **at the fence** with their invitation
state (or a note that it cannot be read, when `better-sqlite3` is broken; `openrappter doctor`
names the repair). With [updated Hatch sync](organs.md#hatch-pull) running on both ends:

```sh
openrappter hatch invite-to-pack laptop.local
```

The invitation carries the member's call sign, private IPv4 addresses, port
and full LAN certificate pin. It expires after 30 minutes; each pairing is
limited to three invitations per direction per hour. No code travels with it.

1. The laptop asks **RAPPTER-1 invites this machine to join the pack
   (fingerprint abcd-1234). 1. Join 2. Not now**. Check the name and
   fingerprint. Its notifier or configured relay carries the card. Without
   either, Hatch sends a reference back to the inviting member, which
   mirrors the question for its notifier. The answer returns by Hatch and
   applies only to that open invitation. The first answer wins.
2. **Join** enables LAN remotely and runs the normal `join` against the
   pinned member. The member still asks **Allow** or **Not now** on its
   own join card. Compare both fingerprints as in [Joining](#joining).
   Approval of the invitation alone does not pair the machines.

A standalone Brainstem without OpenRappter shows the one-line installer on
the first card. **Join** queues that line as a visit instead of running it.
No answer, an expired invitation or **Not now** never starts a join.
The member needs a working notification path for the owner to answer remotely.

## Pair once

1. On both machines, run `openrappter lan on`. A running gateway picks it up
   within a few seconds. If it isn't running, start it with
   `openrappter gateway start`. `openrappter lan status` shows the saved setting,
   name and port, not whether the gateway is running.
2. On the first machine, run `openrappter pair`. Leave the terminal open.
   It shows the machine's name and a six-digit code. If you're away, run
   `openrappter lan pair-code --notify` there instead. The gateway puts the code
   in a private [needs card](needs.md) for the configured phone relay rather
   than printing it. Leave this command running too. The gateway never
   advertises the code or serves it to LAN callers.
3. On the other machine, run `openrappter peers`, then enter the name and code,
   for example `openrappter pair Studio 123456`. If discovery is blocked, use
   `openrappter pair 192.168.1.20 123456` or `host:port` instead.
   Check that both terminals report the expected partner.

The code works once. Closing the waiting command, five wrong guesses, or five
minutes ends the invitation. The gateway withdraws the card when the code
is used or the invitation ends. Run the command again for a new one.
`openrappter peers` shows nearby machines and checks whether paired ones
answer. If names collide, use the peer ID shown there.

## Call signs

```sh
openrappter callsign             # show the name and whether it's automatic
openrappter callsign set Studio  # choose a name
openrappter callsign auto        # go back to numbering
```

When the gateway starts LAN without a call sign, it picks `RAPPTER-1`, or
one above the highest `RAPPTER-<n>` among its paired peers. If an automatic
name clashes when you enter a pairing code, the joining machine renumbers
using the same rule and tells you. Manual names never change automatically.
`set` refuses a paired peer's name, ignoring case. Use 1–60 characters:
letters, numbers, spaces, periods, underscores, apostrophes or hyphens.

The top-level `callsign` in `~/.openrappter/config.json` overrides `lan.name`
and the hostname. `callsignAuto: true` marks an automatic name; remove that
flag if editing the name by hand. Status, discovery, `peers`, task approval
cards and new local visits use the call sign. Authenticated `peer.hello` and
`peer.pull` check-ins share renames even if only one machine can call out.
Names are display labels, not proof of identity; pins and tokens stay the same.

## Let the other computer connect

**Windows:** Use a trusted home network marked **Private** in Windows Settings.
If a firewall rule is missing, `openrappter lan on` shows the command before
asking permission. Say yes and approve the Windows administrator prompt, or run
`openrappter lan on --firewall` to request the same change later. It allows
incoming TCP connections only to this copy of `node.exe` on the LAN port, only
on Private networks. If you change ports, run `openrappter lan on` again.

**Mac:** Click **Allow** when macOS asks whether node can accept incoming
connections. Allow local network access too.

## Send a task

```sh
openrappter --task "What time is it?" --on Studio
```

The person at Studio gets an [approval card](needs.md) with the request.
Until they agree, nothing runs. The task uses Studio's normal `--task` agents
and permissions, which can include reading files or running shell commands.
Check the request carefully: the answer goes back to the sender. Choose
"Allow for this session" to let that one machine send tasks without asking again
until Studio's gateway restarts; other machines still ask. Tools that need their
own approval still ask at Studio, and Studio's automatic approval (`full`) never
applies to tasks from another machine.

If a matched agent returns an error or throws, the saved reply names the agent,
includes the error detail and says the task was not completed. Successful replies,
and one that waits for approval, are unchanged.

Pairing alone doesn't give a peer the dashboard, gateway RPCs, brainstems or
permission to answer local cards. Without a matching certificate and token,
requests share a source-address budget of 30 calls (16 for transfers), refilling
one every two seconds. Each authenticated peer has its own 640-call bucket.
On `732088fd`, a steady check-in used `peer.hello` and `peer.pull`, plus
`peer.card` at the origin of an open mirror. That fit the 15 calls replenished
per tick. With three open questions, a change every two seconds triggered
45 card calls in the first tick and starved subsequent check-ins. A fold
also hit the separate transfer limit on fetch 17. Both limits returned 403.

A steady check-in now takes one `peer.pull` even with an open mirror. A 32-item
fold used 24 fetches after the first eight arrived by delivery. The bucket
allows all 512 inventory entries to be fetched in one burst plus 128 other
calls, with 128 calls replenished per 30-second tick. A limit returns HTTP 429
with `Retry-After` in seconds. A pinned busy reply counts as contact, not a
task pull. Older gateways may still return 403 for a limit or a pairing error.

Paired machines can inventory and fetch shareable user agents and skills.
See [Absorb](absorb.md) for exclusions, phone approval before installation,
and how to use an agent remotely without copying it.

## Approval relay

On a machine without a notifier, `openrappter needs relay Studio` opts in to
[sending new cards to Studio](needs.md#relay-to-a-phone-through-a-paired-machine).
Studio needs a local `needs.notify`. Only a labeled mirror can be created there;
the receiving gateway chooses its ID and uses the authenticated sender's name.

The gateways use the same pinned HTTPS connection and directional tokens as
tasks. The first change between check-ins triggers a sync; further changes
wait for the next tick. The origin sends `peer.card`, and the notifier posts
`peer.cardResult`. A pull lists still-open mirror tickets to avoid resending
unchanged questions. If Studio can't take inbound connections it requests cards
in `peer.pull`. If only the origin can call out, it collects the result in the
`peer.card` response. Check-ins retry every 30 seconds, so allow time for both
legs before expiry. Both machines need reasonably synchronized clocks.

Private `lan/cards/<peer-id>/` records bind a random ticket to a pairing and a
specific local card. Retries reuse the mirror. A null question closes it; a
null reply signals closure, never approval. Only the configured peer can return
a choice for a sent, still-open card. The origin looks up the action locally.

## Visits

```sh
openrappter visit add "Plug in the drive" --machine Studio
openrappter visit list
openrappter visit list --all
openrappter visit done <id>
```

Use a paired call sign. Unknown names stay local. To send an old local
entry after pairing, repeat the same add command. The sender tracks the
visit; Studio lists it with the sender's name and includes it in its next
presence card. Use the ID shown on the machine where you run `done`.
Closing either copy closes the other.

`peer.visits` uses the task channel's pinned HTTPS and directional bearer.
It tries direct delivery first. Both gateways retry pending changes at
check-in, including through `peer.pull` when only one side can call out.
Until acknowledged, an addition shows as “waiting to reach Studio”.
Keep both gateways running. `--all` asks paired peers in parallel, with
a two-second timeout each. A pull-only peer may say “not reachable now”.

Paired machines can read open steps for this machine. Don't put secrets
in visits. Action and reason are display text only (1–1024 printable
characters each), never tasks. Only the addressed machine accepts an add;
the pairing supplies the sender. Private tickets in `visits.json` bind
retries, withdrawals and completion receipts to that pairing. A peer
cannot close unrelated visits or answer the presence card.

## Firewalled peers

Leave LAN enabled and both gateways running. If Studio can't accept incoming
connections, it can still call the sender. No firewall change, relay or new port
is needed. `openrappter peers` shows `online (inbound)` for a direct connection,
`busy` for a pinned rate-limit response (kept for up to 90 seconds if the next
probe gets no answer), `pull-only` for a peer that checked in within 90 seconds but didn't answer,
and `offline` otherwise.

The CLI tries direct delivery first. A refused, reset or timed-out connection
queues the task; a wrong certificate or rejected token does not. The CLI waits
for the result by default (`--wait`). Use `--no-wait` to get the queued ID
instead. Tasks expire after one hour by default (`--ttl` takes 1–86400 seconds).

```sh
openrappter --task "What time is it?" --on Studio --no-wait --ttl 600
openrappter lan outbox
openrappter lan outbox read <id>
openrappter lan outbox drop <id>
```

Every task prints its ID when it is sent. If the waiting command is stopped,
`read` shows the answer once it is in, until the task expires. That includes a
task delivered directly: it is noted in the outbox before it is sent, and Studio
hands back its saved answer at a later check-in without running the task again.
If that answer is too large for a check-in (65,000 characters), this machine calls
Studio back for all of it, and tries again at each check-in while Studio can't be
reached. Keep both gateways running for this. A direct task's note lasts 15
minutes longer than its TTL. Stopping the command doesn't cancel the task.

Only tasks not yet pulled can be dropped. The list shows IDs, destinations and
deadlines, not task text. Studio still asks its owner through the same Allow
card. An unanswered card expires; only a refusal is reported as declined.

At startup and every 30 seconds, each gateway calls `peer.pull` on each paired
machine and posts answers with `peer.result`. Both use the existing HTTPS
`POST /`, pinned certificates and per-direction bearer tokens. The authenticated
certificate selects the outbox. Under `~/.openrappter/lan/`, `outbox/<peer-id>/`
holds tasks, results and the last check-in; `received/<peer-id>/` holds claims
and cached answers. Files are private (`0600`). Queued records expire at the
deadline. Direct receipts cover the 15-minute request timeout plus the queue
TTL so a lost reply can be posted again without rerunning the task. If the
receiver crashes after claiming a task but before saving an answer, the task
expires rather than risking a second run.

## Disconnect

`openrappter unpair Studio` immediately removes Studio's access here. Run
unpair on the other machine too to clear its saved entry. `openrappter lan off`
stops listening, advertising and checking in within a few seconds. It keeps pairings and
doesn't remove Windows firewall rules.

## Ports and files

The gateway stays on `127.0.0.1:18790` and brainstems stay on loopback
(7071 and up). LAN adds a separate HTTPS listener on all IPv4 interfaces,
TCP 18791. Don't forward this port to the internet. Bonjour uses multicast
UDP 5353 for `_openrappter._tcp`; its TXT fields are name, ID and version.
Allow local network access on both Macs. Guest Wi-Fi may block peer traffic.

To change the name or port, edit `callsign` or `lan.port` in
`~/.openrappter/config.json`. Changes apply without a restart. For example:

```json
{ "callsign": "Studio", "lan": { "enabled": true, "port": 18791 } }
```

The first join trusts the selected endpoint. Later connections check its TLS
certificate against the saved ID and use separate random tokens in each
direction. `peer-id` identifies this installation. Keep `lan-tls.json` and
`peers.json` private (mode `0600`); don't copy them to another machine.
