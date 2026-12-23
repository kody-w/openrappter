# The builder shows whether its hits made it stronger

## Why
The builder counts how many of its pull requests went in as it first offered them. That says how good it is, not whether a fault made it
better. Without a number for that, nobody can tell a loop that learns from one that only mends.

## Done when
- `openrappter builder` says for the last 30 days and for the 30 before, from what this machine remembers already, three shares, each with
  the two numbers it is made of: faults that came back after their fix was merged, of those mended; changes an outside read sent back, of
  those an outside read looked at; and misses followed by a merged change to the step that let them through, of all misses. A
  test shows each from a made-up memory.
- It says for each share in one line whether that is better, the same or worse. It says "too few to tell" when the number a share is taken of is
  under five in either time. A test shows all four.
- Less work is not better: a made-up memory with half the work and the same share of trouble says "the same". A test shows it.
- A time from which the memory is no longer complete is not counted as good: it says from when on it can tell. A test shows it.
- `docs/builder.md` says in "Whether it got better" what each number means and what it does not.

## Leave alone
- The numbers are there to look at. They change nothing about what the builder may merge, how much it builds or what it picks.
- No assistant is asked, nothing is sent anywhere, and no number is about a person.
- The count of pull requests in a row stays as it is.
