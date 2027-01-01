# Many AIs, one computer

How several AIs (Copilot CLI, Claude Code, Brainstems, OpenRappter) work on one computer without tripping on each
other. The paper: *Many Minds, One Record*, RAPP paper part 6.

## The rules

1. **Each AI has its own room.** A room is a Brainstem with its own agents, memory and port. Never use the person's
   Brainstem, memory or chats as scratch. If no room is free, start your own; never wait on another layer.
2. **Everything goes in one book.** Every turn, from every AI, is a Brainstem chat file in `~/.openrappter/chats/`
   (`kept/` for other AIs' chats). Read the book before you ask the person anything.
3. **Call before you think.** A step that needs no judgment is a static call:
   `openrappter --call '{"agent":"Name","action":"x","parameters":{},"user_guid":"…"}'`.
   `openrappter --call-list` says what can be called. The model wakes only where an agent needs a choice.
4. **Say what ran.** Saved answers carry `agent_logs`; calls carry the agent file's sha256 and outcome. Never claim
   work the book does not show.
5. **Let the person see who is working.** Each AI reports steps through its own hooks:
   `openrappter --hook <claude|copilot|codex> [--event <name>]`. `openrappter --doing` reads them. A hook never
   stops the AI it reports on.
6. **Hold, then change.** Before changing something shared, hold it; if another AI holds it, work in your own copy.
7. **One-time jobs are never services.** A repair that should run once must not be left set to restart itself.

## The GUID is the address

Each AI is a GUID. A call carries `user_guid`, and the host (Synapse) loads **the global agents (`agents/`) plus
the agents in that GUID's folder**, for that call only, with **that GUID's memory**. Nothing from another GUID
loads. A new skill for one AI is a new file in its GUID folder, live on the next call. Details: `docs/synapse.md`
on the Synapse branch.

## The layers

Grail (the Brainstem kernel, never edited) → rooms (Brainstems with agents and memory) → Synapse (many rooms on one
computer, started on demand) → OpenRappter (the creature). Each layer uses the one below only through chat, so an
agent proven in a room is something OpenRappter can do next.
