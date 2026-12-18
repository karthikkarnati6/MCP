import "dotenv/config";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readFile } from "node:fs/promises";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));
const clients = new Map();
const ollamaHost = (process.env.OLLAMA_HOST || "http://127.0.0.1:11434").replace(/\/$/, "");

async function ollamaChat({ model, messages, tools }) {
  const response = await fetch(`${ollamaHost}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, ...(tools.length ? { tools } : {}), stream: false })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Ollama returned HTTP ${response.status}`);
  return data;
}

async function connectServers() {
  let config;
  try { config = JSON.parse(await readFile("mcp-servers.json", "utf8")); }
  catch { config = { servers: [] }; }
  for (const server of config.servers ?? []) {
    const client = new Client({ name: "multi-tool-assistant", version: "1.0.0" });
    try {
      let transport;
      if (server.transport === "stdio") {
        transport = new StdioClientTransport({ command: server.command, args: server.args ?? [], env: { ...process.env, ...(server.env ?? {}) }, cwd: server.cwd });
      } else if (server.transport === "http") {
        transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit: server.headers ? { headers: server.headers } : undefined });
      } else throw new Error(`Unsupported transport: ${server.transport}`);
      await client.connect(transport);
      const { tools = [] } = await client.listTools();
      clients.set(server.name, { client, tools });
      console.log(`Connected ${server.name}: ${tools.length} tools`);
    } catch (error) { console.error(`Could not connect ${server.name}:`, error.message); }
  }
}

function availableTools() {
  return [...clients].flatMap(([serverName, entry]) => entry.tools.map(tool => ({
    serverName, tool,
    // Prefixes avoid collisions when multiple servers expose the same tool name.
    functionName: `${serverName}__${tool.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64)
  })));
}

app.get("/api/status", (_req, res) => res.json({
  servers: [...clients].map(([name, entry]) => ({ name, connected: true, tools: entry.tools.map(t => t.name) }))
}));

app.post("/api/chat", async (req, res) => {
  const { message, history = [] } = req.body ?? {};
  if (typeof message !== "string" || !message.trim()) return res.status(400).json({ error: "Enter a question first." });
  const exposed = availableTools();
  const tools = exposed.map(({ tool, functionName }) => ({
    type: "function",
    function: {
      name: functionName,
      description: tool.description ?? tool.name,
      parameters: tool.inputSchema ?? { type: "object", properties: {} }
    }
  }));
  const messages = [
    { role: "system", content: "Answer clearly and accurately. Use available tools when they help answer the user's question. Never claim a tool was used unless it was called. If a tool fails, explain that briefly. Use the cricket tool for its historical and tournament statistics, but do not present its bundled snapshot as live data. For live cricket scores or current fixtures, use internet search and cite the source URLs returned. Yahoo Finance data may be delayed or unavailable; state the data timestamp when available and do not present it as investment advice." },
    ...history
    .filter(m => ["user", "assistant"].includes(m.role) && typeof m.content === "string")
    .slice(-12)
    .map(m => ({ role: m.role, content: m.content })),
    { role: "user", content: message.trim() }
  ];
  const usedTools = [];
  try {
    for (let turn = 0; turn < 6; turn++) {
      const response = await ollamaChat({
        model: process.env.OLLAMA_MODEL || "qwen3:8b",
        messages,
        tools
      });
      const assistantMessage = response.message;
      messages.push(assistantMessage);
      const calls = assistantMessage.tool_calls ?? [];
      if (!calls.length) return res.json({ answer: assistantMessage.content ?? "", usedTools });
      for (const call of calls) {
        const item = exposed.find(t => t.functionName === call.function.name);
        if (!item) {
          messages.push({ role: "tool", tool_name: call.function.name, content: "Unknown tool. Choose from the tools provided." });
          continue;
        }
        let result;
        try {
          result = await clients.get(item.serverName).client.callTool({ name: item.tool.name, arguments: call.function.arguments ?? {} });
          usedTools.push({ server: item.serverName, name: item.tool.name });
        } catch (error) { result = { isError: true, content: [{ type: "text", text: error.message }] }; }
        messages.push({ role: "tool", tool_name: call.function.name, content: JSON.stringify(result) });
      }
    }
    res.json({ answer: "I reached the tool-call limit. Please narrow the question and try again.", usedTools });
  } catch (error) {
    console.error("Chat request failed:", error);
    const unavailable = error.cause?.code === "ECONNREFUSED" || error.message?.includes("ECONNREFUSED") || error.message?.includes("fetch failed");
    res.status(unavailable ? 503 : 500).json({ error: unavailable
      ? `Cannot reach Ollama at ${ollamaHost}. Start Ollama and pull ${process.env.OLLAMA_MODEL || "qwen3:8b"}.`
      : "I couldn't complete that request. Check that the selected Ollama model is installed and supports tool calling." });
  }
});

await connectServers();
const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Multi-tool assistant listening at http://localhost:${port}`));
