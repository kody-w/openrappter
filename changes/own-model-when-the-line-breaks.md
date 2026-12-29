### Fixed
- On a network that takes a question and never answers, the sign-in to GitHub Copilot waits 10 seconds instead of minutes, and then your own model answers.
- An answer that breaks off on its way is asked for once more, and then of your own model. It was an error at once.
- Without a network your sign-in to GitHub Copilot stays as it is. Another token of this computer, such as the one of `gh`, could be saved over it, and the service started signed out.
- A sign-in made on a bad line is kept, and the code you typed is not lost.
