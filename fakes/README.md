# Fakes of the layers below

Recorded fakes for fast, offline tests (ENGINEERING.md §2). OpenRappter's tests run against these and, in the
integration job, against the real pinned releases.

| Fake | Stands in for | Contract |
|---|---|---|
| `fake_brainstem_api.py <port> <agents dir>` | the Brainstem (L1) | `contracts/brainstem-api.v1.md`: `/health`, `/chat`, `/agents` |
| `fake_rar_keeper.py` | the `rar-keeper` program (L2) | `contracts/rar-keeper.v1.json`; recorded envelopes in `rar-keeper.v1/` |

Re-record the keeper's envelopes from a real build with `RK=<path> scripts/record_keeper.sh` (it never runs `service`).
