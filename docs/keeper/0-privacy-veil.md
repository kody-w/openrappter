# Layer 0: Privacy veil

**Your personal details never leave this computer.**

You can hand ordinary jobs to a cloud AI (GitHub Copilot CLI, or any other command-line AI) without it ever seeing
who you are or who you know.

## What happens when you ask

1. **Cover.** On this computer, the veil finds personal details in your words: names (including the people in your
   Record's contacts, `~/.openrappter/record/contacts.json`), emails, phone numbers, street addresses, card numbers,
   ID numbers, and keys or passwords. If a local model is running (Ollama), it takes a second look for names and places
   the patterns missed. If it is not running, the veil still works and says the second look was skipped.
2. **Swap.** Each detail becomes a stand-in such as `⟦PERSON_1⟧` or `⟦EMAIL_1⟧`. The same person keeps the same
   stand-in for the whole conversation, even after a restart. The list of who is who stays in
   `~/.openrappter/keeper/veil/<conversation>.json`, readable only by you (mode 600). It never leaves.
3. **Check.** Before anything is sent, the veil looks again for every original detail, and for near copies (a typo,
   the same digits written another way). If it finds one, it refuses to send.
4. **Send.** Only the covered text goes to the cloud AI. Your basic job goes; your private details stay.
5. **Fill back in.** The answer comes back with stand-ins. The veil puts the real details back, here, on your computer.
   It copes when the cloud AI changes the brackets (`[PERSON_1]`).

## Use it

```
PYTHONPATH=src python3 -m keeper veil <conversation> "<your request>" [--names "Ana Ruiz,Bo Chen"] [--model] [--strict] [--cloud "copilot -p"]
```

`--model` adds the local model's second look (Ollama at `OLLAMA_HOST`). `--strict` also covers the hints below.
`--cloud` is the plug: any command that takes the request as its last word (`KEEPER_VEIL_CLOUD` sets the default).

## Hints that still point at a person

A rare job title ("the harbormaster") or a date next to a town ("born 3/14/1961 in Port Vell") can identify someone
without a name. The veil flags these every time; `--strict` covers them too.

## Proof (made-up people only)

- 10 requests through the veil, outgoing text captured exactly: **0 of 22** original details left the computer.
- Answers filled back in correctly: **10 of 10**.
- One real GitHub Copilot CLI round trip (model gpt-6.1-sol) on a made-up request: outgoing text had 0 originals; the
  answer came back with the real name, email, phone and street filled in.
- Local model pass (llama3.2, throwaway server on a spare port, stopped after): caught a name and a pub name the
  patterns did not know. It also covered "Tuesday" as a place: over-covering is safe, it comes back on the way in.
- `python3 -m unittest tests.test_veil`: the leak check stops a broken cover before sending.

## Learned from others

- **Microsoft Presidio:** many small recognizers, each with a confidence score, one threshold (0.5). A weak guess
  (any six-digit number) stays below it.
- **Latanya Sweeney / k-anonymity:** most people are unique by ZIP code plus birth date plus sex. So dates near towns
  and rare titles are flagged, not ignored.
- **Pseudonymisation (GDPR):** stand-ins must be consistent across a conversation, or the cloud AI cannot tell that
  two mentions are the same person.
- Our own earlier try: `kody-w/attomic-ai` (`packages/privacy-router`). This is a new build here.
