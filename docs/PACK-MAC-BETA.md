# OpenRappter Pack: Mac beta

`OpenRappter Pack.app` is one window: the Pack view of `~/.openrappter/synapse`. With no Brainstems yet it opens on
the starter-pack picker; picking a pack installs its rooms and shows the pack's first answer in the same window.
It runs on 127.0.0.1 on a free port (never 7071) and needs no account or network.

## For beta testers

```sh
curl -fsSL https://raw.githubusercontent.com/kody-w/openrappter/main/packaging/install.sh | bash
```

Installs into `~/Applications` (no admin password) and opens it. Remove it with `packaging/uninstall.sh`
(`--data` also removes the rooms the starter packs made, after asking; your other Brainstems stay).

The starter packs run on Python 3. Unless the build ships its own Python (`PYTHON_BUNDLE`, below), macOS asks once
to install the Command Line Tools the first time a pack starts.

## Update check (off by default)

Put `{"update_check": true}` in `~/.openrappter/pack/settings.json`. On each launch the app then asks GitHub which
release is newest (one request, nothing sent about you), writes `~/.openrappter/pack/update.json` and shows
"Update available" in the window. It never downloads or installs anything.

## Building

```sh
packaging/build-pack-app.sh                       # dist/OpenRappter Pack.app + dist/OpenRappter-Pack-<v>.dmg (+ .sha256)
packaging/fresh-install-test.sh dist/OpenRappter-Pack-<v>.dmg dev
```

Owner inputs (environment only; nothing secret is in the repo):

| Input | What | Without it |
|---|---|---|
| `CODESIGN_IDENTITY` | "Developer ID Application: Name (TEAMID)" in the login keychain | ad-hoc signed: runs on the building Mac only |
| `NOTARY_PROFILE` | `xcrun notarytool store-credentials <profile> --apple-id … --team-id …` (app-specific password stays in the keychain) | not notarized: Gatekeeper blocks a downloaded copy (the installer then clears quarantine for this app only) |
| `UNIVERSAL=1` | arm64 + x86_64 (`rustup target add x86_64-apple-darwin aarch64-apple-darwin`) | this Mac's chip only |
| `PYTHON_BUNDLE` | a standalone CPython folder (`bin/python3` inside), e.g. python-build-standalone `install_only` | packs use the Mac's `python3` |
| `BUNDLE_ID` | default `com.airaptr.openrappter.pack` (separate from `OpenRappter.app`) | |
| `OUT` | output folder (an external drive, for heavy builds) | `dist/` |

Publishing (uploading the .dmg as `OpenRappter-Pack.dmg` on a release, which `install.sh` downloads by default)
is left to the owner.

`fresh-install-test.sh` redirects `HOME` to an empty folder, installs from the .dmg, starts the app directly (so it
never takes focus) with `--try <pack>`, times install → picker → first answer from the page's own marks
(`~/.openrappter/pack/firstrun.log`), screenshots only the app's window by its window id, then uninstalls.
