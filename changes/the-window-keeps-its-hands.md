### The window keeps its hands

Since one assistant answers in the window, in the terminal and on the phone, a question in the window reached one that cannot look into the calendar,
prepare a mail, make a Word file or press a button. Now the window says with each question what it can do. When the question needs one of these, the
gateway gives it back unanswered, and the window does it as before, with its own cards and its own rules for what is private. The next question tells the gateway what was said meanwhile.

- `POST /chat` takes `hands`, a list of `{ name, description }`, from any program that asks. The answer is then either as always, or `{ "handed_back": "<name>" }` with nothing done and nothing kept.
- What an ability learned here says about itself goes along only when nothing in it is private.
- When nobody in the window can think at that moment, the gateway is asked once more and does what it can.
