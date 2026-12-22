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
| `stall` | the gateway did not answer for five seconds or more (other members see that as vanishing); sleep that macOS or Windows recorded does not count | by hand, or by a builder that fixed the cause |
| `crash` | an error nobody caught, or a rejected promise nobody handled, ended the gateway; it exits with code 1 so a supervisor starts it again, and prints the full error on standard error | by hand, or by a builder that fixed the cause |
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

A finding names machines, paths and builds. It goes to paired members at most,
and a member first takes its own names, user name, home folder and the names and
addresses of the members it knows out of the text; one that names them in its
subject stays where it is. Nothing here posts to GitHub
or anywhere else. Whoever picks an item up writes the public issue or pull request
in their own words and leaves private names out.

## Not built yet

A `test` kind fed by a failing test run.
