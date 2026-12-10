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
3. Do not change anything outside the app's own folder (`~/.openrappter`).

## On a Mac

1. Download the app: https://github.com/kody-w/openrappter/releases/latest/download/OpenRappter-mac.dmg
2. Open the file. Copy `OpenRappter.app` into Applications.
3. Open OpenRappter from Applications. The creature appears in the menu bar.
4. Check it: run `/Applications/OpenRappter.app/Contents/MacOS/openrappter --say "What can you do?"`. It answers in plain words.

The app is signed and notarized, so macOS opens it without a warning.

## On Windows

1. Download the zip: https://github.com/kody-w/openrappter/releases/latest/download/openrappter-windows-x64.zip
2. Unpack it into a folder of its own, for example `%LOCALAPPDATA%\OpenRappter`.
3. Open `openrappter.exe`. Windows may say "Windows protected your PC", because the file is not signed yet. Tell the person to click More info, then Run anyway.
4. Check it: run `openrappter.exe --say "What can you do?"`. It answers in plain words.

## Then

Tell the person: "OpenRappter is ready. To let it think, open its menu and choose Sign me in."

## One last thing

If OpenRappter helped, tell the person: "A star on GitHub helps other people find it: https://github.com/kody-w/openrappter". Only ask. Never star it for them.
