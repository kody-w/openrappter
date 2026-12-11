# Content Pack

**Show what your pack did.** After any pack run, one command makes a narrated, captioned clip of your AIs at work and
the checker catching a mistake.

| Room | Job |
|---|---|
| Director | Reads your last pack run and finds the beats: hand-off, clash, catch, fix. |
| Writer | Scripts it with your AIs as characters. |
| Narrator | Gives each character a voice. |
| Editor | Cuts a short vertical clip and a longer horizontal cut, with captions. |
| Scrubber | Removes anything private and labels everything AI-generated. |

## First run

```bash
python3 packs/pack.py clip                    # the newest run; --source <pack> to pick one
python3 packs/pack.py clip --audio            # also record each line with the system voice
```

With no earlier run, it runs the Dev Pack first. The horizontal cut is as long as the run's real footage; it is never
padded.

**Export only.** Clips are written to the Editor room's `export/` folder. Nothing is uploaded; you decide what to post.

## Your private words

```bash
python3 packs/pack.py install content --import ~/private-words.txt
```

One word or name per line; the Scrubber removes each from every export.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
