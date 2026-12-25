# Your first five minutes with OpenRappter

A pack is a few Brainstems that split the work. One of them checks the others before anything reaches you. The
welcome shows you that on your own work in under five minutes.

## What you see

1. **The welcome.** Say `welcome` or run `openrappter --welcome`. On a Mac, a new install first shows
   [the opening](opening.md), which gets it ready to hear, see and type. Elsewhere the welcome shows by itself once.
2. **Two taps.** First, *What do you want help with first?* (code, research, my day, sound like me). Then, *What are
   you coming from?* (a chat bot, a personal agent, Claude Code, Copilot CLI, nothing yet). If you'd rather not
   tap, press **Just ask me**. The raptor asks both questions in one chat line and reads your answer.
3. **Optional: give it something.** Drop a file or paste something you're working on. It helps pick the pack, and
   it becomes the pack's first real task.
4. **Your pack.** You get one pack, with a one-line reason tied to your answers, plus one more that would also suit
   you ("Also good: …").
5. **Watch it first.** A 20-second run of that pack on a sample task. Each Brainstem's tile lights up as it works
   and a feed shows what it is doing. Turn on **Voices** to hear it. Nothing is hatched yet.
6. **Hatch my pack.** The pack's first task runs on *your* file. It ends with **You vs one helper**: on the left,
   what a single helper would have handed back; on the right, what the checker caught and fixed. It also shows a
   **First wow in N s** badge.
7. **Later.** You can **Bring your stuff** (notes and memory from markdown, text or JSON exports, shown to you before
   anything is kept), **Add another pack** (packs combine), or **Swap pack**. A swap puts the old pack away rather
   than deleting it, and swapping back restores it as it was.

## What the checker catches

The checks are plain rules, run on your own words. Each catch is a true statement about your text:

- a loop that runs one step past the end
- a value set inside a condition where a comparison was meant
- unclosed brackets
- a TODO left in the code
- a percent change that doesn't match its own numbers
- a sum that is wrong
- a date that doesn't fall on the weekday written next to it
- two things booked at the same time
- a word typed twice
- stock phrases that don't sound like you

Without a sign-in, the Brainstems use only these built-in skills. Once you sign in, they think with a model too.

## Where things go (all on this computer)

| What | Where |
|---|---|
| Your choices and time to the first wow | `~/.openrappter/onboarding/log.jsonl` (`openrappter --welcome stats`) |
| The file you gave it | `~/.openrappter/onboarding/sample.txt` |
| Your pack, for the Pack view | `~/.openrappter/synapse/homes/<id>/card.json` + `soul.md`, `~/.openrappter/synapse/synapse/synapse.log` (the root `packs/pack.py` uses) |
| Packs you swapped away | `~/.openrappter/synapse/put-away/<pack>/` |
| Notes you said yes to | `~/.openrappter/onboarding/imported.jsonl`; the first 50 also go in your fact book |

Nothing is sent anywhere.

## Starter packs

Starter packs are read from `~/.openrappter/packs/`, in either of two forms. A pack folder, `<id>/pack.json`
(`openrappter-pack/1.0`, as in `packs/` from lane starter-packs: `rooms` with a title, role and soul file). Or a
flat `<id>.json` in this shape:

```json
{"id": "code-crew", "name": "Code Crew", "tagline": "...",
 "brainstems": [{"name": "Reader", "role": "...", "soul": "..."}],
 "first_task": "...", "helps": ["code"], "fits_from": ["claude-code"],
 "sample": {"name": "totals.py", "text": "..."}, "checker": {"name": "Checker", "catches": "..."}}
```

Four built-in packs ship in `starter/onboarding-fallback-packs.json`. A pack on disk with the same `id` replaces
the built-in pack, and wins ties in the picker. A starter pack with no `sample` borrows the built-in sample for the
same kind of work (`dev` is code, `research` is research, `daily-ops` is my day, `personal-twin` is sound like me).

## From the command line

```
openrappter --welcome                                 # the welcome page
openrappter --welcome pick code claude-code --file x  # two taps, plus a file
openrappter --welcome ask "code, coming from Copilot CLI"
openrappter --welcome watch code-crew                 # the 20-second preview
openrappter --welcome hatch code-crew                 # first task on your file
openrappter --welcome add research-desk               # packs combine
openrappter --welcome swap day-crew                   # reversible
openrappter --welcome import ~/notes                  # preview; then: import yes | import no
openrappter --welcome stats                           # time to the first wow, from the local log
```

`scripts/onboarding-time-to-wow.sh` measures the whole thing on a fresh install, using a throwaway home folder.
