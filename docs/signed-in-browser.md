# Your signed-in Chrome

`Browser` normally drives a separate browser that is signed in to nothing. With `signed_in` it uses your own Chrome, so it
can work on sites where you are signed in. It never sees or asks for a password.

## Once, at that computer

1. Ask OpenRappter to set up the signed-in browser (`Browser`, action `setup`). It puts the
   [RAPP Copilot in Chrome](https://github.com/kody-w/rapp-copilot-in-chrome) extension in `~/.rappter-chrome/extension`,
   one fixed version, each file checked.
2. In Chrome: `chrome://extensions`, **Developer mode**, **Load unpacked**, that folder.
3. Sign in to the sites you want used.

Chrome shows "started debugging this browser" while a file is attached or the YouTube form is filled in.

## What it asks

| What | Card |
|---|---|
| Look at pages, open one | Once, or for the session |
| Fill in a form | Once, or for the session |
| **Click** | Every time, with what is filled in on the page: a click can send, buy or post as you. If the page changed since, nothing is clicked |
| **Upload to YouTube** | Every time, with the title, channel, who can see it, and whether it is for kids |

The last two are cards of class `publish`. The [stand-in, auto-approve](stand-in.md) and `approvalPolicy: full` never answer those.

Your own tabs are left alone unless one is named. The connection stays on this computer, exists only while something is
being done, and both sides prove they know the token in `~/.rappter-chrome/token`. More than one paired browser: put the
one to use in `~/.rappter-chrome/config.json` as `browser_instance`.

## Uploading to YouTube

"Upload `~/Movies/egg.mp4` to my channel, public, not made for kids." After **Allow** on the card it opens YouTube Studio
in a new tab, fills in the form, waits until the file has arrived, posts, and gives you the link.

What it posted is in `~/.openrappter/youtube/`, one file for each video, by its content, so asking twice does not post twice.
If it broke off just while posting, it says so and does not try again by itself: look in Studio, then remove the file it names.
