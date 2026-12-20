# Security

## Reporting
Report a vulnerability privately through GitHub: **Security → Report a vulnerability** on this repo
(private vulnerability reporting). Please don't open a public issue. We triage within **72 hours** and aim to fix or
mitigate high-severity issues within **14 days**.

## Threat model (reviewed every major release)
RarKeeper runs as the user, on the user's computer, and touches the user's AI: their RAR, their Brainstem's agents,
soul and memory. What it protects, and how:

| Threat | Protection |
|---|---|
| Running an agent someone tampered with | Agents are code. Summon and install only accept a file whose sha256 matches its registry entry; anything else is refused. Unsigned or un-notarized publishers need the user's explicit yes. |
| Leaking secrets | `.env`, `.copilot_token` and secret-looking files or contents are never read into, copied to, logged in, backed up to or carried in anything RarKeeper writes. CI runs a privacy grep and secret scanning on every change. |
| Tampering with the lower layers | RarKeeper never edits the Brainstem's kernel or its installer. The installer is pinned by commit and sha256 and run unmodified; RAPP's card code is pinned the same way. |
| Losing the user's data | Atomic writes, a journal for every change (`log`, `undo`), backups before every update with automatic rollback, and originals never moved or deleted when filing. |
| Over-reach | No network listener: RarKeeper never binds a port. It talks only to `127.0.0.1` for the Brainstem and to GitHub through the user's own `gh` sign-in. Files only into a RAR the user owns; anyone else's gets a draft pull request. |
| Supply chain | `Cargo.lock` committed, `cargo deny` (advisories, licences, sources) on every PR, an SBOM per release, and release binaries signed with Sigstore cosign plus published checksums. |

## Supported versions
The latest release, and the previous major for two releases after a new major ships.
