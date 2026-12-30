# Pack end-to-end acceptance

`python3 e2e/pack_e2e.py [--model claude-opus-5.5] [--vs-single] [--repeat 3] [--company-runs 5] [--only dev,company,...]`

Needs `cargo build --release --bin openrappter --bin synapse`, the `claude` and `copilot` CLIs, and a release
`.dmg` (`PACK_E2E_DMG`, default: the newest in `dist/`). HOME is redirected to
`e2e/.runs/<stamp>/home`; no window opens, port 7071 is never used.

| Step | What it checks |
|---|---|
| install | `--version`/`--help` say Pack; `pack.py install` for every pack; `packaging/install.sh` from the .dmg (checksum, never opens the app); the starter packs inside the app |
| picker | Pack view `/api/packs` lists the packs; a POST without `X-Pack: 1` is refused; `POST /api/try/dev` makes tiles |
| onboarding | `--welcome pick` for the four kinds of help, `ask`, `hatch`, `add`, `swap` there and back, `stats` |
| packs | each starter pack's wow, with a real model doing the role work and the pack's own agents checking it; time to value = install start until the wow is met; Company = tested prototype + launch plan + claims sheet |
| Pack view / Listen | tiles = rooms, feed lines, a book opens, the Listen and Important-only controls are on the page |
| keep-chats | a real one-turn Copilot CLI session, kept once, then "nothing new" |
| uninstall | `--uninstall --dry` keeps every saved file and removes the sign-in entry; `packaging/uninstall.sh --data` removes the app and the packs' rooms but not another Brainstem |

Results: `e2e/.runs/<stamp>/results.json`.

Models: only `claude-opus-5.5` (via `claude -p`) or `gemini-4-neon` (via `gemini -p`); the model each answer reports is checked against that list.

`--vs-single` also runs one helper alone (no checker, no sandbox) on the Dev and Data tasks; results land in `single` and `per_single`.
