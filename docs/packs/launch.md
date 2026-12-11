# Launch Pack

**Launch drafts where every claim is checked against your evidence.** For people who have only had a chat bot
write hype for them.

| Room | Job |
|---|---|
| Strategist | A phased plan with gates and risks, from your README. |
| Channel Planner | Show HN, Product Hunt, X and Reddit drafts. |
| Fact Checker | Marks every claim verified or unverified against your evidence. |
| Scheduler | Builds the run of show and holds any post with an unverified claim. |

## First run

```bash
python3 packs/pack.py try launch                                   # the sample README
python3 packs/pack.py try launch --readme README.md --claims claims.txt --date YYYY-MM-DD
```

## Bring your own evidence

```bash
python3 packs/pack.py install launch --import ~/project/docs
```

README, docs, changelog, benchmark results: a claim can only be verified against what you give it.

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
