# Fieldnotes MCP Assistant

A small web app that connects to several MCP servers, discovers their tools, and lets a local Ollama model call those tools to answer questions. It supports local **stdio** servers and remote **Streamable HTTP** servers.

## Run it

1. Install [Ollama](https://ollama.com/download) and Node.js 20 or newer.
2. Pull a tool-capable model: `ollama pull qwen3:8b` (or use a smaller `qwen3:4b` model if your computer has limited memory).
3. Copy `.env.example` to `.env`. The defaults use `http://127.0.0.1:11434` and `qwen3:8b`; set `OLLAMA_HOST` or `OLLAMA_MODEL` there if needed. No cloud API key is required.
4. Copy `mcp-servers.example.json` to `mcp-servers.json`. It is preconfigured with free weather, stock market, cricket statistics, and internet search tools. On Windows the commands use `cmd.exe` to launch `npx`.
5. Run `npm install`, then `npm start`.
6. Open `http://localhost:3000`.

The included servers do not need separate API keys. Weather is backed by free public weather data; stocks use Yahoo Finance (unofficial and potentially delayed); cricket uses a bundled snapshot of IPL, MLC, WPL, and T20 World Cup statistics (not live scores); internet search uses free web search engines. For current cricket scores, ask the assistant to search the internet. Do not commit `.env` or credentials in the server config.

The chat backend discovers MCP tools on startup, sends their schemas to Ollama, executes requested tool calls, and returns the final answer with the tools used. Ollama must be running and the selected model must support tool calling. Restart the app after changing `mcp-servers.json`.

## Notes

- Keep this app bound to localhost unless you add authentication; it can run tools with the permissions of the account running Node.
- The model runs locally through Ollama. Only MCP server requests and any external data lookups leave your machine.
- If a server fails to start, the app logs the connection error and continues with the other configured servers.
