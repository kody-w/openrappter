### Fixed

- With only the address of a local model server and no name, OpenRappter takes the first model there that can hold a conversation, and never one of Ollama's cloud. When there is no other, it says how to choose one of those on purpose.
- `raptr local setup --model` refuses a model of Ollama's cloud, which cannot be downloaded, and says how to use it.
- Names such as "democracy-7b", or a file in a folder called "clips", no longer count as models that cannot talk.
- A new install of the app no longer lists a model of Ollama's cloud as a helper on this computer.
