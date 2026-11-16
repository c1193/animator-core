// meta.captions plate layout in real Chrome (the `anim check` page). A 9:16 plate centred on the frame with its own
// font size and bottom: the box lands where the layout says, the stills show it there, and the audit still judges it
// against the unchanged safe area.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chunkCaptions, type CaptionCue } from "../src/captions/chunk.ts";
import { openComposition, runChecks, type OpenComposition } from "../src/check/run.ts";
import { buildVideo, captionMaxGraphemes, type Built } from "../src/cli/anim.ts";
import { buildCompositionPlan } from "../src/render/plan.ts";
import { writeComposition } from "../src/render/write.ts";
import type { Issue } from "../src/runtime/audit.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { CaptionLayout } from "../src/spec/types.ts";
import { segmentTexts } from "../src/thai/segment.ts";
import { buildTiming } from "../src/timing/build.ts";
import { synthesizeCached } from "../src/tts/cache.ts";
import { createFakeProvider } from "../src/tts/fake.ts";
import type { CachedAudio } from "../src/tts/types.ts";
import { colourDistance, pixelAt } from "./helpers/video.ts";

const CORE = resolve(import.meta.dir, "..");
const NARRATION = ["ระบบส่งอีเมลแจ้งเตือนให้ผู้รับผิดชอบเซ็นได้ทันที", "ทุกขั้นตอนบันทึกไว้"];

let work: string;
beforeAll(() => { work = mkdtempSync(join(tmpdir(), "anim-caption-layout-")); });
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A 9:16 one-sequence project (world: the red-square module) with this `meta.captions` line. */
function project(name: string, captions: string, narration: string[] = NARRATION): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(CORE, "test/fixtures/red-square/sequences"), join(dir, "sequences"));
  writeFileSync(join(dir, "video.yaml"), [
    "meta:", "  title: layout", '  aspect: "9:16"', "  fps: 30", "  lang: th",
    "  voice: { provider: fake, model: fake-tone, voice: tone }", `  captions: ${captions}`,
    "sequences:", "  - id: s01", "    world: sequences/s01.ts", "    beats:", "      - id: b01",
    '        source: "test fixture (non-confidential)"', "        narration: |", ...narration.map((l) => `          ${l}`), "",
  ].join("\n"));
  return join(dir, "video.yaml");
}

const mid = (c: CaptionCue) => Math.round(((c.start + c.end) / 2) * 1e6) / 1e6;
type Plate = {
  text: string; box: [left: number, top: number, right: number, bottom: number]; fontSize: string; maxWidth: string; issues: Issue[];
};

/** Seeks to t; the plate's box, its computed font size and max-width, and the audit of that frame. */
function plateAt(c: OpenComposition, t: number): Promise<Plate> {
  return c.page.evaluate((t: number) => {
    const h = (window as unknown as { __animtool: { seek(t: number): void; audit(t: number): Issue[] } }).__animtool;
    h.seek(t);
    const cap = document.querySelector(".caption") as HTMLElement;
    const r = cap.getBoundingClientRect();
    const cs = getComputedStyle(cap);
    return { text: cap.textContent ?? "", box: [r.left, r.top, r.right, r.bottom], fontSize: cs.fontSize, maxWidth: cs.maxWidth, issues: h.audit(t) } as Plate;
  }, t);
}

test("9:16, align: frame, fontPx: 72, bottomPx: 400: the plate is centred on x 540, its bottom on y 1520, its font 72 px, and the audit flags it under the safe bottom", async () => {
  // The loader refuses bottomPx 400 on 9:16 (the safe bottom inset is 480), so the layout is set after loading:
  // this pins the page geometry and shows the audit still judges the plate against the unchanged safe area.
  const yaml = project("below-safe", "{ align: frame, fontPx: 72 }");
  await expect(loadVideoSpec(project("refused", "{ align: frame, fontPx: 72, bottomPx: 400 }"))).rejects.toThrow(/bottomPx must be at least 480/);
  const loaded = await loadVideoSpec(yaml);
  const layout: CaptionLayout = { align: "frame", fontPx: 72, bottomPx: 400 };
  loaded.spec.meta.captions = layout;

  const audio = new Map<string, CachedAudio>();
  for (const ls of loaded.sentences) {
    audio.set(ls.sentence.id, await synthesizeCached(createFakeProvider(), ls.sentence.display, loaded.spec.meta.voice, {}, join(loaded.dir, "cache")));
  }
  const timing = buildTiming(loaded, audio);
  const displays = timing.sentences.map((s) => s.display);
  const segs = await segmentTexts(displays, loaded.dictPaths);
  const segments: Record<string, string[]> = Object.fromEntries(displays.map((t, i) => [t, segs[i]!]));
  const captions = chunkCaptions(
    timing.sentences.map((s) => ({ start: s.start, end: s.end, display: s.display, segments: segments[s.display]! })),
    { maxGraphemes: captionMaxGraphemes(loaded.spec.meta) },
  );
  for (const c of captions) segments[c.text] ??= c.segments;
  const plan = buildCompositionPlan(loaded, timing, captions, segments);
  expect(plan.captionLayout).toEqual(layout);
  const build = await writeComposition(plan, join(loaded.dir, "build"));

  const page = await openComposition(build);
  try {
    expect(captions.length).toBeGreaterThan(1);
    for (const c of captions) {
      const p = await plateAt(page, mid(c));
      const [left, , right, bottom] = p.box;
      expect(p.text).toBe(c.text);
      expect(Math.abs((left + right) / 2 - 540)).toBeLessThanOrEqual(2);
      expect(bottom).toBeCloseTo(1920 - 400, 3);
      expect(p.fontSize).toBe("72px");
      // no maxWidthPx: the frame plate caps itself clear of the rail (the 38-grapheme cue fills it to 620)
      expect(p.maxWidth).toBe("620px");
      expect(right - left).toBeLessThanOrEqual(620 + 0.5);
      expect(p.issues.filter((i) => i.kind === "caption-outside-safe-area").length).toBe(1);
    }
  } finally {
    await page.close();
  }
}, 120_000);

test("anim check path: the target short-chunk layout from video.yaml (frame, 68 px, bottomPx 480, 16 graphemes, no maxWidthPx) stays clear of the rail, and the audit passes it", async () => {
  // bottomPx 480 = the 9:16 safe bottom: plate bottom at y 1440. No maxWidthPx: the frame plate caps itself at
  // 2 * ((1080 - 230) - 540) = 620 (x 230-850), clear of the right rail.
  const built: Built = await buildVideo(project("target", "{ maxGraphemes: 16, align: frame, fontPx: 68, bottomPx: 480 }"), join(work, "target-out"));
  const times = built.captions.map(mid);
  expect(times.length).toBeGreaterThan(1);
  const { issues, stills } = await runChecks(built.build, times, join(work, "target-out", "check"));
  expect(issues).toEqual([]);

  const page = await openComposition(built.build);
  try {
    for (const t of times) {
      const p = await plateAt(page, t);
      const [left, , right, bottom] = p.box;
      expect({ t, centre: Math.abs((left + right) / 2 - 540) <= 2, width: right - left <= 620 + 0.5, issues: p.issues })
        .toEqual({ t, centre: true, width: true, issues: [] });
      expect(bottom).toBeCloseTo(1440, 3);
      expect(p.fontSize).toBe("68px");
      expect(p.maxWidth).toBe("620px");
    }
  } finally {
    await page.close();
  }

  // The still: plate ink just above the bottom edge (y 1440), plain ground just below it.
  const PLATE = { r: 69, g: 77, b: 86 }; // --caption-plate (#1f2633 at 0.78) over --bg (#cdd6d1)
  const GROUND = { r: 0xcd, g: 0xd6, b: 0xd1 };
  expect(colourDistance(await pixelAt(stills[0]!, 0, 540, 1436), PLATE)).toBeLessThan(12);
  expect(colourDistance(await pixelAt(stills[0]!, 0, 540, 1444), GROUND)).toBeLessThan(12);
}, 180_000);

// ---- fit: shrink (one-line short chunks) --------------------------------------------------------------------------

// Two cues the grapheme limit cannot size: a 14-grapheme chunk of wide Thai glyphs, and a kept-together amount
// (number + units, 17 graphemes) that the chunker never splits. At 68 px on the 620 px frame plate both wrap.
const FIT_NARRATION = ["หนึ่งในนั้นคือผู้หญิงที่เปิดร้านเล็กๆ", "เขื่อนแห่งนี้ใช้ 108,000 ล้านดอลลาร์", "ทุกขั้นตอนบันทึกไว้"];
const WIDE = ["หนึ่งในนั้นคือผู้หญิงที่", "108,000 ล้านดอลลาร์"];
const SHORT_CHUNKS = "maxGraphemes: 14, align: frame, fontPx: 68, bottomPx: 480";
/** The documented default minFontPx: 80 % of the effective font size, rounded up (68 -> 55). */
const DEFAULT_MIN = Math.ceil(68 * 0.8);
/** Plate height for `lines` lines at `fontPx`: lines x --lh-th (1.65) x the font, plus 2 x --caption-pad-y (9:16: 10). */
const plateHeight = (fontPx: number, lines: number) => lines * fontPx * 1.65 + 2 * 10;

/** Builds the fit narration with this meta.captions mapping's keys; every plate (by cue midpoint) and the check's issues. */
async function fitPlates(name: string, keys: string) {
  const built: Built = await buildVideo(project(name, `{ ${keys} }`, FIT_NARRATION), join(work, `${name}-out`));
  expect(built.captions.map((c) => c.text)).toEqual(expect.arrayContaining(WIDE));
  const times = built.captions.map(mid);
  const { issues } = await runChecks(built.build, times, join(work, `${name}-out`, "check"));
  const page = await openComposition(built.build);
  try {
    const plates: (Plate & { font: number; height: number; heightOneUp: number })[] = [];
    for (const t of times) {
      const p = await plateAt(page, t);
      const font = parseFloat(p.fontSize);
      // The same plate one px larger (put back right after): how tall it would be had the fit stopped a px earlier.
      const heightOneUp = await page.page.evaluate((px: number) => {
        const cap = document.querySelector(".caption") as HTMLElement;
        const keep = cap.style.fontSize;
        cap.style.fontSize = `${px}px`;
        const h = cap.getBoundingClientRect().height;
        cap.style.fontSize = keep;
        return h;
      }, font + 1);
      plates.push({ ...p, font, height: p.box[3] - p.box[1], heightOneUp });
    }
    console.log(`${name}: ${plates.map((p) => `${JSON.stringify(p.text)} ${p.font}px h${p.height.toFixed(1)} w${(p.box[2] - p.box[0]).toFixed(1)}`).join("; ")}`);
    return { captions: built.captions, plates, issues };
  } finally {
    await page.close();
  }
}

test("fit off (today): at 14 graphemes the wide Thai chunk and the 17-grapheme amount wrap to 2 lines, up to y ~1196, and nothing flags it", async () => {
  const { plates, issues } = await fitPlates("fit-off", SHORT_CHUNKS);
  expect(issues).toEqual([]); // no caption-wraps without fit: shrink
  for (const p of plates) {
    expect({ text: p.text, font: p.font, bottom: Math.abs(p.box[3] - 1440) <= 0.5 }).toEqual({ text: p.text, font: 68, bottom: true });
    const lines = WIDE.includes(p.text) ? 2 : 1;
    expect({ text: p.text, lines: Math.abs(p.height - plateHeight(68, lines)) <= 1 }).toEqual({ text: p.text, lines: true });
    if (lines === 2) expect(p.box[1]).toBeCloseTo(1440 - plateHeight(68, 2), 0); // 1195.6: into the content above the band
  }
}, 180_000);

test("fit: shrink: every plate is one line on y 1440 within 620 px; the two wide cues drop just below 68 px (not under the default minimum), the rest stay 68, and the audit is clean", async () => {
  const { plates, issues } = await fitPlates("fit-shrink", `${SHORT_CHUNKS}, fit: shrink`);
  expect(issues).toEqual([]);
  for (const p of plates) {
    const [left, , right, bottom] = p.box;
    expect({
      text: p.text,
      oneLine: Math.abs(p.height - plateHeight(p.font, 1)) <= 1,
      bottom: Math.abs(bottom - 1440) <= 0.5,
      width: right - left <= 620 + 0.5,
      centre: Math.abs((left + right) / 2 - 540) <= 2,
    }).toEqual({ text: p.text, oneLine: true, bottom: true, width: true, centre: true });
    if (WIDE.includes(p.text)) {
      expect(p.font).toBeLessThan(68);
      expect(p.font).toBeGreaterThanOrEqual(DEFAULT_MIN);
      expect(Number.isInteger(p.font)).toBe(true);
      // just enough: one px larger, Chrome wraps it to 2 lines
      expect({ text: p.text, twoLinesOneUp: Math.abs(p.heightOneUp - plateHeight(p.font + 1, 2)) <= 1 }).toEqual({ text: p.text, twoLinesOneUp: true });
    } else {
      expect({ text: p.text, font: p.font }).toEqual({ text: p.text, font: 68 });
    }
  }
}, 180_000);

test("fit: shrink stops at minFontPx: a cue still too wide there wraps at the minimum, and only it is flagged caption-wraps", async () => {
  // minFontPx 64: the Thai chunk still fits at 66; the amount is 584 px of line at 64 (> 556), so it wraps at 64.
  const { captions, plates, issues } = await fitPlates("fit-min", `${SHORT_CHUNKS}, fit: shrink, minFontPx: 64`);
  const [thai, amount] = WIDE;
  for (const p of plates) {
    const want = p.text === amount ? { font: 64, lines: 2 } : p.text === thai ? { font: 66, lines: 1 } : { font: 68, lines: 1 };
    expect({ text: p.text, font: p.font, lines: Math.abs(p.height - plateHeight(p.font, want.lines)) <= 1 })
      .toEqual({ text: p.text, font: want.font, lines: true });
  }
  const wraps = issues.filter((i) => i.kind === "caption-wraps");
  expect(wraps.map((i) => i.t)).toEqual(captions.filter((c) => c.text === amount).map(mid));
  expect(wraps[0]!.detail).toContain(`${JSON.stringify(amount)}: 2 lines at 64px`);
  expect(issues.filter((i) => i.kind !== "caption-wraps")).toEqual([]);
}, 180_000);

test("fit: shrink on the rail plate measures the whole line: cues wider than its 716 px band shrink to one line, centred on x 460", async () => {
  // Rail plate (no align): 780 wide between --safe-left and the rail, a 716 px line. At 88 px both wide cues are over
  // 716 (740 and 806), so a measurement the band clamps (fit-content) would call them fitting and leave them on 2 lines.
  const { plates, issues } = await fitPlates("fit-rail", "maxGraphemes: 14, fontPx: 88, fit: shrink");
  expect(issues).toEqual([]);
  for (const p of plates) {
    const [left, , right, bottom] = p.box;
    expect({
      text: p.text,
      oneLine: Math.abs(p.height - plateHeight(p.font, 1)) <= 1,
      bottom: Math.abs(bottom - 1440) <= 0.5,
      width: right - left <= 780 + 0.5,
      centre: Math.abs((left + right) / 2 - 460) <= 2,
      font: WIDE.includes(p.text) ? p.font < 88 && p.font >= Math.ceil(88 * 0.8) : p.font === 88,
    }).toEqual({ text: p.text, oneLine: true, bottom: true, width: true, centre: true, font: true });
  }
}, 180_000);
