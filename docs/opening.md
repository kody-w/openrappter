# The opening

What a new person meets first, in a terminal: `openrappter onboard`. The installer goes straight into it.

1. **It finds something to think with, by itself.** A GitHub sign-in that is there, then a model that runs on this computer, then one that your [pack](pack.md) lends. When there is a sign-in and a model, the model steps in whenever the cloud is out. Only when there is nothing does it ask: your GitHub account, a [model on this computer](local-model.md), or not now.
2. **"What can I do for you?"** You say one thing, and it is done. Enter alone asks how this computer is doing. If one model does not answer, the same question goes to the next; you never type it twice.
3. **What you have already.** With your yes it looks for the agents and skills on this computer, and with another yes it makes [rappters](estate.md) of them.
4. **Shall I stay on?** With your yes it runs in the background and comes back after a restart.

Then it ends. Ctrl-C ends it anywhere, and `openrappter onboard` goes on.

`openrappter onboard --more` has what can wait: iMessage, the menu bar app, a tip a day. `openrappter onboard --remote` signs in from your phone.

## Its rules

- Nothing is asked before something needs it, and nothing is switched on that you were not asked about.
- It says "I think with …" only for what it found, and never claims that something is done before it is.
- No file names, ports or keys. Whoever wants those finds them in `openrappter --status`.
- A first install asks for no sign-in before the opening. `--no-onboard` and `--no-prompt` leave the opening out, and an update never goes through it again.
- The first answer about your computer rests on numbers measured there, not on a guess of the model.

The order and most of the rules come from the opening of the desktop app. The words and the order are in `typescript/src/opening/opening.ts`, which knows no terminal and no network, so that `opening.test.ts` can go through it; `here.ts` beside it is the real terminal and the real computer.
