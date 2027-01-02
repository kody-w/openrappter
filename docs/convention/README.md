# The record

The convention of 31 December 2026, which wrote [the constitution](../constitution.md). Six delegates, each one file in
[examples/convention](../../examples/convention). All thought with the same small local model (Qwen 4, 35B, strongly compressed), so agreement among
them says little. What they object to is worth more, and it was looked at one by one. The draft was written by Claude; where the delegates
changed it is said below. Nothing here is in force until the owner merges it.

## Which engine did what

| Round | Engine | How a delegate was loaded |
|---|---|---|
| Propose, object, vote | OpenRappter's TypeScript engine | by the guid in the call |
| The same vote | the pinned Python Grail (0.6.16), unchanged | its file moved into `agents/` by hand, and out again after its vote |
| 36 calls compared | both, with the Grail's stand-in model | by guid here, by hand there |

In the last one every answer was the same to the letter, whole and not only the words: what is kept, what is refused, and that a file taken out is
gone ([4-same.txt](4-same.txt), with the hash of the Grail's `brainstem.py` before and after). The files were the same bytes in both: their hashes
stand with each vote.

## Proposed

| Delegate | Article | Rule |
|---|---|---|
| Grail | Parity before parity | An engine is RAPP/1 only if it answers all 25 scenarios of the Grail conformance suite exactly as the pinned Grail does, including the guid that decides which agents and memory are loaded; and a Grail feature is usable only when it scores on that suite. |
| Guard | Yes Before The Edge | Nothing OpenRappter does may leave its own room — a network call, an outside reader, an update handed to a service — until the person has said yes to exactly that thing; and Grail parity counts a branch as equal only when it holds the same yes, so that a branch which knows more does not come out the other side of it. |
| Keeper | Unanswered Request | Any work that cannot be done because no model is there must be answered the same day, in the words the caller can read, and kept until answered; nothing that was asked waits silently. |
| Mover | Moved In, Gone Out | An agent is one file: whoever carries it, the next call loads it, with no restart. A guid on the call names the AI, the agents and the memory for that one call. When the file is moved out, it is gone — and a conformance suite, run against the TypeScript engine and the Python Brainstem alike, must give the same answers, one being 1 wrong until today only. |
| Person | An Answer For Every Request | Every request the program receives gets an answer before the caller waits: a result, a plain reason why not, or "still working, next step X" — the program never sits silent while it figures things out. A request never sits three days unanswered because nobody owed it a word (fact 8). |
| Skeptic | Grail Parity or No Engine | Every engine answers every one of the 25 Grail probes with the same output as the Grail. An engine that differs is not an engine of this constitution until each difference is named in writing and either repaired or declared as a named exception with the probe that shows it. |

## Objected

| Delegate | To | Because |
|---|---|---|
| Grail | Yes Before The Edge | It folds parity into permission: two engines are judged equal by a yes that may never come, not by the 25 answers, and fact 7 says the test is the answers, not the waiting. |
| Guard | An Answer For Every Request (by Person) | It promises an answer while the request waits, but read as written it lets the program keep working and act while waiting, so the yes that must come before anything leaves the room is now owed to a service that was closed all day, and three days of silence become ordinary again. |
| Keeper | Grail Parity or No Engine | As written, it lets a day without a model be judged by whichever engine's answer looks convenient — the deck can print 24 of 25 and call the parity decided — and the very day I speak for (fact 6, today's closed AI service) is where a silence becomes a verdict. |
| Mover | Grail Parity or No Engine | It lets an engine declare a named exception and still be a Grail engine, so a difference can live on paper outside the moved file — which is exactly what the file-only rule forbids; fact 7 demands one answer, not an answer with footnotes. |
| Person | Grail Parity or No Engine | It makes the person do the bookkeeping — writing down each difference and declaring exceptions — when the program can just say the difference out loud in the answer it gives, which is the same protection without the homework, and fact 7 only ever asked that the engine be right, not that someone file a report about it. |
| Skeptic | An Answer For Every Request | Two of the six articles here say this one in different words (Person and Keeper), and "before the caller waits" has no number in it, so no test can ever fail it: a program that sits silent for three days and a program that answers in one second both pass. |

## What the objections changed

- **Mover:** an exception that is only written down lets an engine drift. So a difference may only add; it may not change or leave out.
- **Skeptic:** "gets an answer" has no number, so no test can fail it. It was taken out.
- **Guard:** being kept waiting is no permission. Article 6 says so now.
- **Grail:** parity is judged by the answers alone, never by who permitted what. The two are separate articles.
- **Not taken:** Person wanted the program to tell each difference in its own answer. The Grail's answer has no place for that, and article 1 counts.

## Voted

| Delegate | TypeScript, by guid | Python Grail, by hand |
|---|---|---|
| Grail | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none |
| Guard | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none |
| Keeper | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none |
| Mover | yes to none, no to 1, 2, 3, 4, 5, 6, 7, 8 | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none |
| Person | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none |
| Skeptic | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none | yes to 1, 2, 3, 4, 5, 6, 7, 8, no to none |

In the TypeScript engine Mover refused all eight articles. Its strongest point is right, and it stands open: the test suite runs the files in OpenRappter's engine and
holds the answers against those the Grail gave. It does not start a real Grail. That is what `convene.py same` does, and somebody has to run it.
Which model it was is known from how the engines were started. The files do not say it.

An earlier vote was thrown away: some delegates call their tool once for each article, and `convene.py` had counted only the
first call. In that one Mover had said yes to everything, which shows how much one vote of this model weighs.
It is kept as [0-vote-thrown-away.json](0-vote-thrown-away.json).

## After the vote

The vote was on [this draft](draft-voted-on.md). Then an outside reader held every article against the code, and found four that claimed more
than was true. Since then article 1 names the engine it means, article 4 speaks of calls that name an AI, article 6 says what a card
holds back today and who else may answer one, and the test behind article 8 runs the others instead of looking for their names. What is not there yet has a list of its own. Nobody voted on
these words; the owner decides.

## Hold it again

```bash
python3 examples/convention/convene.py            # says how
```

The words come out differently each time, because a model chooses them. The 36 calls do not.
