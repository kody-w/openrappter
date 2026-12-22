### Added

- **The builder can show whether it got better.** `openrappter builder prove` gives it the changes it once let through, as they were, and says whether it now finds what somebody else did. The answer is neither in its task nor beside its copy, and the tests it leaves are run once more.
- **The builder learns from what it missed.** When an outside read finds a fault in its pull request, it repairs that, and then writes down as a fault of its own which step let it through.
- **The builder tries to break what it built.** When the second reader has no objection left, another session runs the change in the states its own tests leave out, and what breaks goes back to the writer. `openrappter builder repair <number> --read <file>` lets it repair its own pull request from the words of whoever read and tried it.
