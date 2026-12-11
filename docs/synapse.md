# Synapse: many Brainstems, one computer

Synapse is one host for many Brainstem homes. Nothing runs until someone calls. Each chat takes one warm kernel
process that loads one home, answers, and exits.

## The GUID is the address

A chat names its home with a `user_guid`. That one id picks everything the call can touch:

| What | Where | Shared? |
|---|---|---|
| Global agents (the everyday set: memory, recall...) | `<root>/agents/*_agent.py` | yes, every call |
| The GUID's own agents | `<root>/homes/<guid>/agents/*_agent.py` | no, only calls with this GUID |
| The GUID's memory | `<root>/homes/<guid>/memory/` | no, only this GUID |
| The GUID's soul | `<root>/homes/<guid>/soul.md` | no |

Each call hotloads **the global agents plus the GUID folder's agents**, fresh, for that call only. When both have
a file with the same name, the GUID's file wins. Memory written in the call lands only in the GUID's folder; the
unload check after every call reports any file that leaked anywhere else.

```sh
synapse allow --root R --caller user:501 --home <guid>
synapse post  --root R /chat '{"user_guid":"<guid>","user_input":"..."}'
```

Only a well-formed GUID (8-4-4-4-12 hex) picks a home. The cloud kernel's shared stand-in (`c0p110t0-...`) never
does, so a call without a real GUID gets no private home. A chat may still name a home directly with `"home"`.

## The Pack view

`synapse pack --root R [--port P]` serves one page on 127.0.0.1 (never port 7071) and prints its address; nothing
opens by itself. It shows every Brainstem here as a tile that lights while it is working, a live feed of
`synapse/synapse.log` in plain words, and each Brainstem's book when you click its tile. **Listen** reads new feed
lines aloud in the browser, one voice per Brainstem, at most one line every few seconds; **Important only** keeps it
to wake/sleep, refusals, rollbacks and errors. It only reads files; the shaping is in `src/pack.rs`, the page in
`ui/pack.html`.

A pack engine (docs/PACK-ENGINE.md) can add a "verified" badge to tiles and its events to the feed. The open engine
adds neither, so the page looks the same until a local engine is plugged in.

## Why

Every AI on the computer (Copilot, Claude Code, a job, the person) is just a GUID. One host serves them all;
none can load another's agents or read another's memory. New skills are new files in a GUID folder: live on the
next call, with no restart and no new server.

## Checked

- `guid_home` test: a GUID picks its home; the shared stand-in, a path, or no GUID pick nothing.
- Live, 2026-12-11, Mac: one chat addressed only by `user_guid` loaded the two global memory agents plus that
  GUID's `pick_up_agent.py`, called ManageMemory and PickUp, wrote memory only under `homes/<guid>/memory/`, and the
  unload check found no leaks. 3.3 seconds.
