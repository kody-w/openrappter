# The builder: OpenRappter fixes itself

A copy writes down what goes wrong with it ([findings](findings.md)). The builder takes one of those, has a coding
assistant fix it, has a second one read the change, and opens a pull request. Once that is merged, every member takes
the new build by itself ([updating](update.md)). That closes the loop.

```
raptr builder on            # start builds while idle; a person merges
raptr builder on --merge    # also merge what the merge rule allows
raptr builder on --pack     # also work on faults of paired members (see below)
raptr builder on --grow     # also take steps of growth: when nothing is broken, and after every third fault (see below)
raptr builder on --apps     # when none of that waits, also improve your own apps (see below)
raptr builder off
raptr builder               # what it did, what is next, what it waits for
raptr builder run [id]      # build one finding now
raptr builder run --local   # the same, but keep it here as <home>/build/result.patch
raptr builder follow        # look at its open pull requests now
raptr builder repair [id]   # repair one whose checks failed on GitHub
raptr builder prove [number]   # does it now find the faults it once let through?
raptr builder repair <id or number> --read notes.md   # repair what an outside read of it found
```

Ctrl-C stops a build and frees what it held.

**Off until the owner turns it on**, on one machine or several. It uses your coding assistant's plan, and it opens
pull requests under your GitHub sign-in. It needs `claude` or `copilot`, and `gh` signed in with the right to push.
It uses the sign-in `gh` keeps; a `GITHUB_TOKEN` in the environment, often one for Copilot only, counts where `gh` keeps none.
When `gh` has lost its sign-in, `raptr builder` and `raptr doctor` say so from the second try in a row on,
until `gh` is signed in again.
It runs on macOS and Linux; repairing needs git 2.38 or newer.

## Whose faults

By itself it works on faults seen on its own machine. With `--pack` it also takes what paired members say is wrong with
them ([findings](findings.md)). Know what that agrees to: a task from another member normally waits for your card, and
this one does not. The text a member sends becomes the job of an assistant that edits code and runs tests here. The
member is yours and paired, and the assistant is told the text is data; still, a member that was taken over could give it
work. So what comes of a fault only another member saw is a pull request a person merges, also with `--merge`.

## Steps of growth

Mending keeps it well; it does not make it more than it is. With `--grow` the builder also takes a step towards
[the goal](growth.md), when no fault is open, and after every third fault also while more are. Somebody who looks at the goal chooses the step and puts it on `main` as `growth/<name>.md`:

```markdown
# The step in one line, 120 signs at most

## Why
How it serves the goal.

## Done when
What a test or a live run can show. What cannot be put so is not ready for the builder.

## Leave alone
What it must not touch.
```

- **Only from `main`**, where a step is read like any change before it goes in. Never from an issue, a comment or a branch: more
  people can write those. A step that is not on `main` any more as it was is left, also when its pull request would need a repair.
- **One at a time**: the next one waits until the last is merged or closed. One that waits is not counted in `maxOpen`: it never holds up the mending, and
  its repair comes after that of a fault. This is per machine: with `--grow` on several, each can have one open.
- **It has its turn.** Something is always broken somewhere: from 23 to 25 December 2026 the builder opened 15 pull requests, all for faults, while
  13 steps lay waiting. So after three faults one step goes first, inside the same `perDay`. A test that fails on `main` itself goes before it, until that fault was tried.
- **The change takes the file away.** What lies in `growth/` is what is still open, and the branch `build/<id>` says who is at it.
- **It never merges one by itself**, also with `--merge`: somebody else judges whether this is the growth that was meant.
- **What became of one that did not work out** is in an open issue, "Step of growth not built: `growth/<name>.md`": the writer says that no
  change is right, or no good change came out after all rounds, and why. Each step has one at most, written by the account the builder works
  with. While it is open, builders with that account leave the step. To give it another try, close the issue and change the first line of
  the step. There is none when the machine, the network or an assistant failed, when the time was up first, or when somebody stopped the
  build. A reason that names something private stays in `build/state.json` on that machine, and the issue says so. An issue never becomes work.
- It takes the usual road (writer, checks, reader, breaker, live run) inside `perDay`, once. For another try, change the first line.
- `raptr builder` names a file that lacks a part. Off until the owner turns it on, like the rest: AI does more by itself with it.
  `raptr builder on` sets everything anew, so name `--grow` each time. `builder run <id>` builds a step also while it is off.

## Your other apps

A newer model finds what an older one missed. With `--apps` the builder also takes turns on apps you named with
`raptr app add <folder>`: one change with a test at a time, kept on a branch `ouroboros` in the app's own repository until
you take it. [Your own apps](apps.md) says how a turn goes, what is thrown away, and how an app asks OpenRappter something.

- **After everything of its own.** A repair, a fault or a step of growth that could start now goes first; one that has to wait,
  because `maxOpen` pull requests are open, does not hold an app up. A turn counts toward `perDay`.
- **Off until you turn it on**, and `raptr builder on` sets everything anew, so name `--apps` each time.
  `raptr app turn <name>` is one turn now, also while the builder is off.
- What waits for you is in `raptr builder`, and in the lines a member's check gives while the builder is on.

## One build

1. Takes the open finding seen most often and claims it: it creates the branch `build/<finding>` on GitHub, holding a
   commit only this run can have made. A finding has the same id on every machine, so the branch is the lock and one
   member builds it. The claim is freed when nothing comes of it, and runs out by itself if that member goes down.
2. Makes a fresh clone of `main` in `<home>/build/checkout` for the assistants, and another the builder keeps to itself
   and removes afterwards. Your own checkouts are never touched. The history the installed copy already has is read
   from there, and git checks it on the way; only what is new on `main` and the finding's own branch come from GitHub.
   When the installed copy is no git checkout, or a shallow one, all of `main` is downloaded.
3. The **writer** looks for the cause, fixes it and adds a test. If the code is not at fault it says so and stops.
4. Runs the checks for what changed: lint, build and tests for TypeScript, pytest for Python, the installer tests. Test
   files that fail are run again by themselves, since a busy machine makes a few run out of time. TypeScript
   tests that still fail are run on a `main` without the change: what fails there too, twice and in the same way (out of time, or the same kind of
   error), is not held against the change, unless the change touches that test file or its failing is the fault to mend. When one of the change's own `npm test` or lone runs had to be ended, the
   check has failed, also when the files pass alone after it. What `main` answered is kept for later rounds in which the same files fail; when it could not be run, the next round tries again. The reader, the breaker and
   the pull request are told what ran, what passed only alone, and which tests fail on `main` too: a few by name, and how
   many more. CI adds its private-text check and the other systems.
5. The **reader** gets the fault and the diff and looks for reasons not to merge. It is a different assistant when two
   are installed, always a session of its own, and it cannot edit.
6. When the reader has no objection left, the **breaker** tries to break the change by running it, with throwaway tests for
   the states the change's own tests leave out. It has the writer's tools and a session of its own, and is `claude`
   where that is installed. It works in a throwaway copy, so nothing of its
   trials can get into the change. It must leave the
   tests it ran and say what each showed. They are run once more: its word alone counts for nothing. The assistants, checks and trials run at a lower
   priority on macOS and Linux, so that the gateway beside them goes first; the live member of the next step does not, as it is timed. And the breaker is told to keep trials of a busy machine small. Without that, twice, the change becomes a draft. With a `writer` or `reader` of your own
   in the settings there is a breaker only if you name one (`builder.breaker`).
7. A change to what a copy runs is then run for real: a member with a home, a port and stand-ins of its own is set up on today's
   `main`, updates itself to the change with the real updater, goes back, and updates again. It is thrown away afterwards. It takes some minutes, and does not
   show how members get on with each other. When no member can be set up, the pull request says so and why; that is not held against the change.
8. Failed checks, objections, what broke and what failed there go back to the writer, three rounds at most, and up to five while it is only the reader who still sees something.
   A round that ends worse does not cost the last version that passed its checks: that one is offered.
   The reader and the breaker each say which of their points must stop the change, and which are true but as bad without it. For
   those they have to say what main does in the same case. In a repair, what it was asked to put right always stops it. They are named in the pull request, and the builder does not merge such a change by itself.
9. Looks for private text in every added line, file name and answer: names, addresses and tokens of this machine and its
   pack, home folder paths, common kinds of key. Binary files, links and files git ignores are refused, because nobody
   could read them. It is a search for known shapes, not a proof: a name of three letters
   or fewer is found only next to `/`, `\` or `@`, and one that is an ordinary word, such as `main` or `dev`, not at all.
10. Opens the pull request. If the reader still objects, the breaker still breaks it, or it fails on the live member, it is a draft that lists the objections. If the checks never
   passed nothing is published.

What the reader reads and what is pushed are the same git tree, taken once, and the checks ran with exactly those files in
place. The builder makes every commit, push and GitHub call itself, from its own clone, so settings, hooks or filters
left in the checkout play no part.

## When its checks fail on GitHub

A build runs its checks on one machine; GitHub runs them on three systems. When one fails there:

1. It asks GitHub for the same check on the same commit again. Checks do fail by chance.
2. When it fails again, the writer gets that part of the log, and the change as it stands together with today's `main`.
   The same checks and the second reader follow. A repair may not take a test out of the pull request, and the reader is
   shown what the repair changed.
3. Only a repair the reader has no objection to is pushed, on top of the same branch. The pull request's text is written
   anew; nothing is added as a comment.

A pull request that conflicts with main gets no checks from GitHub at all. The writer then gets the files with git's marks from
both sides, with what git says of each, and the same road follows. A test of
main's that git joined without a conflict stays as git made it, to the byte, unless somebody who read it, outside or inside,
asked for more than the conflict: a test for that may go in beside main's, whose lines stay as they are. Where it is in conflict it must keep its lines,
whatever is added beside them: only one may become part of a longer line that has both changes, and the reader is shown each
line that is new there; whether a line still means what it did is for the reader to see. An outside read can ask for up to three lines of a test to be changed.
What main deleted stays deleted.

After two repairs a person decides, and also when GitHub refuses three times to run a check again. Once somebody comments,
reviews, pushes or makes it a draft, it is theirs, and the builder leaves it alone. A check no machine took is not a failure. A repair counts toward `perDay`, and comes before a new build.

A draft that its own reader or trial still held something against goes the same way: at a later pass the writer gets those
objections, on top of the branch, and when nobody inside has anything against it any more it is offered as ready. Such a try is
one of the two; for such a draft, one that ended before its writer had begun, as without a network, is none the first two times. A finished pull
request that only lacks a check comes first. Whoever comments, reviews, pushes, changes its text or marks it as ready has it. A
draft whose reader or trial gave no answer at all is not taken up: there is nothing for a writer to put right.

## When somebody reads it and finds faults

Checks and the builder's own reader miss things. `raptr builder repair <number> --read <file>` gives the writer the
words of whoever read and tried the pull request, and the same road follows: checks, reader, breaker, and a push on top of the
branch only without an objection. It works on a pull request this machine opened, still at the commit it made. It is asked
for by hand, on this machine. Comments on GitHub do not start it, because anybody can write those, until the owner names whose do:

```json
{ "builder": { "readers": ["your-github-name"] } }
```

Then a comment on its own pull request starts the repair when it comes from that account, begins with "Not yet" or "Fix first", and
names the commit that lies there now. It has to be the last word: once anybody writes something else, reviews it or makes it a
draft, it is theirs. At most three times for one pull request, and each counts toward `perDay`. Name only accounts whose every
comment you would act on yourself: their words go to your assistant. An AI that is signed in as you writes under your name. What it may merge does not change: once somebody
wrote on it, a person merges it. None of this counts as one of the two repairs.

Once repaired, it notes a second fault, about **itself**: which step let this through. That one is built like any other, and
because it changes the builder's own code, a person merges it.

## Whether it got better

Each time an outside read finds what the builder let through, the change is kept as it was (`<home>/build/misses.json`;
a step of growth with its whole text and file, so that the breaker is asked about the step as the build was), and
one from this repository comes with every copy. `raptr builder prove [number]` gives them to the breaker again, on the
main of that day, with no word of the answer or of what came later in its task, in its copy or beside it. It is not locked in:
a session that went looking through the whole machine could find both. Another session, which sees only the two texts, says
whether it named the fault. The result goes to `<home>/build/proofs.jsonl` with the build it ran on. So a change to the builder
can be judged by what it finds, not by how it reads. One run says that it can, not how often. It uses your assistant's plan
and runs only when asked.

`raptr builder` also says how many of its latest pull requests in a row were merged as it first offered them, and which
was the last that was not, and why. One counts against it when its reader still objected, its checks failed for good, an outside read
had it repaired, somebody else changed it, it was closed, or the fault came back more than a day after the merge. When only GitHub took main in, it
counts neither way: a conflict that a person settled there looks the same. Neither does one that went in as part of another pull request. Each machine counts its own, from this version on. The count is there
for you to decide by; it changes nothing about what the builder may merge.

## What it merges

With `--merge` it merges its own pull request when all of this holds ([the merge rule](hive-protocol.md)):

- every check on it finished and passed, the ones it names (`mergeChecks`: private text, TypeScript on Linux and
  Windows, Python) really ran, and GitHub calls it clean; admin rights are never used
- the checks ran on a `main` no more than three hours old; otherwise it takes `main` in and waits for them again
- the second reader had no objection left, and the commit is exactly the one that was read
- nobody commented on it or asked for changes
- every file in it is in a place it may merge by itself
- `main` is well (`scripts/main_is_well.py`, asked just before). While it is broken, or nobody can say, nothing goes in by itself

That last list is short on purpose: logging, most terminal screens, the
changelog and ordinary documentation (`mergeable` in `typescript/src/builder/state.ts`). Everything else waits for a
person: approvals, sign-in, the pack, the gateway, the updater, agents, installers, dependencies, CI, test settings, saved
data, `doctor` (it writes the findings, so it must not mark its own work), the merge rule, the builder itself, and anything new nobody listed. The merge rule asks for a real run on a member or for the
owner's own word there. The builder can now show a run on one member that is thrown away, which is a reason to merge by itself only when you say so (below). Many real faults are in the pack and the gateway, so expect to
merge those yourself. To give your word once for more places, name them:

```json
{ "builder": { "mergePaths": ["typescript/src/lan/", "typescript/src/cli/pack.ts"] } }
```

`raptr builder on --merge --proven` lets it also merge a fix that **ran on a live member at exactly that commit and held at every
step**, in the few places where such a run says enough (`tried` in `state.ts`). The updater and the gateway are not among them: a run shows
that they work, not that they still refuse what they must. All of the list above still holds. A run that could not be made counts as none, and a commit that took in main since is
another commit. It is off until you turn it on, and it never covers approvals, sign-in, pairing, the choice to update without asking,
the merge rule or the builder.

A pull request you close without merging is a no: that finding is not built again. The exception is one whose change went
to `main` as part of another pull request: its finding is closed as fixed there. The builder looks for that on `main`
itself: all of the change has to be there, also what went in before the pull request last took `main` in, apart from its changelog
lines, and not taken out again. A file it made executable has to be so there too. A comment or a commit message that says so is not enough. Where the same lines were changed
further, there or on `main` since, or a file it deleted is back, the builder cannot tell, and the close stays a no. The same goes for
lines right beside, when some were put in or taken out there, or the pull request left fewer lines at that place than before; one line
changed into another is no hindrance. And for lines the pull request changed once more after it had settled a conflict in that file, and in a file with Windows line ends (CRLF).
It looks once, when it notices the close, and what it saw then stands, also when `main` changes those lines later. So
close the pull request only after the other one is merged. A branch that was rebased shows only
what is left in it: what `main` had before that is not looked for.

## Limits

```json
{ "builder": { "mode": "pr", "perDay": 2, "maxOpen": 2, "minutes": 45 } }
```

Runs you start yourself don't count toward `perDay`. Settings that aren't valid turn the builder off, and
`raptr builder` says so. A fault is tried three times at most.

`writer` and `reader` can name other programs, as a list of arguments with `{prompt}` where the prompt goes. `repo`
names another repository (`owner/name`); by default it is the one this copy was installed from.

For your own apps `appModel` names the model of writer and reader (`claude-opus-5.6`), and `appAssistant` (`claude` or
`copilot`) the only assistant asked. `apps` and `appTurns` are what `app add` and `on --apps` set.

## Know this first

- The writer's tests run on your machine as you, as when you use a coding assistant yourself. Tokens and keys in the
  environment are not passed on (an assistant keeps its own sign-in), and OpenRappter's home is a throwaway one. There
  is no sandbox: a tool that cuts itself loose from the assistant before it ends can live on, and what is on disk, a stored `gh` sign-in included, is within reach of that code.
- A finding's text can come from an error another machine caused. The assistants are told it is data, and the private
  text check, the reader and the list above stand behind that.
- A second assistant is not a person. It misses things.

## Not built yet

- A limit on tries across the pack: each member counts its own three.
- Building from GitHub issues. Only findings are read.
- Stopping a build that is running when you turn the builder off. A build it started
  by itself finishes and keeps the result here as a patch, unpushed; one you started with `run` still pushes.
- Rolling back a merged change by itself. The updater already puts back a build that makes a member worse, and that
  becomes a finding.
