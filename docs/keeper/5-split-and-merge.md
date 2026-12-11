# 5. Split and merge

A Brainstem whose chats drift into two jobs can become two specialists. A specialist nobody talks to folds back in.
Nothing happens on its own: the keeper only writes a card, and acts when the card is answered.

## How it decides

1. Read the Brainstem's chats (the chat export shape: `turns` with `role` and `content`). Each chat is one item.
2. Turn the words into numbers with TF-IDF (rare, telling words count most). No model is used.
3. Sort the chats into two groups with k-means (eight fixed starts, keep the tightest; same answer every run).
4. Check the groups are really apart: silhouette 0.20 or more, and each group 20 chats or more.
5. Both true: a card "X is doing two jobs. Split it in two?" with the counts and three words per job.

Merge: when a specialist has had no chats for N days (default 30), a card "X has had no chats for N days. Fold it back in?"

## What split and merge do

- **Split** makes two copies beside the original; the original is not touched. Each copy gets the chats of its job,
  the agent files that job's chats name (agent files neither job names go to both), and its own soul note
  (the original soul plus "You are the specialist for: ..."). The Undo file is written first: delete the two copies.
- **Merge** copies the specialist's chats and any agent file the parent lacks into the parent, then sets the
  specialist aside (renamed `.merged-<name>`, not deleted). The Undo file is written first: remove exactly what was
  added, and put the specialist back.

Commands (`PYTHONPATH=src python3 -m keeper ...`): `scan`, `split`, `idle`, `merge`, `undo`.

## Proofs (throwaway Brainstems from synthetic chats in a temp folder)

`python3 -m unittest discover -s tests`: 5 of 5 split-and-merge tests pass (7 of 7 overall).

- Two jobs (30 weather chats, 30 billing chats): split proposed, counts 30 and 30, silhouette 0.288. Card written to the
  test home. Split made two copies: one with the weather and shared agent files, one with the billing and shared ones;
  30 chats each; both souls carry the specialist note; original byte-identical; Undo removed both copies.
- One job (60 weather chats): silhouette 0.121, no split proposed, split refuses.
- A second job too small (60 weather, 5 billing): no split.
- Quiet specialist (chats 60 days old): idle 59+ days, merge card written, merge done, Undo put parent and specialist
  back byte-identical.
- Specialist with new chats and a new agent file: merge added exactly those 2 files; Undo put the parent back
  byte-identical and the specialist back in place.

## Real Brainstems (read only: counts, never content; no cards written)

| Chats | Read | Groups | Silhouette | Split? |
|---|---|---|---|---|
| OpenRappter Brainstem | 343 | 276 / 67 | 0.127 | No |
| Claude Code (every 7th of 8,212) | 1,200 | 1,163 / 37 | 0.052 | No |

Neither is doing two clear jobs today, so no split card would be raised.

Free tuition: scikit-learn's TF-IDF and k-means, and the silhouette score (Rousseeuw, 1987); microservice splits teach
that you split on real, separate traffic, never on a hunch, and fold back what nobody calls.
