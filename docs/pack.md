# OpenRappter Pack

**One raptor answers. A pack gets it done.**

OpenRappter is now called OpenRappter Pack. One helper can answer a question; a pack of helpers, each doing its part
and checking each other, gets a job finished. The new name says what it already does.

## The pack words

These words appear only where they make something clearer (the About card, this page). Cards and menus keep plain words.

- **alpha**: the helper you talk to. It decides who does what.
- **scouts**: the helpers that go out and do the work.
- **watchers**: the helpers that check the work before you see it.
- **den**: this computer, where everything it keeps stays.

## Where the name shows

- The app's name in Finder, the menu (`About OpenRappter Pack`, `Quit OpenRappter Pack`) and the icon's tooltip.
- The About card: the name, the tagline, the pack words and the version.
- `openrappter --version` and `openrappter --help` start with the name and the tagline.
- Page windows and the Windows tray icon.
- The icon: a small pack of raptors, the alpha in front (`assets/icon/pack.svg`; `scripts/build-icon.sh` makes the
  `.icns` the Mac build uses).

## Updating from OpenRappter

Nothing to do. To keep every install working, these stay as they were:

- the app folder `OpenRappter.app` and the bundle id `com.airaptr.openrappter` (updates replace the app in place,
  and macOS keeps the permissions you already gave it);
- the program name `openrappter` and every command;
- the home folder and everything saved in it;
- the release file names and the Windows start-at-sign-in entry.

Finder shows the new name because the app's display name changed; the folder on disk is the same.

![The About card](pack-about.png)
- [Improve: the frame-level improvement loop](../packs/improve/README.md): `openrappter --improve`
