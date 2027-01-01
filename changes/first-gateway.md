### Fixed

- On a computer without Node.js, the installer stopped at a home folder that was there already ("Node.js is required to inspect an existing home safely"). The app makes that folder at its first start, so its gateway could not be installed on a new computer. The installer now fetches Node.js first, checks it, and keeps it outside the home until it has looked at it. On Windows it also comes before the look, and without a question from Windows when nobody is asked.
