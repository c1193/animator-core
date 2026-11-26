// Live deck build: asset resolution, the static folder (index.html, bundle.js, fonts, css, media) and the
// `anim deck` CLI. The spawned CLI runs in plain Bun (no happy-dom preload), so it is the test that proves a scene
// importing the kit at top level loads where collectStrings imports it.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { buildDeck, narrationData, type DeckBuild } from "../../src/deck/build.ts";
import { checkDeck } from "../../src/deck/check.ts";
import { resolveAssets } from "../../src/deck/media.ts";
import { narrate } from "../../src/deck/narration/narrate.ts";
import type { Manifest } from "../../src/deck/narration/script.ts";
import type { ImageRef } from "../../src/deck/runtime/types.ts";
import { loadDeck } from "../../src/deck/spec.ts";
import { createFakeProvider } from "../../src/tts/fake.ts";
import { stageNarrated } from "./narration/stage.ts";

const CORE = resolve(import.meta.dir, "../..");
const ROOT = resolve(CORE, "..");
const BASIC = join(CORE, "test/fixtures/deck/basic/deck.yaml");
const PIC = join(CORE, "test/fixtures/deck/basic/assets/pic.png");
const META = 'meta:\n  title: Temp deck\n  aspect: "16:9"\n  lang: en\n';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 2h20v20H2z"/></svg>';
/** The segments of a scene text in the bundle's inlined data (key quoting and spacing as Bun prints them). */
const PULSE_SEGMENTS = /"Pulse one": ?\["Pulse", ?" ", ?"one"\]/;

let work: string;
let basic: DeckBuild;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-build-"));
  basic = await buildDeck(BASIC, join(work, "basic"));
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A deck folder under `work`: deck.yaml plus `files` (relative path → content). Returns the deck.yaml path. */
function tempDeck(name: string, yaml: string, files: Record<string, string | Uint8Array> = {}): string {
  const dir = join(work, name);
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "deck.yaml"), yaml);
  return join(dir, "deck.yaml");
}

/** Leftover build folders (`<out>.tmp-<pid>`, `<out>.old-<pid>`) next to the outputs in `dir`. */
const leftovers = (dir: string) => readdirSync(dir).filter((n) => /\.(tmp|old)-\d+$/.test(n));

const sha256 = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

/** Runs the CLI as documented: `bun core/src/cli/anim.ts …` from the animationTool root. */
async function anim(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
}

test("builds the basic fixture into a static folder", () => {
  const out = join(work, "basic");
  expect(basic.dir).toBe(out);
  expect(basic.indexHtml).toBe(join(out, "index.html"));
  expect(basic.slides).toEqual([
    { id: "title", appendix: false }, { id: "points", appendix: false }, { id: "compare", appendix: false },
    { id: "pulse", appendix: false }, { id: "end", appendix: false }, { id: "fig", appendix: true },
  ]);
  for (const f of ["index.html", "bundle.js", "fonts.css", "tokens.css", "deck.css", "styles.css", "Anuphan-wght.ttf", "IBMPlexSansThai-Regular.ttf"]) {
    expect(existsSync(join(out, f))).toBe(true);
  }
  expect(readFileSync(join(out, "fonts.css"), "utf8")).toBe(readFileSync(join(CORE, "fonts/fonts.css"), "utf8"));
  expect(readFileSync(join(out, "deck.css"), "utf8")).toBe(readFileSync(join(CORE, "tokens/deck.css"), "utf8"));
  expect(readFileSync(join(out, "styles.css"), "utf8")).toBe(readFileSync(join(CORE, "src/deck/runtime/styles.css"), "utf8"));
  const media = readdirSync(join(out, "media"));
  expect(media).toEqual([expect.stringMatching(/^[0-9a-f]{8}-pic\.png$/)]);
  expect(readFileSync(join(out, "media", media[0]!))).toEqual(readFileSync(PIC));
  expect(existsSync(join(out, "entry.ts"))).toBe(false);
  expect(existsSync(join(out, "theme.css"))).toBe(false);
  expect(leftovers(work)).toEqual([]);
});

test("index.html has data-aspect, no reload script and only relative URLs", () => {
  const html = readFileSync(basic.indexHtml, "utf8");
  expect(html).toMatch(/<html[^>]* data-aspect="16:9"/);
  // tokens.css, then deck.css (its --fs-chip wins), then the deck structure
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  expect(links).toEqual(["./fonts.css", "./tokens.css", "./deck.css", "./styles.css"]);
  expect(html.match(/<div id="root"><\/div>/g)?.length).toBe(1);
  expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual(['<script src="./bundle.js">']);
  expect(html).toContain("<title>Fixture deck</title>");
  for (const bad of ["http", "/__", "EventSource"]) expect(html).not.toContain(bad);
  for (const m of html.matchAll(/(?:src|href)="([^"]*)"/g)) expect(m[1]).toMatch(/^\.\/[^/]/);
});

test("a theme is linked last and copied; the default output is <deck dir>/out/deck", async () => {
  const css = ':root[data-aspect="16:9"] { --deck-accent: #aa3300; }\n';
  const yaml = `${META}  theme: look.css\nslides:\n  - id: one\n    layout: statement\n    text: One idea\n`;
  const deckPath = tempDeck("themed", yaml, { "look.css": css });
  const b = await buildDeck(deckPath);
  expect(b.dir).toBe(join(work, "themed", "out", "deck"));
  const links = [...readFileSync(b.indexHtml, "utf8").matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  expect(links).toEqual(["./fonts.css", "./tokens.css", "./deck.css", "./styles.css", "./theme.css"]);
  expect(readFileSync(join(b.dir, "theme.css"), "utf8")).toBe(css);
  expect(readdirSync(join(b.dir, "media"))).toEqual([]);
});

test("the bundle carries the deck data and the scene", () => {
  const js = readFileSync(join(basic.dir, "bundle.js"), "utf8");
  expect(js).toContain("Pulse one");
  // the scene's texts were collected at build and segmented (the scene module loaded)
  expect(js).toMatch(PULSE_SEGMENTS);
  // Bun reprints the inlined JSON as a JS literal: keys may lose their quotes
  for (const id of ["title", "points", "compare", "pulse", "end", "fig"]) expect(js).toMatch(new RegExp(`\\bid"?: ?"${id}"`));
  expect(js).toMatch(/\blayout"?: ?"scene"/);
  expect(js).toMatch(/"scene:pulse"/);
  // the deck data holds no machine paths: the scene is bundled, the picture is a relative ImageRef
  expect(js).not.toContain(PIC);
  expect(js).toMatch(/\bsrc"?: ?\{ ?"?url"?: ?"\.\/media\/[0-9a-f]{8}-pic\.png", ?"?w"?: ?320, ?"?h"?: ?180 ?\}/);
});

test("notes in a second language reach the bundle: the deck's languages and each slide's notes in them", async () => {
  const notes = readFileSync(join(CORE, "test/fixtures/deck/notes.xx.yaml"), "utf8");
  const yaml = `${META}  notes: { xx: notes.xx.yaml }\nslides:\n  - { id: tiny, layout: statement, text: One }\n  - { id: thin, layout: statement, text: Two }\n  - { id: other, layout: statement, text: Three }\n`;
  const b = await buildDeck(tempDeck("notes-alt", yaml, { "notes.xx.yaml": notes }));
  const js = readFileSync(join(b.dir, "bundle.js"), "utf8");
  expect(js).toMatch(/\bnotesLangs"?: ?\[\s*"xx"\s*\]/);
  // (a text of several lines is printed as a template literal)
  expect(js).toMatch(/\bnotesAlt"?: ?\{\s*"?xx"?: ?["`]\[calm\] ตัวหนังสือเล็กเกินไป/);
  expect(js.match(/\bnotesAlt"?:/g)).toHaveLength(2);
  // a deck without them carries neither (the runtime's code names them, its data does not)
  expect(readFileSync(join(basic.dir, "bundle.js"), "utf8")).not.toMatch(/\bnotes(?:Langs|Alt)"?: ?[[{]/);
});

test("images become ImageRef with their pixel size", async () => {
  const deck = await loadDeck(BASIC);
  const r = await resolveAssets(deck);
  const fig = r.slides.find((s) => s.id === "fig")!;
  expect(fig.params.src).toEqual({ url: expect.stringMatching(/^\.\/media\/[0-9a-f]{8}-pic\.png$/), w: 320, h: 180 });
  const to = (fig.params.src as ImageRef).url.slice(2);
  expect(to).toBe(`media/${sha256(readFileSync(PIC)).slice(0, 8)}-pic.png`);
  expect(r.copies).toEqual([{ from: PIC, to }]);
  expect(fig.params.spots).toEqual(deck.spec.slides.find((s) => s.id === "fig")!.params.spots);
  // the loaded deck is left as it was (collectStrings reads it)
  expect(deck.spec.slides.find((s) => s.id === "fig")!.params.src).toBe(PIC);
  // a scene slide: layout "scene", and no machine path in the data
  expect(r.slides.find((s) => s.id === "pulse")).toEqual({
    id: "pulse", layout: "scene", title: "Two pulses", transition: "swap", chrome: true, appendix: false, params: {},
  });
  expect(r.slides.find((s) => s.id === "title")!.notes).toContain("Speaker notes");
  expect(r.brand).toBeUndefined();
});

test("the brand logo becomes an ImageRef and a picture used twice is copied once", async () => {
  const png = readFileSync(PIC);
  const yaml = `${META}  brand: { logo: assets/mark.png, footer: A footer }\nslides:\n` +
    "  - id: a\n    layout: figure\n    src: assets/mark.png\n  - id: b\n    layout: figure\n    src: assets/mark.png\n";
  const r = await resolveAssets(await loadDeck(tempDeck("brand", yaml, { "assets/mark.png": png })));
  const ref: ImageRef = { url: `./media/${sha256(png).slice(0, 8)}-mark.png`, w: 320, h: 180 };
  expect(r.brand).toEqual({ logo: ref, footer: "A footer" });
  expect(r.slides.map((s) => s.params.src)).toEqual([ref, ref]);
  expect(r.copies).toEqual([{ from: join(work, "brand", "assets/mark.png"), to: ref.url.slice(2) }]);
});

test("a file name that would break a relative URL is made safe", async () => {
  const yaml = `${META}slides:\n  - id: a\n    layout: figure\n    src: "assets/my pic #2.png"\n`;
  const r = await resolveAssets(await loadDeck(tempDeck("names", yaml, { "assets/my pic #2.png": readFileSync(PIC) })));
  expect((r.slides[0]!.params.src as ImageRef).url).toMatch(/^\.\/media\/[0-9a-f]{8}-my_pic_2\.png$/);
});

test("an svg picture takes its size from its root <svg>, not from ffprobe", async () => {
  const ns = 'xmlns="http://www.w3.org/2000/svg"';
  const body = '<rect width="10" height="10"/></svg>';
  const pics: Record<string, string> = {
    // a viewBox only: ffprobe would say 100x100
    "wide.svg": `<?xml version="1.0"?>\n<!-- <svg width="1" height="1"> -->\n<svg ${ns} viewBox="0 0 240 80">${body}`,
    // width and height win over the viewBox; px and unitless both count
    "sized.svg": `<svg ${ns} width="480px" height='160' viewBox="0,0,240,80">${body}`,
    // one length: the other comes from the viewBox's ratio, as a browser sizes it
    "half.svg": `<svg ${ns} width="480" viewBox="0 0 240 80">${body}`,
    // percentages and look-alike attributes are no size: the viewBox is
    "traps.svg": `<svg ${ns} stroke-width="2" data-height="9" width="100%" height="100%" title="a > b" viewBox="10 20 300 50">${body}`,
  };
  const ids = Object.keys(pics).map((f) => f.replace(".svg", ""));
  const yaml = `${META}slides:\n` + ids.map((id) => `  - id: ${id}\n    layout: figure\n    src: art/${id}.svg\n`).join("");
  const files = Object.fromEntries(Object.entries(pics).map(([f, c]) => [`art/${f}`, c]));
  const r = await resolveAssets(await loadDeck(tempDeck("svg-pics", yaml, files)));
  const sizes = Object.fromEntries(r.slides.map((s) => {
    const { url, w, h } = s.params.src as ImageRef;
    expect(url).toBe(`./media/${sha256(new TextEncoder().encode(pics[`${s.id}.svg`]!)).slice(0, 8)}-${s.id}.svg`);
    return [s.id, [w, h]];
  }));
  expect(sizes).toEqual({ wide: [240, 80], sized: [480, 160], half: [480, 160], traps: [300, 50] });
  expect(r.copies.length).toBe(4);

  const bad = (name: string, svg: string) =>
    loadDeck(tempDeck(name, `${META}slides:\n  - id: fig\n    layout: figure\n    src: art/x.svg\n`, { "art/x.svg": svg })).then(resolveAssets);
  await expect(bad("svg-nosize", `<svg ${ns} width="50%">${body}`)).rejects.toThrow(
    /slide "fig": src: .*x\.svg: an SVG picture needs a width and height in px, or a viewBox/);
  await expect(bad("svg-not", "<html>no picture</html>")).rejects.toThrow(/slide "fig": src: .*x\.svg: not an SVG \(no <svg> element\)/);
});

test("an svg icon is inlined as markup", async () => {
  const yaml = `${META}slides:\n  - id: cols\n    layout: columns\n    items:\n` +
    "      - { heading: First, icon: icons/a.svg }\n      - { heading: Second, text: No icon }\n";
  const r = await resolveAssets(await loadDeck(tempDeck("icons", yaml, { "icons/a.svg": SVG })));
  expect(r.slides[0]!.params.items).toEqual([{ heading: "First", icon: SVG }, { heading: "Second", text: "No icon" }]);
  expect(r.copies).toEqual([]);

  // a raster icon is a picture like any other: copied to media/, an ImageRef with its pixel size
  const png = `${META}slides:\n  - id: cols\n    layout: columns\n    items:\n      - { heading: A, icon: icons/a.png }\n      - { heading: B }\n`;
  const raster = await resolveAssets(await loadDeck(tempDeck("icon-png", png, { "icons/a.png": readFileSync(PIC) })));
  const icon = (raster.slides[0]!.params.items as { icon?: unknown }[])[0]!.icon as { url: string; w: number; h: number };
  expect(icon).toEqual({ url: expect.stringMatching(/^\.\/media\/[0-9a-f]{8}-a\.png$/), w: 320, h: 180 });
  expect(raster.copies.map((c) => c.to)).toEqual([icon.url.slice(2)]);
});

test("icons on bullets, stats, agenda and timeline resolve like the columns' icon; a file that is not a picture is refused", async () => {
  const yaml = `${META}slides:
  - { id: b, layout: bullets, items: [Plain, { text: With icon, icon: i.svg }] }
  - { id: s, layout: stats, items: [{ value: 3, label: Three, icon: i.svg }] }
  - { id: a, layout: agenda, items: [{ label: One, icon: i.svg }, { label: Two }] }
  - { id: t, layout: timeline, phases: [{ label: One, icon: i.svg }, { label: Two }] }
`;
  const r = await resolveAssets(await loadDeck(tempDeck("icons-all", yaml, { "i.svg": SVG })));
  const by = Object.fromEntries(r.slides.map((s) => [s.id, s.params as Record<string, { icon?: unknown }[]>]));
  expect([by.b!.items![1]!.icon, by.s!.items![0]!.icon, by.a!.items![0]!.icon, by.t!.phases![0]!.icon]).toEqual([SVG, SVG, SVG, SVG]);
  expect(r.copies).toEqual([]);
  const txt = `${META}slides:\n  - { id: b, layout: bullets, items: [{ text: With icon, icon: notes.txt }] }\n`;
  await expect(loadDeck(tempDeck("icon-txt", txt, { "notes.txt": "not a picture" }))).rejects.toThrow(/slide "b": items\[0\]\.icon: must be a picture \(\.svg \.png \.webp \.jpg \.jpeg\)/);
});

test("art: a picture becomes markup or an ImageRef, a scene is bundled under art:<slide id> and its texts are collected", async () => {
  const scene = `export const texts = ["Art words"];
export function mount(root, ctx) {
  const el = document.createElement("div");
  ctx.text.th(el, texts[0]);
  root.append(el);
  return ctx.gsap.timeline({ paused: true }).fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
}
`;
  const yaml = `${META}slides:
  - { id: pic, layout: statement, text: One, art: { src: a.svg } }
  - { id: photo, layout: bullets, items: [Two], art: { src: p.png, side: left, size: 0.4 } }
  - { id: live, layout: stats, items: [{ value: 3, label: Three }], art: { scene: art.ts } }
`;
  const path = tempDeck("art", yaml, { "a.svg": SVG, "p.png": readFileSync(PIC), "art.ts": scene });
  const deck = await loadDeck(path);
  const r = await resolveAssets(deck);
  expect(r.slides.map((s) => s.art)).toEqual([
    { picture: SVG, side: "right", size: 0.36 },
    { picture: { url: expect.stringMatching(/^\.\/media\/[0-9a-f]{8}-p\.png$/), w: 320, h: 180 }, side: "left", size: 0.4 },
    { scene: true, side: "right", size: 0.36 },
  ]);
  // the loaded deck is not changed, and no machine path reaches the deck data
  expect(deck.spec.slides[2]!.art!.scene).toBe(join(dirname(path), "art.ts"));
  expect(JSON.stringify(r.slides)).not.toContain(dirname(path));
  const out = await buildDeck(path, join(work, "art-out"));
  const js = readFileSync(join(out.dir, "bundle.js"), "utf8");
  expect(js).toMatch(/"art:live"/);
  expect(js).toMatch(/"Art words": ?\["Art", ?" ", ?"words"\]/);
  // an art scene that does not export mount fails the build, named
  const bad = tempDeck("art-bad", `${META}slides:\n  - { id: live, layout: stats, items: [{ value: 3, label: Three }], art: { scene: art.ts } }\n`, { "art.ts": "export const texts = [];\n" });
  await expect(buildDeck(bad, join(work, "art-bad-out"))).rejects.toThrow(/slide "live": art scene .*art\.ts must export mount\(root, ctx\)/);
});

test("missing media names the slide and field", async () => {
  const yaml = `${META}slides:\n  - id: fig\n    layout: figure\n    src: assets/gone.png\n`;
  const deckPath = tempDeck("missing", yaml, { "assets/gone.png": readFileSync(PIC) });
  const loaded = await loadDeck(deckPath);
  rmSync(join(work, "missing", "assets/gone.png"));
  // gone after loading: the build still names it
  await expect(resolveAssets(loaded)).rejects.toThrow(/slide "fig": src: file not found/);
  const out = join(work, "missing", "out");
  await expect(buildDeck(deckPath, out)).rejects.toThrow(/slide "fig": src: file not found/);
  expect(existsSync(out)).toBe(false);
  expect(leftovers(join(work, "missing"))).toEqual([]);
});

test("a video slide whose src is not a clip fails the build, named", async () => {
  // the video build itself is media-video.test.ts
  const yaml = `${META}slides:\n  - id: demo\n    layout: video\n    title: Demo\n    src: clip.mp4\n    marks: []\n`;
  const deck = await loadDeck(tempDeck("video", yaml, { "clip.mp4": "not a real clip" }));
  await expect(resolveAssets(deck)).rejects.toThrow(/^slide "demo": src: cannot read the clip .*clip\.mp4: ffprobe exited/);
});

test("a scene that fails to bundle fails the build with its path", async () => {
  // top-level await loads in Bun but cannot go into an IIFE bundle
  const late = 'await Promise.resolve();\nexport const texts = ["Late"];\nexport function mount() { return null; }\n';
  const lateDeck = tempDeck("late", `${META}slides:\n  - id: late\n    scene: scenes/late.ts\n`, { "scenes/late.ts": late });
  const lateOut = join(work, "late", "out");
  const lateErr = await buildDeck(lateDeck, lateOut).then(() => null, (e: Error) => e.message);
  expect(lateErr).toStartWith("bundle failed:");
  expect(lateErr).toContain('"await" can only be used inside an "async" function');
  expect(lateErr).toContain(`${join(work, "late", "scenes/late.ts")}:1:`);
  expect(existsSync(lateOut)).toBe(false);
  expect(leftovers(join(work, "late"))).toEqual([]);

  // a syntax error already fails where the build loads the scene for its texts
  const broken = 'export const texts = ["Broken"];\nexport function mount( {\n';
  const brokenDeck = tempDeck("broken", `${META}slides:\n  - id: broken\n    scene: scenes/broken.ts\n`, { "scenes/broken.ts": broken });
  const brokenOut = join(work, "broken", "out");
  const err = await buildDeck(brokenDeck, brokenOut).then(() => null, (e: Error) => e.message);
  expect(err).toContain('slide "broken"');
  expect(err).toContain(join(work, "broken", "scenes/broken.ts"));
  expect(existsSync(brokenOut)).toBe(false);

  // a module with no mount()
  const noMount = tempDeck("no-mount", `${META}slides:\n  - id: idle\n    scene: scenes/idle.ts\n`, { "scenes/idle.ts": "export const texts = [];\n" });
  await expect(buildDeck(noMount, join(work, "no-mount", "out"))).rejects.toThrow(/slide "idle": scene .*idle\.ts must export mount\(root, ctx\)/);
});

test("a rebuild replaces the earlier build; a folder that is not a deck build is never replaced", async () => {
  const yaml = `${META}slides:\n  - id: one\n    layout: statement\n    text: One idea\n`;
  const deckPath = tempDeck("rebuild", yaml);
  const out = join(work, "rebuild", "site");
  await buildDeck(deckPath, out);
  writeFileSync(join(out, "stale.txt"), "from an earlier build");
  await buildDeck(deckPath, out);
  expect(existsSync(join(out, "stale.txt"))).toBe(false);
  expect(existsSync(join(out, "bundle.js"))).toBe(true);
  expect(leftovers(join(work, "rebuild"))).toEqual([]);

  const mine = join(work, "rebuild", "mine");
  mkdirSync(mine);
  writeFileSync(join(mine, "notes.txt"), "keep me");
  await expect(buildDeck(deckPath, mine)).rejects.toThrow(/is not empty and is not a deck build/);
  expect(readFileSync(join(mine, "notes.txt"), "utf8")).toBe("keep me");
  await expect(buildDeck(deckPath, join(work, "rebuild"))).rejects.toThrow(/is not a deck build/);

  const empty = join(work, "rebuild", "empty");
  mkdirSync(empty);
  expect((await buildDeck(deckPath, empty)).dir).toBe(empty);
});

test("a failed start shows an error box in the page and is rethrown", async () => {
  const boom = 'export function mount() { throw new Error("boom at mount"); }\n';
  const deckPath = tempDeck("boom", `${META}slides:\n  - id: boom\n    scene: scenes/boom.ts\n`, { "scenes/boom.ts": boom });
  const b = await buildDeck(deckPath, join(work, "boom", "out"));
  // Run the bundle in a plain Bun process with happy-dom: under bun test the rethrown rejection fails the test itself.
  const registrator = Bun.resolveSync("@happy-dom/global-registrator", CORE);
  const page = join(work, "boom", "page.ts");
  writeFileSync(page, `import { GlobalRegistrator } from ${JSON.stringify(registrator)};
import { readFileSync } from "node:fs";
GlobalRegistrator.register();
const fonts = { ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) };
Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
document.body.innerHTML = '<div id="root"></div>';
let rethrown = "";
process.on("unhandledRejection", (e) => { rethrown = e instanceof Error ? e.message : String(e); });
(0, eval)(readFileSync(${JSON.stringify(join(b.dir, "bundle.js"))}, "utf8"));
for (let i = 0; i < 300 && !(rethrown && document.querySelector(".deck-error")); i++) await new Promise((r) => setTimeout(r, 10));
console.log(JSON.stringify({ box: document.querySelector(".deck-error")?.textContent ?? null, rethrown }));
`);
  const p = Bun.spawn([process.execPath, page], { cwd: join(work, "boom"), stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) console.log(stderr.slice(-2000));
  expect(code).toBe(0);
  expect(JSON.parse(stdout.trim().split("\n").pop()!)).toEqual({
    box: 'The deck failed to start.\nslide "boom": boom at mount',
    rethrown: 'slide "boom": boom at mount',
  });
});

/**
 * Runs `b`'s bundle in a plain Bun process with happy-dom, as the page would: awaits __deck.ready, then waits (at most
 * 3 s) for `until`, then prints `probe`. Both are expressions on the page's window (`w`) and its `errors`: every
 * console.error, its arguments joined (an Error as its message).
 */
async function inPage(b: DeckBuild, name: string, until: string, probe: string): Promise<{ out: unknown; errors: string[]; box: string | null }> {
  const registrator = Bun.resolveSync("@happy-dom/global-registrator", CORE);
  const page = join(work, `${name}-page.ts`);
  writeFileSync(page, `import { GlobalRegistrator } from ${JSON.stringify(registrator)};
import { readFileSync } from "node:fs";
GlobalRegistrator.register();
const fonts = { ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) };
Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
document.body.innerHTML = '<div id="root"></div>';
const errors: string[] = [];
console.error = (...a: unknown[]) => { errors.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ")); };
(0, eval)(readFileSync(${JSON.stringify(join(b.dir, "bundle.js"))}, "utf8"));
const w = window as any;
for (let i = 0; i < 300 && !w.__deck; i++) await new Promise((r) => setTimeout(r, 10));
await w.__deck.ready;
for (let i = 0; i < 300 && !(${until}); i++) await new Promise((r) => setTimeout(r, 10));
const out = await (${probe});
process.stdout.write("\\n" + JSON.stringify({ out, errors, box: document.querySelector(".deck-error")?.textContent ?? null }) + "\\n");
process.exit(0);
`);
  const p = Bun.spawn([process.execPath, page], { cwd: work, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) console.log(stderr.slice(-2000));
  expect(code).toBe(0);
  return JSON.parse(stdout.trim().split("\n").pop()!);
}

test("meta.runtime: the module is bundled and its attach runs once, after the deck has started, with the handle and the data", async () => {
  const b = await buildDeck(join(CORE, "test/fixtures/deck/runtime/deck.yaml"), join(work, "runtime"));
  const js = readFileSync(join(b.dir, "bundle.js"), "utf8");
  expect(js).toContain("__attached");
  // a deck without one carries none of it
  const plain = readFileSync(join(basic.dir, "bundle.js"), "utf8");
  for (const s of ["__attached", "attachRuntime", "deck: runtime:"]) expect(plain).not.toContain(s);
  const run = await inPage(b, "runtime", "w.__attached", "w.__attached");
  expect(run).toEqual({ out: [{ title: "Runtime fixture", slides: 3, started: true }], errors: [], box: null });
  // a deck without meta.narration carries none of the narration runtime
  for (const s of [b, basic]) {
    const bundle = readFileSync(join(s.dir, "bundle.js"), "utf8");
    for (const n of ["deck-narration-style", "__presenter", "manifest.json"]) expect(bundle).not.toContain(n);
  }
});

test("a narrated deck: the script's language and a hash per clip, the one narrate records as `sent`; the bundle carries the narration runtime", async () => {
  const staged = await stageNarrated();
  try {
    const b = await buildDeck(staged.deck, join(staged.dir, "out", "deck"));
    // the numbered test clip moves on its holds (warned); the script parses, so nothing about narration
    expect(b.warnings.filter((w) => w.startsWith("narration"))).toEqual([]);
    const narration = narrationData(await loadDeck(staged.deck))!;
    expect(narration.lang).toBe("th");
    // every clip of every slide, the appendix included
    expect(Object.keys(narration.sent)).toEqual([
      "welcome/1", "rota/1", "rota/2", "rota/3", "booking/1", "booking/2/0", "booking/2/1", "booking/2/2", "thanks/1", "pump/1",
    ]);
    const js = readFileSync(join(b.dir, "bundle.js"), "utf8");
    for (const h of Object.values(narration.sent)) expect(js).toContain(`"${h}"`);
    for (const n of ["deck-narration-style", "__presenter", "manifest.json"]) expect(js).toContain(n);

    // narrate (the fake voice: no key, no cost) records the same hash for each clip it voices
    const lines: string[] = [];
    const noKeys = join(staged.dir, "no-keys");
    mkdirSync(noKeys);
    const noFetch = (async () => { throw new Error("no request may leave this test"); }) as unknown as typeof fetch;
    const code = await narrate(staged.deck, {}, { out: (l) => lines.push(l), err: (l) => lines.push(l), provider: createFakeProvider(), credentialDir: noKeys, fetch: noFetch });
    if (code !== 0) console.log(lines.join("\n"));
    expect(code).toBe(0);
    const manifest = JSON.parse(readFileSync(join(staged.dir, "narration/th/manifest.json"), "utf8")) as Manifest;
    expect(Object.keys(manifest).length).toBe(9);
    for (const [k, c] of Object.entries(manifest)) expect([k, c.sent]).toEqual([k, narration.sent[k]]);
  } finally {
    staged.dispose();
  }
}, 120_000);

test("a narrated slide whose script does not parse builds silent: no hash for it, one warning naming it, the rest as usual", async () => {
  const yaml = `${META}  narration: { lang: en }\nslides:\n  - id: one\n    layout: statement\n    text: One\n    notes: |-\n      Hold 1: [calm] Spoken with a tag.\n  - id: two\n    layout: statement\n    text: Two\n    notes: |-\n      Hold 1: [calm] Spoken with a tag.\n      A line without one.\n`;
  const deckPath = tempDeck("narrated-broken", yaml);
  const b = await buildDeck(deckPath);
  expect(b.warnings).toHaveLength(1);
  expect(b.warnings[0]).toStartWith('narration: slide "two" plays no clip, its script does not parse: two Hold 1: this line has no [tag] in front');
  expect(Object.keys(narrationData(await loadDeck(deckPath))!.sent)).toEqual(["one/1"]);
});

test("in the page, the narration attaches once the deck has started, before the deck's own module, and asks for nothing", async () => {
  const yaml = `${META}  narration: { lang: en }\n  runtime: own/runtime.ts\nslides:\n  - id: one\n    layout: statement\n    text: One\n    notes: |-\n      Hold 1: [calm] The first words.\n  - id: two\n    layout: statement\n    text: Two\n`;
  const own = `export function attach(h: any, data: any) {
  const w = window as any;
  w.__order = { narrationFirst: !!w.__presenter, started: !!h.state, lang: data.narration.lang, clips: Object.keys(data.narration.sent) };
}
`;
  const b = await buildDeck(tempDeck("narrated-page", yaml, { "own/runtime.ts": own }));
  const run = await inPage(b, "narrated-page", "w.__order", "({ order: w.__order, mode: w.__presenter.modes.mode(), keys: Object.keys(w.__presenter).sort() })");
  expect(run).toEqual({
    out: {
      order: { narrationFirst: true, started: true, lang: "en", clips: ["one/1"] },
      mode: "MANUAL",
      keys: ["cues", "lostCues", "master", "modes", "narration", "trace"],
    },
    errors: [],
    box: null,
  });
});

test("anim deck check on the narrated fixture: the narration attaches and makes no request, so nothing fails", async () => {
  const staged = await stageNarrated();
  try {
    // checkDeck throws on any request that fails or answers 400 or more, on a page error and on a console error
    const c = await checkDeck(staged.deck, join(staged.dir, "out", "check"));
    expect(c.stills).toHaveLength(8); // welcome 1, rota 3, booking 2, thanks 1, pump 1
    expect(c.issues).toEqual([]);
  } finally {
    staged.dispose();
  }
}, 120_000);

test("an attach that throws is reported and the deck runs on; a module without attach fails the build, named", async () => {
  const yaml = `${META}  runtime: own/runtime.ts\nslides:\n  - { id: one, layout: statement, text: One }\n  - { id: two, layout: statement, text: Two }\n`;
  const throws = await buildDeck(tempDeck("attach-throws", yaml, { "own/runtime.ts": 'export function attach() { throw new Error("attach failed on purpose"); }\n' }));
  const run = await inPage(throws, "attach-throws", "errors.length > 0", "w.__deck.goto('two').then(() => w.__deck.state())");
  expect(run.box).toBeNull();
  expect(run.errors).toEqual(["deck: runtime: attach failed on purpose"]);
  expect(run.out).toMatchObject({ id: "two", playing: false });

  const none = tempDeck("attach-none", yaml, { "own/runtime.ts": "export function attached() {}\n" });
  const err = await buildDeck(none, join(work, "attach-none", "out")).then(() => null, (e: Error) => e.message);
  expect(err).toStartWith("bundle failed:");
  expect(err).toMatch(/No matching export in "[^"]*own\/runtime\.ts" for import "attach"/);
  expect(existsSync(join(work, "attach-none", "out"))).toBe(false);
});

test("anim deck build exits 0 and prints the output folder; anim deck with no subcommand exits 2 with usage", async () => {
  const out = join(work, "cli");
  const r = await anim("deck", "build", "core/test/fixtures/deck/basic/deck.yaml", "--out", out);
  if (r.code !== 0) console.log(r.stderr.slice(-3000));
  expect(r.code).toBe(0);
  expect(r.stdout.trim()).toBe(out);
  // plain Bun (no happy-dom): the scene, which imports the kit at top level, loaded for its texts
  expect(readFileSync(join(out, "bundle.js"), "utf8")).toMatch(PULSE_SEGMENTS);

  const none = await anim("deck");
  expect(none.code).toBe(2);
  expect(none.stderr).toContain("anim deck build <deck.yaml>");

  const help = await anim("deck", "--help");
  expect(help.code).toBe(0);
  expect(help.stdout).toContain("anim deck build <deck.yaml> [--out <dir>]");

  const noFile = await anim("deck", "build");
  expect(noFile.code).toBe(2);
  expect(noFile.stderr).toContain("missing <deck.yaml>");

  const bad = await anim("deck", "build", "core/test/fixtures/deck/bad/unknown-layout.yaml", "--out", join(work, "cli-bad"));
  expect(bad.code).toBe(2);
  expect(bad.stderr).toContain("deck.yaml: ");
  expect(existsSync(join(work, "cli-bad"))).toBe(false);

  expect(help.stdout).toContain("anim deck check <deck.yaml> [--out <dir>] [--slide <id>]");
  expect((await anim("deck", "explode")).code).toBe(2);
});

test("anim build/check/render behave as before", async () => {
  const noFile = await anim("build");
  expect(noFile.code).toBe(2);
  expect(noFile.stderr).toContain("anim: build: missing <video.yaml>");
  expect(noFile.stderr).toContain("anim render <video.yaml>");
  const help = await anim("--help");
  expect(help.code).toBe(0);
  for (const line of ["anim build  <video.yaml>", "anim check  <video.yaml>", "anim render <video.yaml>", "anim deck   build|serve|check|narrate|present|script-check|script-edit|icons <deck.yaml>"]) {
    expect(help.stdout).toContain(line);
  }
  const unknown = await anim("explode", "x.yaml");
  expect(unknown.code).toBe(2);
  expect(unknown.stderr).toContain('unknown command "explode"');
  // a video file given to `anim deck` is not a deck
  expect((await anim("deck", "build", "core/test/fixtures/e2e/video.yaml", "--out", join(work, "cli-video"))).code).toBe(2);
});
