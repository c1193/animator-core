import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCredential } from "../src/credentials.ts";

const F = new URL("./fixtures/cred/", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "animtool-cred-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function dirWith(name: string, file: string, content: string): string {
  const d = mkdtempSync(join(tmp, name + "-"));
  writeFileSync(join(d, file), content);
  return d;
}

test("reads API_KEY from the named file only", () => {
  expect(readCredential("gemini", F).apiKey).toBe("test-gemini-123");
});

test("missing file error names the path but never a key", () => {
  try { readCredential("elevenlabs", F); throw new Error("no throw"); }
  catch (e) { expect(String(e)).toMatch(/\.elevenlabs/); expect(String(e)).not.toMatch(/test-gemini-123/); }
});

test("strips export prefix and surrounding quotes, handles CRLF", () => {
  expect(readCredential("elevenlabs", dirWith("exp", ".elevenlabs", "export API_KEY=\"el-abc=1\"\r\n")).apiKey).toBe("el-abc=1");
  expect(readCredential("gemini", dirWith("sq", ".gemini-key", "# c\n\nAPI_KEY='gm-xyz'\n")).apiKey).toBe("gm-xyz");
});

test("file without API_KEY throws naming the path, not the contents", () => {
  for (const content of ["NAME=secret-value\n", "API_KEY=\nNAME=secret-value\n"]) {
    const d = dirWith("nokey", ".gemini-key", content);
    try { readCredential("gemini", d); throw new Error("no throw"); }
    catch (e) {
      expect(String(e)).toMatch(/API_KEY/);
      expect(String(e)).toContain(join(d, ".gemini-key"));
      expect(String(e)).not.toMatch(/secret-value/);
    }
  }
});

test("ANIMTOOL_CREDENTIAL_DIR is used when dir is omitted", () => {
  const prev = process.env.ANIMTOOL_CREDENTIAL_DIR;
  process.env.ANIMTOOL_CREDENTIAL_DIR = F;
  try { expect(readCredential("gemini").apiKey).toBe("test-gemini-123"); }
  finally {
    if (prev === undefined) delete process.env.ANIMTOOL_CREDENTIAL_DIR;
    else process.env.ANIMTOOL_CREDENTIAL_DIR = prev;
  }
});

test("freesound reads API_KEY from .freesound; a missing file names that path only", () => {
  expect(readCredential("freesound", dirWith("fs", ".freesound", "API_KEY=fs-key-42\n")).apiKey).toBe("fs-key-42");
  try { readCredential("freesound", F); throw new Error("no throw"); }
  catch (e) { expect(String(e)).toContain(join(F, ".freesound")); expect(String(e)).not.toMatch(/test-gemini-123/); }
});
