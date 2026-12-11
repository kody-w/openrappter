# OpenRappter's local RAR: digests

A **digest** is a product OpenRappter takes in, packaged as one Brainstem controller. It follows
[CONTROLLERS.md](../CONTROLLERS.md) and
[The Brainstem Controller Pattern](https://kody-w.github.io/brainstem-controllers/paper.html):

- **One product, one controller.** `digests/<name>/<name>_agent.py` holds the product's pin and every action.
  `test_<name>_agent.py` holds the tests those actions must pass.
- **OpenRappter is not changed.** An installed digest sits in `~/.openrappter/controllers/<name>/`, where the
  controller shelf finds it, so chat can use it at once.
- **Removing it disconnects the product.** Deleting that folder is the whole uninstall. The digest's watcher notices
  and stops the digest's own copy of the product.

```sh
python3 rar/rar.py list
python3 rar/rar.py check herd       # its tests, where it sits
python3 rar/rar.py install herd     # tests first; the passing run is kept as its proof/
python3 rar/rar.py uninstall herd   # stops it, deletes the folder
```

| Digest | Product | What it gives OpenRappter |
|---|---|---|
| `herd` | [herdr](https://herdr.dev) 0.9.5, Apache-2.0 | Runs and watches every coding helper (Claude Code, Codex, Copilot CLI, Gemini CLI and more). A question a helper asks becomes a card that only the person answers. |

This catalog uses the shape of RAR's [private RAR template](https://github.com/kody-w/RAR/tree/main/private-rar-template)
(`rar.config.json`, role `local`, namespace `@openrappter`). A digest can also go to public RAR the usual way, as one
agent file.
