# 2. Layers point down, and lower layers are never edited
Status: accepted

**Context.** RarKeeper sits on the Brainstem, which is built on RAPP. Both are someone else's to change.
**Decision.** RarKeeper depends only downward, through written contracts (`contracts/`). It never names anything
above it, never edits the Brainstem or RAPP, pins them by commit and sha256, and watches upstream nightly (an issue on
drift, never a patch). Enforced in CI by the layer lint, brand lint and contract checks.
**Consequences.** Upgrades of the lower layers are deliberate (re-pin plus green contract tests); RarKeeper can be
removed without harming the Brainstem.
