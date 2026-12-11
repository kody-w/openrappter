# FAQ

**What is a pack?**
A ready set of helpers (Brainstems) that work together. Each one is its own room with its own instructions, abilities
and memory. One does the work, another checks it, and you see the result after the check.

**Is it free?**
OpenRappter has no account, bill or AI key of its own. Answers from a model count against your own GitHub Copilot
plan, like any other Copilot chat. The starter packs' first runs use no model at all.

**Do I need GitHub Copilot?**
For the built-in Brainstem, yes. Without it, another AI you already use (Claude Code, Copilot CLI, Codex and others)
can take waiting jobs: `openrappter --next-job`, then `openrappter --job-answer <id> -`.

**Is it better than a single coding agent?**
We have not published a same-task comparison yet, so we don't claim that. What we can say: in our test, the pack
caught every false status report we planted — 3 of 3 — and accepted none (a small sample). In a 300-task
simulation — not real users — a pack working in parallel finished tasks in about a quarter of the time of a single
simulated worker.

**Will it stop asking me things?**
Not by design. When checkers disagree, it stops and asks you instead of guessing. In our test, independent checkers
agreed 88% of the time, and every disagreement went to a human.

**Where is my data?**
On your computer, in `~/.openrappter`. See [privacy and data](privacy.md).

**Does the Content Pack post anything?**
No. It exports files only; you decide what to post.

**Is the Company Pack about making money?**
No. "AI company" means a team of AI workers. It makes a prototype, a launch plan and a claims sheet; it promises
nothing about users, revenue or valuation.

**I used OpenRappter before. Do I need to do anything?**
No. The program name, commands, app folder and saved files are unchanged. See [the Pack name](pack.md).

**This is a release candidate. What does that mean?**
It may still change before the final release. Please report problems ([troubleshooting](troubleshooting.md)).
