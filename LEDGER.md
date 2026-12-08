# Overnight hill climb: Rust OpenRappter (branch companion-rust)

Started 2026-12-07 night. Asked: "hill climb all night on the rust openrappter to make sure its utterly perfect".

## The game
- WHAT: the Rust OpenRappter app as a person meets it: ask, name, remember, cards, quiet, install.
- BETTER: (1) real asks through the live binary get right answers; (2) nothing a person sees is wrong or jargon; (3) tests stay green; (4) the app stays light (CPU, start time).
- SCORE: `scripts/ask-suite.sh` = N of M live asks right (attached to a Brainstem, never :7071) + `cargo test --all-features` passed/failed (baseline 216 / 0).

## Passes
pass 0 · --say goes through naming and remembering; saved facts beat older memory · color ask 2/4 → 5/5, tests 216/0 · commits 2cc87e61, 82bd28a5

pass 1 · "remember that" / "forget that" with nothing after asks what, instead of going to the mind (which answered "My name is Fern") · suite 13/14 → 14/14, tests 216 → 217/0 · ask-suite + new test
pass 2 · "change your name to X", "please call yourself X", "rename yourself X" now really rename (before, the mind said "My name is Moss now" but the name stayed) · suite 15/16 → 16/16, tests 217 → 218/0 · ask-suite + new test
pass 3 · "remember my dog is Rex" / "forget about my dog" (no "that") now go in the fact book a person can edit, not only the mind's hidden memory; "remember to ..." and questions still go to the mind · suite 17/18 → 18/18, tests 218 → 219/0 · ask-suite + new test
pass 4 · --say with nothing after now shows how ("openrappter --say \"what time is it?\""), and the help lists --say · suite 17/19 → 19/19, tests 219 → 220/0 · ask-suite + new test
pass 5 · --say with no Brainstem answering now prints a plain line saying what to do (before: "No Brainstem answered (Hungry)" with the program's own error name; "Hungry" really meant not signed in) · suite 19/19 → 19/19, tests 220 → 221/0 · new test (live failure path unverified: would need :18790 stopped)pass 6 · "what do you remember about me" now reads back the fact book as a plain list, and "that's wrong, it's green" / "that's wrong, my favorite color is green" fixes it (before: the mind said "updated to green" but kept blue) · suite 19/19 → 22/22, tests 221 → 222/0 · ask-suite + new testpass 7 · new measure scripts/measure-light.sh: --version answers in 11 ms, a local --say in 13 ms, the front door (--serve) idles at 0.1–0.2% of one core over 60 s and 9–10 MB; all already under the bar, so no fix needed · LIGHT 4/4 (first measure; the Mac face itself unverified: it opens a window) · suite 22/22, tests 222/0pass 8 · the processor guard is now proven to switch the app off: scripts/proof-cpu-guard.sh runs a front door in a throwaway home with the limit tuned below zero (OPENRAPPTER_CPU_LIMIT / OPENRAPPTER_CPU_EVERY, proof only; bad values fall back to 20%); it set its sign-in file aside (.off) and quit by itself in 8 s. Fails closed: stand-in sign-in file has its own label so launchctl can never touch the real one · GUARD 0/1 (old binary still running at 30 s) → 1/1, tests 222 → 223/0pass 9 · no "AI" on what a person reads: cards, lines and the record now say "helper" (the word the app already uses: "Your coding helper"): "A grep job a helper started 31 hours ago...", "Found 9 helpers: Claude Code, ...", "1 skill copy is now with your helpers.", the Mac menu "Your helpers" · new check tests/no_ai_word.rs failed on old code → passes; suite 22/22, tests 223 → 224/0 (the --help lines for people at a terminal still say AI: left as is)
## For Kody
- The Brainstem on :7130 keeps its own hidden memory (it still "remembers" an orange favorite color from earlier test asks). The fact book now wins, but clearing the Brainstem's own memory is its file, not mine to touch: your call.
