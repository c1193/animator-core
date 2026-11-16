#!/usr/bin/env bun
/**
 * CLI for the same tools the MCP server exposes:
 *   bun tools/sfx-mcp/cli.ts <tool> --json '<args>'      (tool: sfx_measure or measure, ...)
 *   bun tools/sfx-mcp/cli.ts <tool> --json -             (args JSON on stdin)
 *   bun tools/sfx-mcp/cli.ts list                        (tools and their arguments)
 * Prints the result as JSON on stdout; errors go to stderr with exit code 1.
 */
import { z } from "zod";
import { callTool, TOOLS } from "./src/tools.ts";

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === "list" || name === "--help" || name === "-h") {
    for (const t of TOOLS) {
      console.log(`${t.name}  ${t.title}\n  ${t.description}`);
      console.log(`  args: ${JSON.stringify(z.toJSONSchema(z.object(t.shape)).properties)}\n`);
    }
    return name ? 0 : 1;
  }
  const i = rest.indexOf("--json");
  let raw = i >= 0 ? rest[i + 1] : "{}";
  if (raw === undefined) throw new Error("--json needs a value ('<json>' or - for stdin)");
  if (raw === "-") raw = await Bun.stdin.text();
  let args: unknown;
  try {
    args = JSON.parse(raw);
  } catch (e) {
    throw new Error(`--json is not valid JSON: ${(e as Error).message}`);
  }
  const out = await callTool(name, args);
  console.log(JSON.stringify(out, null, 2));
  return 0;
}

main(process.argv.slice(2)).then((code) => process.exit(code), (e: unknown) => {
  console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
