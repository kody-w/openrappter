# The tray: OpenRappter's little screen

How a person and their AI meet on the computer. This is the brand. Change it only on the owner's word, and write down why
in the Decision log at the bottom. Read with PRODUCT.md (who it is for) and CREATURE.md (how the creature behaves).

The record is a view of the screen with consent, of this small tray and never of the full machine. The tray is the only place where OpenRappter shows something by itself. What it shows there, it may
remember. Everything else on the computer stays the person's.

Since version 4 the app is a window with one chat (PRODUCT.md, Operating Context). It opens when the person opens it. This page is
about the tray: what shows under the dino, and what may show there by itself.

## 1. One small screen, owned by the creature
- The tray is a small window under the creature (menu-bar icon on a Mac, by the clock on Windows). It never becomes
  the window, a dashboard, or a settings page.
- It holds one page at a time, a rich HTML page (WKWebView on a Mac). Native AppKit draws only the frame around it
  and the creature itself.
- The page fits a phone screen at a glance: little scrolling, readable text, no machine noise. The glance door
  (glance.rs) enforces this.

## 2. Three moves, nothing else
| Move | What the person does | What the tray does |
|---|---|---|
| Call it | Hold a key | It opens with the answer, and a page if one helps. A click on the creature opens the window instead (Mac); on Windows it opens this box, with a line to type in |
| It needs you | Nothing; its tooltip says how many wait | One card: one plain sentence, a button per choice, a free-text line to steer; "Later" means quiet |
| Glance | Looks at the icon | The creature's mood is the state; no words unless clicked |

## 3. The way it looks and talks (on brand)
- Plain words, never the words model, agent, or error codes. The creature says "I". Its helpers are "helpers"; "AI" stands only
  where the person chooses who thinks for it, or must know which one answered.
- One primary button per page or card. A choice that does something waits for a press; it is never answered for the person.
- The look follows the system's light and dark mode (`color-scheme: light dark`). The creature's mood colors are the
  only brand colors: blue for listening and speaking, orange for hungry, dim for asleep.
- Each page has a `<title>` that says in a few words what it is. The record uses this title.
- Machinery (Brainstems, controllers, logs, settings) stays behind "More".

## 4. Calm by rule
- It never takes the keyboard focus or the mouse pointer. A click anywhere else closes it.
- It never pops open unasked during tests. On a Mac pages wait in line until the person clicks the creature; who wants them to
  show by themselves turns that on in the menu, and three closed in a row turn it off again.
- A newer copy of a page replaces the older one still waiting. The person sees only the latest.

## 5. Three doors before anything shows
Every page goes through these, in this order. A page that fails one is never shown.
1. **Glance** (glance.rs): it must fit at a glance. A failed page leaves a fix request for whoever made it.
2. **Worlds** (worlds.rs): this screen belongs to one of the person's worlds (the TwoWorlds map, `~/.two-worlds/map.json`,
   `"screen"`, default `personal`). A page that carries another world's marks (a client's name, a day-job project) never
   shows. The refusal names the world and a count, never the words. With no map, there is nothing to govern. This runs
   on its own, behind the scenes. The person governs it only through their own map, and only their own yes moves a
   thing between worlds.
3. **Record** (ui_page::screen_frame): a page that passed is one line in the Record (`kind: "screen"`) that points at
   the kept page by its fingerprint.

## 6. The tray's record: screen view with consent
- **What it sees:** only pages OpenRappter itself put on its own screen. It never captures the real screen, other apps,
  or other windows. Proof pictures use the app's own window id only (`screencapture -l`).
- **Why that is consent:** the person called the creature or opened the card. The page came from them asking.
- **What the AI gets:** "what did I just see?", "what did you show me this morning?" The record controller's
  `screen` action answers with the time, the title and the page's own words.
- **The person stays in charge:** the record is an open file on their computer (`~/.openrappter/record/`). The
  `forget_screen` action takes that day's pages back; the Record keeps only that a page was shown. Nothing leaves the
  machine.
- **Still to build** (needs mac_face.rs, held by lane-fix-signin): how long a page stayed open, and which button was
  pressed.

## 7. Never
- Never a screen grab beyond the tray.
- Never a page from another world.
- Never a page that would not fit at a glance.
- Never a promise on screen the app cannot keep.
- Never take the person's keyboard or mouse.

## Decision log
- 2026-12-13: written. The tray is the only screen; its record is the consented screen view. The worlds door follows
  TwoWorlds.
- 2026-12-25: this page said that the tray is the only screen. That ended with version 4: Kody, 2026-12-23, "the desktop app IS the
  app" and "EVERYTHING goes through chat just like the grail brainstem". The rules of the tray did not change.
