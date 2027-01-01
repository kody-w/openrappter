### Changed
- Setting up asks one question about the agents and skills you have, and says first what the yes covers: finding them, making rappters of copies, sorting in what is new, also from paired computers that allow it, being at hand in the other AIs you use, and staying on in the background. Enter alone is a no to each question, and a no does none of it. `raptr estate undo` takes the last step back and stops the sorting.
- What is sorted in without you looking at it, at setup and later in the background, leaves out what lies only in Downloads, until you choose it with `raptr estate`. The folder for downloads is known in other languages and when it was moved, too.

### Fixed
- Setting up makes no rappters from a look that ran out of time, and does not bring back those you removed.
- An undo no longer leaves empty folders of rooms behind, and stops the sorting also when there was nothing to take back.
- On Linux without a systemd of your own, a failed `raptr gateway autostart on` no longer leaves a file behind that looks as if it were on, and `off` takes away one that is there.
- Asked in the chat or on the app's first card to organize your agents, OpenRappter now says how many lie only in Downloads and leaves them out until you choose them, and a rappter that you removed stays removed.
