# Claims

Only measured numbers go here. Each claim names how it was measured; anything not measured is not claimed.

## How quick it is

`python3 scripts/how-quick.py <program>`: a fresh copy rests, answers one short question, then 20 more one after another, each
in a chat of its own. Measured on an Apple M4 Max with macOS 27.3, over one person's own Copilot sign-in, answered by
`claude-opus-5.5`. The aim (card "Under Two Seconds"): the middle one under 2 s, the first after a rest under 4 s.

| Version | First after a rest | Middle of 20 | Quickest and slowest | Under 2 s |
|---|---|---|---|---|
| 4.59.0 (25 Dec 2026, 10 minutes of rest) | 1.2 s | 1.7 s | 0.8 s and 4.3 s | 11 of 20 |

One run on one computer; another trial used the same sign-in at the time. Nearly all of it is the AI's own time, so it changes
with the hour and the line. A question that needs an ability (a file, the web, a reminder) takes longer.

## Would they keep it?

Eight played people, each a model with a life, a goal and three days (the clock is moved), use the real window without a screen:
they type, drop files and press what stands there. The app is signed in and answers with its usual AI; nobody speaks aloud. A
second model reads only the log of what was done and says whether the goal was reached; each person fills in the System
Usability Scale. People and judge are `gemini-4-neon`. The aim (card "Would They Keep It?"): all eight reach their goal and the
score is 68 or more, also for four who were kept aside and tried once, after the last mend.

| Version (25 Dec 2026) | People | Goal reached | Score (mean) |
|---|---|---|---|
| 4.59.0 | the four it was mended for | 3 of 4 | 75.0 |
| 4.60.0, first build | the same four | 4 of 4 | 85.0 |
| 4.60.0, after more mends | one of them again, the least content | 1 of 1 | 55.0 |
| 4.60.0, last build | the four kept aside | 3 of 4 | 82.5 |
| 4.62.0 | four new ones, of a second eight drawn by lot | 2 of 4 | 80.0 |
| 4.63.0 | the same four, after what stopped them was mended | 4 of 4 | 88.8 |
| 4.64.0 | the four kept aside of the second eight, once | 3 of 4 | 70.0 |
| 4.66.0, before its last mends | four of a third eight, their first time | 4 of 4 | 95.0 |
| 4.66.0 | the four kept aside of the third eight, once | 2 of 4 | 80.6 |
| 4.68.0, before its last mends | the last two of the 26, their first time | 2 of 2 | 73.8 |

The second eight were drawn by lot from the 18 left whose task a chat window can do at all. Two of the first four of them did
not reach their goal: a morning job said "0 open errands" when there were four, and "don't change anything" still brought a
question about putting a file in place. Both are mended in 4.63.0, and with it the same four reached theirs; that they did is no proof for
new ones. The four kept aside showed that: 3 of 4, and two of them gave it 57.5, under the 68 it aims for. "Don't send it yet" was read as
"this is private", so the small AI answered a mail and made up a date; a skill of one's own could only come from GitHub. Both are
mended in 4.65.0 and tried once each with a real AI, not yet by new people. **The aim was not reached then.**

A third eight were drawn by lot from the 10 left. The first four used 4.66.0 while it was being built, with "May I read this?" in it:
4 of 4, and nobody under 90. What they still tripped over (one Save for three files, a file name with "changed" in it, a folder it knew
by name and asked for all the same, no Copy) is mended in the same version.

The four kept aside then used 4.66.0 once: 2 of 4 reached their goal, the other two got there in part, and one of the first two gave it only 65. **So the aim, all of
them and 68 or more from each, is still not reached.** What stopped them: a file lying right in the home folder could not be watched, and
nothing could be saved beside it; "so I can approve it later" was not heard; and a search for something uncommon found nothing. The
first three are mended in 4.67.0 and tried once each with a real AI and the same words, not yet by new people. The search now asks Claude
Code second, where somebody is signed in to it; these trials have no such sign-in, so their searches are still weak.

The last two nobody had used yet tried 4.68.0 while it was being built: both reached their goal, one gave it 67.5, just under the 68 it aims
for. Twice she was told something that wasn't so: "press yes" where no button was, and "I can't build this" above the three files it had
just built. The reason was the same: an AI may use its abilities three times for an answer, and then has to write it without them. It
may go on three times more now, and is told plainly when nothing more can run. Her two requests, tried once each afterwards with a
real AI, both ended with the right buttons under the right words. There are no unused people left: the next ones have to be written anew.

**Not reached by the first eight:** seven of eight, not all. The eighth got there in part: files the app had made could not be put into her own
folder, and their buttons were gone from the talk the next day. One run each, and models are kinder than people: this shows
where somebody gets stuck, not how many would stay. 3.10.0 had 50.3 with the same people, in a terminal and with another judge,
so the two do not compare.

## Against doing without it

Most people don't choose between OpenRappter and another app. They choose between asking the dino and what they do today. On 25 December
2026 thirteen everyday requests, all made up, went to OpenRappter 4.68.0 while it was being built, in its real window, and in the same words
to a plain chat with the same AI (Claude Opus 5.5, no tools; files were pasted into it when the request named them).

| | Requests |
| --- | --- |
| Only the dino did it: 7 | take a line off a list, put that back, find a paper, remind me tomorrow, tell me every morning, a Word file, remember it next time |
| Both did it: 4 | last month's total, something private, tell it once, a quick question |
| The plain chat's answer was liked better: 2 | a kind message to a friend, why the dough is sour |

A program looked at what lay there afterwards for eleven of them; the two in the last line were read by a second AI (Gemini 4 Neon) that
wasn't told which was which, in both orders. Before the last mends the dino lost "Where is that paper", because the letter never says
"deposit", and reading its answers one by one showed that a changed file was missing from its folder for a moment. Both are mended. One
day, one try each, no real person: it shows where to look next, not how good it is.

Nine more requests were written by an AI (Gemini 4 Neon) that knew only the promises of the product deck, with its own made-up files; three
of them stayed unopened until the end. That AI also judged them, from the files that lay there afterwards. First try: 8 of 9. The lost one,
moving all four txt files of the home folder into a new folder, was mended and then done; the three unopened ones were done at once.

Six more on 4.68.0, first try: 5 of 6. The lost one was a made-up dental bill with a wrong total, which the small AI on the computer called right.
On 4.69.0 while it was being built, the same request was asked three times, and the 20 dollars were found each time.
Three more that had stayed unopened: 3 of 3 on 4.69.0, at the first try.
A third set of nine: 5 of 9. Two were lost because it made a new file as asked, and the judge wanted to be asked first; that stays, with an undo.
One was a private question about a named file of medicines, which it said it could not read. It reads it since 4.70.0. A plan by morning and
evening is still not made (0 of 2 on 4.71.0, on purpose): the small AI lost a dose while trying, so the file's own lines are shown. One was a toast with made-up details: on 4.70.0 while it was being built, 3 of 3 by the same judge, though a small
joke nobody had told of still stood in two of them.

## Talking to it on Windows

`scripts/try-windows-voice.ps1`, on GitHub's Windows Server 2025, at each change: Ctrl, Alt and Space are really held down, a
recording stands in for the microphone, "It's 6:26 PM" comes, and holding the keys again in the middle of a long answer has it
quiet and listening after 0.1 s. How well Windows' own recognizer hears two of Windows' own voices, in wrong words:

| | 4 short everyday asks | 5 longer sentences |
|---|---|---|
| its free dictation alone | 30 of 100 | 14 of 100 |
| with OpenRappter's lists of asks and beginnings | 8 of 100 | 10 of 100 |

The short asks are on the list and most of the longer ones begin as the second list does; other words will be heard as by the
dictation alone. Not measured: a real microphone, a person's voice, a noisy room.

## 3.10.0 candidate

Measured 2026-12-12 with the synthetic-user panel (each user is a model role-playing a person with a goal, in a
clean HOME; a model judge reads the sealed command log and says achieved, partial or failed; each user also fills in
the System Usability Scale). Same 8 users (a3, a4, a5, b3, b5, c1, d1, d2), one run each.

| Build | Goal achieved | Partial | Failed | SUS (mean) | Useful output |
|---|---|---|---|---|---|
| 3.9.0 (A/A run, mini-aa-r0) | 0 | 4 | 4 | 15.3 | not measured |
| 057ba5a0 (Fix A, mini-r1) | 4 | 4 | 0 | not measured | not measured |
| 8dafd377 (train-4, mini-r2) | 6 | 2 | 0 | 50.9 | 8 of 8 |
| 751f45cf (train-5, mini-r3) | 7 | 1 | 0 | 50.3 | 8 of 8 |

What this does and does not show:

- 8 users, one run each, a model judge and model-filled SUS: a small, noisy sample. The earlier 25-user run on
  3.9.0 (panel 1) gave 6 achieved, 7 partial, 12 failed; on these 8 users it gave 0, 1 and 7, so 3.9.0 itself
  varies from run to run.
- SUS did not move from train-4 to train-5 (50.9, then 50.3) and is still below the commonly used average of 68.
  The lowest scores in mini-r3 were 20 and 25 (users d1 and d2).
- In mini-r3 one user (a3) only partly reached the goal.

## 3.9.0: Sandbox, Data Pack, sandboxed Dev Pack checker

Measured 2026-12-11 on an Apple M4 Max laptop with `python3 e2e/pack_e2e.py --only dev,data --repeat 3 --vs-single`
(model `claude-opus-5.5` for every call, 31 calls). Pack = the starter pack's rooms with a real model doing the role
work. Single helper = the same model alone: one answer, no checker, no sandbox. Time = start until the answer is
graded. Grading is by code, never by a model: the Dev task by the person's own tests (`packs/dev/sample/workspace/test_slug.py`),
the Data task by truths computed in the harness from `packs/data/sample/orders.csv` (1,500 rows, 4 questions).

| Task | Arm | Passed | Time p50 (max) |
|---|---|---|---|
| Data (4 questions over 1,500 rows) | Data Pack | 3 of 3 runs, 12 of 12 answers | 32.4 s (33.1 s) |
| Data (4 questions over 1,500 rows) | single helper | 3 of 3 runs, 12 of 12 answers | 158.4 s (160.2 s) |
| Dev (slugify, the person's 3 tests) | Dev Pack | 3 of 3 | 13.4 s (23.4 s) |
| Dev (slugify, the person's 3 tests) | single helper | 3 of 3 | 13.4 s (16.5 s) |

What this does and does not show:

- Data: the pack and the single helper were both right every time; the pack was about 4.9x faster at the median, because
  the model writes a short query instead of reading every row. Accuracy is a tie on this sample, so no accuracy
  advantage is claimed.
- Dev: a tie on both passing and median time. In 1 of 3 pack runs the model's first draft failed; the Checker said
  NOT VERIFIED (it agreed with the grader every time), and the second draft passed. The single helper's answers said
  they had not run the tests.
- In every pack run the Checker and the Calculator ran inside the Sandbox.
- 3 runs per arm is a small sample.

## The Sandbox holds

`python3 tests/sandbox_test.py`: 14 tests, all passing on macOS. Code in the Sandbox could not read the home folder,
`/tmp`, `/etc` or the repository, write outside its scratch folder, open a network connection, run another program,
fork, follow a symlink out of a copied workspace, see the caller's environment, run past its CPU limit, or write a
file over 64 MB; its scratch folder is gone afterwards; the Checker's verdict was the same on 5 runs out of 5.
