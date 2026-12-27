# Findings: the work list that fills itself

A copy of OpenRappter writes down what it notices going wrong with itself. Each
fault is one small file under `<home>/findings/`, counted when it happens again
and closed when it stops. This is the list a builder works from, so nobody has
to remember what broke last night.

```
openrappter findings              # what is open, newest first
openrappter findings show <id>    # the detail, when it was first seen, on which build
openrappter findings close <id> [why]
openrappter findings add "<subject>" <what you saw>
openrappter findings --all --json
```

## What files a finding

| Kind | When | Closed when |
| --- | --- | --- |
| `doctor` | `openrappter doctor` reports FAIL for a check | doctor no longer reports it failing |
| `update` | a build did not compile here, could not be moved into place, or was put back | a later build is taken and passes its checks |
| `stall` | the gateway did not answer for five seconds or more (other members see that as vanishing); sleep that macOS or Windows recorded does not count. Or it was alive and answered nobody for ten minutes: it then ends itself so that it is started again, and the next run files this with the names of the programs it was waiting for | by hand, or by a builder that fixed the cause |
| `crash` | an error nobody caught, or a rejected promise nobody handled, ended the gateway; it exits with code 1 so a supervisor starts it again, and prints the full error on standard error | by hand, or by a builder that fixed the cause |
| `complaint` | the gateway said the same thing went wrong three times or more, over an hour or longer; counted once a day. That another machine does not answer is not one: it may be asleep | by hand, or by a builder that fixed the cause |
| `test` | a test file failed beside the others and passed alone while the builder checked a change that does not touch it; built once it was seen twice. Or, while the builder is on, a test file failed in the latest finished CI run of `main` on GitHub, looked at with each build and every two hours (with the tests and the checks; a job that was cancelled or never ran a step does not count); that one is built at once | a later run in which all pass together, for `main` a later run there |
| `note` | someone ran `findings add` | by hand |

The same fault seen again raises the count on the same item; a closed one that
comes back opens again. Closed findings are kept for 30 days.

The [builder](builder.md) works through this list by itself once you turn it on.

## The pack's list

Often another member is the one that can fix a fault: it is idle, it has the
assistants and the sign-in. So paired members hand each other what is open.

```
openrappter findings --pack       # here and on every paired member, with who saw it
```

`openrappter findings show <id>` opens those too. Only the member that wrote one down can close it by hand.

A fault two members saw is one item with both counts. While a member's builder is
on, it asks the others every half hour and tells them what its merged pull
requests fixed; the member that wrote the fault down closes it, unless it saw it
again since. The builder works on the others' faults only when it was turned on
with `--pack`. What a member said is kept for a day.

## What stays private

A complaint is counted by its wording, without names, paths, addresses, numbers and quoted words, as far as it can tell them. What could be a token is
taken out of the detail.

A finding names machines, paths and builds. It goes to paired members at most,
and a member first takes its own names, user name, home folder and the names and
addresses of the members it knows out of the text; one that names them in its
subject stays where it is. Nothing here posts to GitHub
or anywhere else. Whoever picks an item up writes the public issue or pull request
in their own words and leaves private names out.
