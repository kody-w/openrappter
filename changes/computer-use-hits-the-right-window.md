### Added

- **A click can say which app it is for.** Give ComputerUse's click, double click or right click an `app`, and if another window, menu, alert or banner covers that spot nothing is clicked; it says what is in the way. Every click now reports whose window it landed on, instead of only that it was made.

### Fixed

- **Switching to an app brings its window up.** `activate_app` could pick a second copy of the app running without a window, and left the real one behind others. It now raises the copy that has a window.
- **YouTube uploads no longer stop at "We're still checking your content".** YouTube asks once more when its own checks are not done; the upload you already said yes to now goes on. When YouTube shows an error, the message includes its words.
