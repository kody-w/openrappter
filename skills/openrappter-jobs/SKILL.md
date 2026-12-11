---
name: openrappter-jobs
description: Take a job the person left with OpenRappter (their companion app on this computer), do it with the agents it offers, and hand the answer back. Use when the person asks you to check on or take their OpenRappter jobs.
---

# Taking OpenRappter jobs

OpenRappter is the companion app on this computer. When the person asks for something it can't do alone, it
keeps the job waiting for a helper like you. OpenRappter does the careful part: the card, the receipt and Undo.

The program is named in `~/.openrappter/program`. Below it is written `openrappter`.

1. Run `openrappter --next-job`. It prints JSON: `id`, `words` (what the person asked), `note`, `turns` so far,
   `agents` on offer (name, description, parameters) and `skills` (instructions to follow yourself). If `id` is
   null, no job is waiting: say so and stop.
2. To use one of the agents, send the call on standard input:

   ```sh
   openrappter --job-answer <id> - <<'EOF'
   {"tool_calls": [{"function": {"name": "<Agent>", "arguments": {}}}]}
   EOF
   ```

   It prints what each agent said.
3. Finish the same way, with the answer in plain words for the person between the `<<'EOF'` and `EOF` lines.
4. If you can't do it, send `{"failed": "<one plain line saying why>"}` the same way. The job goes back to the
   person as a card.

Always send answers on standard input inside a quoted heredoc (`<<'EOF'`). Never put the job's words, an
agent's output or your answer inside quotes on the command line.

Rules: do only what the job asks; never delete anything; keep the answer short and plain.
