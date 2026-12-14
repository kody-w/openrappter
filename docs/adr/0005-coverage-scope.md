# 5. What "core" means for the 85% coverage gate
Status: accepted

Core is the code that decides things about the user's data without touching the outside world: the RAPP check
(`src/rapp.rs`), card shedding and naming (`src/cards.rs`), the needs queue (`src/face.rs`), the MCP mapping
(`src/mcp.rs`) and the carry bundle encoding (`src/carry.rs`). These are measured with the unit and integration tests
together (`cargo llvm-cov`), and the gate fails below 85% line coverage on them. Code that drives other programs
(launchd, git, gh, installers) is covered by the integration and end-to-end suites instead.
