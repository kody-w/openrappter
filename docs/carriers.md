# Pack carriers

Keep LAN enabled and both gateways running. Prefer a [negotiated channel](#bring-your-own-rendezvous)
when available. Otherwise a carrier can move small, sealed messages between
**already paired** machines on different networks. It cannot admit a member,
grant consent, transfer files or turn a relay into a trusted identity.

```sh
openrappter lan carriers add imessage \
  --send 'python3 -m openrappter.imessage carrier-send' \
  --read 'python3 -m openrappter.imessage carrier-read' \
  --to 'iMessage;-;<enrolled-owner-chat>'
openrappter lan carriers list
openrappter lan carriers status
openrappter lan carriers test Studio
openrappter lan route Studio
openrappter pack
openrappter lan carriers remove imessage
```

`test` explicitly tries the wide road, even on Wi-Fi. It times an authenticated
ping and matching pong, not just acceptance by the bridge. Allow two minutes.
`status` shows rejected lines, lending, remaining sends and the last outcome.

## Choosing a thread

The owner supplies the address. Nothing guesses a phone number or falls back
to the main chat. A self-synced thread reaches every device signed into the
account. A dedicated thread keeps the main conversation clear; use a bridge
that explicitly permits that thread. People can ignore `🦖pack1` lines.
The thread exposes the fact, timing, size and frequency of communication;
the routing header (including stable pins) is readable. The contents are
encrypted. Keep bridge logs, configuration and local state private.

The example above is optional. Use the Python executable from the
[built-in iMessage installation](IMESSAGE.md), with its **updated service
running**, and an exact stable `iMessage;…` GUID in `owner_chat_ids`.
Use `--config /path/to/config.json` before the subcommand if needed. Only
enrolled owner conversations work with this adapter, not arbitrary groups.
The commands use the sidecar's private SQLite state. Its existing supervised
writer sends iMessage only, records outbound GUIDs and suppresses echoes.
It keeps pack lines out of the conversational brain. Do not run multiple
active writers on one account. On machines with another bridge, use its
commands instead. See the [public iMessage profile](https://github.com/kody-w/rapp-messaging/blob/main/IMESSAGE.md).

## Command contract

`lan.carriers` is an ordered array in `config.json`. Each entry is
`{"name":"imessage","send":"my-bridge send","read":"my-bridge read","to":"my-thread"}`.
These are trusted local shell commands, not commands supplied by peers.
Both receive `OPENRAPPTER_HOME` and `OPENRAPPTER_CARRIER_TO` in the environment.
The gateway never substitutes message data into shell syntax.

* **send** gets one UTF-8 line plus LF on stdin. Exit 0 means submitted, not
  delivered; 2 means definitely not sent (retry allowed); 3 means ambiguous.
  Other failures, timeouts and lost results are ambiguous too. Never retry
  an ambiguous submission automatically. The gateway reserves before sending.
* **read** gets `OPENRAPPTER_CARRIER_CURSOR`, initially `0`. Print the next
  nonempty lines in order on stdout, then exit 0. The cursor counts consumed
  lines for this name and address, including rejected ones. Keep a stable
  stream, suppress local outbound GUIDs and keep diagnostics off stdout.
  Failure leaves the cursor unchanged. Return bounded batches (up to 256 lines, under 1 MiB);
  each command has 20 seconds. No long-running listener is required.

## Delivery and limits

Each 30-second check-in prefers pinned HTTPS, then pull (a check-in within
90 seconds), then a local carrier, then a paired lender. Prefer a matching
advertised carrier name, otherwise the first configured one. A failed pin
or rejected token isn't a reason to send work another way. `pack` shows
`wide road (imessage)` for a fallback route, not proof of delivery.

The gateway uses the same task tickets, receipt cache, **Allow** card,
approval relay tickets, visits, find questions, answers and acknowledgements
as pull. Files, inventories, credentials and join requests are not payloads.
Each peer has 6 attempts per rolling minute and 200 per rolling 24 hours,
including tests. A line over 4096 UTF-8 bytes excluding LF is refused,
never split. Larger work must wait for a normal connection. Keep clocks
reasonably synchronized. Delayed or reordered messages can expire or be
discarded; restoring a direct connection is preferable to resending.

## Lending

[Approval relay](needs.md) was the first case of lending: a machine with a
notifier shows the owner another machine's question. That relay sees the
question. Carrier lending is separate and blind. On the lending machine:

```sh
openrappter lan carriers lend PC on
openrappter lan carriers lend PC off
```

Lending defaults off, is bound to the pairing and is advertised at check-in.
The PC must itself be paired with the destination. It seals the message
before handing it to the lender by authenticated `peer.carry` or pull. The
lender enforces its own budget per borrower and can refuse. Incoming lines
addressed to the PC wait in its outbox for direct delivery or pull. Only the
PC can authenticate and open them. `lan route` explains the choice or names
a refusal or exhausted lender.

`pack` lists machine-derived holdings abilities: `notify`, `carrier:<name>`,
`runtime:node`, `runtime:python` for a local Brainstem, `os:<platform>` and
`net:<12 hex>` from SHA-256 of each masked subnet and mask. The short hashes
let members compare networks without sending addresses; they are not secrets
and small address spaces can be guessed. Commands and addresses aren't abilities.

## Envelope

`🦖pack1 ` followed by unpadded base64url of the following bytes:

1. UTF-8 JSON `[senderId,recipientId,counter,expires]` and LF. Expiry is Unix
   milliseconds, at most 24 hours ahead. The complete header including LF is
   authenticated additional data.
2. Random 12-byte nonce, AES-256-GCM ciphertext of one JSON payload, 16-byte tag.

HKDF-SHA256 derives 32 bytes from the decoded directional pairing secret
(`token_we_use` here, `token_for_them_to_use` there), salt `openrappter-pack/1`,
info `senderId:recipientId` using the actual pins. No token travels on the
thread. `*` means fan out separately sealed copies, not a shared pack key.
The destination checks framing, pairing, recipient, expiry and strictly
increasing counter per pairing, authenticates before parsing plaintext, and
persists the counter before dispatch. Own sends, unknown pins, replays and
malformed or unauthenticated lines are silently counted and ignored.

## Bring your own rendezvous

```sh
openrappter lan channels --json
openrappter lan accept-channel --file negotiated.json
my-client offer | openrappter lan accept-channel
openrappter lan watch-channels --cmd 'my-client watch'
```

`channels` prints a JSON array, one offer per non-loopback local IPv4
address on the configured pack port. The outside service chooses which
addresses to disclose and tests reachability. Example shape (pins abbreviated):

```json
{
  "id": "<43-character pinned ID>",
  "kind": "lan",
  "locator": "lan://192.168.1.20:18791",
  "fingerprint": "<64 lowercase hex characters>",
  "priority": 100,
  "capabilities": ["openrappter-pack/1"]
}
```

`id` is the unpadded base64url SHA-256 of the DER gateway certificate, the
same digest as `fingerprint` in hex. Both stay stable across restarts with
the same `lan-tls.json`. A locator is `kind://host:port`, without credentials,
path, query or fragment. `lan`, `https` and `relay` endpoints must all expose
the normal pack TLS connection with the member's own certificate.

`accept-channel` takes **one object**, not the array. It checks the pin
before sending any HTTP request, then performs the [normal join](lan.md#joining).
Compare both fingerprints on the owner's cards. Exit 0 means joined or an
existing pairing verified, 3 declined/expired, 4 fingerprint mismatch, 5
unavailable. Invalid input is an error. `watch-channels` reads one such
object per line and journals each distinct offer before attempting it, then
the outcome, under `lan/channels/`. Restarting doesn't repeat a join prompt.

For **already paired members only**, a carrier `read` command can instead
print `{"channel":<offer>}` or
`{"channel":{"kind":"lan","address":"192.168.1.20:18791","id":"<pinned ID>"}}`.
Only a successful pinned, authenticated hello changes the saved endpoint.
The next normal call uses that endpoint and leaves the thread. This is not
a way to join through a carrier.
