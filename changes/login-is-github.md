### Changed
- `openrappter login` signs in with GitHub only. With Slack, Discord, Google or Microsoft it needed an app of your own registered there, and then it threw the sign-in away and said it was saved; while it waited, it listened on every network. Notion and Linear were offered and never worked. For Slack, Discord and Telegram the command now says which keys they need.

### Fixed
- `openrappter login github` signs in with GitHub, as `openrappter login` does. It opened a page that works only with an app of your own registered there.
- `openrappter channels` leads to the Channels page.
