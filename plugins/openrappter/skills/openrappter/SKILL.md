---
name: openrappter
description: Use when the person speaks of something they told another AI or said in an earlier chat, asks to remember something for all their AIs, or wants one of their own agents to do something. Also use to set up or install OpenRappter, and when its tools are missing.
---

# OpenRappter

OpenRappter runs on this person's computer and stands beside all their AIs. Its tools:

- `find`: what the person and any of their AIs said to each other in earlier chats
- `recall` and `remember`: the one memory that all their AIs share
- `tools` and `use`: the agents this person has

Look things up with `recall` and `find` before you ask the person to say something again. Use `remember` only for what they want all their AIs to know, and never for passwords or keys.

Some calls wait for the person's yes on a card in OpenRappter. When a result says that a card waits, tell the person so and go on with something else. Never answer the card for them, and never work around it.

## When there is only the tool `install`

OpenRappter is not on this computer yet, or too old.

1. Tell the person in a sentence what it is, that it takes a few minutes, and that it goes into their own folders without an administrator. Ask whether you may install it.
2. After a yes, call `install`. The other tools are there right after it. When it does not install, it says why: something is missing on this computer, or an OpenRappter is here already that stays as it is. Tell the person that, and never install, update or remove anything another way.

When there are no tools at all, the plugin did not start. It needs `node` on PATH. The person can look at it with `/mcp`.
