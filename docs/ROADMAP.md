# OpenRappter: long-term design and roadmap

Written 2026-12-08. Builds on PRODUCT.md and CREATURE.md; where they disagree, they win.

## The one idea

OpenRappter is the **userland global Brainstem for nontechnical people** (Kody, 2026-12-08). Technical people run
the grail and Brainstems themselves. Everyone else gets the same powers through one creature per device: they never
see a Brainstem, a terminal, a file or a setting. "Imagine a tamagotchi that did your work so you didn't have to use
technology ever again" (Kody, 2026-12-05).

The bar for every change: **can a nontechnical person get this power with zero setup, in plain words or one button?**

## The design (what never changes)

1. **One Rust core, a thin native face per system.** AppKit on Mac, Win32 on Windows, later GTK or the tray on
   Linux. No web view, no Electron, no Tauri (decided 2026-12-08: ~10 MB idle, 0.1–0.2% of a core today). Borrow
   only what Tauri does well (bundling, signing, updating), built natively.
2. **No model of its own.** The mind is a slot: a signed-in Brainstem by default, or whatever AI is present.
3. **The grail is untouched.** OpenRappter pins the kernel by SHA and adds everything in userland (agent files,
   sidecars). Never break the `agent.py` + `/chat` contract.
4. **Three moves only.** Call it (hold a key or click), it needs you (one card, one plain sentence, a button per
   choice), glance at it (its look is the state). Quiet by default; "Later" means never.
5. **Your stuff is yours and never at risk.** Talks, memory, name and cards are plain files on your computer.
   Updates are all-or-nothing and undo in one step. Paid = sync between your devices, never custody.
6. **Voice is safe.** It never talks over you, never hears itself, and never takes a spoken "yes" for anything
   that sends, spends or deletes; only the button counts.
7. **Proven by real asks.** Every release passes the live ask suite (today 23 of 23) and a clean-machine install.

## The roadmap

Each stage ships only when its proof passes on a machine that did not build it.

### Stage 1: Anyone on a Mac can have it (next)
- Signed, notarized `.dmg`: drag to Applications, starts with the Mac, updates itself, keeps your stuff.
- Brings its own Brainstem: kernel and runtime bundled; sign-in is one button with the Copilot account.
- Hold-a-key-and-talk in Rust (ears), so tonight's voice work is heard.
- Release 3.4.0 from `companion-rust` (naming, memory you can see and fix, check-in, quiet, CPU guard).
- **Proof:** a stranger on a clean Mac goes from download page to a named creature answering out loud in under
  2 minutes, timed and recorded.

### Stage 2: Windows the same
- Signed installer (MSIX or signed setup) so SmartScreen does not block it; tray icon, same card and box.
- Same bundled Brainstem, same updater, same ask suite.
- One download page that picks the right file for your computer.
- **Proof:** the same 2-minute stranger test on a clean Windows PC; ask suite N of N there too.

### Stage 3: It runs your helpers for you
- "Get me a helper for my email" adds and wires an agent file or Brainstem, with one OK card.
- OpenRappter manages the other helpers through their own Brainstem controllers (ruling 2026-11-27).
- Find, Tidy and the Record (local, exportable) in plain words: "what's running?", "switch off what I'm not using".
- **Proof:** a nontechnical person adds, uses and removes a helper without help; Tidy undo works 1 of 1.

### Stage 4: One creature across your devices
- Your Mac, your Windows laptop and your phone (AI Raptr) share one memory and name: "bring my creature" on a
  new computer brings everything.
- Wildhaven spans devices inside OpenRappter; it never controls a device itself (five levels).
- This is the paid part: sync between your own devices, never custody of your stuff.
- **Proof:** a fact fixed on the Mac is right on the phone within a minute; a new computer is set up by one ask.

### Stage 5: Linux and the long tail (backlog, by ruling 2026-12-04)
- AppImage or Flatpak, tray face, same core and suite.
- Accessibility: screen reader, large type, people with learning differences tested directly.

## Lessons we take from who came before

- **Signal / 1Password:** one core, native shell per system; signing and auto-update matter more than the UI,
  because people quit at the "unidentified developer" warning.
- **Sparkle (Mac apps):** small signed updates that never ask; always keep the last good version to roll back.
- **iPhone:** Unix made invisible; one button, nothing to manage.
- **Air traffic control and pilots' radio:** short spoken lines, rate-limited, read back before acting, never a
  spoken yes for what cannot be undone.
- **Linux kernel:** never break userspace; old paths keep working; remove only on a schedule.

## Decisions waiting on Kody

1. "Helper" in place of "AI" on screen: right word?
2. Should "what do you remember" also show and fix the Brainstem's own hidden memory?
3. The notebook and sync: open in this public repo, or kept private as the paid part?
4. Apple Developer ID and Windows signing certificate: whose account pays for them?

## The line: free and paid (drawn 2026-12-08)

**Free, in this public repo:** everything one person needs on one computer. Ask, name, memory you can see and fix,
cards, quiet, voice, the check-in, the controller shelf, Find, Tidy, the Record (local, exportable), installers,
updater, and the empty unlock slot.

**The keeper moved in (2026-12-11):** "It evolves" (your helpers get better on your own work, with Undo), privacy
veil, shadow twin, rewind, split and merge, and kept chats are now part of this repo (`keeper/`, `docs/keeper/`).
Still private: Synapse, the phone app, night school, and later sync across your devices.

**How paid unlocks:** one app for everyone. A paying person is given read access to the private repo on GitHub. In
the free app they press "Unlock more" and sign in with GitHub; the app checks that access, downloads the paid pack
from that repo's latest release, checks its fingerprints and runs it beside the app. Losing access unloads the pack;
the free app keeps working and their own data is never touched. The paid pack only adds; it never changes how the free
app behaves.
