### Fixed

- **What you have in the home folder is not taken for unsaved work on OpenRappter.** Where the home folder is itself the checkout, as `install.sh` makes it, a few files there could be offered to your own paired machines, among them questions that wait for an answer. Now only what lies in a folder of the source counts, so nothing new there can slip through. New files at the top of such a checkout are no longer offered either.
