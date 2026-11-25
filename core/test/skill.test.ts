// The animtool agent skill (core/skills/animtool/SKILL.md) must stay true to the code:
// frontmatter present, every `anim <cmd>` it mentions is a real CLI subcommand (and every --flag on those
// lines is a real option), every `core/...` path it cites exists, and it carries no client content.
// The live deck manual (core/skills/animtool/DECK.md) is held to the same rules against `anim deck --help`,
// and its examples must work: every yaml example loads, every layout has one, and the scene skeleton mounts.
import { test, expect, beforeAll } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";
import { LAYOUT_NAMES, loadDeck } from "../src/deck/spec.ts";
import { FRAME } from "../src/deck/runtime/motion.ts";
import type { SlideCtx, SlideResult } from "../src/deck/runtime/types.ts";
import { gsap } from "../src/kit/util.ts";
import { createCamera } from "../src/runtime/camera.ts";
import { SAFE_AREA } from "../src/runtime/safe-area.ts";
import { findHits, loadDeny } from "./helpers/deny.ts";
import { host, textCtx } from "./kit/helpers.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)); // animationTool root
const SKILL = join(ROOT, "core/skills/animtool/SKILL.md");
const DECK = join(ROOT, "core/skills/animtool/DECK.md");
const GALLERY = join(ROOT, "core/test/fixtures/deck/gallery");

/** SKILL.md text ("" when missing, so the first test fails on the assertion, not on a read error). */
const skill = () => (existsSync(SKILL) ? readFileSync(SKILL, "utf8") : "");
/** DECK.md text, the same way. */
const deckMd = () => (existsSync(DECK) ? readFileSync(DECK, "utf8") : "");
/** What means client or personal content: the publish guard's lists (generic patterns, plus the private client and
 *  owner words when the private file is present). Hits name the line and the pattern, never the word. */
const DENY = loadDeny(ROOT);

let help = "";
let deckHelp = "";
beforeAll(async () => {
  // Same invocation as core/test/cli.test.ts: `bun core/src/cli/anim.ts …` from the animationTool root.
  const run = async (args: string[]) => {
    const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    expect(code).toBe(0);
    return out;
  };
  [help, deckHelp] = await Promise.all([run(["--help"]), run(["deck", "--help"])]);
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
  expect([...real].sort()).toEqual(["build", "check", "deck", "new", "render"]); // parsed the help, not nothing
  const md = skill();
  const cited = new Set([...md.matchAll(ANIM_CMD)].map((m) => m[1]!));
  for (const c of ["build", "check", "deck", "new", "render"]) expect(cited.has(c)).toBe(true); // documents all of them
  const unknown = [...cited].filter((c) => !real.has(c));
  expect(unknown).toEqual([]);
});

test("every --flag on an anim command line in SKILL.md is an option listed by `anim --help`", () => {
  const lines = skill().split("\n").filter((l) => /\banim(?:\.ts)?[ \t]+(build|check|new|render)\b/.test(l));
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
  expect(findHits(md, DENY)).toEqual([]);
});

// ---- DECK.md ----------------------------------------------------------------------------------------------------

/** `anim deck` subcommands from its help's Usage lines ("  anim deck build <deck.yaml> …"). */
function deckCommands(): Set<string> {
  return new Set([...deckHelp.matchAll(/^\s+anim deck ([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]!));
}
/** Every `anim deck <word>` (or `anim.ts deck <word>`) in the text. */
const DECK_CMD = /\banim(?:\.ts)?[ \t]+deck[ \t]+([a-z][a-z0-9-]*)/g;
/** The --flags on the lines of `text` that `line` matches. */
const flagsOn = (text: string, line: RegExp) =>
  new Set(text.split("\n").filter((l) => line.test(l)).flatMap((l) => [...l.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)].map((m) => `--${m[1]}`)));
const listedIn = (h: string) => (f: string) => new RegExp(`(?<![\\w-])${f}(?![\\w-])`).test(h);

/** The fenced blocks of DECK.md in language `lang`, in order. */
function blocks(lang: string): string[] {
  return [...deckMd().matchAll(new RegExp("^```" + lang + "\\n([\\s\\S]*?)^```", "gm"))].map((m) => m[1]!);
}
/** A yaml block as a deck: a whole deck (starts with meta:) as it is, a list of slides under a minimal meta. */
function asDeck(block: string): string {
  if (/^meta:/.test(block)) return block;
  const indent = /^(\s*)- id:/.exec(block)![1]!.length;
  const lines = block.split("\n").map((l) => (l.trim() === "" ? "" : `${" ".repeat(Math.max(0, 2 - indent))}${l}`));
  return `meta:\n  title: Example\n  aspect: "16:9"\n  lang: en\nslides:\n${lines.join("\n")}`;
}

test("DECK.md cites only real anim commands, and every anim deck command", () => {
  const md = deckMd();
  const unknown = [...new Set([...md.matchAll(ANIM_CMD)].map((m) => m[1]!))].filter((c) => !helpCommands().has(c));
  expect(unknown).toEqual([]);
  const real = deckCommands();
  expect([...real].sort()).toEqual(["build", "check", "narrate", "present", "script-check", "script-edit", "serve"]); // parsed the help, not nothing
  const cited = new Set([...md.matchAll(DECK_CMD)].map((m) => m[1]!));
  expect([...cited].sort()).toEqual([...real].sort()); // all of them documented, nothing else
});

test("every --flag on an anim command line in DECK.md is an option of that command's help", () => {
  const md = deckMd();
  const deckFlags = flagsOn(md, /\banim(?:\.ts)?[ \t]+deck[ \t]+(build|serve|check|narrate|present|script-check|script-edit)\b/);
  expect(deckFlags.size).toBeGreaterThan(2);
  expect([...deckFlags].filter((f) => !listedIn(deckHelp)(f))).toEqual([]);
  // narrate is cited with every flag it takes
  expect([...flagsOn(md, /\banim(?:\.ts)?[ \t]+deck[ \t]+narrate\b/)].sort()).toEqual(["--all", "--dry-run", "--force", "--quota", "--slide"]);
  // and present with both of its, script-check with both of its, script-edit with its one
  expect([...flagsOn(md, /\banim(?:\.ts)?[ \t]+deck[ \t]+present\b/)].sort()).toEqual(["--no-build", "--port"]);
  expect([...flagsOn(md, /\banim(?:\.ts)?[ \t]+deck[ \t]+script-check\b/)].sort()).toEqual(["--slide", "--times"]);
  expect([...flagsOn(md, /\banim(?:\.ts)?[ \t]+deck[ \t]+script-edit\b/)].sort()).toEqual(["--port"]);
  const videoFlags = flagsOn(md, /\banim(?:\.ts)?[ \t]+(build|check|render)\b/);
  expect([...videoFlags].filter((f) => !listedIn(help)(f))).toEqual([]);
});

test("every backticked core/ or tools/ path cited in DECK.md exists", () => {
  const paths = [...new Set([...deckMd().matchAll(/`((?:core|tools)\/[^`\s]*)`/g)].map((m) => m[1]!))];
  expect(paths.length).toBeGreaterThan(5);
  expect(paths.filter((p) => !existsSync(join(ROOT, p)))).toEqual([]);
});

test("DECK.md has a yaml example for every layout name", () => {
  const yaml = blocks("yaml").join("\n");
  const missing = LAYOUT_NAMES.filter((name) => !new RegExp(`^\\s*(?:- )?layout: ${name}\\s*(#.*)?$`, "m").test(yaml));
  expect(missing).toEqual([]);
  expect(yaml).toMatch(/^\s*(?:- )?scene: /m); // and a scene slide
});

test("every yaml example in DECK.md loads", async () => {
  const yaml = blocks("yaml");
  expect(yaml.length).toBeGreaterThan(3); // the blocks were found, not nothing
  // every block is a deck or a list of slides: nothing escapes the load below
  expect(yaml.filter((b) => !/^meta:/.test(b) && !/^\s*- id:/.test(b))).toEqual([]);
  // a deck folder: the gallery's assets and scenes, the manual's own scene skeleton and theme, placeholder clips
  const dir = mkdtempSync(join(tmpdir(), "deck-md-"));
  try {
    cpSync(join(GALLERY, "assets"), join(dir, "assets"), { recursive: true });
    cpSync(join(GALLERY, "scenes"), join(dir, "scenes"), { recursive: true });
    const scene = blocks("ts").find((b) => /export function mount/.test(b));
    expect(scene).toBeDefined();
    writeFileSync(join(dir, "scenes/flow.ts"), scene!);
    const css = blocks("css")[0];
    expect(css).toBeDefined();
    writeFileSync(join(dir, "theme.css"), css!);
    mkdirSync(join(dir, "media"));
    for (const clip of ["add-task.mp4", "long-take.mp4"]) writeFileSync(join(dir, "media", clip), "");
    // the shape the demo recorder writes (t, hold, spot; a release mark one frame after a hold)
    writeFileSync(join(dir, "media/add-task.marks.json"), JSON.stringify([
      { t: 0.516667, hold: true, spot: { x: 160, y: 200, w: 880, h: 600 } }, { t: 0.55, spot: null },
      { t: 4.65, hold: true, spot: { x: 160, y: 584, w: 880, h: 96 } },
    ]));
    const failed: string[] = [];
    for (const [i, b] of yaml.entries()) {
      const file = join(dir, `example-${i}.yaml`);
      writeFileSync(file, asDeck(b));
      try {
        await loadDeck(file);
      } catch (e) {
        failed.push(`yaml block ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    expect(failed).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the scene skeleton in DECK.md imports only the deck entry, lists its strings and has one hold per step", async () => {
  const scene = blocks("ts").find((b) => /export function mount/.test(b));
  expect(scene).toBeDefined();
  const specs = [...scene!.matchAll(/^import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]!);
  // a scene in project/<name>/scenes/ reaches core by relative path, and only through the deck entry
  expect(specs).toEqual(["../../../core/src/deck/index.ts"]);
  const dir = mkdtempSync(join(tmpdir(), "deck-md-scene-"));
  try {
    const file = join(dir, "flow.ts");
    writeFileSync(file, scene!.replace(specs[0]!, join(ROOT, "core/src/deck/index.ts")));
    const mod = (await import(pathToFileURL(file).href)) as { texts: string[]; mount(root: HTMLElement, ctx: SlideCtx): SlideResult };
    expect(Array.isArray(mod.texts)).toBe(true);
    const root = host();
    const safe = SAFE_AREA["16:9"];
    // textCtx throws on any string that is not listed: so every string the scene draws is in its texts
    const ctx: SlideCtx = {
      size: { w: 1920, h: 1080 }, aspect: "16:9", safe: { ...safe }, content: { ...FRAME.content },
      text: textCtx(mod.texts).text, camera: createCamera(root, { w: 1920, h: 1080 }), gsap, params: {}, slide: { id: "flow" },
    };
    const out = mod.mount(root, ctx);
    expect(out.tl.paused()).toBe(true);
    const steps = (scene!.match(/\.step\(/g) ?? []).length;
    expect(steps).toBeGreaterThan(1);
    expect(out.holds).toHaveLength(steps);
    expect(out.holds!.at(-1)).toBeCloseTo(out.tl.duration(), 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("DECK.md carries no client content (core stays client-free)", () => {
  const md = deckMd();
  expect(md.length).toBeGreaterThan(0);
  expect(findHits(md, DENY)).toEqual([]);
});

test("SKILL.md points a deck author at DECK.md", () => {
  expect(skill()).toContain("`core/skills/animtool/DECK.md`");
  const fm = parse(skill().match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)![1]!) as { description: string };
  expect(fm.description).toMatch(/\bdeck/i); // so a deck session loads the skill at all
});
