// The production templates under core/templates/ stay true to the code and to each other. A template is a recipe with
// no engine code: core/templates/<name>/ holds PLAYBOOK.md, scaffold/ and example/, nothing else. A stage shared by
// several templates is written once under core/templates/stages/ (not a template) and linked; templates never
// reference each other. The docs checked are every .md under core/templates/:
// - every `anim <cmd>` / `anim deck <cmd>` they cite is in the live help, and so is every --flag on such a line. Prose
//   counts: "anim" is never followed by an ordinary word ("run every `bun core/src/cli/anim.ts …` command from the
//   repo root", not "run anim from the root");
// - every backticked core/ or tools/ path exists (a placeholder such as <name> or {{name}} is not a path);
// - every relative markdown link resolves, its #anchor included, and stays inside the published core/ and tools/.
//   Files under a template's scaffold/ are exempt: they are written to be read from project/<name>/;
// - no template doc names another template's folder, and the shared stages name none;
// - the presentation playbook's stage table lists the agreed stages in order, and it links the shared voice stage;
// - core docs are English: Thai script only inside code (a code span or a fenced block).
// The command regexes and the help spawn are the ones of core/test/skill.test.ts.
import { test, expect, beforeAll } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)); // animationTool root
const TEMPLATES = join(ROOT, "core/templates");
const SHARED = "stages"; // the shared stage docs: not a template
const ENTRIES = new Set(["PLAYBOOK.md", "scaffold", "example"]);
const PLAYBOOK = "core/templates/presentation/PLAYBOOK.md";
/** The presentation's stages, in order: brief intake → outline signed off slide by slide → look reference on real
 *  pixels → storyboard → build → demo clips (optional) → script → voice → rehearsal and freeze. */
const STAGES = [
  "Brief intake", "Outline", "Look reference", "Storyboard", "Build", "Demo clips (optional)", "Script",
  "Voice (narrated decks)", "Rehearsal and freeze",
];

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

/** Every `anim <word>` / `anim.ts <word>` in the text (prose included: "anim <word>" must always be a command). */
const ANIM_CMD = /\banim(?:\.ts)?[ \t]+([a-z][a-z0-9-]*)/g;
/** Every `anim deck <word>` (or `anim.ts deck <word>`). */
const DECK_CMD = /\banim(?:\.ts)?[ \t]+deck[ \t]+([a-z][a-z0-9-]*)/g;
/** Subcommands from the help's Usage lines ("  anim build  <video.yaml> …"). */
const helpCommands = () => new Set([...help.matchAll(/^\s+anim\s+([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]!));
/** `anim deck` subcommands from its help's Usage lines ("  anim deck build <deck.yaml> …"). */
const deckCommands = () => new Set([...deckHelp.matchAll(/^\s+anim deck ([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]!));
/** The --flags on one line. */
const flagsIn = (line: string) => [...line.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)].map((m) => `--${m[1]}`);
/** Whether a help text lists option `f`. */
const listedIn = (h: string, f: string) => new RegExp(`(?<![\\w-])${f}(?![\\w-])`).test(h);

/** A root-relative path with forward slashes. */
const rel = (abs: string) => relative(ROOT, abs).split(sep).join("/");

interface Doc {
  /** Root-relative path, core/templates/<owner>/… */
  path: string;
  /** The folder right under core/templates/: a template's name, or "stages". */
  owner: string;
  /** Under a template's scaffold/: written for project/<name>/, so its links are not resolved from here. */
  scaffold: boolean;
  text: string;
}

/** Every .md under core/templates/, in path order. */
function docs(): Doc[] {
  const out: Doc[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile() && e.name.endsWith(".md")) {
        const path = rel(abs);
        const parts = path.split("/");
        out.push({ path, owner: parts[2]!, scaffold: parts[3] === "scaffold", text: readFileSync(abs, "utf8") });
      }
    }
  };
  walk(TEMPLATES);
  return out;
}

/** Blanks every character but newlines, so offsets and line numbers hold. */
const blank = (s: string) => s.replace(/[^\n]/g, " ");
/** The markdown with its fenced code blocks blanked. */
const unfenced = (md: string) => md.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, blank);
/** Prose only: fenced blocks and inline code spans blanked. */
const prose = (md: string) => unfenced(md).replace(/(`+)[^`][\s\S]*?\1/g, blank);
/** 1-based line of an offset. */
const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length;

/** The anchors of a markdown file's headings, as GitHub makes them (lower case, punctuation dropped, spaces to "-",
 *  a repeated heading gets -1, -2, …). */
function anchors(md: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const m of unfenced(md).matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)) {
    const base = m[1]!
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n === 0 ? base : `${base}-${n}`);
  }
  return out;
}

/** Inline links and images in the prose of `md` (code is not scanned): target and line. */
function links(md: string): { target: string; line: number }[] {
  const text = prose(md);
  return [...text.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map((m) => ({
    target: m[1]!,
    line: lineAt(text, m.index!),
  }));
}

/** What is wrong with a relative link from the doc at root-relative `from`, or null when it resolves. */
function badLink(from: string, target: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return null; // https:, mailto:: not a file
  const hash = target.indexOf("#");
  const file = hash < 0 ? target : target.slice(0, hash);
  const anchor = hash < 0 ? "" : decodeURIComponent(target.slice(hash + 1));
  if (file.startsWith("/")) return "an absolute path";
  const abs = file === "" ? join(ROOT, from) : resolve(dirname(join(ROOT, from)), decodeURI(file));
  if (!/^(?:core|tools)\//.test(rel(abs))) return `leaves core/ and tools/ (${rel(abs)})`;
  if (!existsSync(abs)) return "no such file";
  if (anchor && abs.endsWith(".md") && !anchors(readFileSync(abs, "utf8")).has(anchor)) return `no heading #${anchor}`;
  return null;
}

/** The template folders, other than `own` and the shared stages, that a doc names: as text (templates/<x>) or, unless
 *  the doc is a scaffold file, as a relative path that resolves into core/templates/<x>/. */
function foreignTemplates(text: string, from: string, own: string, scaffold: boolean): string[] {
  const named = new Set<string>();
  for (const m of text.matchAll(/\btemplates\/([a-z0-9][a-z0-9-]*)/g)) named.add(m[1]!);
  if (!scaffold) {
    for (const m of text.matchAll(/(?:^|[\s(`"'])((?:\.\.?\/)+[A-Za-z0-9][\w.-]*)/gm)) {
      const t = /^core\/templates\/([^/]+)/.exec(rel(resolve(dirname(join(ROOT, from)), m[1]!)));
      if (t) named.add(t[1]!);
    }
  }
  return [...named].filter((x) => x !== own && x !== SHARED).sort();
}

/** The body rows of the first table whose header row matches `header`, as trimmed cells. */
function tableRows(md: string, header: RegExp): string[][] {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => header.test(l));
  if (start < 0) return [];
  const rows: string[][] = [];
  for (const l of lines.slice(start + 2)) {
    if (!l.trim().startsWith("|")) break;
    rows.push(l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  }
  return rows;
}

const THAI = /[฀-๿]/;

// ---- layout ---------------------------------------------------------------------------------------------------------

test("core/templates: every folder but stages/ is a template, with PLAYBOOK.md and nothing beyond PLAYBOOK.md, scaffold/, example/", () => {
  const dirs = readdirSync(TEMPLATES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  expect(dirs).toContain(SHARED);
  const templates = dirs.filter((d) => d !== SHARED);
  expect(templates).toContain("presentation");
  for (const t of templates) {
    const entries = readdirSync(join(TEMPLATES, t)).sort();
    expect({ t, extra: entries.filter((e) => !ENTRIES.has(e)) }).toEqual({ t, extra: [] });
    expect({ t, playbook: entries.includes("PLAYBOOK.md") }).toEqual({ t, playbook: true });
  }
  expect(existsSync(join(TEMPLATES, SHARED, "PLAYBOOK.md"))).toBe(false); // the shared stages are not a template
});

test("the docs are every .md under core/templates/, the playbook and the shared voice stage among them", () => {
  const paths = docs().map((d) => d.path);
  expect(paths).toContain(PLAYBOOK);
  expect(paths).toContain("core/templates/stages/voice.md");
});

// ---- commands ---------------------------------------------------------------------------------------------------------

test("every `anim <cmd>` and `anim deck <cmd>` in the template docs is a command listed by the help", () => {
  const top = helpCommands();
  const deck = deckCommands();
  expect(top.has("deck")).toBe(true); // parsed the help, not nothing
  expect([...deck]).toEqual(expect.arrayContaining(["build", "check", "serve"]));
  const unknown: string[] = [];
  for (const d of docs()) {
    for (const m of d.text.matchAll(ANIM_CMD)) if (!top.has(m[1]!)) unknown.push(`${d.path}:${lineAt(d.text, m.index!)} anim ${m[1]}`);
    for (const m of d.text.matchAll(DECK_CMD)) if (!deck.has(m[1]!)) unknown.push(`${d.path}:${lineAt(d.text, m.index!)} anim deck ${m[1]}`);
  }
  expect(unknown).toEqual([]);
  // the playbook cites the deck commands it relies on (found something, not nothing)
  const md = readFileSync(join(ROOT, PLAYBOOK), "utf8");
  expect([...new Set([...md.matchAll(DECK_CMD)].map((m) => m[1]!))]).toEqual(expect.arrayContaining(["build", "check", "serve"]));
});

test("every --flag on an anim command line in the template docs is an option of that command's help", () => {
  const bad: string[] = [];
  let seen = 0;
  for (const d of docs()) {
    d.text.split("\n").forEach((line, i) => {
      const cmds = [...line.matchAll(ANIM_CMD)].map((m) => m[1]!);
      if (cmds.length === 0) return;
      const helps = [...(cmds.includes("deck") ? [deckHelp] : []), ...(cmds.some((c) => c !== "deck") ? [help] : [])];
      for (const f of flagsIn(line)) {
        seen++;
        if (!helps.some((h) => listedIn(h, f))) bad.push(`${d.path}:${i + 1} ${f}`);
      }
    });
  }
  expect(seen).toBeGreaterThan(0); // found the flags, not nothing
  expect(bad).toEqual([]);
});

// ---- paths and links ----------------------------------------------------------------------------------------------

test("every backticked core/ or tools/ path in the template docs exists", () => {
  const cited = docs().flatMap((d) =>
    [...d.text.matchAll(/`((?:core|tools)\/[^`\s]*)`/g)].map((m) => ({ doc: d.path, p: m[1]! })),
  );
  const real = cited.filter((c) => !/[<>{}*]/.test(c.p)); // a placeholder is not a path
  expect(real.filter((c) => c.doc === PLAYBOOK).length).toBeGreaterThan(2);
  expect(real.filter((c) => !existsSync(join(ROOT, c.p))).map((c) => `${c.doc}: ${c.p}`)).toEqual([]);
});

test("the heading anchors are made as GitHub makes them", () => {
  const md = "# Title\n## Video slides (`layout: video`)\n## 3. Stage 1: Brief intake\n```\n## not a heading\n```\n## Title\n";
  expect([...anchors(md)]).toEqual(["title", "video-slides-layout-video", "3-stage-1-brief-intake", "title-1"]);
  expect(anchors(readFileSync(join(ROOT, "core/skills/animtool/DECK.md"), "utf8")).has("look-and-type")).toBe(true);
});

test("every relative link in the template docs resolves, #anchor included, inside core/ or tools/ (scaffold/ exempt)", () => {
  const bad: string[] = [];
  let resolved = 0;
  for (const d of docs().filter((x) => !x.scaffold)) {
    for (const l of links(d.text)) {
      const why = badLink(d.path, l.target);
      if (why) bad.push(`${d.path}:${l.line} ${l.target}: ${why}`);
      else resolved++;
    }
  }
  expect(bad).toEqual([]);
  // found the links, not nothing: the playbook links DECK.md (with anchors), STYLE.md and the voice stage
  const targets = links(readFileSync(join(ROOT, PLAYBOOK), "utf8")).map((l) => l.target);
  expect(targets).toEqual(expect.arrayContaining(["../../skills/animtool/DECK.md#look-and-type", "../../kit/STYLE.md", "../stages/voice.md"]));
  expect(resolved).toBeGreaterThanOrEqual(targets.length);
  // and the checker refuses what it should
  expect(badLink(PLAYBOOK, "../stages/nope.md")).toBe("no such file");
  expect(badLink(PLAYBOOK, "../stages/voice.md#no-such-heading")).toBe("no heading #no-such-heading");
  expect(badLink(PLAYBOOK, "#no-such-heading")).toBe("no heading #no-such-heading");
  expect(badLink(PLAYBOOK, "../../../README.md")).toMatch(/^leaves core\/ and tools\//);
  expect(badLink(PLAYBOOK, "https://example.com/x")).toBeNull();
});

// ---- templates never reference each other ---------------------------------------------------------------------------

test("the foreign-template matcher finds a named or linked template folder, and passes the own one and the stages", () => {
  expect(foreignTemplates("see core/templates/explainer/PLAYBOOK.md", PLAYBOOK, "presentation", false)).toEqual(["explainer"]);
  expect(foreignTemplates("[x](../story-clip/PLAYBOOK.md)", PLAYBOOK, "presentation", false)).toEqual(["story-clip"]);
  expect(foreignTemplates("[v](../stages/voice.md), core/templates/presentation/PLAYBOOK.md", PLAYBOOK, "presentation", false)).toEqual([]);
  expect(foreignTemplates("each template's core/templates/presentation/PLAYBOOK.md", "core/templates/stages/voice.md", SHARED, false)).toEqual(["presentation"]);
  // a scaffold file is read from project/<name>/: its relative paths are not resolved from core/templates
  const scaffoldDoc = "core/templates/presentation/scaffold/x.md";
  expect(foreignTemplates("[p](../../core/templates/presentation/PLAYBOOK.md)", scaffoldDoc, "presentation", true)).toEqual([]);
});

test("no template doc names another template's folder, and the shared stages name none", () => {
  const all = docs();
  expect(all.some((d) => d.owner === SHARED)).toBe(true);
  const bad = all.flatMap((d) => foreignTemplates(d.text, d.path, d.owner, d.scaffold).map((x) => `${d.path} names templates/${x}`));
  expect(bad).toEqual([]);
});

// ---- the presentation playbook ----------------------------------------------------------------------------------------

test("the presentation playbook's stage table lists the agreed stages in order, and the playbook links the voice stage", () => {
  const md = readFileSync(join(ROOT, PLAYBOOK), "utf8");
  const rows = tableRows(md, /^\|\s*#\s*\|\s*Stage\s*\|/);
  expect(rows.map((r) => r[0])).toEqual(STAGES.map((_, i) => String(i + 1)));
  expect(rows.map((r) => r[1])).toEqual(STAGES);
  expect(rows.every((r) => r.length === rows[0]!.length)).toBe(true); // no stray "|" splits a row
  expect(links(md).some((l) => l.target.replace(/#.*$/, "") === "../stages/voice.md")).toBe(true);
});

// ---- language -----------------------------------------------------------------------------------------------------

test("prose() keeps prose and blanks code spans and fenced blocks", () => {
  const th = "กา";
  expect(THAI.test(prose(`say ${th} here`))).toBe(true);
  expect(THAI.test(prose(`say \`${th}\` here\n\`\`\`\n${th}\n\`\`\`\nend`))).toBe(false);
  const md = "a `b` c\n```\nd\n```\ne";
  expect(prose(md).split("\n")).toHaveLength(md.split("\n").length); // line numbers hold
  expect(prose(md).replace(/\s+/g, " ").trim()).toBe("a c e");
});

test("no Thai script outside code in the template and stage docs (core docs are English)", () => {
  const bad = docs().flatMap((d) =>
    prose(d.text).split("\n").flatMap((l, i) => (THAI.test(l) ? [`${d.path}:${i + 1}`] : [])),
  );
  expect(bad).toEqual([]);
});
