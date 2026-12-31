# The pack engine plug point

*OpenRappter Pack: one raptor answers. A pack gets it done.*

The app shows several Brainstems working as a pack: the live activity view, voices, each Brainstem's chats, holds,
rooms and the "verified" badge. What decides a verdict, and how the pack improves, is a **pack engine**
(`src/pack_engine.rs`).

## Interface

```rust
trait PackEngine {
    fn name(&self) -> String;
    fn verify(&mut self, claim: &Claim) -> Verdict;   // Verified | Unverified | Refuted, + reason
    fn events(&mut self) -> Vec<PackEvent>;          // for the live activity view
    fn tune(&mut self, outcome: &Outcomes) -> bool;  // how a piece of work went
}
```

- **Open engine** (built in, always available): a claim is verified only when every evidence path it names exists.
  `tune` is a no-op.
- **Local engine**: declare `~/.openrappter/pack-engine/engine.json`:

  ```json
  {"protocol": "pack-engine/1", "name": "my-engine", "command": ["python3", "engine.py"]}
  ```

  The app starts the command in that folder (only `python3`/`python` are allowed) and speaks one JSON object per
  line on stdin/stdout:

  | request | answer |
  |---|---|
  | `{"op":"hello","protocol":"pack-engine/1"}` | `{"protocol":"pack-engine/1"}` |
  | `{"op":"verify","claim":{brainstem,text,evidence[]}}` | `{"verdict":{outcome,reason,by}}` |
  | `{"op":"events"}` | `{"events":[{brainstem,kind,text}]}` |
  | `{"op":"tune","outcome":{brainstem,task,ok}}` | `{"ok":true}` |

  If the engine is missing, refuses the handshake or uses another program, the app uses the open engine. A silent
  engine yields `unverified`, never `verified`.

The app never imports engine code; it only starts a command and reads answers.

## Boundary check

`scripts/boundary_check.py` runs in CI on the lines a change adds. It knows only generic patterns (personal email
addresses, absolute home-folder paths, private key material). Extra patterns can be supplied through the
`BOUNDARY_DENY` environment variable (one regex per line) without putting them in this repo.
