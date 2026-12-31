# Approval cards (`needs/`)

An approval card is a question that waits for you: "Claude Code wants to run `rm -rf build`: Allow once / No / Always". Any program can open one by writing a file. You answer it from whatever is closest: a numbered iMessage reply, the menu bar, or the CLI. The first answer wins, and the program that asked reads it back.

The exception to first-answer wins is the [stand-in](stand-in.md): in a pack, routine cards are
answered by the pack's fixed rules unless the owner turns that off or names their own.
The issuer sets `class` (default `other`); the owner can supersede a delegated answer.

Plain files keep it simple. Python, TypeScript, Swift and shell scripts can all take part, and nothing has to be running for a card to wait.

## Folder

`$OPENRAPPTER_NEEDS_DIR`, or `~/.openrappter/needs/` if that is not set. The folder is created mode `0700` and its files mode `0600`.

## Card: `<id>.json`

```json
{
  "v": 1,
  "id": "cc-1a2b3c4d-1765760000000",
  "title": "Claude Code in openrappter wants to run Bash",
  "ctx": "rm -rf build",
  "opts": [
    {"label": "Allow once", "action": "allow", "rec": true},
    {"label": "No", "action": "deny"},
    {"label": "Always", "action": "allow-always"}
  ],
  "source": "claude-code",
  "class": "task",
  "created": 1765760000.0,
  "expires": 1765760055.0
}
```

- `id` matches `^[A-Za-z0-9._-]{1,80}$`.
- `opts` holds 1 to 9 options, so a reply can be a single digit. `action` is optional: a machine-readable value that is copied into the answer. `rec` marks the recommended option.
- `ctx`, `source` and `expires` are optional; `expires` is epoch seconds or null.

## Answer: `<id>.answer.json`

```json
{"v": 1, "id": "cc-…", "choice": 1, "label": "Allow once", "action": "allow", "by": "imessage", "answered": 1765760012.3}
```

- `choice` is 1-based.
- `by` names the channel that answered: `imessage`, `menubar`, `cli` or `gateway`.
  An [app of the owner's](apps.md) takes an unmarked answer by any other name for a stand-in's, so a notifier passes one of
  these, or `<name>-imessage`.

## Rules

- **Open:** the card exists, there is no answer file, and it has not expired.
- **Atomic writes:** write `<file>.tmp`, then rename it into place. The answer file is created exclusively (`O_EXCL`, or link-then-unlink), so two channels answering at once cannot both win. The second one gets "already answered".
- **Not an answer:** a whole file beside a card without the card's id or a numbered `choice` (an assistant's note, an
  older program's label) approves nothing and closes nothing. The card stays open; when it is answered, that file is
  kept as `<id>.note-….txt`. A file that is not whole counts as being written.
  One with a numbered choice closes the card for every reader, even when it lacks the time or `v` and so approves
  nothing for some of them: another program may already have acted on it.
- **A no to a join:** when the owner changes the pack's yes into a no, the machine is unpaired, whichever program wrote the
  answer: OpenRappter itself does it at once, and a running gateway within seconds when another one did, such as the Python
  library. Without a gateway it happens when the next one starts. Pairing that machine by hand later lasts.
- **Withdraw:** whoever opened a card may delete it, for example when its own timeout runs out. A withdrawn card is closed.
- **Expire:** the issuer can move `expires` to now and set `closedReason` (for example `superseded`). This closes the card without recording a choice for the owner.
- **Prune:** answered, withdrawn and expired cards older than 7 days may be deleted by any participant.
- **Archive:** a participant that files an answered card early moves `<id>.json` and `<id>.answer.json` together into `archive/`. Readers still count that answer, and a question raised again under the same id is already answered. It must have the form of an answer in place: `v`, the card's id and a numbered `choice` that fits the card. A label or a note alone is not an answer. Nothing prunes `archive/`; to be asked again, remove both files there.

## Participants

| Part | Where |
|---|---|
| Python library and CLI: `raptr needs list/show/answer/create/prune` | `python/openrappter/needs.py` |
| Claude Code hook (PermissionRequest, Notification, Stop) and its installer: `raptr needs install-claude-hook` | `python/openrappter/needs.py` |
| iMessage: new cards are sent to the owner as a numbered list, and a bare-number reply answers the most recently sent open card; `all` (or `approve all`, `all 2`) gives one choice to every open card that was texted, except cards that delete something | `python/openrappter/imessage/service.py` |
| Dashboard: the page "Waiting for you", and a notice on every other page. A question that is over stays in its place until the page is left, so no button moves under the pointer, and a click within half a second of the page changing its shape does not count; before it answers, the page reads the card again and answers only the one that was read | `typescript/ui/src/components/waiting.ts` |
| TypeScript library and the gateway RPCs `needs.list`, `needs.answer`, `needs.create`, plus a `needs.changed` event | `typescript/src/needs/` |

## Telling the person (notify hook)

Set `needs.notify` in `~/.openrappter/config.json` (or `OPENRAPPTER_NEEDS_NOTIFY`) to a command. Each new card still needing the owner runs it
once, detached, with the card id as its argument and `OPENRAPPTER_NEEDS_DIR` set, for example to text the card to
your phone as a numbered question. A broken notifier never affects the card. The person's answer comes back through
`raptr needs answer <id> <number> --by <who>`; the notifier only carries the question and the person's own reply.
A notifier listens for as long as the question looks open to the person: until the card's `expires`, and without one for as
long as the phone takes a reply. One that stops earlier loses an answer nobody then knows of. It stops when
`<id>.answer.json` holds a numbered choice, when the card is gone, or when its `expires` has passed. Read the card again
each time: `expires` can be moved forward to now.
On Windows a `.mjs`, `.cjs` or `.js` notifier is run by Node and a `.ps1` by PowerShell, within that machine's own script
policy: where unsigned scripts are blocked, use a Node script. A `.cmd` or `.bat` file cannot be a notifier.
Notifier stdout and nonnumeric replies passed to `needs answer` are kept as private
`<id>.reply.txt` text, not treated as approval. Only a numbered answer selects an option.

`raptr needs list` shows open cards; `raptr needs show <id>` prints one as JSON.

## Relay to a phone through a paired machine

If the PC cannot text you but the Mac can, [pair them](lan.md), leave both TypeScript gateways running with LAN
enabled, and set up `needs.notify` on the Mac. On the PC:

```sh
raptr needs relay Studio  # the Mac's paired name
raptr needs relay         # setting and reachability: online, pull-only or offline
raptr needs relay off
```

The setting is `needs.relay` in `config.json`. The CLI also saves `needs.relayId` to pin the selection across
renames. Choose the peer again with the CLI to change it. A local notifier (including `OPENRAPPTER_NEEDS_NOTIFY`)
takes priority, even if the command fails. There is no forwarding chain.

New cards stay open locally. The Mac gets a separate card titled `PC: <title>` with source `relay:PC`, the same
context, options and absolute deadline. Its normal notifier carries your question and reply. A reply from
`imessage` appears on the PC as `imessage via Studio`. The first answer received on the PC wins. Withdrawal
closes the other copy on the next exchange; expiry does not wait for the network. Turning relay off stops
accepting answers without withdrawing the original.

**Choose a peer you trust.** It sees the full question and can submit a choice or withdraw a card sent to it.
The PC authenticates the Mac, not the person using its phone channel. The Mac cannot pick an arbitrary local
card ID, change the original options or answer a closed card.

