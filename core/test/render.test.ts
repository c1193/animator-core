import { test, expect, beforeAll } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadVideoSpec } from "../src/spec/load.ts";
import { getProvider } from "../src/tts/registry.ts";
import { synthesizeCached } from "../src/tts/cache.ts";
import type { CachedAudio } from "../src/tts/types.ts";
import { buildTiming } from "../src/timing/build.ts";
import { chunkCaptions, DEFAULT_MAX_GRAPHEMES } from "../src/captions/chunk.ts";
import { segmentTexts } from "../src/thai/segment.ts";
import { buildCompositionPlan, type CompositionPlan } from "../src/render/plan.ts";
import { writeComposition, type CompositionBuild } from "../src/render/write.ts";
import { parseGpuMode, renderHyperFrames, snapshotHyperFrames } from "../src/render/hyperframes.ts";
import { ffprobe, pixelAt, colourDistance, frameToPng } from "./helpers/video.ts";

const FIXTURE = new URL("./fixtures/red-square/video.yaml", import.meta.url).pathname;
const SEQ = new URL("./fixtures/red-square/sequences/s01.ts", import.meta.url).pathname;
const BROKEN = new URL("./fixtures/render-broken/throws.ts", import.meta.url).pathname;
const TOKENS = new URL("../tokens/tokens.css", import.meta.url).pathname;

function tokenBg(): { r: number; g: number; b: number } {
  const hex = readFileSync(TOKENS, "utf8").match(/--bg:\s*#([0-9a-f]{6})\b/i)?.[1];
  if (!hex) throw new Error("tokens.css has no 6-digit --bg");
  const n = parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** The real pipeline up to the plan: spec -> fake TTS (cached) -> timing -> newmm segments -> captions -> plan. */
async function planFixture(): Promise<CompositionPlan> {
  const loaded = await loadVideoSpec(FIXTURE);
  const voice = loaded.spec.meta.voice;
  const provider = getProvider(voice);
  const cacheDir = mkdtempSync(join(tmpdir(), "anim-tts-"));
  const audio = new Map<string, CachedAudio>();
  for (const ls of loaded.sentences) {
    audio.set(ls.sentence.id, await synthesizeCached(provider, ls.sentence.display, voice, loaded.lexicon, cacheDir, { backoffMs: 0 }));
  }
  const timing = buildTiming(loaded, audio);
  const displays = timing.sentences.map((s) => s.display);
  const segs = await segmentTexts(displays, loaded.dictPaths);
  const captions = chunkCaptions(
    timing.sentences.map((s, i) => ({ start: s.start, end: s.end, display: s.display, segments: segs[i]! })),
    { maxGraphemes: DEFAULT_MAX_GRAPHEMES },
  );
  const segments = Object.fromEntries(displays.map((d, i) => [d, segs[i]!]));
  return buildCompositionPlan(loaded, timing, captions, segments);
}

let plan: CompositionPlan;
let build: CompositionBuild;
let work: string;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-render-"));
  plan = await planFixture();
  build = await writeComposition(plan, join(work, "build"));
}, 120_000);

test("plan: size, fps, exact 2.0 s duration, sequence + cue timing, module paths", () => {
  expect(plan.title).toBe("red-square");
  expect(plan.aspect).toBe("16:9");
  expect(plan.size).toEqual({ w: 1920, h: 1080 });
  expect(plan.fps).toBe(30);
  expect(plan.duration).toBeGreaterThan(1.95);
  expect(plan.duration).toBeLessThan(2.05);
  expect(plan.duration).toBeCloseTo(2.0, 6);
  expect(plan.sequences).toHaveLength(1);
  const s = plan.sequences[0]!;
  expect(s.id).toBe("s01");
  expect(s.start).toBe(0);
  expect(s.duration).toBeCloseTo(2.0, 6);
  expect(s.transitionOut).toBe("cut");
  expect(s.cues.mid).toBeCloseTo(1.04, 6);
  expect(s.beats).toEqual([{ id: "b01", start: expect.closeTo(0.8, 6), end: expect.closeTo(1.2, 6), params: {} }]);
  expect(plan.sequenceModules).toEqual([SEQ]);
  expect(plan.captions.map((c) => c.text)).toEqual(["ทดสอบ"]);
  expect(plan.segments["ทดสอบ"]!.join("")).toBe("ทดสอบ");
});

test("plan: 9:16 maps to 1080x1920", async () => {
  const loaded = await loadVideoSpec(FIXTURE);
  loaded.spec.meta.aspect = "9:16";
  const timing = {
    duration: 1, sentences: [],
    beats: [{ id: "b01", sequenceId: "s01", start: 0.2, end: 0.6 }],
    sequences: [{ id: "s01", start: 0, end: 1, cues: {} }],
  };
  expect(buildCompositionPlan(loaded, timing, [], {}).size).toEqual({ w: 1080, h: 1920 });
});

test("plan: a spec sequence missing from timing throws", async () => {
  const loaded = await loadVideoSpec(FIXTURE);
  const timing = { duration: 1, sentences: [], beats: [], sequences: [] };
  expect(() => buildCompositionPlan(loaded, timing, [], {})).toThrow(/s01/);
});

test("writeComposition: self-contained dir (relative assets only), root attrs, data-aspect", () => {
  expect(build.dir).toBe(join(work, "build"));
  expect(build.indexHtml).toBe(join(build.dir, "index.html"));
  expect(build.fps).toBe(30);
  expect(build.size).toEqual({ w: 1920, h: 1080 });
  expect(build.durationSec).toBeCloseTo(2.0, 6);
  const html = readFileSync(build.indexHtml, "utf8");
  expect(html).toMatch(/<html[^>]*\sdata-aspect="16:9"/);
  const root = html.match(/<div[^>]*\bid="root"[^>]*>/)?.[0] ?? "";
  expect(root).toContain('data-composition-id="root"');
  expect(root).toContain('data-width="1920"');
  expect(root).toContain('data-height="1080"');
  expect(root).toContain('data-start="0"');
  expect(root).toContain('data-duration="2"');
  expect(html).not.toContain("file://");
  // every href/src in the page, and every url() in the copied CSS, is a relative file inside the build dir
  const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]!);
  expect(refs.length).toBeGreaterThanOrEqual(3); // fonts.css, tokens.css, bundle
  for (const css of refs.filter((r) => r.endsWith(".css"))) {
    for (const m of readFileSync(join(build.dir, css), "utf8").matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) refs.push(m[1]!);
  }
  for (const r of refs) {
    expect(r.startsWith("./")).toBe(true);
    expect(existsSync(join(build.dir, r))).toBe(true);
  }
  expect(refs.some((r) => r.endsWith("fonts.css"))).toBe(true);
  expect(refs.some((r) => r.endsWith("tokens.css"))).toBe(true);
  expect(refs.some((r) => r.endsWith(".ttf"))).toBe(true);
});

test("parseGpuMode: resolved probe mode, not the requested 'auto'", () => {
  const log = [
    '[INFO] [Render] Pipeline started {"browserGpuMode":"auto","quality":"draft"}',
    "[hyperframes] browserGpuMode probe → software (WebGL unavailable)",
    "   beginframe capture · software gpu · compile 0.0s",
  ].join("\n");
  expect(parseGpuMode(log)).toBe("software");
  expect(parseGpuMode("[hyperframes] browserGpuMode probe → hardware (ANGLE)")).toBe("hardware");
  expect(parseGpuMode('[INFO] {"browserGpuMode":"software"}')).toBe("software");
  expect(parseGpuMode('[INFO] {"browserGpuMode":"auto"}')).toBeUndefined();
});

test("renders exact duration, size, motion and background", async () => {
  const out = join(work, "red-square.mp4");
  const r = await renderHyperFrames(build, out, { quality: "draft" });
  console.log(`render seconds: ${r.seconds.toFixed(1)} gpuMode: ${r.gpuMode} log: ${join(build.dir, "render.log")}`);
  expect(r.seconds).toBeGreaterThan(0);
  expect(r.log.length).toBeGreaterThan(0);
  const p = await ffprobe(out);
  expect(p.width).toBe(1920);
  expect(p.height).toBe(1080);
  expect(p.fps).toBe(30);
  expect(p.duration).toBeGreaterThan(1.95);
  expect(p.duration).toBeLessThan(2.05);
  const px = await pixelAt(out, 1.0, 960, 540);
  expect(px.r).toBeGreaterThan(200);
  expect(px.g).toBeLessThan(60);
  const bg = await pixelAt(out, 1.0, 100, 900);
  expect(colourDistance(bg, tokenBg())).toBeLessThan(20);
  // the square has left x=0 by t=1.0 (it is at x≈860), so the left edge is background
  expect(colourDistance(await pixelAt(out, 1.0, 100, 540), tokenBg())).toBeLessThan(20);
  await frameToPng(out, 1.0, join(work, "t1.png"));
  console.log(`frame: ${join(work, "t1.png")}`);
}, 300_000);

test("snapshotHyperFrames: one PNG per requested time, red at centre at t=1.0", async () => {
  const shots = await snapshotHyperFrames(build, [0.5, 1.0], join(work, "stills"));
  expect(shots).toHaveLength(2);
  for (const s of shots) expect(existsSync(s)).toBe(true);
  console.log(`stills: ${shots.join(", ")}`);
  const px = await pixelAt(shots[1]!, 0, 960, 540);
  expect(px.r).toBeGreaterThan(200);
  expect(px.g).toBeLessThan(60);
  // at t=0.5 the square is at x≈430: centre is background
  expect(colourDistance(await pixelAt(shots[0]!, 0, 960, 540), tokenBg())).toBeLessThan(20);
}, 300_000);

test("a sequence that throws in mount fails the render loudly", async () => {
  const broken = await writeComposition({ ...plan, sequenceModules: [BROKEN] }, join(work, "broken"));
  const out = join(work, "broken.mp4");
  const err = await renderHyperFrames(broken, out, { quality: "draft" }).then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toMatch(/hyperframes render failed/);
  expect((err as Error).message).toContain("mount exploded");
}, 300_000);
