#!/usr/bin/env bun
/**
 * MCP server (stdio) exposing the SFX selection tools: register in .mcp.json as
 *   "sfx": { "command": "bun", "args": ["tools/sfx-mcp/server.ts"] }
 * stdout carries the protocol only; anything human goes to stderr.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import pkg from "./package.json" with { type: "json" };
import { callTool, defaultDeps, TOOLS } from "./src/tools.ts";

const server = new McpServer({ name: "sfx", version: pkg.version });
const deps = defaultDeps();

for (const t of TOOLS) {
  server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.shape }, async (args: unknown) => {
    try {
      const out = await callTool(t.name, args, deps);
      return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
    } catch (e) {
      return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
    }
  });
}

await server.connect(new StdioServerTransport());
console.error(`sfx-mcp: ${TOOLS.length} tools on stdio`);
