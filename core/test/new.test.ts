// `anim new <template> <name>` (core/src/cli/new.ts): a project written from a template's scaffold. Every run here
// goes into a temporary root that holds a `core` symlink to this core, so the project lands at <tmp>/project/<name>/
// and its scenes reach core at the real ../../../ depth. The real project/ folder is never written.
// Checked: the placeholders are gone and filled in (a title with quotes, "#", ": " and Thai survives the yaml), the
// neutral names are renamed, the project's CLAUDE.md points at exactly one PLAYBOOK.md, scenes/core.ts resolves to
// the deck entry, the decks load, the starter scene mounts with one hold per step, the second-language notes file
// comes only with a second speech language, the starter notes file parses as a narration script (and the script check
// names each of its placeholders as an error) while the starter deck's own notes (no tags) are refused by the parser,
// deck.yaml's commented meta.narration switches on as it is written (the fake voice, the right script file, no owner
// rewrite recorded yet), the brief asks for the owner's working language beside the slide and speech languages,
// the next steps print the title and languages scaffold() wrote (the defaults included) and how to redo them, with
// the command and its flags on one line, and every refusal (a folder that is not empty, `../x`, a name with spaces, a title of more than one line; an
// unknown, reserved or shared template) exits 2 with nothing written.
import { test, expect, beforeAll, afterAll, spyOn } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_LANG, listTemplates, newMain, scaffold } from "../src/cli/new.ts";
import { checkScript, findingText, ownerRewrite } from "../src/deck/narration/check.ts";
import { FAKE_VOICE, loadNarration, narrationClips } from "../src/deck/narration/config.ts";
import { loadDeck } from "../src/deck/spec.ts";
import { FRAME } from "../src/deck/runtime/motion.ts";
import type { SlideCtx, SlideResult } from "../src/deck/runtime/types.ts";
import { gsap } from "../src/kit/util.ts";
import { createCamera } from "../src/runtime/camera.ts";
import { SAFE_AREA } from "../src/runtime/safe-area.ts";
import { host, textCtx } from "./kit/helpers.ts";

const CORE = resolve(import.meta.dir, "..");
const SCAFFOLD = join(CORE, "templates/presentation/scaffold");
const PLAYBOOK = join(CORE, "templates/presentation/PLAYBOOK.md");
const DATE = "2026-01-02";

/** Holds every temporary root, so a write that escapes a root (`../x`) still lands where the test can see it. */
let base: string;
beforeAll(() => { base = mkdtempSync(join(tmpdir(), "anim-new-")); });
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** A fresh animationTool root: an empty folder with `core` linked to this core. */
function makeRoot(): string {
  const root = mkdtempSync(join(base, "root-"));
  symlinkSync(CORE, join(root, "core"));
  return root;
}

/** Every path under `dir` (symlinks listed, not followed), relative, sorted: a picture of what is on disk. */
function tree(dir: string, under = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, under)).sort()) {
    const rel = under ? `${under}/${name}` : name;
    out.push(rel);
    if (lstatSync(join(dir, rel)).isDirectory()) out.push(...tree(dir, rel));
  }
  return out;
}

/** The project files a scaffold should give: its files under their live names, the notes file only with a second
 *  speech language (as notes.<speech>.yaml). */
function expectedFiles(speech: string | null): string[] {
  const live: Record<string, string> = { "project-CLAUDE.md": "CLAUDE.md", gitignore: ".gitignore" };
  const all = tree(SCAFFOLD).filter((p) => lstatSync(join(SCAFFOLD, p)).isFile());
  return all.flatMap((p) => {
    if (p === "notes.speech.yaml") return speech ? [`notes.${speech}.yaml`] : [];
    return [live[p] ?? p];
  }).sort();
}

/** Runs newMain with its output captured: exit code, stdout and stderr. */
async function runNew(argv: string[], root: string): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const o = spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => (out.push(String(s)), true));
  const e = spyOn(console, "error").mockImplementation((...a: unknown[]) => { err.push(a.join(" ")); });
  try {
    const code = await newMain(argv, root);
    return { code, out: out.join(""), err: err.join("\n") };
  } finally {
    o.mockRestore();
    e.mockRestore();
  }
}

// ---- templates ------------------------------------------------------------------------------------------------------

test("listTemplates: folders with PLAYBOOK.md and scaffold/, never the shared stages", () => {
  expect(listTemplates(CORE)).toEqual(["presentation"]);
  const core = mkdtempSync(join(base, "core-"));
  for (const d of ["templates/good/scaffold", "templates/no-scaffold", "templates/stages/scaffold", "templates/no-playbook/scaffold"]) {
    mkdirSync(join(core, d), { recursive: true });
  }
  for (const f of ["templates/good/PLAYBOOK.md", "templates/no-scaffold/PLAYBOOK.md", "templates/stages/PLAYBOOK.md"]) writeFileSync(join(core, f), "");
  writeFileSync(join(core, "templates/README.md"), "");
  expect(listTemplates(core)).toEqual(["good"]);
  expect(listTemplates(join(base, "no-such-core"))).toEqual([]);
});

// ---- a scaffolded project -------------------------------------------------------------------------------------------

test("scaffold writes every scaffold file under its live name, placeholders filled in, and no second notes file", async () => {
  const root = makeRoot();
  const r = await scaffold({ template: "presentation", name: "trial", root, date: DATE });
  expect(r.dir).toBe(join(root, "project", "trial"));
  expect(r.files).toEqual(expectedFiles(null));
  expect([r.title, r.lang, r.speech]).toEqual(["trial", DEFAULT_LANG, DEFAULT_LANG]); // the defaults, as written
  expect(tree(r.dir).filter((p) => lstatSync(join(r.dir, p)).isFile()).sort()).toEqual(r.files);
  // renamed on copy: no neutral name is left, the live ones are there
  for (const f of ["CLAUDE.md", ".gitignore", "deck.yaml", "scenes/core.ts", "scenes/example.ts"]) expect(r.files).toContain(f);
  for (const f of ["project-CLAUDE.md", "gitignore", "notes.speech.yaml"]) expect(r.files).not.toContain(f);
  expect(r.files.some((f) => f.startsWith("notes."))).toBe(false); // speech = lang: the slides' notes are the script
  // no placeholder or brace pair is left anywhere; the values are in
  for (const f of r.files) expect([f, /\{\{|\}\}/.test(readFileSync(join(r.dir, f), "utf8"))]).toEqual([f, false]);
  const claude = readFileSync(join(r.dir, "CLAUDE.md"), "utf8");
  expect(claude).toStartWith("# trial\n"); // the title defaults to the name
  expect(claude).toContain("presentation");
  expect(claude).toContain(DATE);
  expect(claude).toContain(`Slides in \`${DEFAULT_LANG}\`, speech in \`${DEFAULT_LANG}\``);
  expect(readFileSync(join(r.dir, ".gitignore"), "utf8")).toStartWith("# trial: ");
  // the meta.notes line stays a comment
  const deck = readFileSync(join(r.dir, "deck.yaml"), "utf8");
  expect(deck).toContain(`  # notes: { ${DEFAULT_LANG}: notes.${DEFAULT_LANG}.yaml }`);
  // the decks load as the deck tools load them
  const loaded = await loadDeck(join(r.dir, "deck.yaml"));
  expect(loaded.spec.meta).toMatchObject({ title: "trial", lang: DEFAULT_LANG });
  expect(loaded.spec.meta.notes).toBeUndefined();
  expect(loaded.spec.slides.map((s) => s.id)).toEqual(["title", "agenda", "example", "end"]);
  for (const dev of ["dev-example.yaml", "dev-look.yaml"]) {
    const d = await loadDeck(join(r.dir, dev));
    expect(d.spec.meta.lang).toBe(DEFAULT_LANG);
    expect(d.spec.slides.length).toBeGreaterThan(0);
  }
  expect((await loadDeck(join(r.dir, "dev-example.yaml"))).spec.slides.map((s) => s.scene)).toEqual([join(r.dir, "scenes/example.ts")]);
});

test("the date defaults to today by the local clock", async () => {
  const root = makeRoot();
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const r = await scaffold({ template: "presentation", name: "dated", root });
  expect(readFileSync(join(r.dir, "CLAUDE.md"), "utf8")).toContain(`Scaffolded on ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.`);
});

test("a second speech language writes notes.<speech>.yaml and switches deck.yaml's meta.notes on", async () => {
  const root = makeRoot();
  const r = await scaffold({ template: "presentation", name: "two-lang", root, lang: "en", speech: "th", date: DATE });
  expect(r.files).toEqual(expectedFiles("th"));
  const deck = readFileSync(join(r.dir, "deck.yaml"), "utf8");
  expect(deck).toContain("\n  notes: { th: notes.th.yaml }\n");
  expect(deck).not.toContain("# notes: {");
  const loaded = await loadDeck(join(r.dir, "deck.yaml"));
  expect(loaded.spec.meta.lang).toBe("en");
  expect(loaded.spec.meta.notes).toEqual({ th: join(r.dir, "notes.th.yaml") });
  for (const s of loaded.spec.slides) expect([s.id, typeof s.notesAlt?.th]).toEqual([s.id, "string"]);
  expect(readFileSync(join(r.dir, "notes.th.yaml"), "utf8")).toStartWith("# The th notes of deck.yaml");
  // the dev decks carry no notes line: the notes file names every slide of the deck
  expect((await loadDeck(join(r.dir, "dev-example.yaml"))).spec.meta.notes).toBeUndefined();
  // a language code with a region works as a yaml key and a file name
  const zh = await scaffold({ template: "presentation", name: "zh", root, lang: "en", speech: "zh-Hant", date: DATE });
  expect(zh.files).toContain("notes.zh-Hant.yaml");
  expect((await loadDeck(join(zh.dir, "deck.yaml"))).spec.meta.notes).toEqual({ "zh-Hant": join(zh.dir, "notes.zh-Hant.yaml") });
});

test("a title with quotes, a backslash, '#', ': ', '$&' and Thai reaches the decks as it was typed", async () => {
  const root = makeRoot();
  const title = 'Plan "B": Q1 #2 \\ $& ภาพรวม';
  const r = await scaffold({ template: "presentation", name: "titled", root, title, date: DATE });
  expect((await loadDeck(join(r.dir, "deck.yaml"))).spec.meta.title).toBe(title);
  expect((await loadDeck(join(r.dir, "dev-example.yaml"))).spec.meta.title).toBe(`${title}, example scene`);
  expect((await loadDeck(join(r.dir, "dev-look.yaml"))).spec.meta.title).toBe(`${title}, look reference`);
  expect(readFileSync(join(r.dir, "CLAUDE.md"), "utf8")).toStartWith(`# ${title}\n`); // markdown: as typed
  // the yaml escape is safe because the scaffold writes {{title}} in yaml only inside "…" or in a comment
  for (const f of tree(SCAFFOLD).filter((p) => /\.ya?ml$/.test(p))) {
    const lines = readFileSync(join(SCAFFOLD, f), "utf8").split("\n").filter((l) => l.includes("{{title}}"));
    for (const l of lines) expect([f, l.trimStart().startsWith("#") || /"[^"]*\{\{title\}\}[^"]*"/.test(l)]).toEqual([f, true]);
  }
});

test("the project's CLAUDE.md points at exactly one PLAYBOOK.md, the template's, and it exists", async () => {
  const root = makeRoot();
  const r = await scaffold({ template: "presentation", name: "pointer", root, date: DATE });
  const text = readFileSync(join(r.dir, "CLAUDE.md"), "utf8");
  const named = [...new Set([...text.matchAll(/[\w./-]*PLAYBOOK\.md/g)].map((m) => resolve(r.dir, m[0])))];
  expect(named).toEqual([join(root, "core/templates/presentation/PLAYBOOK.md")]);
  expect(realpathSync(named[0]!)).toBe(realpathSync(PLAYBOOK));
});

test("scenes/core.ts is there and resolves to the deck entry; the starter scene mounts with one hold per step", async () => {
  const root = makeRoot();
  const r = await scaffold({ template: "presentation", name: "scene", root, date: DATE });
  const shim = readFileSync(join(r.dir, "scenes/core.ts"), "utf8");
  const spec = /from\s+"([^"]+)"/.exec(shim)![1]!;
  const entry = resolve(join(r.dir, "scenes"), spec);
  expect(entry).toBe(join(root, "core/src/deck/index.ts"));
  expect(existsSync(entry)).toBe(true);
  expect(realpathSync(entry)).toBe(realpathSync(join(CORE, "src/deck/index.ts")));

  // imported from the project, through ./core.ts and the core symlink, as the deck build imports it
  const file = join(r.dir, "scenes/example.ts");
  const src = readFileSync(file, "utf8");
  const mod = (await import(pathToFileURL(file).href)) as { texts: string[]; mount(root: HTMLElement, ctx: SlideCtx): SlideResult };
  expect(Array.isArray(mod.texts)).toBe(true);
  const el = host();
  // textCtx throws on any string that is not listed: so every string the scene draws is in its texts
  const ctx: SlideCtx = {
    size: { w: 1920, h: 1080 }, aspect: "16:9", safe: { ...SAFE_AREA["16:9"] }, content: { ...FRAME.content },
    text: textCtx(mod.texts).text, camera: createCamera(el, { w: 1920, h: 1080 }), gsap, params: {}, slide: { id: "example" },
  };
  const out = mod.mount(el, ctx);
  expect(out.tl.paused()).toBe(true);
  const steps = (src.match(/\.step\(/g) ?? []).length;
  expect(steps).toBe(2); // the deck.yaml notes have a Hold 1 and a Hold 2 for this slide
  expect(out.holds).toHaveLength(steps);
  expect(out.holds!.at(-1)).toBeCloseTo(out.tl.duration(), 6);
});

// ---- refusals: exit 2, nothing written --------------------------------------------------------------------------------

test("refusals exit 2 with the reason, and leave the disk as it was", async () => {
  const root = makeRoot();
  // an existing project folder with a file in it
  mkdirSync(join(root, "project", "taken"), { recursive: true });
  writeFileSync(join(root, "project", "taken", "keep.md"), "mine\n");
  const cases: [string[], RegExp][] = [
    [["presentation", "taken"], /exists and is not an empty folder/],
    [["presentation", "../x"], /not a plain folder name/],
    [["presentation", "../../x"], /not a plain folder name/],
    [["presentation", "my deck"], /not a plain folder name/],
    [["presentation", "Trial"], /not a plain folder name/],
    [["presentation", "-x"], /not a plain folder name/],
    [["explainer", "x"], /template "explainer" is reserved, not built yet \(available: presentation\)/],
    [["story-clip", "x"], /template "story-clip" is reserved, not built yet/],
    [["nope", "x"], /unknown template "nope" \(available: presentation\)/],
    [["stages", "x"], /"stages" holds the stage docs the templates share; it is not a template/],
    [["../core/templates/presentation", "x"], /unknown template/],
    [["presentation", "x", "--lang", "Thai"], /--lang "Thai" is not a language code/],
    [["presentation", "x", "--speech", "../th"], /--speech "\.\.\/th" is not a language code/],
    [["presentation", "x", "--title", "two\nlines"], /--title must be one line/],
    [["presentation", "x", "--title", " "], /--title must be one line/],
    [["presentation", "x", "--title", "next\u0085line"], /--title must be one line/],
    [["presentation", "x", "--title", "line\u2028separator"], /--title must be one line/],
    [["presentation", "x", "--title", "paragraph\u2029separator"], /--title must be one line/],
    [["presentation"], /missing <name>/],
    [[], /missing <template>/],
    [["presentation", "x", "extra"], /unexpected arguments: extra/],
    [["presentation", "x", "--out", "y"], /--out/],
  ];
  const before = tree(base);
  for (const [argv, why] of cases) {
    const r = await runNew(argv, root);
    expect([argv.join(" "), r.code]).toEqual([argv.join(" "), 2]);
    expect(r.err).toMatch(why);
    expect(r.out).toBe("");
  }
  expect(tree(base)).toEqual(before); // nothing written, inside the root or next to it
  expect(readFileSync(join(root, "project", "taken", "keep.md"), "utf8")).toBe("mine\n");
});

test("scaffold() refuses the same way, with nothing written: the project/ folder is not even created", async () => {
  const root = makeRoot();
  await expect(scaffold({ template: "presentation", name: "../x", root })).rejects.toThrow(/not a plain folder name/);
  await expect(scaffold({ template: "explainer", name: "x", root })).rejects.toThrow(/reserved, not built yet/);
  await expect(scaffold({ template: "stages", name: "x", root })).rejects.toThrow(/not a template/);
  await expect(scaffold({ template: "presentation", name: "x", root, date: "02/01/2026" })).rejects.toThrow(/not YYYY-MM-DD/);
  expect(readdirSync(root)).toEqual(["core"]);
});

/** A scaffolded deck with meta.narration switched on for `speech`, as a project does at the voice stage, loaded. */
async function narrated(name: string, langs: { lang?: string; speech?: string }, speech: string) {
  const r = await scaffold({ template: "presentation", name, root: makeRoot(), date: DATE, ...langs });
  const path = join(r.dir, "deck.yaml");
  const text = readFileSync(path, "utf8");
  expect(text.split("\nmeta:\n")).toHaveLength(2);
  writeFileSync(path, text.replace("\nmeta:\n", `\nmeta:\n  narration: { lang: ${speech} }\n`));
  const deck = await loadDeck(path);
  return { deck, n: loadNarration(deck) };
}

test("the starter notes.<speech>.yaml parses as a narration script: every placeholder line carries a tag", async () => {
  // the clips are only parsed, nothing is voiced
  const { deck, n } = await narrated("speech-th", { lang: "en", speech: "th" }, "th");
  expect(n.parity).toBe(true);
  expect(narrationClips(deck, n).map((c) => c.key)).toEqual(["title/1", "agenda/1", "example/1", "example/2", "end/1"]);
});

test("the starter script's placeholders are script-check errors: starter text is neither voiced nor taken for the rewrite", async () => {
  // a project fresh from `anim new` with a speech language of its own, its narration switched on; nothing is voiced
  const { deck, n } = await narrated("speech-check", { lang: "en", speech: "th" }, "th");
  const r = await checkScript(deck, n);
  // one per spoken placeholder line; the paragraph about the whole slide ("Do not say: <…>") is never spoken
  expect(r.findings.map((f) => `${f.level}: ${findingText(f).replace(/: ".*$/, "")}`)).toEqual([
    "error: title Hold 1: a placeholder left in the script",
    "error: agenda Hold 1: a placeholder left in the script",
    "error: example Hold 1: a placeholder left in the script",
    "error: example Hold 2: a placeholder left in the script",
    "error: end Hold 1: a placeholder left in the script",
  ]);
  expect(r.findings[0]!.message).toContain('"<the greeting, and who is speaking>"');
});

test("the starter deck's own notes carry no tags: narrated as they are, they stop at the first hold", async () => {
  // a one-language deck shows its notes as written in the presenter, so the scaffold leaves the tags to the script stage
  const { deck, n } = await narrated("same-lang", {}, DEFAULT_LANG);
  expect(n.parity).toBe(false);
  expect(() => narrationClips(deck, n)).toThrow("title Hold 1: this line has no [tag] in front, so it cannot be voiced");
});

/** deck.yaml with its commented meta.narration block switched on, as a project does at the script stage: the block's
 *  own lines uncommented, the lines one comment level deeper (a voice file, a lexicon) left as comments. */
function narrationOn(text: string): string {
  const lines = text.split("\n");
  const at = lines.indexOf("  # narration:");
  expect(at).toBeGreaterThan(0);
  expect(lines.lastIndexOf("  # narration:")).toBe(at); // one block
  lines[at] = "  narration:";
  for (let i = at + 1; lines[i]?.startsWith("  #   "); i++) lines[i] = `  ${lines[i]!.slice(4)}`;
  return lines.join("\n");
}

test("deck.yaml's commented meta.narration, switched on, gives the fake voice and the right script; no rewrite is recorded yet", async () => {
  const cases = [
    { name: "narr-one", langs: {}, speech: DEFAULT_LANG, script: "deck.yaml" },
    { name: "narr-two", langs: { lang: "en", speech: "th" }, speech: "th", script: "notes.th.yaml" },
  ];
  for (const c of cases) {
    const r = await scaffold({ template: "presentation", name: c.name, root: makeRoot(), date: DATE, ...c.langs });
    const path = join(r.dir, "deck.yaml");
    // a fresh project records no owner rewrite: no header line of the scaffold reads as one
    for (const f of r.files.filter((x) => /\.ya?ml$/.test(x))) expect(ownerRewrite(join(r.dir, f))).toEqual({ file: join(r.dir, f) });
    const on = narrationOn(readFileSync(path, "utf8"));
    expect(on).toContain("\n    # voice: voice.yaml\n"); // the real voice file's line stays a comment
    writeFileSync(path, on);
    const n = loadNarration(await loadDeck(path));
    expect([c.name, n.lang, n.voice, n.voiceFile, n.lexiconFile, n.notices]).toEqual([c.name, c.speech, FAKE_VOICE, undefined, undefined, []]);
    expect(n.scriptFile).toBe(join(r.dir, c.script));
    expect(ownerRewrite(n.scriptFile)).toEqual({ file: n.scriptFile });
  }
});

test("the brief asks for the owner's working language beside the slide and speech languages; CLAUDE.md points at it", async () => {
  const r = await scaffold({ template: "presentation", name: "langs", root: makeRoot(), lang: "en", speech: "th", date: DATE });
  const brief = readFileSync(join(r.dir, "BRIEF.md"), "utf8");
  const languages = brief.split("\n## Languages\n")[1]!.split("\n## ")[0]!;
  expect(languages.split("\n").filter((l) => l.startsWith("- ")).slice(0, 3)).toEqual([
    "- Slide language: `en` (from the scaffold; confirm).",
    "- Speech language: `th` (from the scaffold; confirm).",
    "- Owner's working language:",
  ]);
  expect(readFileSync(join(r.dir, "CLAUDE.md"), "utf8")).toMatch(/owner's working language, which\n`BRIEF\.md` records under Languages/);
  // prose, so read across its line wraps
  const storyboard = readFileSync(join(r.dir, "STORYBOARD.md"), "utf8").replace(/\s+/g, " ");
  expect(storyboard).toContain("written in the owner's working language (`BRIEF.md`, Languages)");
});

test("the brief offers the title and languages as scaffolded as Q0's default, and has a line for the title and the project repo", async () => {
  const r = await scaffold({ template: "presentation", name: "seeded", root: makeRoot(), title: "Seeded", lang: "en", speech: "th", date: DATE });
  const brief = readFileSync(join(r.dir, "BRIEF.md"), "utf8");
  const q0 = brief.split("\n").find((l) => l.startsWith("| Q0 |"))!;
  // the scaffold cannot know whether the owner gave these: they are the default offered, and Answer and Date stay empty
  expect(q0.split("|").map((c) => c.trim()).slice(1, -1)).toEqual([
    "Q0", "", "", "every file", "before scaffold", '"Seeded", slides `en`, speech `th` (as scaffolded)', "", "",
  ]);
  expect(brief.split("\n## Occasion\n")[1]!.split("\n")[1]).toStartWith('- Title: "Seeded" (Q0).');
  expect(brief).toContain("\n## Project repo\n");
});

test("an existing empty project folder is filled in", async () => {
  const root = makeRoot();
  mkdirSync(join(root, "project", "empty"), { recursive: true });
  const r = await scaffold({ template: "presentation", name: "empty", root, date: DATE });
  expect(r.files).toEqual(expectedFiles(null));
});

test("newMain: exit 0, the next steps on stdout, and no git run", async () => {
  const root = makeRoot();
  const r = await runNew(["presentation", "steps", "--title", "Steps", "--lang", "en", "--speech", "th"], root);
  expect(r.code).toBe(0);
  const dir = join(root, "project", "steps");
  expect(r.out).toContain(dir); // the root is not under the working folder here: the full path
  expect(r.out).toContain("git init");
  // the private remote and a title changed late are the brief's: the output points at the lines that hold them
  const flat = r.out.replace(/\s+/g, " ");
  expect(flat).toContain("BRIEF.md's Project repo line");
  expect(flat).toContain("BRIEF.md's Title line");
  expect(r.out).toContain(join(dir, "CLAUDE.md"));
  expect(r.out).toContain("the brief");
  // what was written, and how to redo it; the playbook is read before the project's CLAUDE.md, as the root CLAUDE.md says
  expect(r.out).toContain('Title "Steps", slides in en, speech in th.');
  const playbook = r.out.indexOf(join(root, "core/templates/presentation/PLAYBOOK.md"));
  expect(playbook).toBeGreaterThan(0);
  expect(playbook).toBeLessThan(r.out.indexOf(join(dir, "CLAUDE.md")));
  expect(existsSync(join(dir, ".git"))).toBe(false);
  expect(existsSync(join(dir, "notes.th.yaml"))).toBe(true);
  expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toStartWith("# Steps\n");
  // --help: exit 0, the usage and the templates there are
  const h = await runNew(["--help"], root);
  expect(h.code).toBe(0);
  expect(h.out).toContain("anim new <template> <name> [--title <text>] [--lang <code>] [--speech <code>]");
  expect(h.out).toContain("Templates: presentation (reserved, not built yet: explainer, story-clip)");
  expect(h.out).toContain("Ask the owner for the title, the slides' language and the speech language first");
  expect(dirname(dir)).toBe(join(root, "project"));
});

test("newMain prints the title and languages as written: the defaults with no flag, the speech following --lang alone", async () => {
  const root = makeRoot();
  const bare = await runNew(["presentation", "bare"], root);
  expect(bare.code).toBe(0);
  expect(bare.out).toContain(`Title "bare", slides in ${DEFAULT_LANG}, speech in ${DEFAULT_LANG}.`);
  expect(readFileSync(join(root, "project", "bare", "CLAUDE.md"), "utf8")).toContain(`Slides in \`${DEFAULT_LANG}\`, speech in \`${DEFAULT_LANG}\``);
  const th = await runNew(["presentation", "lang-only", "--lang", "th"], root);
  expect(th.code).toBe(0);
  expect(th.out).toContain('Title "lang-only", slides in th, speech in th.');
  expect(existsSync(join(root, "project", "lang-only", "notes.th.yaml"))).toBe(false); // one language: no second notes file
  // the way to redo it names the command with its three flags on one line
  for (const out of [bare.out, th.out]) {
    expect(out.split("\n").filter((l) => l.includes("anim new again with --title, --lang and --speech"))).toHaveLength(1);
  }
});
