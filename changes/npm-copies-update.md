### Added

- `raptr update` works for a copy that npm installed, which is what the app's window and the installer's npm way bring. The new release is fetched beside the running one, tried, moved into place and watched; if anything is worse, the old one comes back by itself. `raptr update --rollback` does it by hand.
- Such a computer asks once for each new release, on the phone too: Update, Not now, or Always. With Always, new releases are taken without asking.
- The gateway that the app's window brought follows the app to its version, except to one you said "Not now" to.
