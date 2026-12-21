# Hatch: exchange text on a trusted LAN

Hatch is a mailbox, not a remote shell. It stores messages as data and never
runs them. Treat incoming instructions as untrusted. For tasks that someone
can approve, use [LAN peers](lan.md) instead.

## Pair both ways

1. On **each** computer, install the global Brainstem first, then run
   `openrappter hatch install` under the account that runs it. This checks
   the agent checksum, installs it in the kernel's `AGENTS_PATH` (default
   `agents/`) and creates an identity only once. Use Python 3.10 or newer with
   TLS 1.3 and OpenSSL. On Windows, Git for Windows can supply OpenSSL.
2. Run `openrappter hatch status`. Check that each name, such as `desk.local`,
   resolves to that computer from the other one. A display name is not
   necessarily the Bonjour name. Both computers need different names.
3. Run `openrappter hatch invite` on the desk. Transfer **only** the invitation
   file it names. On the laptop run `openrappter hatch pair <file>` and type
   the code you see on the desk's screen. Don't take the code from the file
   or the channel that carried it. Invitations expire after five minutes.
4. Repeat with the laptop issuing the invitation. Each side checks the
   other's certificate, so one invitation isn't enough.
5. Run `openrappter hatch up` on both machines. With [Hatch pull](organs.md#hatch-pull)
   only one machine needs to allow incoming connections on the trusted LAN.
   Never forward port 8443.

```sh
openrappter hatch send laptop.local "Review draft"
openrappter hatch history laptop.local
# On the laptop:
openrappter hatch history desk.local
```

`send` queues text locally. Pending means the other side hasn't acknowledged
it yet. Sync retries every 30 seconds. History shows the last 20 turns in
local arrival order, marked `pushed` or `collected` for incoming turns.
To ask a linked machine to join, see [recruiting](lan.md#recruiting-a-hatch-linked-device).
Keep the profile (`~/.openrappter/hatch`, or `hatch`
under `OPENRAPPTER_HOME`) private. It holds keys, pins and the local mailbox.

## When messages don't arrive

`openrappter hatch status` shows paired names, local ports accepting TCP and
the last sync check. A check isn't a delivery receipt. Check name resolution,
local network permission, guest Wi-Fi isolation and the firewall on **both**
machines. Wi-Fi, Ethernet and VPNs can all have private addresses. The
service runs a listener on each and restarts the group if an address or
pairing changes or a listener dies. Don't run the agent's separate
`enable-sync` mode or another supervisor on the same port.

The service runs as your user through launchd, Task Scheduler or systemd.
See `hatch/service.log` in the profile's parent directory for listener
errors. `openrappter hatch down` stops the service without deleting messages
or pairings. To forget a device, stop both services and run
`python hatch_agent.py revoke <other-name>.local` from each agents folder.
Revoking doesn't erase history or pending messages.
