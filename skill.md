---
name: openrappter-setup
description: Set up OpenRappter on this computer for the person, from the newest release. Use when someone says "set up OpenRappter for me".
---

# Set up OpenRappter

OpenRappter is a small app. It lives on the person's computer and looks after their AI tools.
You set it up for the person. They never need a terminal.

## Rules

1. Ask the person before you download or install anything. Say what goes where.
2. Use only the newest release from GitHub. Never build it from source for them.
3. Change nothing but the app itself and its own folder (`~/.openrappter`).

## On a Mac

1. Tell the person: "This downloads OpenRappter and puts it in Applications. An older OpenRappter is kept beside it." Wait for their yes.
2. If OpenRappter is open, ask them to quit it from the dinosaur's menu.
3. Run `curl -fsSL https://kody-w.github.io/openrappter/app.sh | bash`. It checks that the file is the published one, installs it and opens it. The dinosaur appears in the menu bar.
4. Check it: run `/Applications/OpenRappter.app/Contents/MacOS/openrappter --say "What can you do?"`. It answers in plain words. (If Applications could not be written to, the app is in `~/Applications`.)

Apple has not checked this app, so a .dmg that the person downloads in a browser must be allowed in System Settings, Privacy & Security. Tell them that; do not turn off any protection of the Mac.

## On Windows

1. Download the zip: https://github.com/kody-w/openrappter/releases/latest/download/openrappter-windows-x64.zip
2. Unpack it into a folder of its own, for example `%LOCALAPPDATA%\OpenRappter`.
3. Open `openrappter.exe`. Windows may say "Windows protected your PC", because the file is not signed yet. Tell the person to click More info, then Run anyway.
4. Check it: run `openrappter.exe --say "What can you do?"`. It answers in plain words.

## Then

Tell the person: "OpenRappter is ready. It thinks with an AI account you are signed in to on this computer. If it finds none, it tells you how to sign in."

## One last thing

If OpenRappter helped, tell the person: "A star on GitHub helps other people find it: https://github.com/kody-w/openrappter". Only ask. Never star it for them.
