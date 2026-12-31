# OpenRappter as a tool

Any AI, script or person can use what OpenRappter can do without a model taking part. It works the same when the cloud is out, when the credits are used up, and on a computer that never had a model. Another AI can keep a whole [pack](pack.md) going this way until its own model is back.

```sh
raptr status --json                              # is it running, signed in, is there a local model
raptr tools list --json                          # what there is, and what goes into each
raptr tools show Git                             # one of them
raptr tools run Git '{"action":"status"}'        # run it
raptr tools run Memory recall query="red boat"   # the same without JSON
echo '{"action":"list"}' | raptr tools run Memory -
raptr tools run Health --on RAPPTER-2            # on another computer of the pack
```

In the status, `running` is `null` when nobody can know: something has the port and is silent, or this home has no note of the gateway that answers.

## In your other AIs

At the first setup OpenRappter asks once whether it may be at hand in the AIs it finds here, and in those you add later: Claude Code, Claude Desktop, GitHub Copilot, Codex, Gemini and Cursor. By hand it is `raptr connect`, and `raptr disconnect` takes it back.

- **Skills:** what you have in the skills folder of Claude Code, Codex, Copilot or Gemini can be read by the others too, through the agent `Skills`. It takes the one yes that also opens their old talks (`WhatTheyKnow`). Nothing is copied. A skill that may hold a password is left out, and none is told in a chat such as Telegram, in a job or on another computer.
- **As a plugin of Claude Code:** `/plugin marketplace add kody-w/openrappter`, then `/plugin install openrappter@openrappter`. It starts the OpenRappter that is installed here. Where there is none, Claude gets one tool, `install`: after your yes it runs [the installer](../install.sh) for you alone, in your own folders, and puts its command on your PATH. Where npm may not write to its usual folder, it gives npm one of your own in `~/.npmrc`. It begins nothing when Node.js 20, npm or Git is missing, but names it. It touches no OpenRappter that is here already: one that is too old you renew yourself, with `raptr update`. It goes on when you close the window. On Windows it then also starts with the computer; `raptr gateway autostart off` ends that. It leaves out the sign-in, for which you type `raptr`, and the Brainstem, which comes with the installer's own command from the README. Taking the plugin out leaves OpenRappter where it is. With the plugin on, `raptr connect` puts no entry into Claude Code, and takes out one it had put there. The plugin needs `node` on PATH.
- **What is written:** one entry named `openrappter` in the settings of each. The rest of the file stays letter for letter. Settings in a form it does not know are left alone, and it says so.
- **Taking it back:** the file is as it was before. When it changed since, only that entry goes, with what somebody added to it.
- **What they get:** five tools over MCP, not all of them in every conversation. `find` looks up what any of your AIs was told, `recall` and `remember` are what all of them should know, and `tools` and `use` reach the agents you have.
- **What they may do:** `find` needs the yes for looking into old talks. `use` needs one for each AI before it reaches this computer, also when you set OpenRappter to never ask you. The card waits an hour. Allow is for the same thing, also when the AI asks for it again before it ends. Always is for good, also when the AI has ended by then. An AI without a name gets no Always. An AI cannot answer the card through these tools. Who is asking is the name the AI gives itself, so the card is no wall against a program that lies.

## What comes back

One line of JSON on stdout and nothing else there. Notes for people go to stderr.

```json
{"ok":true,"tool":"Git","result":{"status":"success","clean":true}}
{"ok":false,"tool":"Git","why":"bad_call","error":"\"action\" is one of: status, diff, log, branch, commit, pr.","use":{"type":"object"}}
```

| Exit code | `why` | What it means |
|---|---|---|
| 0 | | Done. `result` is what the tool answered |
| 1 | `failed` | It was tried and did not work |
| 2 | `unknown_tool`, `bad_call` | Nothing was run. `use` says what is right |
| 75 | `not_allowed` | It needs the owner's yes, and there was none. What the card asked for was not done. Where a tool asked more than once, `parts` says what became of each |

## Its rules

- What goes in is checked before anything runs. A mistyped name or value runs nothing. Loose words are refused too: nothing is guessed.
- Tools that ask the owner first still do. The question goes out as a [card](needs.md), also to the phone, and the command waits for the answer: five minutes, or what `--wait <seconds>` says. An AI cannot answer it with the call.
- With `--on`, the owner of the other computer is asked there, and reads the call on the card. An owner who lets pack tasks start by themselves (`needs auto on --tasks`, see [Stand-in](stand-in.md)) isn't asked about the call; tools that ask by themselves still do, and so does anything that others will see, such as a message or a pull request. The answer and the exit code are the same as here. A computer with an older version is sent nothing: update it first.
- A few tools do use a model for what they do, such as writing a new agent. They say so when none answers.
