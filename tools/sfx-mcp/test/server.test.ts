// The real MCP handshake over stdio: proves the server speaks the protocol and keeps stdout clean.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeWav } from "../src/audio.ts";
import { sineGlide } from "./helpers/signals.ts";

const tmp = mkdtempSync(join(tmpdir(), "sfx-server-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("stdio server: lists the 7 tools and answers sfx_measure", async () => {
  const wav = join(tmp, "glide.wav");
  await writeWav(wav, [sineGlide(264, 120, 0.25)]);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({ command: "bun", args: [join(import.meta.dir, "..", "server.ts")], stderr: "ignore" }));
  try {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["sfx_fetch_freesound", "sfx_generate", "sfx_in_context", "sfx_listen",
      "sfx_measure", "sfx_rank", "sfx_search_freesound"]);
    const rank = tools.find((t) => t.name === "sfx_rank")!;
    expect(Object.keys(rank.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(["role", "candidates", "reportPath", "context"]));

    const res = await client.callTool({ name: "sfx_measure", arguments: { path: wav } });
    expect(res.isError).toBeFalsy();
    const m = JSON.parse((res.content as { text: string }[])[0]!.text);
    expect(m.pitch.pitched).toBe(true);
    expect(m.pitch.glideSemitones).toBeLessThan(-12);

    const bad = await client.callTool({ name: "sfx_measure", arguments: { path: join(tmp, "missing.wav") } });
    expect(bad.isError).toBe(true);
  } finally {
    await client.close();
  }
}, 30_000);
