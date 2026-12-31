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
