// The animtool agent skill (core/skills/animtool/SKILL.md) must stay true to the code:
// frontmatter present, every `anim <cmd>` it mentions is a real CLI subcommand (and every --flag on those
// lines is a real option), every `core/...` path it cites exists, and it carries no client content.
// The live deck manual (core/skills/animtool/DECK.md) is held to the same rules against `anim deck --help`,
// and its examples must work: every yaml example loads, every layout has one, the scene skeleton mounts, and the
// icons.yaml example is one `anim deck icons` takes.
// The narration manual (core/skills/animtool/NARRATION.md) too: its commands are real and whole on their line, each
// flag is one its own command takes, its core/ paths and its links (headings included) exist, it is English, and its
// yaml blocks are the files of one deck folder that loads with the fake voice and passes the script check.
import { test, expect, beforeAll } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";
import { deckPalette, iconColors, readIconsSpec } from "../src/deck/icons.ts";
import { checkScript, findingText } from "../src/deck/narration/check.ts";
import { loadNarration, narrationClips } from "../src/deck/narration/config.ts";
import { LAYOUT_NAMES, loadDeck } from "../src/deck/spec.ts";
import { FRAME } from "../src/deck/runtime/motion.ts";
import type { SlideCtx, SlideResult } from "../src/deck/runtime/types.ts";
import { gsap } from "../src/kit/util.ts";
import { createCamera } from "../src/runtime/camera.ts";
import { SAFE_AREA } from "../src/runtime/safe-area.ts";
import { findHits, loadDeny } from "./helpers/deny.ts";
import { anchors } from "./helpers/markdown.ts";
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
  expect([...real].sort()).toEqual(["build", "check", "icons", "narrate", "present", "script-check", "script-edit", "serve"]); // parsed the help, not nothing
  const cited = new Set([...md.matchAll(DECK_CMD)].map((m) => m[1]!));
  expect([...cited].sort()).toEqual([...real].sort()); // all of them documented, nothing else
});

test("every --flag on an anim command line in DECK.md is an option of that command's help", () => {
  const md = deckMd();
  const deckFlags = flagsOn(md, /\banim(?:\.ts)?[ \t]+deck[ \t]+(build|serve|check|narrate|present|script-check|script-edit|icons)\b/);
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

test("the icons.yaml example in DECK.md is a valid icons.yaml whose colours resolve in the core palette", () => {
  // a plain fence whose first line names the file (a yaml fence would be taken for a deck by the test above)
  const examples = [...deckMd().matchAll(/^```\n(# icons\.yaml\n[\s\S]*?)^```/gm)].map((m) => m[1]!);
  expect(examples.length).toBe(1);
  const dir = mkdtempSync(join(tmpdir(), "deck-md-icons-"));
  try {
    writeFileSync(join(dir, "deck.yaml"), 'meta:\n  title: Example\n  aspect: "16:9"\n  lang: en\nslides: []\n');
    writeFileSync(join(dir, "icons.yaml"), examples[0]!);
    const spec = readIconsSpec(dir);
    expect(spec.icons.map((i) => i.name)).toEqual(["bell", "report"]);
    const colors = iconColors(spec, deckPalette(join(dir, "deck.yaml")));
    expect([...colors.values()].map((m) => m.size)).toEqual([3, 4]);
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

// ---- NARRATION.md -----------------------------------------------------------------------------------------------

const NARRATION = join(ROOT, "core/skills/animtool/NARRATION.md");
/** NARRATION.md text, the same way. */
const narrationMd = () => (existsSync(NARRATION) ? readFileSync(NARRATION, "utf8") : "");
/** The `anim deck` commands a narrated deck adds. */
const NARRATION_COMMANDS = ["narrate", "present", "script-check", "script-edit"];
/** `anim` and its command word, or `deck` and its command word, split by a line break (the line checks would miss it). */
const WRAPPED = /\banim(?:\.ts)?[ \t]*\n[ \t]*[a-z]|\banim(?:\.ts)?[ \t]+deck[ \t]*\n[ \t]*[a-z]/;
/** The --flags in a text. */
const flagsIn = (s: string) => [...s.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)];

/** Each `anim deck` command's flags, from its own Usage line of the help. */
function deckUsage(): Map<string, Set<string>> {
  return new Map([...deckHelp.matchAll(/^\s+anim deck ([a-z][a-z0-9-]*)\b(.*)$/gm)].map((m) => [m[1]!, new Set(flagsIn(m[2]!).map((f) => f[0]))]));
}

/** The --flags in `text` that their `anim deck` command does not take, as "<line> <command> <flag>". A flag goes with the
 *  last command before it on its line, else with the line's first one; a line with no `anim deck` command is not read. */
function wrongFlags(text: string, use: Map<string, Set<string>>): { bad: string[]; seen: number } {
  const bad: string[] = [];
  let seen = 0;
  text.split("\n").forEach((line, i) => {
    const cmds = [...line.matchAll(DECK_CMD)].map((m) => ({ cmd: m[1]!, end: m.index! + m[0].length }));
    if (!cmds.length) return;
    for (const f of flagsIn(line)) {
      const c = cmds.filter((x) => x.end <= f.index!).at(-1) ?? cmds[0]!;
      seen++;
      if (f[0] !== "--help" && !use.get(c.cmd)?.has(f[0])) bad.push(`${i + 1} ${c.cmd} ${f[0]}`);
    }
  });
  return { bad, seen };
}

/** What is wrong with each relative link in the prose of the doc at `file` (a missing file or heading), as "<target>: <why>". */
function brokenLinks(file: string): { links: string[]; bad: string[] } {
  const prose = readFileSync(file, "utf8").replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
  const links = [...prose.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((t) => !/^[a-z][a-z0-9+.-]*:/i.test(t));
  const bad: string[] = [];
  for (const t of links) {
    const [path, anchor] = t.split("#") as [string, string | undefined];
    const target = path ? resolve(dirname(file), path) : file;
    if (!existsSync(target)) bad.push(`${t}: no such file`);
    else if (anchor && !anchors(readFileSync(target, "utf8")).has(anchor)) bad.push(`${t}: no such heading`);
  }
  return { links, bad };
}

test("NARRATION.md cites only real anim commands, every narration command among them, each whole on its line", () => {
  const md = narrationMd();
  expect([...new Set([...md.matchAll(ANIM_CMD)].map((m) => m[1]!))].filter((c) => !helpCommands().has(c))).toEqual([]);
  const real = deckCommands();
  for (const c of NARRATION_COMMANDS) expect(real.has(c)).toBe(true); // parsed the help, not nothing
  const cited = new Set([...md.matchAll(DECK_CMD)].map((m) => m[1]!));
  expect([...cited].filter((c) => !real.has(c))).toEqual([]);
  expect(NARRATION_COMMANDS.filter((c) => !cited.has(c))).toEqual([]);
  expect(WRAPPED.test(md)).toBe(false);
});

test("every --flag on an anim deck command line in NARRATION.md is one that command's own usage line lists", () => {
  const use = deckUsage();
  expect([...use.get("narrate")!].sort()).toEqual(["--all", "--dry-run", "--force", "--quota", "--slide"]); // read the help
  expect(wrongFlags("`anim deck present d.yaml --dry-run`, then `anim deck narrate d.yaml --dry-run`", use).bad).toEqual(["1 present --dry-run"]);
  const r = wrongFlags(narrationMd(), use);
  expect(r.seen).toBeGreaterThan(5);
  expect(r.bad).toEqual([]);
  // the cost flags are in the manual: count first, voice a few slides, then all of them
  for (const f of ["--dry-run", "--slide", "--all", "--quota", "--force", "--no-build"]) expect(narrationMd()).toContain(`\`${f}`);
});

test("every backticked core/ or tools/ path cited in NARRATION.md exists, and every link resolves, headings included", () => {
  const paths = [...new Set([...narrationMd().matchAll(/`((?:core|tools)\/[^`\s]*)`/g)].map((m) => m[1]!))];
  expect(paths.length).toBeGreaterThan(3);
  expect(paths.filter((p) => !existsSync(join(ROOT, p)))).toEqual([]);
  const { links, bad } = brokenLinks(NARRATION);
  expect(links).toEqual(expect.arrayContaining(["DECK.md#narration", "../../templates/stages/voice.md"])); // found links, not nothing
  expect(bad).toEqual([]);
});

test("the yaml blocks of NARRATION.md are one deck folder that loads with the fake voice and passes the script check", async () => {
  const blocks = [...narrationMd().matchAll(/^```yaml\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
  // each block is one file of the folder, named on its first line: "# deck.yaml", "# voice.yaml: …"
  const files = blocks.map((text) => ({ name: /^# ([\w.-]+\.ya?ml)\b/.exec(text)?.[1], text }));
  expect(files.filter((f) => !f.name).map((f) => f.text.split("\n")[0])).toEqual([]);
  const names = files.map((f) => f.name!);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toContain("deck.yaml");
  const dir = mkdtempSync(join(tmpdir(), "narration-md-"));
  try {
    for (const f of files) writeFileSync(join(dir, f.name!), f.text);
    // an empty file for each clip the deck names: the loader needs it, and the check counts holds without reading it
    const spec = parse(files.find((f) => f.name === "deck.yaml")!.text) as { slides: { src?: string }[] };
    for (const s of spec.slides.filter((x) => x.src)) {
      mkdirSync(dirname(join(dir, s.src!)), { recursive: true });
      writeFileSync(join(dir, s.src!), "");
    }
    const deck = await loadDeck(join(dir, "deck.yaml"));
    const n = loadNarration(deck);
    expect(n.voice.provider).toBe("fake"); // a doc in core never shows a real voice
    expect(n.voiceFile).toBe(join(dir, "voice.yaml"));
    const r = await checkScript(deck, n);
    expect(r.findings.map((f) => `${f.level}: ${findingText(f)}`)).toEqual([]);
    // it shows what the manual explains: a hold split at its cue lines, and a lexicon term swapped for the voice
    const clips = narrationClips(deck, n);
    expect(clips.filter((c) => c.cue !== undefined).length).toBeGreaterThan(1);
    const said = Object.values(n.lexicon);
    expect(said.length).toBeGreaterThan(0);
    expect(clips.some((c) => said.some((s) => c.tts.includes(s)))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("NARRATION.md is English and carries no client content (core stays client-free)", () => {
  const md = narrationMd();
  expect(md.length).toBeGreaterThan(0);
  expect(md.match(/[฀-๿]/g) ?? []).toEqual([]);
  expect(findHits(md, DENY)).toEqual([]);
});

test("SKILL.md and DECK.md point to NARRATION.md", () => {
  expect(skill()).toContain("`core/skills/animtool/NARRATION.md`");
  const fm = parse(skill().match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)![1]!) as { description: string };
  expect(fm.description).toContain("NARRATION.md");
  const { links, bad } = brokenLinks(DECK);
  expect(links).toContain("NARRATION.md");
  expect(bad).toEqual([]);
});
