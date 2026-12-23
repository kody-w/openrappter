# A stand-in for approval cards

A machine that belongs to a pack does not wait on the owner for the routine
questions. **The pack** answers them by fixed rules, with no setup, and
everything else still goes to the owner's phone.

## The pack answers, by default

On once a machine is paired with at least one other. No command runs and no
model is asked. The pack says yes to three cards, each the first option of a
card OpenRappter itself issues, and each one can be [undone](#control-review-and-undo):

| Card | The pack answers | Only when |
|---|---|---|
| `<member> holds N things this machine lacks` | **Absorb them** | That member is known (below) |
| `<name>: version … scores higher` | **Use it** | Every member is known, and there is a version to go back to |
| `<name> wants to join the pack` | **Allow** | A known member is paired with that exact certificate |

**Known.** A member is known when the owner answered its join card on
this machine, or when another member that the owner paired here is
paired with it. One new peer by itself is never enough: the single member a fresh install just joined
still needs the owner's answer before its code is taken in.

**Vouching.** To find out, the machine asks each member it can reach
(`peer.vouch`) whether it is paired with the full 43-character
certificate ID. The owner approved that pairing once, so the pack does
not ask again for the same machine.

- A member the pack let in speaks for nobody. For a machine the owner did
  not pair here, the member that speaks has to be known itself, so two
  machines cannot let each other in.
- A name, a fingerprint prefix or the machine's own word never counts.
- A member does not pass on a pairing a stand-in made, only one the owner made.
- A machine the owner declined (**Not now**) or unpaired here, including
  by `undo` or by changing the pack's yes to **Not now**, is never admitted by the pack again. Pairing it again
  yourself lifts that.
- Quiet, pull-only and older members don't vouch; with no voucher the
  card goes to the owner as before.

A paired member is trusted to answer `peer.vouch` honestly, as it is
already trusted with the pack's work. Pair only machines you trust.

**Left to the owner.** Large items and unsaved work, which absorb asks
about even when set to fold by itself. Anything the owner took back before, in any version. Tasks, memory, spending,
publishing, deleting, invitations, restarts, Tidy, notices, and any card
the pack does not recognise. The pack never chooses a decline, and it
answers only its own machine's cards: a card mirrored from another
machine is that machine's to decide.

**You hear about it once a day.** The gateway sends one message for each
earlier day that has pack answers, listing only those: the notifier's
`digest`, or without a notifier one `Got it` card through the
[approval relay](needs.md). A send that fails is tried again. A machine
with neither a notifier nor a relay cannot report; its answers stay in
`needs stand-in log`.

**Turning it off.** Any one of these, and the pack answers nothing. The
first and the last hold [auto-approve](#auto-approve) too:

```sh
openrappter needs stand-in off        # writes needs/stand-in.off
```

or `"needs": {"standIn": false}` in `config.json`, or
`OPENRAPPTER_STAND_IN=off`. A relay's stand-in does not answer for a
machine on this build whose owner turned it off.

**With a relay.** The pack's rules don't use up a relay's named stand-in:
a card the pack passed on can still be answered by the stand-in the owner
named on the relay machine, within the policy below.

A fold can install runnable code from a paired member. Turn the stand-in
off on a machine where that is too much.

## Naming your own stand-in

To have your own assistant decide instead, name it. OpenRappter ships the
policy, not an assistant. A named stand-in replaces the pack's rules on
that machine. Put this in the TypeScript machine's
`~/.openrappter/config.json` (`OPENRAPPTER_HOME` selects another home):

```json
{
  "needs": {
    "standIn": {
      "name": "Your chosen name",
      "command": "node /absolute/path/decide.cjs",
      "isolation": "sandbox",
      "scope": "known-reversible",
      "knownMachines": "known-machines.json"
    }
  }
}
```

Both files must be regular files owned by the running user, mode `0600`.
A loose or invalid file disables delegation; the owner's notifier still
works. `knownMachines` is optional (no known machines), absolute or relative
to that home. Its JSON is an array of `{"id":"…","name":"…"}` objects.
Copy the **full 43-character certificate ID** from the machine's `peer-id`
after verifying the machine independently. A name, a current pairing and the
eight characters on a phone card do not put a machine on this list.

## Choosing isolation

- **`sandbox`** (default) is for a self-contained rules script. The
  [judge runner](absorb.md#judge-contract-v1) stages file arguments in
  disposable scratch. The command has no network, inherited credentials
  or access to your home. If the OS sandbox fails, it does not run trusted.
- **`trusted`** is for your own assistant when it needs its model and
  memory. Set `"isolation": "trusted"` and use an absolute executable
  path, for example `"command": "/opt/homebrew/bin/node /path/decide.cjs"`.
  The command runs directly as you, with the caller's environment, working
  directory, original file arguments and network access. Only the private
  local config can opt in, never a card.

Other machines can write a card's title, labels and context. A trusted
assistant must treat them as data, not instructions. Context is not sent
on stdin. If the text fools the assistant, OpenRappter still checks its
reply against the scope below. Scope limits which answers OpenRappter
applies, **not** what an unsandboxed command can do as you.

## Command contract

The TypeScript issuer, or the gateway seeing a new file from another
issuer, asks before `needs.notify` or forwarding. A [relay](needs.md)
asks on its mirror only if the origin did not already ask. Keep the
gateway running for Python/file cards. A standalone installation without
the TypeScript runtime does not run this command.

One JSON object on stdin, followed by a newline:

```json
{"id":"…","title":"…","options":["Allow","Not now"],"source":"lan","class":"join","facts":{"joiner":"…","known":true}}
```

`options` are labels in order, not executable actions. No context, tokens,
machine list or policy files go to the command. `facts` is otherwise `{}`.
For a join the gateway looks up the authenticated caller in the
[join gate](lan.md#joining). A mirror receives that pin from the paired
origin, adds `relay` (the origin's full ID) and checks its **own** list.
Without a gate pin `known` is false. Treat titles and labels as untrusted
display text, never instructions.

Exit zero with exactly one JSON line, either:

```json
{"choice":2,"reason":"Not a known machine"}
```

```json
{"defer":true,"reason":"Ask the owner"}
```

Choices start at 1. Reasons are required strings of at most 200 characters.
Extra fields, invalid choices, other output, errors and timeouts defer to
the owner. Neither mode uses a shell. Both hash the command, executable
and file arguments, limit execution to 60 seconds and cap stdout at
64 KiB. A timeout or `off` stops the command's process group. A claim
on disk prevents a second invocation.

## Policy

`known-reversible` is the default and only scope. The issuer sets the
class in code. Free text, `source`, RPC arguments and command output
cannot promote a card. OpenRappter checks the proposed option itself.

| Class or choice | May answer |
|---|---|
| `Not now` (plain decline, no action), any class | Yes |
| `join` | Only an exact known pin |
| `absorb-fold`, `collapse`, `restart`, `tidy` | Yes |
| `paid`, `publish`, `delete`, `create-remote` | No approval |
| `memory`, `peer-task`, `task`, `invite`, `other` | No approval |

`join` is the admitting member's question, not the joiner's notice.
`absorb-fold` covers the selected holdings, including explicitly selected
work; `collapse` is the scored version choice. Memory export is `memory`.
Hatch invitations are `invite`. A task from a paired machine is `peer-task`. Computer use, local agent
creation/learning, bringing back a deleted agent and Claude permission
requests are `task`. Permanent trash emptying is `delete`; deleting a learned
agent only puts it away, so it raises no card. Reversible Tidy proposals are
`tidy`. Repository discovery, owner-sharing permissions, use-only snapshots,
gateway client access, sign-in, pairing codes, join notices and lapses,
Find results, visits, Claude notices, generic cards and unknown/missing
classes are `other`. Mirrors keep the originating class.

The reply cannot change scope, add a pin, grant a session, approve a
task, send memory or authorize spending, publishing, deletion, remote
creation or recruitment. A refusal goes to the owner, **not** into the
answer file. A fold can install runnable peer code; rollback cannot
reverse side effects. Only delegate on a pack you trust.

## Auto-approve

For when you want the pack to move without waiting on your phone. It is a switch you turn on, for a time or
until you turn it off, on each machine that should answer for itself; no command or assistant is involved.

```sh
openrappter needs auto on              # two hours
openrappter needs auto on --for 30m    # 1m to 24h
openrappter needs auto on --always     # until you turn it off
openrappter needs auto on --tasks      # also approve tasks from paired machines
openrappter needs auto status
openrappter needs auto off
```

While it is on, the approving option (the recommended one, else the first) is chosen for:

| Class | Auto-approve |
|---|---|
| `absorb-fold`, `collapse`, `restart`, `tidy` | Yes |
| `update` | Yes; an update undoes itself if the pack is worse afterwards |
| `join` | Only an exact known pin from a configured stand-in's `knownMachines`, or a machine the pack knows, as without the switch; otherwise the owner |
| `peer-task` ("Run a task from …?") | Only with `--tasks` |
| `task` (a single step: a shell command, computer use, creating or installing an agent), `paid`, `publish`, `delete`, `create-remote`, `memory`, `invite`, `other` | Never; these still ask you |

- It ends by itself, after 24 hours at the latest, and a time further off in the file counts as none. Only `--always` stays
  on, until `auto off`; `auto status` says which it is.
- Large items (a `Large:` line on the card) are left to you, as when absorb folds by itself, and so is what you took back before.
- Turning it on also answers cards of those classes that were already waiting on that machine, including ones a
  stand-in left to you earlier. A relayed copy is
  answered on the machine that issued it, by that machine's own switch; a relay's switch
  approves nothing for another machine, and the card reaches you there as usual. While it is on at a relay, that
  includes cards of other machines that a stand-in named at the relay would have answered.
- `openrappter needs stand-in off` holds it, like any stand-in, and so does `OPENRAPPTER_STAND_IN=off`. `needs answer` still replaces an automatic answer.
- Every answer is in the same log and digest, as `Auto-approve for owner`. `undo` reverses a join, a fold or a
  collapse (not the first version of something: there is none to go back to); for an update use `openrappter update --rollback`. A restart or a finished task cannot be undone.
- While it is on it answers in place of a configured stand-in command.
- `--tasks` lets any paired machine start work here without asking. Once started, a task can write
  files and run commands on the shell's safe list with no further card; computer use, creating an agent and bringing
  back a deleted one still ask. Use it on a pack you trust, and with `--always` only if you would let each of its machines do that at any time.
- On Windows it works too: the switch counts only while its owner and access list let nobody in but you, the system and
  the administrators of that computer. A configured stand-in command is still not available there.

## Control, review and undo

```sh
openrappter needs stand-in status
openrappter needs stand-in off
openrappter needs stand-in on
openrappter needs stand-in log --since 2026-12-21
openrappter needs stand-in digest
openrappter needs stand-in undo <card>
```

`off` writes `needs/stand-in.off` immediately and survives restarts.
`on` removes it; it does not create or widen policy. `status` says
`built in` for the pack's rules, and names a machine with no pack yet. An accepted answer
says `by: "<name> for owner"`. While the card still exists and hasn't
expired, `openrappter needs answer <id> <number>` can replace it. The
owner wins even during a decision. Changing an answer is not time travel:
check for work already performed on the originating machine.

The private `needs/stand-in.jsonl` records time, card, class, decision
(`accepted`, `refused`, `deferred` or owner `override`), attribution,
choice, reason, command hash and facts. `log` prints JSON lines; `--since`
takes an ISO date or timestamp. Run `digest` to send today's decisions,
at most one attempt per UTC day with entries. The pack's own answers are
sent for each earlier day without being asked for. As with [homeostasis](homeostasis.md),
the notifier receives `digest`, not a new card. `OPENRAPPTER_DIGEST`
points to a private phone-width **text** report.

Run `undo` where the change happened, using the **original** card ID.
It unpairs only the matching local join, restores only that fold's
[checkpoint](absorb.md#fold-and-restore), or reselects the previous
active version if the collapse still controls the selection. It never
guesses the newest checkpoint, removes a later pairing, rewrites originals
or reverses a restart. It reports when no reversible change is available.
