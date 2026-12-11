# The keeper

**It evolves.** Your AIs get better on your own work, overnight, with nothing personal leaving the computer, and every
change can be undone. Part of OpenRappter; one page per layer in [docs/keeper](../docs/keeper).

| # | Layer | Plain words |
|---|-------|-------------|
| 0 | Privacy veil | Your personal details never leave this computer. |
| 1 | Your life is the test | Changes are replayed against your own past chats (`openrappter --keep-chats`, the Record). |
| 2 | Carry a good change | A change that wins on one AI is tried on the others, kept only where it wins. |
| 3 | Shadow twin | A changed copy answers quietly beside the real one; takes over after winning 9 of 10; plain grail is the floor. |
| 4 | Better overnight | The idle machine runs the trials; one morning card: Keep / Undo. |
| 5 | Split and merge | A Brainstem whose chats drift into two jobs splits; an unused one merges back. |
| 6 | Rewind | Any AI's setup back to how it was on a given day. |

Rules: the grail is never edited (agent files, soul and layers only); real Brainstems are read only until a twin has
won; every change has an Undo written first; work/customer content never lands here.

Run from the repo root: `PYTHONPATH=keeper python3 -m keeper --help`. Tests: `python3 -m unittest discover -s keeper/tests -t keeper`.

## Settings

The keeper has no personal folders built in. Set them in `~/.openrappter/keeper/settings.json`
(or the file named by `KEEPER_SETTINGS`), or with environment variables, which win:

| Setting | Env var | Default |
|---|---|---|
| `brainstem_src` — Brainstem folder the throwaway copies come from | `KEEPER_BRAINSTEM_SRC` | `~/.openrappter/brainstem` |
| `stay_up` — stay-up record watched for leaks during a trial | `KEEPER_STAY_UP` | `~/.openrappter/stay-up` |
