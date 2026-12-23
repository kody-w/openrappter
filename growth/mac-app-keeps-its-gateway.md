# The Mac app brings its gateway back when it ends, and "start at login" works

## Why
When the gateway the app started ends, `ProcessManager` goes on saying `running`: `start()` then answers `alreadyRunning`, so not even
pressing Start helps, and the owner has to quit the app. And "start at login" in the settings runs `openrappter service install`, a
command that does not exist any more. An app that needs hands on its Mac is a wait for the owner (docs/remote-first.md).

## Done when
- When a gateway the app started ends without being asked to, the app starts it again and connects, with a growing pause between tries
  and a limit, and then says in one line that it gave up. Tests in `macos/Tests` show the return, the pause and the limit.
- Pressing Start after the gateway ended starts one. A test shows it.
- One that the owner stopped stays stopped, and a gateway the app did not start is never ended or replaced by it. Tests show both.
- "Start at login" does what it says with a command that exists (`openrappter gateway autostart`), and turning it off undoes it. A test
  holds the words the app uses against the commands there are.
- `tests/mac/app-starts.sh` ends the gateway with SIGKILL and sees it answer again, on the Mac that runs it every night.

## Leave alone
- An update or a lease that ends the gateway on purpose: the app waits for that one to come back and starts none beside it.
- What the app shows and may do otherwise, its signing and its release.
