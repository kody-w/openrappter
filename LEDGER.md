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
## For Kody
