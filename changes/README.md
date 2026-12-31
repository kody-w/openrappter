# Changes since the last release

One file for each change, named after it, with the lines that belong in the changelog under `### Added`, `### Changed` or
`### Fixed`. Two changes never touch the same file, so one that goes in does not put all the others in conflict and send
them back to wait for their checks: on 22 December 2026 that happened four times in one afternoon.

Do not write into `CHANGELOG.md`. At a release the files here are moved into it and removed:

```sh
python3 scripts/changes.py            # what the next release says
python3 scripts/changes.py --take-in  # into CHANGELOG.md under [Unreleased]; removes the files here
python3 app/scripts/set-version.py    # gives the app the number that typescript/package.json has
python3 scripts/changes.py --notes 3.10.0  # what the release page of that version will say
```
