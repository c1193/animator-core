// Task 17: the animtool agent skill (core/skills/animtool/SKILL.md) must stay true to the code:
// frontmatter present, every `anim <cmd>` it mentions is a real CLI subcommand (and every --flag on those
// lines is a real option), every `core/...` path it cites exists, and it carries no client content.
import { test, expect, beforeAll } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)); // animationTool root
const SKILL = join(ROOT, "core/skills/animtool/SKILL.md");

/** SKILL.md text ("" when missing, so the first test fails on the assertion, not on a read error). */
const skill = () => (existsSync(SKILL) ? readFileSync(SKILL, "utf8") : "");

let help = "";
beforeAll(async () => {
  // Same invocation as core/test/cli.test.ts: `bun core/src/cli/anim.ts …` from the animationTool root.
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", "--help"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  expect(code).toBe(0);
  help = out;
});

/** Subcommands from the help's Usage lines ("  anim build  <video.yaml> …"). */
function helpCommands(): Set<string> {
  return new Set([...help.matchAll(/^\s+anim\s+([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]!));
}

/** Every `anim <word>` / `anim.ts <word>` in the text (prose included: "anim <word>" must always be a command). */
const ANIM_CMD = /\banim(?:\.ts)?[ \t]+([a-z][a-z0-9-]*)/g;

test("SKILL.md exists with frontmatter name: animtool and a non-empty description", () => {
  expect(existsSync(SKILL)).toBe(true);
  const fm = skill().match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  expect(fm).not.toBeNull();
  // Parsed as YAML, as skill loaders do (an unquoted ": " inside the description would not parse).
  const front = parse(fm![1]!) as { name?: unknown; description?: unknown };
  expect(front.name).toBe("animtool");
  expect(typeof front.description).toBe("string");
  expect((front.description as string).trim().length).toBeGreaterThan(20);
});

test("every `anim <cmd>` in SKILL.md is a subcommand listed by `anim --help`", () => {
  const real = helpCommands();
  expect([...real].sort()).toEqual(["build", "check", "deck", "render"]); // parsed the help, not nothing
  const md = skill();
  const cited = new Set([...md.matchAll(ANIM_CMD)].map((m) => m[1]!));
  for (const c of ["build", "check", "deck", "render"]) expect(cited.has(c)).toBe(true); // documents all of them
  const unknown = [...cited].filter((c) => !real.has(c));
  expect(unknown).toEqual([]);
});

test("every --flag on an anim command line in SKILL.md is an option listed by `anim --help`", () => {
  const lines = skill().split("\n").filter((l) => /\banim(?:\.ts)?[ \t]+(build|check|render)\b/.test(l));
  expect(lines.length).toBeGreaterThan(0);
  const flags = new Set(lines.flatMap((l) => [...l.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)].map((m) => `--${m[1]}`)));
  const unknown = [...flags].filter((f) => !new RegExp(`(?<![\\w-])${f}(?![\\w-])`).test(help));
  expect(unknown).toEqual([]);
});

test("every backticked core/ path cited in SKILL.md exists", () => {
  const paths = [...new Set([...skill().matchAll(/`(core\/[^`\s]*)`/g)].map((m) => m[1]!))];
  expect(paths.length).toBeGreaterThan(5);
  const missing = paths.filter((p) => !existsSync(join(ROOT, p)));
  expect(missing).toEqual([]);
});

test("SKILL.md carries no client content (core stays client-free)", () => {
  const md = skill();
  expect(md.length).toBeGreaterThan(0);
  expect(md).not.toMatch(/plms/i);
});
