# The opening

What a new person meets first, in a terminal: `raptr onboard`. The installer goes straight into it.

1. **It finds something to think with, by itself.** A GitHub sign-in that is there, then a model that runs on this computer, then one that your [pack](pack.md) lends. When there is a sign-in and a model, the model steps in whenever the cloud is out. Only when there is nothing does it ask: your GitHub account, a [model on this computer](local-model.md), or not now.
2. **"What can I do for you?"** You say one thing, and it is done. Enter alone asks how this computer is doing. If one model does not answer, the same question goes to the next; you never type it twice.
3. **What you have already.** It says what it would do with the agents and skills you have, and asks once. With your yes it finds them, makes [rappters](estate.md) of copies, sorts in what is new from then on, also from paired computers that allow it, and stays on in the background, also after a restart. What lies only in Downloads it leaves out and says so, as it may be somebody else's. When you use Claude Code or another AI, the same yes covers being at hand there. Enter alone is a no. `raptr estate undo` takes the last step back and stops the sorting; `raptr estate keep off` only stops it.
4. **Shall I stay on?** Only when you said no to the third.

Then it ends. Ctrl-C ends it anywhere, and `raptr onboard` goes on.

`raptr onboard --more` has what can wait: iMessage, the menu bar app, a tip a day. `raptr onboard --remote` signs in from your phone.

## Its rules

- Nothing is asked before something needs it, and nothing is switched on that you were not asked about.
- It says "I think with …" only for what it found, and never claims that something is done before it is.
- No file names, ports or keys. Whoever wants those finds them in `raptr --status`.
- A first install asks for no sign-in before the opening. `--no-onboard` and `--no-prompt` leave the opening out, and an update never goes through it again.
- The first answer about your computer rests on numbers measured there, not on a guess of the model.

The order and most of the rules come from the opening of the desktop app. The words and the order are in `typescript/src/opening/opening.ts`, which knows no terminal and no network, so that `opening.test.ts` can go through it; `here.ts` beside it is the real terminal and the real computer.
