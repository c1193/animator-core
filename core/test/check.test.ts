import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadVideoSpec } from "../src/spec/load.ts";
import { getProvider } from "../src/tts/registry.ts";
import { synthesizeCached } from "../src/tts/cache.ts";
import type { CachedAudio } from "../src/tts/types.ts";
import { buildTiming } from "../src/timing/build.ts";
import { chunkCaptions, DEFAULT_MAX_GRAPHEMES } from "../src/captions/chunk.ts";
import { segmentTexts } from "../src/thai/segment.ts";
import { buildCompositionPlan } from "../src/render/plan.ts";
import { writeComposition, type CompositionBuild } from "../src/render/write.ts";
import { audit, type Issue } from "../src/runtime/audit.ts";
import { startComposition } from "../src/runtime/index.ts";
import { openComposition, runChecks } from "../src/check/run.ts";

const fixture = (name: string) => new URL(`./fixtures/${name}/video.yaml`, import.meta.url).pathname;

/** spec -> fake TTS -> timing -> newmm (narration + sequence `texts`) -> captions -> plan -> page dir. */
async function buildFixture(yaml: string, outDir: string): Promise<CompositionBuild> {
  const loaded = await loadVideoSpec(yaml);
  const voice = loaded.spec.meta.voice;
  const provider = getProvider(voice);
  const cacheDir = join(work, "tts");
  const audio = new Map<string, CachedAudio>();
  for (const ls of loaded.sentences) {
    audio.set(ls.sentence.id, await synthesizeCached(provider, ls.sentence.display, voice, loaded.lexicon, cacheDir, { backoffMs: 0 }));
  }
  const timing = buildTiming(loaded, audio);
  const displays = timing.sentences.map((s) => s.display);
  const moduleTexts: string[] = [];
  for (const s of loaded.spec.sequences) moduleTexts.push(...(((await import(s.world)) as { texts?: string[] }).texts ?? []));
  const all = [...new Set([...displays, ...moduleTexts])];
  const segs = await segmentTexts(all, loaded.dictPaths);
  const segments = Object.fromEntries(all.map((t, i) => [t, segs[i]!]));
  const captions = chunkCaptions(
    timing.sentences.map((s) => ({ start: s.start, end: s.end, display: s.display, segments: segments[s.display]! })),
    { maxGraphemes: DEFAULT_MAX_GRAPHEMES },
  );
  return writeComposition(buildCompositionPlan(loaded, timing, captions, segments), outDir);
}

let work: string;
let overflow: CompositionBuild;
let overflowKit: CompositionBuild;
let redSquare: CompositionBuild;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-check-"));
  overflow = await buildFixture(fixture("overflow"), join(work, "overflow"));
  overflowKit = await buildFixture(new URL("./fixtures/overflow/kit.yaml", import.meta.url).pathname, join(work, "overflow-kit"));
  redSquare = await buildFixture(fixture("red-square"), join(work, "red-square"));
}, 120_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

const kinds = (issues: Issue[]) => [...new Set(issues.map((i) => i.kind))].sort();

function pngSize(path: string): { w: number; h: number } {
  const b = readFileSync(path);
  expect(b.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// ---- real browser (puppeteer-core + HyperFrames' Chrome) ---------------------------------------

test("overflow fixture: narrow Thai box overflows, edge label is clipped, off-camera label is fine", async () => {
  const { issues, stills } = await runChecks(overflow, [0.5], join(work, "stills-overflow"));
  console.log(JSON.stringify(issues, null, 1));
  expect(issues.every((i) => i.t === 0.5)).toBe(true);
  const narrow = issues.filter((i) => i.detail.includes("พนักงานบริษัทใหม่"));
  expect(narrow.some((i) => i.kind === "text-overflow" || i.kind === "thai-word-broken")).toBe(true);
  // one issue per text element: the word spans inside it are not reported again
  expect(issues.filter((i) => i.kind === "overflow-stage").map((i) => i.detail.includes("ขอบจอ"))).toEqual([true]);
  expect(issues.some((i) => i.detail.includes("นอกกล้อง"))).toBe(false);
  expect(stills).toHaveLength(1);
  expect(existsSync(stills[0]!)).toBe(true);
}, 60_000);

test("I5: kit parts are not flagged (SVG ring number, counter clip windows, unrevealed wipe label); real defects still are", async () => {
  const { issues } = await runChecks(overflowKit, [1.0], join(work, "stills-overflow-kit"));
  console.log(JSON.stringify(issues, null, 1));
  const has = (kind: string, needle: string) => issues.some((i) => i.kind === kind && i.detail.includes(needle));
  // false positives gone
  expect(issues.filter((i) => i.detail.includes('text "30"'))).toEqual([]); // ring() number (SVG text)
  expect(issues.filter((i) => /div(\.k-sep)? "[0-9,]"/.test(i.detail))).toEqual([]); // counter() digit cells + separator
  expect(issues.filter((i) => i.detail.includes("ยังไม่เผย"))).toEqual([]); // wipe not revealed yet (clip-path inset 110%)
  // true positives kept
  expect(has("text-overflow", "ล้นกล่อง")).toBe(true); // overflowing HTML box without the opt-out
  expect(has("overflow-stage", "เผยแล้ว")).toBe(true); // revealed wipe label cut by the frame edge
  expect(has("overflow-stage", '"88"')).toBe(true); // clip-ok window that itself crosses the frame edge
  expect(has("overflow-stage", '"SVG"')).toBe(true); // SVG text cut by the frame edge
}, 60_000);

test("red-square fixture: no issues, with and without the caption on screen; stills are 1920x1080 PNGs", async () => {
  const times = [0.5, 1.0, 1.04, 1.5]; // caption "ทดสอบ" shows 0.8-1.2
  const { issues, stills } = await runChecks(redSquare, times, join(work, "stills-red"));
  expect(issues).toEqual([]);
  expect(stills).toHaveLength(times.length);
  for (const s of stills) {
    expect(s.startsWith(join(work, "stills-red"))).toBe(true);
    expect(pngSize(s)).toEqual({ w: 1920, h: 1080 });
  }
  expect(new Set(stills).size).toBe(times.length);
}, 60_000);

test("caption pushed below the safe area and a forced mid-word wrap are flagged", async () => {
  const c = await openComposition(redSquare);
  try {
    const issues = await c.page.evaluate(() => {
      const h = (window as unknown as { __animtool: { seek(t: number): void; audit(t: number): Issue[] } }).__animtool;
      h.seek(1.0);
      const caption = document.querySelector(".caption") as HTMLElement;
      caption.style.bottom = "0px";
      const span = caption.querySelector("span.tw") as HTMLElement;
      span.style.whiteSpace = "normal";
      span.style.overflowWrap = "anywhere";
      caption.style.width = "30px";
      return h.audit(1.0);
    });
    expect(kinds(issues)).toContain("caption-outside-safe-area");
    expect(kinds(issues)).toContain("thai-word-broken");
  } finally {
    await c.close();
  }
}, 60_000);

test("fonts.css missing: document.fonts.check is vacuously true, the audit still flags font-not-loaded", async () => {
  const broken = await buildFixture(fixture("red-square"), join(work, "no-fonts"));
  rmSync(join(broken.dir, "fonts.css"));
  const { issues } = await runChecks(broken, [0.5], join(work, "stills-no-fonts"));
  expect(issues.some((i) => i.kind === "font-not-loaded" && i.t === 0.5)).toBe(true);
}, 60_000);

test("a page that fails to start fails runChecks loudly with the page error", async () => {
  const broken = await buildFixture(fixture("red-square"), join(work, "throws"));
  await Bun.write(join(broken.dir, "bundle.js"), "window.__animtool = { error: 'text not pre-segmented: \"x\"' };");
  await expect(runChecks(broken, [0.5], join(work, "stills-throws"))).rejects.toThrow(/not pre-segmented/);
  await Bun.write(join(broken.dir, "bundle.js"), "throw new Error('bundle exploded at load');");
  await expect(runChecks(broken, [0.5], join(work, "stills-throws"))).rejects.toThrow(/bundle exploded at load/);
}, 60_000);

// ---- happy-dom (no layout): font readiness + handle wiring --------------------------------------

function stubFonts(fonts: unknown) {
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true, writable: true });
}

test("audit flags a frame captured while document.fonts.check() is false", () => {
  document.body.innerHTML = "";
  const stage = document.createElement("div");
  document.body.append(stage);
  stubFonts({ ready: Promise.resolve(), check: () => false });
  const issues = audit(2.5, stage);
  expect(issues.some((i) => i.kind === "font-not-loaded" && i.t === 2.5)).toBe(true);
  stubFonts({ ready: Promise.resolve(), check: () => true });
  expect(audit(2.5, stage).filter((i) => i.kind === "font-not-loaded")).toEqual([]);
});

test("startComposition exposes audit on window.__animtool", async () => {
  document.body.innerHTML = "";
  const stage = document.createElement("div");
  document.body.append(stage);
  stubFonts({ ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) });
  const h = await startComposition(stage, {
    fps: 30, size: { w: 1920, h: 1080 }, aspect: "16:9", duration: 1,
    sequences: [{ id: "s01", start: 0, duration: 1, transitionOut: "cut", cues: {}, beats: [] }],
    captions: [], segments: {},
  }, [{ mount: (_root, ctx) => ctx.gsap.timeline({ paused: true }).to({}, { duration: 1 }, 0) }]);
  const g = (window as unknown as { __animtool?: { audit?: unknown } }).__animtool;
  expect(g).toBe(h);
  expect(typeof h.audit).toBe("function");
  expect(h.audit(0)).toEqual([]);
});
