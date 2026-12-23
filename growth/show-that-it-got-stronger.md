# The builder shows whether its hits made it stronger

## Why
The builder counts how many of its pull requests went in as it first offered them. That says how good it is, not whether a fault made it
better. Without a number for that, nobody can tell a loop that learns from one that only mends.

## Done when
- `openrappter builder` says for the last 30 days and for the 30 before, from what this machine remembers already: how many faults
  came back after their fix was merged, how many changes an outside read had to send back, and how many of those misses were followed by
  a merged change to the step that let them through. A test shows each number from a made-up memory.
- It says in one line whether that is better, the same or worse, and "too few to tell" with fewer than five merged changes in either
  time. A test shows all four.
- A time from which the memory is no longer complete is not counted as good: it says from when on it can tell. A test shows it.
- `docs/builder.md` says in "Whether it got better" what each number means and what it does not.

## Leave alone
- The numbers are there to look at. They change nothing about what the builder may merge, how much it builds or what it picks.
- No assistant is asked, nothing is sent anywhere, and no number is about a person.
- The count of pull requests in a row stays as it is.
