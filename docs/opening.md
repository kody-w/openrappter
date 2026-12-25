# The opening

What a new Mac shows first. It gets OpenRappter ready to hear you, think, see your screen and type for you, and lets
you try each one. It takes a few minutes, and you can skip every step.

## The steps

1. **Talk, and it gets done.** What it is, in one sentence.
2. **Let me hear you.** One button. macOS asks twice: for the microphone, and for turning speech into words.
3. **Say "Wake up".** Proof that it hears you. The words are recognized on your Mac, and nothing said here goes to an AI.
4. **Choose who thinks for me.** An AI you are signed in to already, GitHub Copilot, or Apple's own on this Mac.
5. **Let me help on screen.** Two lists in System Settings: Accessibility (click and type) and Screen Recording (see
   your screen). The window makes way for a small tile. Drag it into the list, or press it to see the app in Finder and
   use the + below the list. It notices when the switch is on.
6. **Call me from anywhere.** Hold Option and Space. If another program has those keys, it shows the menu bar instead.
7. **Three things to try**, only those you allowed: ask, let it look, let it write.
8. **I'm ready when you are.** What is on, what is off, and whether it opens at login.

## Its rules

- It shows by itself only on a Mac where OpenRappter was never opened. After an update nobody sees it.
- It never takes the keyboard. macOS is asked only after you press a button.
- What you put off is not asked for again. The menu has it: "Turn on access" or "Finish setting up".
- If macOS takes something away later, one card says so, with the same tile.
- Closed or restarted, it goes on at the same step. That is kept in `~/.openrappter/onboarding/opening.json`.
- Before it asks for Accessibility or Screen Recording, it removes its own old entry from that list (`tccutil reset`,
  only for its own bundle id, once per run). An entry left from an older copy looks switched on and does nothing.
- macOS tells a program about screen access only when that program starts. If you do not choose "Quit & Reopen",
  OpenRappter starts itself again once and goes on from there.

## For builders

The plan is `src/opening.rs`, the Mac part `src/mac_opening.rs`, the page `ui/opening.html`. `scripts/proof-opening.sh`
runs it in the real window with four throwaway homes at once, without asking macOS for anything. The order of the steps
and the tile come from [Opensky](https://github.com/saadkamal/opensky) (MIT, see `NOTICE`).
