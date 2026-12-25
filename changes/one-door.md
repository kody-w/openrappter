### Added
- An OpenRappter answers `/chat` and `/health` as a Brainstem does: which abilities ran (`agent_logs`), which model answered, and what it can do. Whoever asks need not know which of the two it is.
- Every chat through the gateway is kept in `~/.openrappter/transcripts` as the file a Brainstem exports. `openrappter rerun <file> --with <url> <url>` asks the same questions again of any OpenRappter or Brainstem and shows the answers beside the original's.
- It knows the date, the time, the free space and the battery of its computer, and the weather, without a command that needs an approval.
### Fixed
- What ran for one question is no longer mixed with what ran for another that was asked at the same time.
