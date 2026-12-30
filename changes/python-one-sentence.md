### Fixed
- Python: `openrappter "a sentence"` works. Before, only `--task "a sentence"` did.
- Python: without an AI, a stray word no longer starts an agent, a question is answered from the memory when the answer is there, and otherwise it says that no AI answers. What failed ends with exit code 1.
