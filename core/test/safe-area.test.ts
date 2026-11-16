// 9:16 safe area (spec P1 item 3; the organic union of the S2 vertical spike's research, which replaced the ads union).
// The caption plate sits inside the platform-safe insets and the right-rail notch; the audit checks the same insets;
// sequences get them as ctx.safe. 16:9 must not move.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chunkCaptions, DEFAULT_MAX_GRAPHEMES, type CaptionCue } from "../src/captions/chunk.ts";
import { openComposition, type OpenComposition } from "../src/check/run.ts";
import { buildCompositionPlan } from "../src/render/plan.ts";
import { writeComposition, type CompositionBuild } from "../src/render/write.ts";
import type { Issue } from "../src/runtime/audit.ts";
import { startComposition, type SequenceCtx } from "../src/runtime/index.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { Aspect } from "../src/spec/types.ts";
import { segmentTexts } from "../src/thai/segment.ts";
import { buildTiming } from "../src/timing/build.ts";
import { synthesizeCached } from "../src/tts/cache.ts";
import { createFakeProvider } from "../src/tts/fake.ts";
import type { CachedAudio } from "../src/tts/types.ts";

const CORE = resolve(import.meta.dir, "..");
const TOKENS_CSS = join(CORE, "tokens/tokens.css");

let work: string;

/** fake TTS -> timing -> newmm -> captions -> page, for a one-sequence project (world: the red-square module). */
async function build(aspect: Aspect): Promise<{ build: CompositionBuild; captions: CaptionCue[] }> {
  const dir = join(work, aspect.replace(":", "x"));
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(CORE, "test/fixtures/red-square/sequences"), join(dir, "sequences"));
  writeFileSync(join(dir, "video.yaml"), [
    "meta:", "  title: safe", `  aspect: "${aspect}"`, "  fps: 30", "  lang: th",
    "  voice: { provider: fake, model: fake-tone, voice: tone }",
    "sequences:", "  - id: s01", "    world: sequences/s01.ts", "    beats:", "      - id: b01",
    '        source: "test fixture (non-confidential)"', "        narration: |",
    "          ระบบส่งอีเมลแจ้งเตือนผ่าน Acme ให้ผู้รับผิดชอบเซ็นได้ทันทีโดยไม่ต้องรอใครเลยสักคน",
    "          ทุกขั้นตอนบันทึกไว้", "",
  ].join("\n"));
  const loaded = await loadVideoSpec(join(dir, "video.yaml"));
  const audio = new Map<string, CachedAudio>();
  for (const ls of loaded.sentences) {
    audio.set(ls.sentence.id, await synthesizeCached(createFakeProvider(), ls.sentence.display, loaded.spec.meta.voice, {}, join(dir, "cache")));
  }
  const timing = buildTiming(loaded, audio);
  const displays = timing.sentences.map((s) => s.display);
  const segs = await segmentTexts(displays, loaded.dictPaths);
  const segments: Record<string, string[]> = Object.fromEntries(displays.map((t, i) => [t, segs[i]!]));
  const captions = chunkCaptions(
    timing.sentences.map((s) => ({ start: s.start, end: s.end, display: s.display, segments: segments[s.display]! })),
    { maxGraphemes: DEFAULT_MAX_GRAPHEMES },
  );
  for (const c of captions) segments[c.text] ??= c.segments;
  return { build: await writeComposition(buildCompositionPlan(loaded, timing, captions, segments), join(dir, "build")), captions };
}

type Box = [left: number, top: number, right: number, bottom: number];
type Shot = { t: number; text: string; box: Box; issues: Issue[] };
const mid = (c: CaptionCue) => Math.round(((c.start + c.end) / 2) * 1e6) / 1e6;

/** Seeks to t, optionally restyles the caption plate, returns its box and the audit of that frame. */
function shoot(c: OpenComposition, t: number, style: Record<string, string> = {}): Promise<Shot> {
  return c.page.evaluate((t: number, style: Record<string, string>) => {
    const h = (window as unknown as { __animtool: { seek(t: number): void; audit(t: number): Issue[] } }).__animtool;
    h.seek(t);
    const cap = document.querySelector(".caption") as HTMLElement;
    const before = cap.style.cssText;
    for (const [k, v] of Object.entries(style)) cap.style.setProperty(k, v);
    const r = cap.getBoundingClientRect();
    const shot = { t, text: cap.textContent ?? "", box: [r.left, r.top, r.right, r.bottom] as Box, issues: h.audit(t) };
    cap.style.cssText = before;
    return shot;
  }, t, style);
}

let wide: { build: CompositionBuild; captions: CaptionCue[] };
let tall: { build: CompositionBuild; captions: CaptionCue[] };
let pageWide: OpenComposition;
let pageTall: OpenComposition;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-safe-"));
  [wide, tall] = await Promise.all([build("16:9"), build("9:16")]);
  [pageWide, pageTall] = await Promise.all([openComposition(wide.build), openComposition(tall.build)]);
}, 120_000);
afterAll(async () => {
  await Promise.all([pageWide?.close(), pageTall?.close()]);
  rmSync(work, { recursive: true, force: true });
});

// ---- real browser (puppeteer-core + HyperFrames' Chrome) ---------------------------------------

test("16:9 caption plate unchanged: the same boxes as before the safe-area tokens (golden), audit clean", async () => {
  // Golden from the code before this change: centred at x 960, bottom edge at 1080 - 54 = 1026.
  const golden: [t: number, text: string, box: Box][] = [
    [1.94, "ระบบส่งอีเมลแจ้งเตือนผ่าน Acme ให้ผู้รับผิดชอบ", [494.5, 937.40625, 1425.5, 1026]],
    [4.5, "เซ็นได้ทันทีโดยไม่ต้องรอใครเลยสักคน", [598.5, 937.40625, 1321.5, 1026]],
    [6.39, "ทุกขั้นตอนบันทึกไว้", [765.5, 937.40625, 1154.5, 1026]],
  ];
  expect(wide.captions.map(mid)).toEqual(golden.map((g) => g[0]));
  for (const [t, text, box] of golden) {
    expect(await shoot(pageWide, t)).toEqual({ t, text, box, issues: [] });
  }
}, 60_000);

test("9:16: every caption plate sits inside x 70-850, its bottom edge on y 1440, centred on x 460; audit clean", async () => {
  const shots = await Promise.all(tall.captions.map((c) => shoot(pageTall, mid(c))));
  expect(shots.length).toBe(3);
  expect(shots[0]!.box[3] - shots[0]!.box[1]).toBeGreaterThan(150); // the long cue wraps to 2 lines on the 780 plate
  for (const s of shots) {
    const [left, top, right, bottom] = s.box;
    expect({ text: s.text, left: left >= 70 - 0.5, right: right <= 850 + 0.5, issues: s.issues })
      .toEqual({ text: s.text, left: true, right: true, issues: [] });
    expect(bottom).toBeCloseTo(1440, 3);
    expect(top).toBeGreaterThan(1440 - 2 * 110); // at most 2 lines: clear of the content band above
    expect((left + right) / 2).toBeCloseTo(460, 3);
  }
}, 60_000);

test("9:16 audit: a caption past the right inset or into the right rail (y >= 840) is flagged; above the rail only --safe-right counts", async () => {
  const t = mid(tall.captions[2]!); // one-line cue, ~456 px wide
  const at = (right: number, bottom: number) => ({ left: "auto", right: `${1080 - right}px`, margin: "0", bottom: `${1920 - bottom}px` });
  const flagged = async (style: Record<string, string>) => {
    const s = await shoot(pageTall, t, style);
    return { box: s.box.map(Math.round), flagged: s.issues.some((i) => i.kind === "caption-outside-safe-area") };
  };
  // right edge at x 1050: past --safe-right (1010) and the rail (850)
  expect((await flagged(at(1050, 1440))).flagged).toBe(true);
  // right edge at x 930, on the caption band: inside --safe-right, but in the rail notch
  const rail = await flagged(at(930, 1440));
  expect(rail.box[2]).toBe(930);
  expect(rail.flagged).toBe(true);
  // the same x above the rail (plate y ~ 594-700): inside every inset
  const above = await flagged(at(930, 700));
  expect(above.box[1]).toBeGreaterThan(240);
  expect(above.flagged).toBe(false);
  // right edge exactly on the rail edge (x 850), on the caption band: inside
  expect((await flagged(at(850, 1440))).flagged).toBe(false);
  // and below the bottom inset (the platform UI zone the stock layout sat in)
  expect((await flagged(at(700, 1600))).flagged).toBe(true);
}, 60_000);

// ---- tokens vs ctx.safe -------------------------------------------------------------------------

/** px custom properties declared for `aspect` in tokens.css (shared block + aspect block). */
function tokenPx(aspect: Aspect): Record<string, number> {
  const css = readFileSync(TOKENS_CSS, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Record<string, number> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!m[1]!.includes(`:root[data-aspect="${aspect}"]`)) continue;
    for (const d of m[2]!.matchAll(/(--[\w-]+)\s*:\s*(-?[\d.]+)px\s*;/g)) out[d[1]!] = Number(d[2]);
  }
  return out;
}

test("tokens.css: the S2 organic safe-area insets per aspect, plus the caption plate width", () => {
  const pick = (a: Aspect) => {
    const t = tokenPx(a);
    return ["--safe-top", "--safe-bottom", "--safe-left", "--safe-right", "--safe-rail-right", "--safe-rail-top", "--caption-max-w"].map((k) => t[k]);
  };
  expect(pick("9:16")).toEqual([240, 480, 70, 70, 230, 840, 780]);
  expect(pick("16:9")).toEqual([54, 54, 96, 96, 96, 0, 1440]);
  // the 9:16 plate fills the band between the left inset and the rail exactly
  const t = tokenPx("9:16");
  expect(t["--caption-max-w"]).toBe(1080 - t["--safe-left"]! - t["--safe-rail-right"]!);
  // the symmetric aliases are the largest frame-centred box inside the L: it crosses --safe-rail-top, so x clears the rail
  expect([t["--safe-x"], t["--safe-y"]]).toEqual([230, 480]);
  expect(t["--safe-x"]).toBe(Math.max(t["--safe-left"]!, t["--safe-right"]!, t["--safe-rail-right"]!));
  expect(t["--safe-y"]).toBe(Math.max(t["--safe-top"]!, t["--safe-bottom"]!));
});

function stubFonts() {
  Object.defineProperty(document, "fonts", {
    value: { ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) }, configurable: true, writable: true,
  });
}

test("ctx.safe equals the tokens of the composition's aspect", async () => {
  for (const [aspect, size] of [["16:9", { w: 1920, h: 1080 }], ["9:16", { w: 1080, h: 1920 }]] as const) {
    document.body.innerHTML = "";
    const stage = document.createElement("div");
    document.body.append(stage);
    stubFonts();
    let seen: SequenceCtx["safe"] | undefined;
    await startComposition(stage, {
      fps: 30, size, aspect, duration: 1,
      sequences: [{ id: "s01", start: 0, duration: 1, transitionOut: "cut", cues: {}, beats: [] }],
      captions: [], segments: {},
    }, [{ mount: (_root, ctx) => { seen = ctx.safe; return ctx.gsap.timeline({ paused: true }).to({}, { duration: 1 }, 0); } }]);
    const t = tokenPx(aspect);
    expect({ aspect, safe: seen }).toEqual({
      aspect,
      safe: {
        top: t["--safe-top"], bottom: t["--safe-bottom"], left: t["--safe-left"], right: t["--safe-right"],
        railRight: t["--safe-rail-right"], railTop: t["--safe-rail-top"],
      },
    });
  }
  document.body.innerHTML = "";
});
