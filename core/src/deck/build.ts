// Live deck build: deck.yaml + scenes → one static folder that Chrome opens from file:// or any static server.
// Node code. Output, flat: index.html, bundle.js (an IIFE holding the player, the layouts, every scene, core's
// narration runtime when the deck is narrated, the deck's own module when it has one, and the deck data), the bundled
// fonts, the core css, theme.css when the deck has one, media/. Relative URLs only, no reload client, nothing fetched
// at run time (a narrated deck asks its server for voice/ only once a narration key is pressed). The build writes
// <out>.tmp-<pid> and renames it over <out> at the end, so a failed build leaves the last good one in place.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveAssets } from "./media.ts";
import { loadNarration, scriptOf } from "./narration/config.ts";
import { sentHash } from "./narration/narrate.ts";
import { clips } from "./narration/script.ts";
import type { DeckData } from "./runtime/types.ts";
import { loadDeck, type LoadedDeck } from "./spec.ts";
import { collectStrings, segmentDeck } from "./text.ts";

/**
 * `clips`: one line per video slide (`<slide id>: 12.3 MB, 1.9 Mbps, 52.0 s`); `warnings`: a clip above 150 MB, a
 * hold on a moving picture, a narrated slide whose script does not parse. The callers print both on stderr (stdout
 * carries the folder, serve's JSON, check's issues).
 */
export interface DeckBuild { dir: string; indexHtml: string; slides: { id: string; appendix: boolean }[]; clips: string[]; warnings: string[] }

const CORE = resolve(import.meta.dir, "../..");
const PLAYER = join(CORE, "src/deck/runtime/player.ts");
const LAYOUTS_INDEX = join(CORE, "src/deck/runtime/layouts/index.ts");
/** The narration runtime a narrated deck's bundle attaches (modes, clip player, the presenter's control room). */
const NARRATION = join(CORE, "src/deck/narration/runtime/index.ts");
const FONTS_DIR = join(CORE, "fonts");
/** Linked in this order after fonts.css: deck.css after tokens.css (its --fs-chip wins), then the structure. */
const CSS: [string, string][] = [
  ["tokens.css", join(CORE, "tokens/tokens.css")],
  ["deck.css", join(CORE, "tokens/deck.css")],
  ["styles.css", join(CORE, "src/deck/runtime/styles.css")],
];
const ENTRY = "entry.ts";
const BUNDLE = "bundle.js";
/** Marks an index.html as ours: only a folder holding one (or an empty folder) is ever replaced. */
const GENERATOR = '<meta name="generator" content="anim deck build">';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `out` is new, empty, or an earlier deck build; anything else (a user's folder, the deck folder) is refused. */
function assertReplaceable(out: string): void {
  if (!existsSync(out)) return;
  if (!statSync(out).isDirectory()) throw new Error(`output ${out} is a file, not a folder`);
  if (readdirSync(out).length === 0) return;
  const html = join(out, "index.html");
  if (existsSync(html) && readFileSync(html, "utf8").includes(GENERATOR)) return;
  throw new Error(`output ${out} is not empty and is not a deck build: give a new or empty folder`);
}

/** The modules a deck brings: each scene slide's scene (key "scene:<id>") and each art scene (key "art:<id>"). */
function sceneModules(deck: LoadedDeck): { id: string; key: string; path: string; what: string }[] {
  return deck.spec.slides.flatMap((s) => [
    ...(s.scene === undefined ? [] : [{ id: s.id, key: `scene:${s.id}`, path: s.scene, what: "scene" }]),
    ...(s.art?.scene === undefined ? [] : [{ id: s.id, key: `art:${s.id}`, path: s.art.scene, what: "art scene" }]),
  ]);
}

/** Every scene and art scene loads in Bun (collectStrings imports it for its texts) and exports mount(). Errors name slide and file. */
async function checkScenes(deck: LoadedDeck): Promise<void> {
  for (const s of sceneModules(deck)) {
    let m: { mount?: unknown };
    try {
      m = (await import(pathToFileURL(s.path).href)) as { mount?: unknown };
    } catch (e) {
      throw new Error(`slide "${s.id}": ${s.what} ${s.path} does not load: ${message(e)}`, { cause: e });
    }
    if (typeof m.mount !== "function") throw new Error(`slide "${s.id}": ${s.what} ${s.path} must export mount(root, ctx)`);
  }
}

/**
 * The bundle's entry: imports startDeck, LAYOUTS and each scene and art scene by absolute path, inlines the deck data and starts
 * the deck on #root. A rejection is written into the page as a visible error box, then rethrown (a page error).
 * Once the deck has started (attachRuntime): a `narrated` deck attaches core's narration runtime, given this window,
 * and then a `runtime` module (meta.runtime) attaches, imported by name, so a module without an attach fails the bundle.
 * The narration goes first, so its key claims (n, a, x, Esc, r) come before the module's. A deck with neither gets
 * the entry it always had, and a deck with only a module the same entry as before narration existed.
 */
function entrySource(data: DeckData, scenes: { key: string; path: string }[], runtime?: string, narrated = false): string {
  const idents = new Map<string, string>();
  for (const s of scenes) if (!idents.has(s.path)) idents.set(s.path, `scene${idents.size}`);
  const imports = [...idents].map(([path, name]) => `import * as ${name} from ${JSON.stringify(path)};`);
  if (narrated) imports.push(`import { attach as narration } from ${JSON.stringify(NARRATION)};`);
  if (runtime !== undefined) imports.push(`import { attach as deckRuntime } from ${JSON.stringify(runtime)};`);
  const entries = scenes.map((s) => `${JSON.stringify(s.key)}: ${idents.get(s.path)}`);
  const start = "startDeck(root, data as never, modules as never)";
  const run = !narrated
    ? (runtime === undefined ? `await ${start};` : `attachRuntime(deckRuntime, await ${start}, data as never);`)
    : [
      `const deck = await ${start};`,
      "attachRuntime((h, d) => narration(h, d, window), deck, data as never);",
      ...(runtime === undefined ? [] : ["attachRuntime(deckRuntime, deck, data as never);"]),
    ].join("\n  ");
  return `// GENERATED by core/src/deck/build.ts and deleted after bundling. Do not edit.
import { ${runtime === undefined && !narrated ? "startDeck" : "attachRuntime, startDeck"} } from ${JSON.stringify(PLAYER)};
import { LAYOUTS } from ${JSON.stringify(LAYOUTS_INDEX)};
${imports.join("\n")}

const data = ${JSON.stringify(data)};
const modules = { ...LAYOUTS, ${entries.join(", ")} };

function showError(e: unknown): void {
  const box = document.createElement("pre");
  box.className = "deck-error";
  box.style.cssText = "position:fixed;left:32px;right:32px;top:32px;z-index:2147483647;margin:0;padding:24px 32px;" +
    "white-space:pre-wrap;font:28px/1.4 monospace;color:#ffffff;background:#a31515;border-radius:8px";
  box.textContent = "The deck failed to start.\\n" + (e instanceof Error ? e.message : String(e));
  document.body.append(box);
}

async function main(): Promise<void> {
  const root = document.getElementById("root");
  if (!root) throw new Error("#root element missing");
  ${run}
}

main().catch((e: unknown) => {
  showError(e);
  throw e;
});
`;
}

function indexHtml(title: string, lang: string, theme: boolean): string {
  const css = ["fonts.css", ...CSS.map(([name]) => name), ...(theme ? ["theme.css"] : [])];
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" data-aspect="16:9">
<head>
<meta charset="utf-8">
${GENERATOR}
<title>${escapeHtml(title)}</title>
${css.map((f) => `<link rel="stylesheet" href="./${f}">`).join("\n")}
</head>
<body>
<div id="root"></div>
<script src="./${BUNDLE}"></script>
</body>
</html>
`;
}

/**
 * `entry` → `<dir>/bundle.js` with the settings of core/src/render/write.ts (browser IIFE; .svg inlines as markup; a
 * raster a scene imports is copied beside the bundle and the import evaluates to its relative URL).
 * Run as a `bun build` child process, not Bun.build(): under `bun test` (Bun 1.3.11), once the process has loaded
 * gsap (a static or dynamic import, as the scene import for texts does), every Bun.build() after the first fails with
 * "EBADF reading file" / "Unexpected reading file" on gsap/index.js. Plain `bun` is unaffected. Minimal repro, in a
 * test file: `import "gsap"`, then `await Bun.build({ entrypoints: [<player.ts>], target: "browser", format: "iife" })`
 * twice. A child process costs ~25 ms and keeps every test (and any long-lived process) building as often as it likes.
 * It runs in `dir`, so no bunfig.toml or .env of the caller's working folder reaches it.
 */
async function bundle(entry: string, dir: string): Promise<void> {
  const p = Bun.spawn([process.execPath, "build", entry, "--outdir", dir, "--entry-naming", BUNDLE,
    "--target", "browser", "--format", "iife",
    "--loader", ".svg:text", "--loader", ".png:file", "--loader", ".webp:file", "--loader", ".jpg:file"],
  { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  // Bun's own messages carry the file and position: "at /path/scene.ts:1:7"
  if (code !== 0) throw new Error(`bundle failed:\n${stderr.trim()}`);
}

/** Writes the whole folder into `dir` (which exists and is empty). */
async function writeFolder(dir: string, deck: LoadedDeck, data: DeckData, copies: { from: string; to: string }[]): Promise<void> {
  await mkdir(join(dir, "media"));
  for (const c of copies) await copyFile(c.from, join(dir, c.to));

  const entry = join(dir, ENTRY);
  await Bun.write(entry, entrySource(data, sceneModules(deck), deck.spec.meta.runtime, data.narration !== undefined));
  try {
    await bundle(entry, dir);
  } finally {
    await rm(entry, { force: true });
  }

  // Flat: fonts.css refers to url(./<file>.ttf).
  for (const f of await readdir(FONTS_DIR, { withFileTypes: true })) {
    if (f.isFile()) await copyFile(join(FONTS_DIR, f.name), join(dir, f.name));
  }
  for (const [name, src] of CSS) await copyFile(src, join(dir, name));
  const theme = deck.spec.meta.theme;
  if (theme !== undefined) await copyFile(theme, join(dir, "theme.css"));
  await Bun.write(join(dir, "index.html"), indexHtml(data.title, data.lang, theme !== undefined));
}

/**
 * A narrated deck's data.narration: the script's language and, by clip key, the hash of the text each clip gives the
 * voice (narrate's sentHash of the same clips), so the page plays only clips voiced from the script as built. A slide
 * whose script does not parse (a spoken line with no tag) gets no keys and one warning: it stays silent, and the rest
 * of the deck builds and narrates. A voice or lexicon file that is not valid fails the build, like any deck.yaml error.
 */
export function narrationData(deck: LoadedDeck, warnings: string[] = []): DeckData["narration"] {
  const n = loadNarration(deck);
  const script = scriptOf(deck, n);
  const sent: Record<string, string> = {};
  for (const s of deck.spec.slides) {
    try {
      for (const c of clips(script, [s], n.lexicon)) sent[c.key] = sentHash(c.tts);
    } catch (e) {
      warnings.push(`narration: slide "${s.id}" plays no clip, its script does not parse: ${message(e)}`);
    }
  }
  return { lang: n.lang, sent };
}

/** Moves `tmp` to `out`, replacing an earlier build; on failure the earlier build is put back. */
async function swapIn(tmp: string, out: string): Promise<void> {
  if (!existsSync(out)) return rename(tmp, out);
  const old = `${out}.old-${process.pid}`;
  await rm(old, { recursive: true, force: true });
  await rename(out, old);
  try {
    await rename(tmp, out);
  } catch (e) {
    await rename(old, out);
    throw e;
  }
  await rm(old, { recursive: true, force: true });
}

export async function buildDeck(deckPath: string, outDir?: string): Promise<DeckBuild> {
  const deck = await loadDeck(deckPath);
  const out = resolve(outDir ?? join(deck.dir, "out", "deck"));
  assertReplaceable(out);
  const assets = await resolveAssets(deck);
  await checkScenes(deck);
  const segments = await segmentDeck(await collectStrings(deck));
  const { meta } = deck.spec;
  const warnings = [...assets.warnings];
  const data: DeckData = {
    title: meta.title, size: { w: 1920, h: 1080 }, aspect: meta.aspect, lang: meta.lang,
    ...(meta.notes ? { notesLangs: Object.keys(meta.notes) } : {}),
    ...(meta.narration ? { narration: narrationData(deck, warnings) } : {}),
    ...(assets.brand ? { brand: assets.brand } : {}),
    slides: assets.slides, segments,
  };

  const tmp = `${out}.tmp-${process.pid}`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  try {
    await writeFolder(tmp, deck, data, assets.copies);
    await swapIn(tmp, out);
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
  return {
    dir: out, indexHtml: join(out, "index.html"), slides: data.slides.map((s) => ({ id: s.id, appendix: s.appendix })),
    clips: assets.clips, warnings,
  };
}
