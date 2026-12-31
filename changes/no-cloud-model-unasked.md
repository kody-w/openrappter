### Fixed

- With only the address of a local model server and no name, OpenRappter takes the first model there that can hold a conversation, and never one of Ollama's cloud. When there is no other, it says which names there are.
- `raptr local setup --model` refuses a model of Ollama's cloud, which cannot be downloaded, and says how to use it.
- The app no longer lists a model of Ollama's cloud as a helper on this computer.
