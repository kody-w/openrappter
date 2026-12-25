# The creature: how OpenRappter lives with you

**A virtual living computer: a Tamagotchi that does your work, so you never have to use technology again.** (Kody, 2026-12-05)
You look after it a little; it looks after everything else. Its moods are the work happening.

Kody, 2026-12-05: "it should still feel like a autonmous creature living on my computer instead of just a chat bot".
Base design: the open-source OpenRappter (kody-w/openrappter): a creature in the notch, three hold-keys, one-action cards.
Free tuition: Tamagotchi feels alive by changing state without demanding anything; Clippy was hated for speaking first.

## Where it lives
- Mac: the menu bar, beside the notch. Windows: by the clock. Always visible and small; its window with the chat opens when you click it.
- It has a name you give it, and a color and posture that are its mood.

## Its moods (one look each, a word under it)
| Mood | When | Look |
|---|---|---|
| asleep | nothing going on | dim, still |
| listening | a key is held | ears up, blue |
| thinking | working on your ask | moving |
| speaking | answering | blue, words in the notch |
| needs you | a card waits | just the dino in the bar (Kody, 2026-12-23), no mark and no count; "needs you" is in the tooltip and on the card itself |
| hungry | can't think (not signed in, no mind) | orange, says why in its own voice |
| busy on its own | doing a job you gave it earlier | slow pulse, a word on what |
| little life | idle moments: yawning at night, waking in the morning, proud when a job lands, curious when it noticed something | small animation, no sound, no words unless clicked |

The figure is a small dinosaur in the menu bar.

## How you reach it (three hold-keys on a Mac; on Windows one types so far)
- Hold ⌥ Space: it listens, thinks, answers out loud and in the notch.
- Hold ⌃⌥ Space: it types what you said into the app you are in.
- Hold ⇧⌥ Space: it reads the window in front of you and answers about it.
- Click it: the window with the chat, to type or to talk. Typing is one way in, not the product.

## What it does on its own (alive, never loud)
- It keeps doing jobs you gave it and shows "busy on its own" while it does.
- It notices (its senses) and keeps a short line ready; it never pops open or speaks unasked. You see it in its posture; click to hear it. Unread lines expire in an hour.
- Morning check-in only if you turned it on; one line, one button, stoppable.
- Its notebook of what it remembers is yours to open and fix.

## Open questions for Kody (from the stack sweep)
1. A card left alone (settled on 2026-12-25): a note is filed after 30 seconds, and a choice that does something waits for a press. Only another program's question without an action goes on with what that program recommended, after 10 minutes.
2. Memory: two stores today (FactBook .txt and the Brainstem's memory.json). Proposal: one notebook, the Brainstem's memory.json.
3. Wildhaven still reaches devices by its own route. Proposal: it goes through this creature's cards only.

## How it asks
- One card at a time, one plain sentence, a button per choice (Allow once, No, Always; Later means quiet).
- Every card also takes a free-text line to steer it (Kody, 2026-11-25: "there should be where I can type in freetext to steer here").
- A card never takes the keyboard.
- No need is invented. Speaking up is earned: interruptions only go down.

## Never
- A dashboard or a settings page up front; a window nobody opened.
- A promise on screen it cannot keep (a key that is not built).
- Popping up during tests or unasked.

## Its mind is borrowed
OpenRappter ships no model. Any AI on the computer can step in and be its mind: the creature and its Brainstem hold the
body (moods, cards, memory, agent files, jobs); the AI that is present does the thinking through one plain turn protocol
(the kernel asks, the AI answers or calls an agent). With no AI present it sleeps, and jobs wait as files.
A signed-in Brainstem is one AI that can fill the slot, never a requirement.

## Underneath (the person never sees this)
It is the device's front door (five levels, level 2). It talks to its Brainstem only through /health and /chat; every
ability is an agent file; needs are files in ~/.openrappter/needs; senses are files in ~/.openrappter/senses; talks are
saved in ~/.openrappter/chats. Wildhaven lives inside it and reaches the device only through it.

## The killer apps
1. **Do it for me.** Say one job; it goes busy on its own, does it, turns proud, one card: result, Open, Undo, a line to steer. You never open an app.
2. **Night shift.** Off until turned on. Overnight it tidies one folder (Downloads first). Morning card: "Filed 42 things", Undo. Never deletes; every move has a receipt.
