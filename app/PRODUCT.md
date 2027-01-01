# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users
Everyday people, not technical ones, including people with learning differences. They are in the middle of other work on their own computer and want help without leaving what they are doing.

## Product Purpose
OpenRappter is a companion that lives on each computer (Mac, Windows, later Linux). You call it, it answers in place, and it asks your permission before acting. Success: the time from "I want to ask" to seeing the answer is one key or click and under two seconds, and it interrupts unasked as rarely as possible.

## Positioning
Your AI is files you own on your own computer (a Brainstem home), not an account on someone's service. Many AIs sleep at zero cost and wake only when spoken to (Synapse, docs/synapse.md).

## Operating Context
- On a Mac the app is one window with one chat (on Windows a small box so far), and everything goes through `/chat` (Kody, 2026-12-23: "the desktop app IS the app", "EVERYTHING goes through chat just like the grail brainstem"). It opens from the dino at the top of the screen.
- Three hold-keys on a Mac (from the open-source OpenRappter): ⌥ Space listen and answer, ⌃⌥ Space type for you, ⇧⌥ Space read my screen. Clicking the dino opens the window, to type or talk. On Windows one types so far.
- Three moves: call it; it needs you (one card, one plain sentence, a button per choice, never takes the keyboard, "Later" means quiet); glance at it (the icon's look is the state: asleep, thinking, has something).
- Mac: a dino in the menu bar; the window drops from it, and a card shows under it. Windows: icon by the clock with the same box and card.
- Talks are saved as files under ~/.openrappter/chats; cards come from ~/.openrappter/needs.

## Capabilities and Constraints
- Rust, one codebase, with Swift for the ears, the keys and Apple's model; the Brainstem stays Python and is never edited. Native per OS around it (AppKit on Mac, Win32 on Windows). The window, the opening, and the page in a card are web pages that come with the app and reach nothing outside (TRAY.md).
- Never print a promise the app cannot keep (for example a key that is not built).
- Never pop a window during tests or unasked; the opening on a new computer is the only one that comes by itself, once.
- Machinery (Brainstems, Synapse, controllers, logs, settings) stays behind "More".
- Hold-keys: built on the Mac. Not on Windows yet.

## Brand Commitments
- Two places to look, the window and the tray under the dino; the look, rules, doors and record of the tray are fixed in TRAY.md.
- Name: OpenRappter; a creature, not a robot. Plain words on every screen; no jargon on screen ("AI" only where the person chooses who thinks for it); one primary button per card.

## Evidence on Hand
Windows screenshots in docs/ (first-card-on-windows.png, typed-answer-on-windows.png). Measured numbers stand in docs/claims.md, each with how it was measured. No testimonials exist; do not invent any.

## Product Principles
0. A virtual living computer: "imagine a tomagochi that did your work so you didnt have to use technilogy ever again" (Kody, 2026-12-05). A Brainstem is an AI computer (Kody, 2026-12-05: "It's not running a computer it is a computer and everything that comes with it without us having to use the computer"). Agent files are its programs, its memory is its storage, Synapse lets many of them share one machine. OpenRappter is the creature that lives on that computer for you: you never operate the computer; you ask the creature, and the computer does the work.
0b. No model of its own (Kody, 2026-12-05: "openrappter shouldnt need its own model ... any ai can just basically run it by injecting itself into it to become the computer"). Its mind is a slot: whichever AI is present (Claude Code, Copilot, a phone model, a signed-in Brainstem) steps in and becomes the computer. Proven pattern: Owner Keeper's door (`say` / `answer`), where the host AI is the unchanged kernel's model.
0c. It swallows other products through controllers, never into itself (Kody, 2026-12-11: "all of these should be operated by https://kody-w.github.io/brainstem-controllers/paper.html to make sure we dont mutated openrappter at all and if we need to remove it we just remove the brainstem controller and it disconnects us from that swallowed product"). Each product it takes in (first: herdr, so it can run and steer every coding AI) is operated by one Brainstem controller. OpenRappter's own code never changes for a swallowed product, and removing that one controller disconnects it completely. Full design: CONTROLLERS.md.
0d. Headless first; a UI only just in time, one at a time (Kody, 2026-12-11: "you can use openrappter to run everything headlessly but still have the option for UI JIT when its needed ... without over fatiguing people with UI but keeping them focused on the one UI in front of them for that specific task ... if its not needed then it doesnt need a UI ... the UI is a fall back to make this compatible to digest any application even if its solely designed with a UI in mind ... without it growing multiple UIs"). Everything OpenRappter runs, its own work and every digest, runs headless. A moment that needs the person reaches them as one card in OpenRappter's one card, one at a time. Only when that moment needs a UI does it get one, made for that moment alone, in the same card. No digest opens a window of its own. Full design: CONTROLLERS.md.
1. A creature living on your computer, not a chatbot (Kody, 2026-12-05). It has moods, keeps working on its own, and shows that through its look, never by talking at you. Full design: CREATURE.md.
2. Speaking up is earned; interruptions only go down.
3. The person owns everything it knows, as files.
4. Same three moves everywhere, native look on each OS.
5. Simplicity is the product.

## Accessibility & Inclusion
Plain language for non-technical people and people with learning differences; full keyboard use; respects reduced motion and system appearance.

## Open home, with the keeper inside
- **OpenRappter is open (Apache 2.0; versions up to 3.4.0 also MIT).** Everything one person needs on one computer: the creature, cards, doors, errands, night shift, skills.
- **The keeper is part of OpenRappter (Kody, 2026-12-11: "it should just become a part of openrappter and not a separate repo").** It keeps your chats as files you own (`--keep-chats`, `~/.openrappter/chats/kept`), and its layers make your AIs better on your own work with Undo: privacy veil, your life is the test, carry a good change, shadow twin, better overnight, split and merge, rewind. Code in `keeper/`, one page per layer in `docs/keeper/`.
- **In this repo too:** Synapse (many Brainstems sharing one computer, docs/synapse.md) and learning a new ability from what you ask ("Learn to ...").
- **Not in this repo:** the AI Raptr phone app.
