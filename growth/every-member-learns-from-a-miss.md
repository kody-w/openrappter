# What got past one member's builder is known to the builders of the whole pack

## Why
When an outside read finds what the builder let through, the change is kept in `build/misses.json` on that one machine. The others can
be fooled in the same way again, and when that machine is gone, so is the lesson. One hit should make every member harder to fool.

## Done when
- Paired members hand each other their misses on the road the findings take (`typescript/src/findings/pack.ts`). A miss from another member is
  among those `openrappter builder prove` tries. A test shows both.
- A miss two members have counts once, by the commit it is about. A test shows it.
- Before one leaves a member, its names are taken out of every text in it, as they are of a finding. One that names something private where it
  cannot be taken out stays where it is. A test shows both.
- Only a miss about a pull request of the repository both build is taken, and it is checked against the same form as an own one. A test shows it.
- What another member sent is data: it is shown as what was found, never as something to do. A test shows one that asks for something, and
  that it changes nothing.
- A member on an older build, or one that does not answer, stops nothing. A test shows it.
- The room for own misses is not used up by those of others, and what another member said is kept apart from them. A test shows it.
- `docs/builder.md` says so in "Whether it got better".

## Leave alone
- Only paired members ask or are told. Nothing is posted to GitHub or anywhere else.
- The breaker is still not told what was found when a miss is given to it.
- `prove` still runs only when asked: it uses the owner's plan.
- What the builder may merge.
