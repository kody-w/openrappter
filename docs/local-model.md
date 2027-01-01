# A model of your own

OpenRappter can think with a model that runs on your computer, or on another computer of your pack. Use it as the backup
for when the cloud is out, or as the only model, with no GitHub account at all.

```sh
raptr local                       # what is set, what runs here, who in the pack shares one
raptr local setup                 # choose a model that fits this computer, download it with Ollama, use it
raptr local use                   # the model that runs on this computer already
raptr local use http://127.0.0.1:8090/v1   # a server you run already: Splash, Ollama, LM Studio, llama.cpp
raptr local use RAPPTER-2         # the model that a member of your pack shares
raptr local share                 # let your pack use the model of this computer
raptr local off
```

Add `--only` to `setup` or `use` and the cloud is never asked: no sign-in is needed. `raptr onboard` finds
a running one by itself. A change counts from the next question, without a restart. It is saved in `~/.openrappter/local-model.json`;
`OPENRAPPTER_LOCAL_URL`, `OPENRAPPTER_LOCAL_MODEL` and `OPENRAPPTER_LOCAL=only` go before it.

## When the backup answers

The cloud is asked first. The local model gets the same question, tools included, when the cloud's credits are used up, it
takes no more questions for a while, it has a fault, it cannot be reached, or nobody is signed in to it. The cloud is asked
again after ten minutes. The answer says which model wrote it. A question that the cloud calls faulty is not passed on. When
neither answers, the question is kept for later as before.

A small model does less well with long conversations and many tools. `setup` and `use` test it with one question that needs
a tool, and say so when it only talks.

## Sharing in the pack

One computer with a model is enough for the pack. On that one run `raptr local share`; on another
`raptr local use <its call sign>`. Both need this version, and to be [paired](lan.md).

- Nothing is shared until its owner says so, and `raptr local share --stop` ends it.
- The question goes to that computer over the pack's pinned, encrypted connection, and its model reads it. The tools run on
  the computer that asked. Nothing runs on the one that answers, so it asks for no approval.
- Only the shared model can be asked, by paired members only, and at most three questions at a time, two of one member.
- A computer that borrows a model does not lend it on.

## Qwen4 35B on a Mac

`raptr local agent` puts in one [agent file](../organs/on-device-ai/on_device_ai_agent.py), live on the next message. Say
"Get the on-device AI ready": it downloads the engine and the model (about 27 GB, each file checked against its SHA-256),
starts the engine at login, tests it and makes it the backup. "Run the drill" asks it with the internet cut off. It needs
Apple silicon (M3 or newer), macOS 26.4, 16 GB of memory and about 37 GB of free space; `ON_DEVICE_AI_HOME` can name a folder
on another drive. The model it fetches is an "uncensored" variant of Qwen4: it refuses less than others. `raptr local setup`
offers the ordinary models. The same file works in a Brainstem.
