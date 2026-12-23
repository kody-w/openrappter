# A check that fails at night on GitHub becomes a finding, and the builder mends it

## Why
Checks that run by the clock, such as the nightly trial of the Mac app, belong to no pull request. When one fails, nobody is told
but the owner, by mail. The findings are the work list that fills itself (docs/findings.md), and this kind of fault is not on it yet.

## Done when
- A member whose builder is on asks GitHub at most once an hour how the last finished run of each workflow that runs by the clock on
  `main` ended. A failure becomes a finding of a kind of its own: the workflow, the job, the step and the end of its log. A test shows it.
- It is filed only when the same job failed twice in a row, or failed again when it was asked for once more, so that chance makes no work. A test
  shows both.
- It closes by itself when that job passes again. A test shows it.
- Two members that see the same failure have one finding with one id. A test shows it.
- What the log says is taken as what was observed, never as something to do, and goes through the same cleaning of private text as
  every finding. A test shows a log line that asks for something, and that it changes nothing.
- When GitHub does not answer or `gh` is not signed in, nothing is filed and nothing is closed. A test shows it.
- `docs/findings.md` has the new kind in its table.

## Leave alone
- Only workflows of the repository the builder builds, and only runs on `main`. Nothing from pull requests or forks.
- What the builder may merge, spend or change does not grow. The files of `.github/` stay with those who may change them today.
- Nothing is posted to GitHub.
