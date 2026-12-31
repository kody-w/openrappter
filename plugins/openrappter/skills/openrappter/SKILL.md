---
name: openrappter
description: Use when the person speaks of something they told another AI or said in an earlier chat, asks to remember something for all their AIs, or wants one of their own agents to do something. Also use to set up OpenRappter, and when its tools are missing or do not start.
---

# OpenRappter

OpenRappter runs on this person's computer and stands beside all their AIs. Its tools:

- `find`: what the person and any of their AIs said to each other in earlier chats
- `recall` and `remember`: the one memory that all their AIs share
- `tools` and `use`: the agents this person has

Look things up with `recall` and `find` before you ask the person to say something again. Use `remember` only for what they want all their AIs to know, and never for passwords or keys.

Some calls wait for the person's yes on a card in OpenRappter. When a result says that a card waits, tell the person so and go on with something else. Never answer the card for them, and never work around it.

## When its tools are missing

1. Run `openrappter --version`. When there is one, run `openrappter update`.
2. When there is none, ask the person whether you may install it. After a yes, run `npm install -g openrappter`. It needs Node.js 20 or newer.
3. Then tell the person to type `/mcp`, choose openrappter and reconnect.

When it still does not start, `openrappter doctor` says what is wrong.
