# Two OpenRappters on one Wi-Fi

LAN is off by default. It works with the TypeScript gateway and CLI, not the
Python runtime. Use a private network you trust. Nearby machines can see an
advertisement, and a name alone doesn't prove who owns a machine.

## Pair once

1. On both machines, run `openrappter lan on`. A running gateway picks it up
   within a few seconds. If it isn't running, start it with
   `openrappter --daemon`. `openrappter lan status` shows the saved setting,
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

Pairing doesn't give a peer the dashboard, gateway RPCs, brainstems or a way
to answer cards. The only LAN calls are pairing, a paired capability check,
and a paired task. Requests are rate-limited by source address.

## Disconnect

`openrappter unpair Studio` immediately removes Studio's access here. Run
unpair on the other machine too to clear its saved entry. `openrappter lan off`
stops listening and advertising within a few seconds. It keeps pairings and
doesn't remove Windows firewall rules.

## Ports and files

The gateway stays on `127.0.0.1:18790` and brainstems stay on loopback
(7071 and up). LAN adds a separate HTTPS listener on all IPv4 interfaces,
TCP 18791. Don't forward this port to the internet. Bonjour uses multicast
UDP 5353 for `_openrappter._tcp`; its TXT fields are name, ID and version.
Allow local network access on both Macs. Guest Wi-Fi may block peer traffic.

To change the name or port, edit `lan.name` or `lan.port` in
`~/.openrappter/config.json`. Changes apply without a restart. For example:

```json
{ "lan": { "enabled": true, "name": "Studio", "port": 18791 } }
```

The first join trusts the selected endpoint. Later connections check its TLS
certificate against the saved ID and use separate random tokens in each
direction. `peer-id` identifies this installation. Keep `lan-tls.json` and
`peers.json` private (mode `0600`); don't copy them to another machine.
