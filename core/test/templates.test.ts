// The production templates under core/templates/ stay true to the code and to each other. A template is a recipe with
// no engine code: core/templates/<name>/ holds PLAYBOOK.md, scaffold/ and example/, nothing else, and nothing but
// folders sits directly in core/templates/. A stage shared by several templates is written once under
// core/templates/stages/ (not a template) and linked; templates never reference each other. The files checked are
// every text file under core/templates/ (.md, .yaml, .ts and the like, so the scaffold's comments count too):
// - every `anim <cmd>` / `anim deck <cmd>` they cite is in the live help, a command broken across a line wrap
//   included, and every --flag that goes with a command is in that subcommand's usage line and on the command's own
//   line (code files are read in their comments only). Prose counts: "anim" is never followed by an ordinary word
//   ("run every `bun core/src/cli/anim.ts …` command from the repo root", not "run anim from the root");
// - every backticked core/ or tools/ path exists (a placeholder such as <name> or {{name}} is not a path);
// - no template file names another template's folder, and the shared stages name none;
// and in the .md docs only:
// - every relative markdown link resolves, its #anchor included, and stays inside the published core/ and tools/.
//   Files under a template's scaffold/ are written to be read from project/<name>/, so their links are resolved from
//   there instead (below);
// - the presentation playbook's stage table lists the agreed stages in order, every row as wide as its header, and it
//   links the shared voice stage;
// - core docs are English: Thai script only inside code (a code span or a fenced block). Other text files may carry
//   speech-language text, so they are not read for this.
// And in a template's scaffold/ (what the scaffolding command copies into project/<name>/):
// - the only placeholders are {{name}} {{title}} {{date}} {{template}} {{lang}} {{speech}}, spelled exactly, since the
//   command replaces them literally; every text file is read, so scaffold yaml and code count too;
// - every relative link in a scaffold doc resolves when read from project/<name>/: to a scaffold file under the name
//   it gets on copy (project-CLAUDE.md lands as CLAUDE.md, gitignore as .gitignore), or into core/ or tools/, its
//   #anchor included. No project folder is created: links are resolved by path alone;
// - the project's CLAUDE.md points at exactly one PLAYBOOK.md, its own template's, and that file exists;
// - every file the presentation stage table names as an output (a backticked name in its Output column; prose such
//   as "voice settings" or "clips" describes, and is skipped) is in the scaffold, under its scaffold name, or is
//   written later by the deck tools (out/check/contact.png, out/check-look/contact.png, out/check/deck.pdf, media/);
// - scenes reach core only through scenes/core.ts, one line that re-exports core/src/deck/index.ts (which exists) from
//   project/<name>/scenes/, so moving a deck changes that line alone. Every kind of import counts (a side-effect or
//   dynamic one too): a scene names ./core.ts and no other module.
// And in the root CLAUDE.md and README.md (read, never written here): every `bun core/src/cli/anim.ts …` command they
// cite is in the live help with its flags, and every backticked core/ or tools/ path exists, as in the templates.
// The help spawn is the one of core/test/skill.test.ts. The command regexes are its ones widened to a line wrap.
import { test, expect, beforeAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { anchors, blank, unfenced } from "./helpers/markdown.ts";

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

/** The space between two words of a command: blanks, or one line break (a hard wrap) with the blanks around it. */
const WS = String.raw`(?:[ \t]+|[ \t]*\n[ \t]*)`;
/** Every `anim <word>` / `anim.ts <word>` in the text (prose included: "anim <word>" must always be a command). */
const ANIM_CMD = new RegExp(String.raw`\banim(?:\.ts)?${WS}([a-z][a-z0-9-]*)`, "g");
/** Every `anim deck <word>` (or `anim.ts deck <word>`). */
const DECK_CMD = new RegExp(String.raw`\banim(?:\.ts)?${WS}deck${WS}([a-z][a-z0-9-]*)`, "g");
/** Every command as one key: "build", "deck check", or "deck" when no word follows it. */
const CMD = new RegExp(String.raw`\banim(?:\.ts)?${WS}(?:deck${WS}([a-z][a-z0-9-]*)|([a-z][a-z0-9-]*))`, "g");
/** Subcommands from the help's Usage lines ("  anim build  <video.yaml> …"). */
const helpCommands = () => new Set([...help.matchAll(/^\s+anim\s+([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]!));
/** `anim deck` subcommands from its help's Usage lines ("  anim deck build <deck.yaml> …"). */
const deckCommands = () => new Set([...deckHelp.matchAll(/^\s+anim deck ([a-z][a-z0-9-]*)\b/gm)].map((m) => m[1]!));
/** The --flags in a text. */
const flagsIn = (s: string) => [...s.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)].map((m) => `--${m[1]}`);

/** Each command's flags, from the Usage lines of the two helps: "  anim build  <video.yaml> [--out <dir>] …" gives
 *  build its flags, "  anim deck check <deck.yaml> [--out <dir>] [--slide <id>]" gives "deck check" its own. "deck"
 *  alone takes none. --help goes with every command, so it is not listed here. */
function usage(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>([["deck", new Set()]]);
  for (const m of help.matchAll(/^[ \t]+anim[ \t]+(?!deck\b)([a-z][a-z0-9-]*)\b(.*)$/gm)) out.set(m[1]!, new Set(flagsIn(m[2]!)));
  for (const m of deckHelp.matchAll(/^[ \t]+anim deck ([a-z][a-z0-9-]*)\b(.*)$/gm)) out.set(`deck ${m[1]}`, new Set(flagsIn(m[2]!)));
  return out;
}

/** The --flags in `text` that their command does not take. A flag goes with the last command before it on its line, or
 *  with the line's first command when none comes before it; a command sits on the line of its last word. Lines with
 *  no command are not read. `seen` counts the flags that went with a command. */
function badFlags(text: string, use: Map<string, Set<string>>): { bad: string[]; seen: number } {
  const cmds = [...text.matchAll(CMD)].map((m) => ({ key: m[1] ? `deck ${m[1]}` : m[2]!, end: m.index! + m[0].length }));
  const bad: string[] = [];
  let seen = 0;
  let start = 0;
  text.split("\n").forEach((line, i) => {
    const here = cmds.filter((c) => c.end > start && c.end <= start + line.length);
    for (const m of here.length ? line.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g) : []) {
      const at = start + m.index!;
      const cmd = here.filter((c) => c.end <= at).at(-1) ?? here[0]!;
      seen++;
      if (m[0] !== "--help" && !use.get(cmd.key)?.has(m[0])) bad.push(`${i + 1} anim ${cmd.key} ${m[0]}`);
    }
    start += line.length + 1;
  });
  return { bad, seen };
}

/** A root-relative path with forward slashes. */
const rel = (abs: string) => relative(ROOT, abs).split(sep).join("/");

/** The text files a template holds: docs, deck and notes yaml, scene code, config. Media and fonts are not read. */
const isText = (name: string) => /(?:\.(?:md|ya?ml|ts|js|json|css|html|txt)|(?:^|\.)gitignore)$/.test(name);
/** Code with everything but its comments blanked (offsets hold): in code, `anim of` is a variable, not a command. */
function commentsOnly(src: string): string {
  let out = blank(src);
  for (const m of src.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)) out = out.slice(0, m.index!) + m[0] + out.slice(m.index! + m[0].length);
  return out;
}

interface Doc {
  /** Root-relative path, core/templates/<owner>/… */
  path: string;
  /** The folder right under core/templates/: a template's name, or "stages". */
  owner: string;
  /** Under a template's scaffold/: written for project/<name>/, so its links are not resolved from here. */
  scaffold: boolean;
  /** A markdown doc: its links are resolved and its prose is read for language. */
  md: boolean;
  text: string;
  /** What the command checks read: the whole text, or a code file's comments. */
  cmds: string;
}

/** Every text file under core/templates/, in path order. */
function files(): Doc[] {
  const out: Doc[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile() && isText(e.name)) {
        const path = rel(abs);
        const parts = path.split("/");
        const md = e.name.endsWith(".md");
        const text = readFileSync(abs, "utf8");
        const cmds = /\.(?:ts|js)$/.test(e.name) ? commentsOnly(text) : text;
        out.push({ path, owner: parts[2]!, scaffold: parts[3] === "scaffold", md, text, cmds });
      }
    }
  };
  walk(TEMPLATES);
  return out;
}
/** The markdown docs among them. */
const docs = () => files().filter((d) => d.md);

/** What is wrong with the layout of a templates folder: anything but a folder at its top, a template without
 *  PLAYBOOK.md or with an entry beyond PLAYBOOK.md, scaffold/ and example/, a PLAYBOOK.md in the shared stages. */
function layoutProblems(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory()) out.push(`${e.name}: not a folder`);
    else if (e.name === SHARED) {
      if (existsSync(join(dir, SHARED, "PLAYBOOK.md"))) out.push(`${SHARED}/PLAYBOOK.md: the shared stages are not a template`);
    } else {
      const inside = readdirSync(join(dir, e.name)).sort();
      if (!inside.includes("PLAYBOOK.md")) out.push(`${e.name}/: no PLAYBOOK.md`);
      for (const x of inside) if (!ENTRIES.has(x)) out.push(`${e.name}/${x}: not PLAYBOOK.md, scaffold/ or example/`);
    }
  }
  return out;
}

/** Prose only: fenced blocks and inline code spans blanked. */
const prose = (md: string) => unfenced(md).replace(/(`+)[^`][\s\S]*?\1/g, blank);
/** 1-based line of an offset. */
const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length;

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

/** The template folders, other than `own` and the shared stages, that a file names: as text (templates/<x>) or, unless
 *  the file is under a scaffold, as a relative path that resolves into core/templates/<x>/. */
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

/** The first table whose header row matches `header`: its header and body rows, as trimmed cells ("\|" is not a
 *  cell break). */
function table(md: string, header: RegExp): { head: string[]; rows: string[][] } {
  const cells = (l: string) => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
  const lines = md.split("\n");
  const start = lines.findIndex((l) => header.test(l));
  if (start < 0) return { head: [], rows: [] };
  const rows: string[][] = [];
  for (const l of lines.slice(start + 2)) {
    if (!l.trim().startsWith("|")) break;
    rows.push(cells(l));
  }
  return { head: cells(lines[start]!), rows };
}

const THAI = /[฀-๿]/;

// ---- layout ---------------------------------------------------------------------------------------------------------

test("core/templates holds only folders: stages/ and templates, each with PLAYBOOK.md and nothing beyond PLAYBOOK.md, scaffold/, example/", () => {
  const dirs = readdirSync(TEMPLATES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  expect(dirs).toContain(SHARED);
  expect(dirs).toContain("presentation");
  expect(layoutProblems(TEMPLATES)).toEqual([]);
});

test("the layout check refuses a file beside the folders, a template without PLAYBOOK.md or with a stray entry, a playbook in stages/", () => {
  const dir = mkdtempSync(join(tmpdir(), "anim-templates-"));
  try {
    writeFileSync(join(dir, "README.md"), "");
    for (const d of ["good/scaffold", "stray", "empty", SHARED]) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ["good/PLAYBOOK.md", "stray/PLAYBOOK.md", "stray/notes.txt", `${SHARED}/PLAYBOOK.md`]) writeFileSync(join(dir, f), "");
    expect(layoutProblems(dir).sort()).toEqual([
      "README.md: not a folder",
      "empty/: no PLAYBOOK.md",
      `${SHARED}/PLAYBOOK.md: the shared stages are not a template`,
      "stray/notes.txt: not PLAYBOOK.md, scaffold/ or example/",
    ].sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the files are every text file under core/templates/, the playbook and the shared voice stage among them", () => {
  const paths = files().map((d) => d.path);
  expect(paths).toContain(PLAYBOOK);
  expect(paths).toContain("core/templates/stages/voice.md");
  // scaffold yaml, scene code and gitignore are read; media and fonts are not
  expect(["deck.yaml", "notes.speech.yaml", "core.ts", "gitignore", ".gitignore", "x.json"].every(isText)).toBe(true);
  expect(["clip.mp4", "logo.png", "face.woff2", "voice.mp3", "deck.pdf"].some(isText)).toBe(false);
  // code is read in its comments only
  const code = "for (const anim of xs) run(anim);\n// check: anim deck check dev-example.yaml\n/* anim build */";
  expect([...commentsOnly(code).matchAll(ANIM_CMD)].map((m) => m[1])).toEqual(["deck", "build"]);
  expect(commentsOnly(code)).toHaveLength(code.length);
});

// ---- commands ---------------------------------------------------------------------------------------------------------

test("the command matchers find a command broken across a line wrap", () => {
  expect([..."run `anim\nfrom` the root".matchAll(ANIM_CMD)].map((m) => m[1])).toEqual(["from"]);
  expect([..."  `anim deck\n  check d.yaml`".matchAll(DECK_CMD)].map((m) => m[1])).toEqual(["check"]);
  expect([..."`bun core/src/cli/anim.ts …` command".matchAll(ANIM_CMD)]).toEqual([]); // "…" is not a word
  expect([..."anim\n\nfrom".matchAll(ANIM_CMD)]).toEqual([]); // a blank line ends the paragraph
});

test("every `anim <cmd>` and `anim deck <cmd>` in the template files is a command listed by the help", () => {
  const top = helpCommands();
  const deck = deckCommands();
  expect(top.has("deck")).toBe(true); // parsed the help, not nothing
  expect([...deck]).toEqual(expect.arrayContaining(["build", "check", "serve"]));
  const unknown: string[] = [];
  for (const d of files()) {
    for (const m of d.cmds.matchAll(ANIM_CMD)) if (!top.has(m[1]!)) unknown.push(`${d.path}:${lineAt(d.cmds, m.index!)} anim ${m[1]}`);
    for (const m of d.cmds.matchAll(DECK_CMD)) if (!deck.has(m[1]!)) unknown.push(`${d.path}:${lineAt(d.cmds, m.index!)} anim deck ${m[1]}`);
  }
  expect(unknown).toEqual([]);
  // the playbook cites the deck commands it relies on, the narration ones of its script, voice and rehearsal stages
  // included, and the voice stage the ones of the script and the voice (found something, not nothing)
  const cited = (path: string) => [...new Set([...readFileSync(join(ROOT, path), "utf8").matchAll(DECK_CMD)].map((m) => m[1]!))];
  expect(cited(PLAYBOOK)).toEqual(expect.arrayContaining(["build", "check", "serve", "script-check", "script-edit", "narrate", "present"]));
  expect(cited("core/templates/stages/voice.md")).toEqual(expect.arrayContaining(["script-check", "script-edit", "narrate"]));
});

test("each command's flags are read from its own usage line", () => {
  const use = usage();
  expect([...use.get("deck check")!].sort()).toEqual(["--out", "--slide"]);
  expect([...use.get("deck serve")!].sort()).toEqual(["--no-watch", "--port"]);
  expect(use.get("build")!.has("--out")).toBe(true);
  expect(use.get("build")!.has("--quality")).toBe(false); // render's, not build's
  // so a flag of another subcommand is refused, wherever it stands on the line
  expect(badFlags("`anim deck serve d.yaml --slide x`", use).bad).toEqual(["1 anim deck serve --slide"]);
  expect(badFlags("--out goes with `anim deck serve d.yaml`", use).bad).toEqual(["1 anim deck serve --out"]);
  expect(badFlags("`anim deck check d.yaml --slide x`, then `anim build v.yaml --out o --help`", use)).toEqual({ bad: [], seen: 3 });
  expect(badFlags("`anim deck\ncheck d.yaml --port 1`", use).bad).toEqual(["2 anim deck check --port"]); // across a wrap
  expect(badFlags("--port alone, with no command on the line", use).seen).toBe(0);
});

test("every --flag that goes with an anim command in the template files is in that command's usage line", () => {
  const use = usage();
  const bad: string[] = [];
  let seen = 0;
  for (const d of files()) {
    const r = badFlags(d.cmds, use);
    seen += r.seen;
    bad.push(...r.bad.map((b) => `${d.path}:${b}`));
  }
  expect(seen).toBeGreaterThan(0); // found the flags, not nothing
  expect(bad).toEqual([]);
});

/** The lines of `text` (1-based) that hold one of the anim commands' flags but no anim command: the flag check above
 *  reads a flag only on the line of its command, so a flag wrapped away from it would go unchecked. */
function strayFlags(text: string, flags: Set<string>): number[] {
  const ends = [...text.matchAll(CMD)].map((m) => m.index! + m[0].length);
  const out: number[] = [];
  let start = 0;
  text.split("\n").forEach((line, i) => {
    const hasCmd = ends.some((e) => e > start && e <= start + line.length);
    if (!hasCmd && flagsIn(line).some((f) => flags.has(f))) out.push(i + 1);
    start += line.length + 1;
  });
  return out;
}

test("in the template files an anim command's flag stands on the line of its command, never wrapped away from it", () => {
  const flags = new Set([...usage().values()].flatMap((s) => [...s]));
  expect(flags.has("--no-build")).toBe(true); // read the usage lines, not nothing
  // fenced blocks of the docs are other tools' commands (the demo recorder's), not anim's
  const bad = files().flatMap((d) => strayFlags(d.md ? unfenced(d.cmds) : d.cmds, flags).map((l) => `${d.path}:${l}`));
  expect(bad).toEqual([]);
  // the matcher finds a flag wrapped onto the next line, and passes one on its command's line
  expect(strayFlags("restart `anim deck present`\nwithout `--no-build`", flags)).toEqual([2]);
  expect(strayFlags("restart `anim deck present` without `--no-build`", flags)).toEqual([]);
  expect(strayFlags("`anim deck\nnarrate d.yaml --dry-run`", flags)).toEqual([]); // the command ends on line 2
});

// ---- paths and links ----------------------------------------------------------------------------------------------

test("every backticked core/ or tools/ path in the template files exists", () => {
  const cited = files().flatMap((d) =>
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
  // found the links, not nothing: the playbook links DECK.md (with anchors), STYLE.md, the voice stage, and the modes
  // and the control room of NARRATION.md at its rehearsal stage
  const targets = links(readFileSync(join(ROOT, PLAYBOOK), "utf8")).map((l) => l.target);
  expect(targets).toEqual(expect.arrayContaining([
    "../../skills/animtool/DECK.md#look-and-type", "../../kit/STYLE.md", "../stages/voice.md",
    "../../skills/animtool/NARRATION.md#the-three-modes-and-their-keys", "../../skills/animtool/NARRATION.md#the-popups-control-room",
  ]));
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
  // but naming another template's folder is caught there too, in yaml or code as in markdown
  expect(foreignTemplates("# see core/templates/explainer/scaffold", "core/templates/presentation/scaffold/deck.yaml", "presentation", true)).toEqual(["explainer"]);
});

test("no template file names another template's folder, and the shared stages name none", () => {
  const all = files();
  expect(all.some((d) => d.owner === SHARED)).toBe(true);
  const bad = all.flatMap((d) => foreignTemplates(d.text, d.path, d.owner, d.scaffold).map((x) => `${d.path} names templates/${x}`));
  expect(bad).toEqual([]);
});

// ---- the scaffold ---------------------------------------------------------------------------------------------------

/** The scaffold's placeholders. The scaffolding command replaces them literally, so `{{ name }}` would stay as it is. */
const TOKENS = new Set(["{{name}}", "{{title}}", "{{date}}", "{{template}}", "{{lang}}", "{{speech}}"]);
const PLACEHOLDER = /\{\{[^{}\n]*\}\}/g;
/** What is wrong with the placeholders of a text: a {{…}} that is not one of TOKENS, spelled exactly, and a "{{" or
 *  "}}" left over once the {{…}} are taken out. */
function placeholderProblems(text: string): string[] {
  const out = [...text.matchAll(PLACEHOLDER)].map((m) => m[0]).filter((t) => !TOKENS.has(t));
  for (const m of text.replace(PLACEHOLDER, "").matchAll(/\{\{|\}\}/g)) out.push(`stray ${m[0]}`);
  return out;
}

/** The folder a scaffold is read from: project/<name>/ under the root. It is never created. */
const PROJECT = join(ROOT, "project", "<name>");
/** Scaffold files stored under a neutral name, so core neither loads nor honours them, and the names they get on copy. */
const RENAMES = new Map([["project-CLAUDE.md", "CLAUDE.md"], ["gitignore", ".gitignore"]]);
/** Where a file of a scaffold lands in project/<name>/, from its path under scaffold/. */
function landed(underScaffold: string): string {
  const parts = underScaffold.split("/");
  if (parts.length === 1) parts[0] = RENAMES.get(parts[0]!) ?? parts[0]!;
  return join(PROJECT, ...parts);
}
/** A path inside project/<name>/ as the scaffold file it comes from (null where nothing lands: a neutral name, which
 *  is renamed on copy), and a path outside it as it is. */
function sourceOf(scaffold: string, abs: string): string | null {
  const r = relative(PROJECT, abs);
  if (r === ".." || r.startsWith(`..${sep}`) || isAbsolute(r)) return abs;
  const parts = r.split(sep);
  if (parts.length === 1) {
    if (RENAMES.has(parts[0]!)) return null;
    parts[0] = [...RENAMES].find(([, live]) => live === parts[0])?.[0] ?? parts[0]!;
  }
  return join(scaffold, ...parts);
}

/** What is wrong with a relative link in the doc at `underScaffold` of the scaffold folder `scaffold`, read from
 *  project/<name>/, or null when it resolves: to a scaffold file, or to a file in core/ or tools/. */
function badScaffoldLink(scaffold: string, underScaffold: string, target: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return null; // https:, mailto:: not a file
  const hash = target.indexOf("#");
  const file = hash < 0 ? target : target.slice(0, hash);
  const anchor = hash < 0 ? "" : decodeURIComponent(target.slice(hash + 1));
  if (file.startsWith("/")) return "an absolute path";
  const at = landed(underScaffold);
  const abs = file === "" ? at : resolve(dirname(at), decodeURI(file));
  const real = sourceOf(scaffold, abs);
  if (real === abs && !/^(?:core|tools)\//.test(rel(abs))) return `leaves the project, core/ and tools/ (${rel(abs)})`;
  if (real === null || !existsSync(real)) return "no such file";
  if (anchor && real.endsWith(".md") && !anchors(readFileSync(real, "utf8")).has(anchor)) return `no heading #${anchor}`;
  return null;
}

/** The PLAYBOOK.md paths a scaffold file names, as links or as text, each resolved from where it lands. */
function playbooksNamed(text: string, underScaffold: string): string[] {
  const from = dirname(landed(underScaffold));
  return [...new Set([...text.matchAll(/[\w./-]*PLAYBOOK\.md/g)].map((m) => resolve(from, m[0])))];
}

/** The templates that have a scaffold/, by name. */
const scaffolded = () =>
  readdirSync(TEMPLATES, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(TEMPLATES, e.name, "scaffold"))).map((e) => e.name).sort();

test("the placeholder check refuses an unknown or misspelt token and stray braces", () => {
  expect(placeholderProblems("# {{title}}\nproject/{{name}}, {{date}}, {{template}}, {{lang}}, {{speech}}")).toEqual([]);
  expect(placeholderProblems("{{name}} {{ title }} {{owner}} a }} b {{")).toEqual(["{{ title }}", "{{owner}}", "stray }}", "stray {{"]);
});

test("the scaffold's placeholders are the six tokens, spelled exactly, and each of them is used", () => {
  const scaffold = files().filter((d) => d.scaffold);
  expect(scaffold.map((d) => d.path)).toContain("core/templates/presentation/scaffold/project-CLAUDE.md");
  expect(scaffold.flatMap((d) => placeholderProblems(d.text).map((p) => `${d.path}: ${p}`))).toEqual([]);
  const used = new Set(scaffold.flatMap((d) => [...d.text.matchAll(PLACEHOLDER)].map((m) => m[0])));
  expect([...used].sort()).toEqual([...TOKENS].sort());
});

test("a scaffold file lands under its live name, and a link from it is resolved from project/<name>/", () => {
  const sc = join(TEMPLATES, "presentation/scaffold");
  expect(landed("project-CLAUDE.md")).toBe(join(PROJECT, "CLAUDE.md"));
  expect(landed("gitignore")).toBe(join(PROJECT, ".gitignore"));
  expect(landed("scenes/core.ts")).toBe(join(PROJECT, "scenes", "core.ts"));
  expect(sourceOf(sc, join(PROJECT, "CLAUDE.md"))).toBe(join(sc, "project-CLAUDE.md"));
  expect(badScaffoldLink(sc, "BRIEF.md", "../../core/templates/presentation/PLAYBOOK.md#3-stage-1-brief-intake")).toBeNull();
  expect(badScaffoldLink(sc, "BRIEF.md", "RULINGS.md")).toBeNull();
  expect(badScaffoldLink(sc, "BRIEF.md", "CLAUDE.md")).toBeNull(); // project-CLAUDE.md, under its name on copy
  expect(badScaffoldLink(sc, "BRIEF.md", "#occasion")).toBeNull();
  expect(badScaffoldLink(sc, "BRIEF.md", "https://example.com/x")).toBeNull();
  expect(badScaffoldLink(sc, "BRIEF.md", "../../core/templates/presentation/PLAYBOOK.md#no-such-heading")).toBe("no heading #no-such-heading");
  expect(badScaffoldLink(sc, "BRIEF.md", "NOPE.md")).toBe("no such file");
  expect(badScaffoldLink(sc, "BRIEF.md", "project-CLAUDE.md")).toBe("no such file"); // renamed on copy
  expect(badScaffoldLink(sc, "BRIEF.md", "../other/x.md")).toMatch(/^leaves the project, core\/ and tools\//);
  expect(badScaffoldLink(sc, "BRIEF.md", "../../README.md")).toMatch(/^leaves the project, core\/ and tools\//);
});

test("every relative link in a scaffold doc resolves from project/<name>/, #anchor included", () => {
  const bad: string[] = [];
  let resolved = 0;
  for (const t of scaffolded()) {
    const sc = join(TEMPLATES, t, "scaffold");
    for (const d of docs().filter((x) => x.scaffold && x.owner === t)) {
      const under = relative(sc, join(ROOT, d.path)).split(sep).join("/");
      for (const l of links(d.text)) {
        const why = badScaffoldLink(sc, under, l.target);
        if (why) bad.push(`${d.path}:${l.line} ${l.target}: ${why}`);
        else resolved++;
      }
    }
  }
  expect(scaffolded()).toContain("presentation");
  expect(resolved).toBeGreaterThan(5); // found the links, not nothing
  expect(bad).toEqual([]);
});

test("the project's CLAUDE.md, read from project/<name>/, points at exactly one PLAYBOOK.md: its own template's", () => {
  const withClaude = scaffolded().filter((t) => existsSync(join(TEMPLATES, t, "scaffold/project-CLAUDE.md")));
  expect(withClaude).toContain("presentation");
  for (const t of withClaude) {
    const text = readFileSync(join(TEMPLATES, t, "scaffold/project-CLAUDE.md"), "utf8");
    const own = join(TEMPLATES, t, "PLAYBOOK.md");
    expect(existsSync(own)).toBe(true);
    expect(playbooksNamed(text, "project-CLAUDE.md")).toEqual([own]);
  }
  // the matcher sees every naming, a bare one included, and folds the same path named twice into one
  const p = "../../core/templates/presentation/PLAYBOOK.md";
  expect(playbooksNamed(`[the playbook](${p}#2-working-rules), \`${p}\``, "project-CLAUDE.md")).toEqual([join(TEMPLATES, "presentation/PLAYBOOK.md")]);
  expect(playbooksNamed(`[the playbook](${p}); see PLAYBOOK.md`, "project-CLAUDE.md")).toHaveLength(2);
});

/** Stage-table outputs the scaffold cannot hold: what `anim deck check` (the look deck's into out/check-look/) and the
 *  demo recorder write in the project. */
const GENERATED = new Set(["out/check/contact.png", "out/check-look/contact.png", "out/check/deck.pdf", "media/"]);
/** Stage-table outputs stored in the scaffold under another name: the speech language is filled in on copy. */
const SCAFFOLD_NAME = new Map([["notes.<speech>.yaml", "notes.speech.yaml"]]);
/** The project files a cell of the stage table's Output column names: its backticked names. */
const outputsIn = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
/** What is wrong with an output the stage table names, for the scaffold folder `scaffold`, or null when the scaffold
 *  holds it (a file, or a folder for a name ending in "/") or the deck tools write it. */
function missingOutput(scaffold: string, name: string): string | null {
  if (GENERATED.has(name)) return null;
  const file = SCAFFOLD_NAME.get(name) ?? name;
  return existsSync(join(scaffold, file)) ? null : `${name}: not in scaffold/${file === name ? "" : ` (as ${file})`}`;
}

test("every file the presentation stage table names as an output is in the scaffold, or is written by the deck tools", () => {
  const md = readFileSync(join(ROOT, PLAYBOOK), "utf8");
  const { head, rows } = table(md, /^\|\s*#\s*\|\s*Stage\s*\|/);
  const col = head.indexOf("Output");
  expect(col).toBeGreaterThan(1);
  const named = [...new Set(rows.flatMap((r) => outputsIn(r[col] ?? "")))];
  // found the outputs, not nothing: the method files, the decks, the scenes folder, the script
  expect(named).toEqual(expect.arrayContaining([
    "BRIEF.md", "OUTLINE.md", "STORYBOARD.md", "RULINGS.md", "PROGRESS.md", "DEMO-CONTRACT.md",
    "deck.yaml", "dev-look.yaml", "scenes/", "notes.<speech>.yaml", "out/check/contact.png", "out/check-look/contact.png",
  ]));
  const sc = join(TEMPLATES, "presentation/scaffold");
  expect(named.flatMap((n) => missingOutput(sc, n) ?? [])).toEqual([]);
  // and the check refuses what it should
  expect(missingOutput(sc, "NOPE.md")).toBe("NOPE.md: not in scaffold/");
  expect(missingOutput(sc, "out/check/other.png")).toBe("out/check/other.png: not in scaffold/");
  expect(missingOutput(sc, "BRIEF.md/")).toBe("BRIEF.md/: not in scaffold/"); // a file is not a folder
});

/** Every module specifier a TypeScript source names, relative or bare, after `from`, `import`, `import(` or `require(`:
 *  import ... from, import type, export ... from, a side-effect import "x", import("x") and require("x"), across line
 *  breaks. The keyword shape of core/test/boundary.test.ts, widened to bare specifiers so "gsap" counts too. Comments
 *  are not stripped: a quoted specifier in a comment counts, which fails loudly rather than hiding an import. */
const importsOf = (src: string) => [...src.matchAll(/\b(?:from|import|require)\s*\(?\s*(["'`])([^"'`\n]+)\1/g)].map((m) => m[2]!);

test("the scaffold's scenes reach core only through scenes/core.ts, one line that re-exports the deck entry", () => {
  const scenes = join(TEMPLATES, "presentation/scaffold/scenes");
  const shim = readFileSync(join(scenes, "core.ts"), "utf8").replace(/\n$/, "");
  expect(shim.split("\n")).toHaveLength(1);
  expect(importsOf(shim)).toEqual(["../../../core/src/deck/index.ts"]);
  expect(shim).toMatch(/^export \* from "[^"]+";/);
  // read from project/<name>/scenes/, the specifier lands on core's deck entry, and that file exists
  expect(resolve(dirname(landed("scenes/core.ts")), importsOf(shim)[0]!)).toBe(join(ROOT, "core/src/deck/index.ts"));
  expect(existsSync(join(ROOT, "core/src/deck/index.ts"))).toBe(true);
  // every other scene imports ./core.ts and nothing else
  const others = readdirSync(scenes).filter((f) => f.endsWith(".ts") && f !== "core.ts").sort();
  expect(others).toContain("example.ts");
  for (const f of others) expect([f, importsOf(readFileSync(join(scenes, f), "utf8"))]).toEqual([f, ["./core.ts"]]);
  // the matcher sees a multi-line import, a re-export, a side-effect import, a dynamic import, a require and a bare name
  expect(importsOf('import {\n  a,\n  type B,\n} from "./core.ts";\nexport { c } from "../x.ts";')).toEqual(["./core.ts", "../x.ts"]);
  expect(importsOf('import "../../../core/src/kit/x.ts";\nconst m = await import("./y.ts");\nrequire(\'z\');\nimport g from "gsap";'))
    .toEqual(["../../../core/src/kit/x.ts", "./y.ts", "z", "gsap"]);
  expect(importsOf("type T = typeof import(`./t.ts`);\nexport * from './w.ts';")).toEqual(["./t.ts", "./w.ts"]);
});

// ---- the root docs ----------------------------------------------------------------------------------------------------

/** The published root docs that cite anim commands and core/ or tools/ paths. Read here, never written. */
const ROOT_DOCS = ["CLAUDE.md", "README.md"];

test("the root CLAUDE.md and README.md cite only real anim commands, with their flags, and real core/ and tools/ paths", () => {
  const top = helpCommands();
  const deck = deckCommands();
  const use = usage();
  const bad: string[] = [];
  let commands = 0;
  let flags = 0;
  let paths = 0;
  for (const f of ROOT_DOCS) {
    const text = readFileSync(join(ROOT, f), "utf8");
    for (const m of text.matchAll(ANIM_CMD)) {
      commands++;
      if (!top.has(m[1]!)) bad.push(`${f}:${lineAt(text, m.index!)} anim ${m[1]}`);
    }
    for (const m of text.matchAll(DECK_CMD)) if (!deck.has(m[1]!)) bad.push(`${f}:${lineAt(text, m.index!)} anim deck ${m[1]}`);
    const r = badFlags(text, use);
    flags += r.seen;
    bad.push(...r.bad.map((b) => `${f}:${b}`));
    for (const m of text.matchAll(/`((?:core|tools)\/[^`\s]*)`/g)) {
      if (/[<>{}*]/.test(m[1]!)) continue; // a placeholder is not a path
      paths++;
      if (!existsSync(join(ROOT, m[1]!))) bad.push(`${f}:${lineAt(text, m.index!)} no such path: ${m[1]}`);
    }
  }
  expect(bad).toEqual([]);
  // found them, not nothing: README's video and deck commands with flags, both files' core/ paths
  expect(commands).toBeGreaterThan(5);
  expect(flags).toBeGreaterThan(2);
  expect(paths).toBeGreaterThan(5);
});

// ---- the presentation playbook ----------------------------------------------------------------------------------------

test("the table reader keeps the header and finds a row wider or narrower than it", () => {
  const t = table("intro\n| a | b |\n|---|---|\n| 1 | 2 |\n| 1 | 2 | 3 |\n| `x \\| y` | 4 |\n\nafter", /^\| a /);
  expect(t.head).toEqual(["a", "b"]);
  expect(t.rows.map((r) => r.length)).toEqual([2, 3, 2]); // "\|" stays in its cell
  expect(t.rows.filter((r) => r.length !== t.head.length)).toEqual([["1", "2", "3"]]);
});

test("the presentation playbook's stage table lists the agreed stages in order, and the playbook links the voice stage", () => {
  const md = readFileSync(join(ROOT, PLAYBOOK), "utf8");
  const { head, rows } = table(md, /^\|\s*#\s*\|\s*Stage\s*\|/);
  expect(head.slice(0, 2)).toEqual(["#", "Stage"]);
  expect(rows.map((r) => r[0])).toEqual(STAGES.map((_, i) => String(i + 1)));
  expect(rows.map((r) => r[1])).toEqual(STAGES);
  expect(rows.filter((r) => r.length !== head.length)).toEqual([]); // no stray "|" splits a row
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
