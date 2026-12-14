# Engineering standard

Every repo in the stack carries this same file. It says how a product is built, tested, released and supported so that
people can rely on it, not just its author. It names no product above the repo it sits in.

**The bar:** a stranger installs it on a clean machine, uses it for a year, upgrades it a dozen times, moves to a new
computer, and loses nothing. Every rule below exists to protect that.

## 1. One repo, one product, one owner
- Each layer is its own repo, with its own README, CHANGELOG, releases and site.
- `CODEOWNERS` names the owner. Every change to `main` is a reviewed PR with required checks; nobody pushes directly.
- `main` is protected: linear history, signed commits, required status checks, and branches deleted after merge.
- Every repo has the same skeleton:
  ```
  README.md  PRODUCT.md  ENGINEERING.md  LAYERS.md  CHANGELOG.md  SECURITY.md  CODEOWNERS
  contracts/      what this repo promises the layers above (versioned)
  fakes/          recorded fakes of the layers below, for fast tests
  src/  tests/  docs/adr/  runbooks/  .github/workflows/
  ```
- **Decisions:** architecture decisions go in `docs/adr/NNNN-title.md`, one per decision, and are never edited, only superseded.

## 2. Contracts are the product boundary
- Every boundary between layers is a written, versioned contract in the provider's `contracts/` folder: a JSON Schema
  for data, a CLI `--json` schema plus exit codes, and the MCP tool list. The contract is the only thing an upper layer
  may rely on.
- **Versioning:** semver. A `MAJOR` bump means a breaking change. A provider supports the previous major for at least
  two releases, warns when it is used, and lists the removal date in its CHANGELOG.
- **Tests on both sides:**
  - The provider publishes a conformance suite (`contracts/tests/`). Its own CI runs that suite against itself.
  - The consumer runs its integration tests against the provider's recorded fake *and* against the real pinned release.
  - A contract change merges only when both sides are green.
- **Lower layers that we never edit** (pinned upstream): we pin an exact commit. A nightly *drift watch* runs the
  conformance suite against upstream `main` and opens an issue in our repo on any change. We never patch upstream.

## 3. Gates on every PR (all required)
| Gate | What it checks |
|---|---|
| Build + lint | `fmt`, `clippy -D warnings` (or the language equivalent), no new warnings |
| Unit | Fast and deterministic, with no network. Core modules need ≥ 85% line coverage. |
| Contract | The repo's own conformance suite, plus consumer tests against the fakes of the layers below |
| Layer lint | Imports and calls only go downward. The repo never names a layer above it, in code or in copy. |
| Brand lint | User-facing text follows `brand/` (saying first, credits point down) |
| Privacy | No personal paths, names, private repo names, tokens or secrets in any tracked file |
| Supply chain | `cargo deny` / `pip-audit`, licence allow-list, lockfile committed, SBOM generated |
| Secret scan | GitHub secret scanning and push protection are on |
| Docs | Any change to a command, flag or contract updates the docs and CHANGELOG in the same PR |

## 4. Test pyramid
Our model is the Brainstem's own release pipeline (its `RELEASING.md`):
- `main` is production;
- every branch must pass a *preflight* on fresh **and** upgrade machines across Windows (PowerShell 5.1), macOS and Linux, running the exact bytes users will run;
- auth endpoints are blocked on purpose, to prove the install degrades gracefully;
- every release is a tag that stays reinstallable forever;
- rollback is one `git revert`.

Every layer above adopts the same bar.

1. **Unit** (seconds): pure logic, property tests for parsers (card shells, manifests, seeds) and fuzzing for anything that reads untrusted files.
2. **Contract** (seconds): see §2.
3. **Integration** (minutes): the real pinned lower layers in a throwaway HOME, never the user's.
4. **End to end** (nightly + before release), on the macOS, Linux and Windows matrix:
   - **Clean install:** start from an empty HOME and run the one-line installer. The stack must be healthy within 3 minutes.
   - **Upgrade:** install N-1 with real data, upgrade to N, and confirm nothing is lost and every answer is the same.
   - **Carry:** build an AI on machine A, export it, wipe everything, restore it on machine B, and get the same answers.
   - **Chaos:**
     - kill every process: back within 2 minutes;
     - fill the disk: fail safe, with no partial writes;
     - go offline: queue and retry;
     - corrupt a file: detect it and restore it from backup.
   - **Rollback:** force an update to fail, confirm the automatic rollback, and confirm the data is untouched.
5. **AI behaviour** (for layers that talk): judge recorded transcripts against what the product should do, and log
   each failure against the layer it belongs to (model, runtime, app, judge).

## 5. The user's data is sacred
- **The user owns it.** It lives in open formats, in places the user controls. Nothing important lives only inside an app.
- **Atomic writes** (write to a temp file, fsync, rename), and every mutating action is journaled, so `log` and `undo` always work.
- **Schemas are versioned** (`schema: N` in every state file). Migrations only go forward, are tested from every
  shipped version, and always take a backup first.
- **Backups are automatic and contain no secrets.** A restore is tested in CI on every release, not just assumed to work.
- **Secrets** live in the OS keychain or the lower layer's own store. They are never in logs, backups, exports or bug reports.

## 6. Security and trust
- **Threat model** in `SECURITY.md`, reviewed every major release.
- **Agents are code.** Only install agents whose sha256 matches the registry. Notarized or signed publishers come first,
  and anything unsigned needs the user's explicit yes. No silent network installs.
- **Least privilege:** a layer asks for only the permissions it needs, and says why in plain words.
- **Disclosure:** `SECURITY.md` gives a private reporting address, triage within 72 hours, and a fix-or-mitigate target of 14 days for high-severity issues.

## 7. Release engineering
- **Channels:** `nightly` (every green `main`) → `beta` (weekly) → `stable` (when beta has been clean for 7 days).
- **Every artifact** is built by CI from a tag, is reproducible, and is signed:
  - Sigstore/cosign for binaries, with checksums published;
  - Apple Developer ID signing plus notarization on macOS;
  - Authenticode on Windows.
  - Nothing that ships is built on a laptop.
- **Updates** are staged: 5% → 25% → 100%, with automatic halt and rollback if error reports spike.
- **Userspace never breaks:** each repo lists its *userspace* (the commands, files, layouts and contracts users and upper layers rely on). A release may fix, harden or polish. It may never change userspace, except through a contract MAJOR (§2).
- **The top layer** owns `bundle.lock`, the one set of versions known to work together. Each lower layer releases on its own schedule.
- **Every release** has a CHANGELOG entry, a migration note if needed, and a re-runnable verification command.

## 8. Operability
- **Health:** every long-running piece has a `health` / `status --json` and a `doctor` command that diagnoses and offers fixes.
- **Logs:** structured JSON, local, rotated and secret-free. `doctor --bundle` makes a redacted bug-report file.
- **Telemetry:** off by default. Opt-in only, anonymous, documented field by field.
- **Service levels** (measured by the end-to-end suite and, when opted in, by the field):
  - clean install succeeds ≥ 99%;
  - lower layer healthy ≥ 99.5% of uptime;
  - a new item is filed in < 60 s;
  - a restored AI gives 100% of the same answers;
  - no data-loss incidents.
- **Incidents:** a runbook for each alert in `runbooks/`, a blameless postmortem within 5 days, and a test that would have caught the problem.

## 9. Definition of done
A change is done only when:
- it is merged with all gates green and the docs updated;
- it has been released to at least `nightly`;
- the clean-install and upgrade end-to-end tests pass with it.
