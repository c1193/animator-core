// Per-video caption plate layout (meta.captions: align, fontPx, bottomPx, maxWidthPx, fit, minFontPx) for 9:16
// short-chunk captions.
// The loader validates it, the plan and the generated entry carry it to the page, and the caption layer applies it
// inline on the plate (never by redefining the --safe-* tokens the audit reads). Real-Chrome geometry and the audit:
// caption-layout-e2e.test.ts.
import { test, expect, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCompositionPlan } from "../src/render/plan.ts";
import { writeComposition } from "../src/render/write.ts";
import { CAPTION_FONT_PX, createCaptionsLayer, defaultMinFontPx } from "../src/runtime/index.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { Aspect } from "../src/spec/types.ts";
import type { TimingPlan } from "../src/timing/build.ts";

const TOKENS_CSS = new URL("../tokens/tokens.css", import.meta.url).pathname;
const SIZE: Record<Aspect, { w: number; h: number }> = { "16:9": { w: 1920, h: 1080 }, "9:16": { w: 1080, h: 1920 } };

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function spec(captions: string, aspect: Aspect = "9:16"): string {
  const dir = mkdtempSync(join(tmpdir(), "caplayout-"));
  dirs.push(dir);
  mkdirSync(join(dir, "sequences"));
  writeFileSync(join(dir, "sequences", "s.ts"), "export const texts = []; export function mount() {}");
  writeFileSync(join(dir, "video.yaml"), `meta:
  title: t
  aspect: "${aspect}"
  fps: 30
  lang: th
  voice: { provider: fake, model: m, voice: v }
${captions}
sequences:
  - id: s
    world: sequences/s.ts
    beats:
      - { id: b, source: x, narration: "ทดสอบ" }
`);
  return join(dir, "video.yaml");
}
const loadErr = (yaml: string) => loadVideoSpec(yaml).then(() => "", (e: Error) => e.message);

// ---- loader ---------------------------------------------------------------------------------------

test("meta.captions takes align, fontPx, bottomPx and maxWidthPx next to maxGraphemes", async () => {
  const l = await loadVideoSpec(spec("  captions: { maxGraphemes: 16, align: frame, fontPx: 72, bottomPx: 700, maxWidthPx: 480 }"));
  expect(l.spec.meta.captions).toEqual({ maxGraphemes: 16, align: "frame", fontPx: 72, bottomPx: 700, maxWidthPx: 480 });
  expect((await loadVideoSpec(spec("  captions: { align: rail }"))).spec.meta.captions).toEqual({ align: "rail" });
});

test("meta.captions: an unknown key names every allowed key", async () => {
  expect(await loadErr(spec("  captions: { maxLines: 2 }")))
    .toMatch(/meta\.captions: unknown key "maxLines" \(allowed: maxGraphemes, breakAt, align, fontPx, bottomPx, maxWidthPx, fit, minFontPx\)/);
});

test("meta.captions takes fit: shrink and minFontPx", async () => {
  const l = await loadVideoSpec(spec("  captions: { maxGraphemes: 14, align: frame, fontPx: 68, fit: shrink, minFontPx: 56 }"));
  expect(l.spec.meta.captions).toEqual({ maxGraphemes: 14, align: "frame", fontPx: 68, fit: "shrink", minFontPx: 56 });
});

test("meta.captions.fit must be shrink (left out: off)", async () => {
  for (const bad of ["wrap", "true", '"Shrink"', "1"]) {
    expect({ bad, err: await loadErr(spec(`  captions: { fit: ${bad} }`)) })
      .toEqual({ bad, err: expect.stringMatching(/meta\.captions\.fit must be "shrink" \(left out: off\)/) });
  }
});

test("meta.captions.minFontPx must be an integer in 24..160", async () => {
  for (const ok of [24, 40]) expect(await loadErr(spec(`  captions: { fit: shrink, minFontPx: ${ok} }`))).toBe("");
  for (const bad of ["23", "161", "40.5", '"40"']) {
    expect({ bad, err: await loadErr(spec(`  captions: { fit: shrink, fontPx: 160, minFontPx: ${bad} }`)) })
      .toEqual({ bad, err: expect.stringMatching(/meta\.captions\.minFontPx must be an integer in 24\.\.160/) });
  }
});

test("meta.captions.minFontPx must not exceed the effective font size: fontPx, else the aspect's --fs-caption", async () => {
  expect(await loadErr(spec("  captions: { fit: shrink, fontPx: 68, minFontPx: 68 }"))).toBe("");
  expect(await loadErr(spec("  captions: { fit: shrink, fontPx: 68, minFontPx: 69 }")))
    .toMatch(/meta\.captions\.minFontPx must not exceed the caption font size, 68 \(fontPx\), got 69/);
  // no fontPx: the token (9:16 52 px, 16:9 44 px)
  expect(await loadErr(spec("  captions: { fit: shrink, minFontPx: 52 }"))).toBe("");
  expect(await loadErr(spec("  captions: { fit: shrink, minFontPx: 53 }")))
    .toMatch(/must not exceed the caption font size, 52 \(the 9:16 --fs-caption\), got 53/);
  expect(await loadErr(spec("  captions: { fit: shrink, minFontPx: 44 }", "16:9"))).toBe("");
  expect(await loadErr(spec("  captions: { fit: shrink, minFontPx: 45 }", "16:9"))).toMatch(/44 \(the 16:9 --fs-caption\), got 45/);
});

test("meta.captions.minFontPx without fit: shrink is validated but inert (fit can be toggled off alone)", async () => {
  const l = await loadVideoSpec(spec("  captions: { fontPx: 68, minFontPx: 56 }"));
  expect(l.spec.meta.captions).toEqual({ fontPx: 68, minFontPx: 56 });
  expect(await loadErr(spec("  captions: { fontPx: 68, minFontPx: 70 }"))).toMatch(/must not exceed the caption font size/);
});

test("CAPTION_FONT_PX mirrors --fs-caption of tokens.css per aspect", () => {
  const css = readFileSync(TOKENS_CSS, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const aspect of ["16:9", "9:16"] as const) {
    const block = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => m[1]!.trim() === `:root[data-aspect="${aspect}"]`)![2]!;
    expect({ aspect, px: CAPTION_FONT_PX[aspect] }).toEqual({ aspect, px: Number(/--fs-caption\s*:\s*([\d.]+)px/.exec(block)![1]) });
  }
});

test("meta.captions.align must be rail or frame", async () => {
  for (const bad of ["center", "1", '"Frame"']) {
    expect({ bad, err: await loadErr(spec(`  captions: { align: ${bad} }`)) })
      .toEqual({ bad, err: expect.stringMatching(/meta\.captions\.align must be "rail" or "frame"/) });
  }
});

test("meta.captions.fontPx must be an integer in 24..160", async () => {
  for (const ok of [24, 72, 160]) expect(await loadErr(spec(`  captions: { fontPx: ${ok} }`))).toBe("");
  for (const bad of ["23", "161", "50.5", '"72"']) {
    expect({ bad, err: await loadErr(spec(`  captions: { fontPx: ${bad} }`)) })
      .toEqual({ bad, err: expect.stringMatching(/meta\.captions\.fontPx must be an integer in 24\.\.160/) });
  }
});

test("meta.captions.bottomPx must keep the plate above the safe bottom inset of the aspect", async () => {
  expect(await loadErr(spec("  captions: { bottomPx: 480 }"))).toBe("");
  expect(await loadErr(spec("  captions: { bottomPx: 54 }", "16:9"))).toBe("");
  const err = await loadErr(spec("  captions: { bottomPx: 479 }"));
  expect(err).toMatch(/meta\.captions\.bottomPx must be at least 480 \(the 9:16 safe bottom inset, --safe-bottom\), got 479/);
  expect(await loadErr(spec("  captions: { bottomPx: 53 }", "16:9"))).toMatch(/at least 54 \(the 16:9 safe bottom inset/);
  expect(await loadErr(spec('  captions: { bottomPx: "700" }'))).toMatch(/meta\.captions\.bottomPx must be a number of px/);
});

test("meta.captions.maxWidthPx must be a positive number of px", async () => {
  expect(await loadErr(spec("  captions: { maxWidthPx: 480 }"))).toBe("");
  for (const bad of ["0", "-10", '"480"', "[480]"]) {
    expect({ bad, err: await loadErr(spec(`  captions: { maxWidthPx: ${bad} }`)) })
      .toEqual({ bad, err: expect.stringMatching(/meta\.captions\.maxWidthPx must be a positive number of px/) });
  }
});

test("meta.captions: a key left empty (YAML null) is the same as leaving it out", async () => {
  const l = await loadVideoSpec(spec(
    "  captions: { maxGraphemes: null, align: null, fontPx: null, bottomPx: null, maxWidthPx: null, fit: null, minFontPx: null }",
  ));
  expect(l.spec.meta.captions).toEqual({});
});

// ---- plan + page entry ----------------------------------------------------------------------------

/** A plan for the one-sentence spec, no audio needed (timing by hand). */
async function plan(yaml: string) {
  const loaded = await loadVideoSpec(yaml);
  const timing: TimingPlan = {
    duration: 2,
    sentences: [],
    beats: [{ id: "b", sequenceId: "s", start: 0.5, end: 1.5 }],
    sequences: [{ id: "s", start: 0, end: 2, cues: {} }],
  };
  return buildCompositionPlan(loaded, timing, [], {});
}

test("the plan carries the plate layout (not maxGraphemes) as captionLayout; without layout keys it has none", async () => {
  const p = await plan(spec("  captions: { maxGraphemes: 16, align: frame, fontPx: 72, bottomPx: 700 }"));
  expect(p.captionLayout).toEqual({ align: "frame", fontPx: 72, bottomPx: 700 });
  for (const c of ["", "  captions: { maxGraphemes: 16 }"]) expect("captionLayout" in (await plan(spec(c)))).toBe(false);
});

test("the plan carries fit and minFontPx with the plate layout", async () => {
  expect((await plan(spec("  captions: { maxGraphemes: 14, fontPx: 68, fit: shrink, minFontPx: 56 }"))).captionLayout)
    .toEqual({ fontPx: 68, fit: "shrink", minFontPx: 56 });
  expect((await plan(spec("  captions: { maxGraphemes: 14, fit: shrink }"))).captionLayout).toEqual({ fit: "shrink" });
});

test("the generated page entry hands captionLayout to startComposition with the rest of the data", async () => {
  const p = await plan(spec("  captions: { align: frame, fontPx: 72, fit: shrink, minFontPx: 60 }"));
  const dir = mkdtempSync(join(tmpdir(), "caplayout-build-"));
  dirs.push(dir);
  await writeComposition(p, dir);
  const entry = readFileSync(join(dir, "entry.ts"), "utf8");
  const data = JSON.parse(/^const data = (.*);$/m.exec(entry)![1]!) as { captionLayout?: unknown };
  expect(data.captionLayout).toEqual({ align: "frame", fontPx: 72, fit: "shrink", minFontPx: 60 });
});

// ---- the plate (happy-dom) ------------------------------------------------------------------------

const plate = (aspect: Aspect, layout?: Parameters<typeof createCaptionsLayer>[2]["layout"]) =>
  createCaptionsLayer(document, [], { duration: 1, size: SIZE[aspect], aspect, layout }).caption.style;

test("no layout, an empty one or align: rail is today's plate exactly", () => {
  for (const aspect of ["16:9", "9:16"] as const) {
    const base = createCaptionsLayer(document, [], { duration: 1, size: SIZE[aspect] }).caption.style.cssText;
    expect(plate(aspect).cssText).toBe(base);
    expect(plate(aspect, {}).cssText).toBe(base);
    expect(plate(aspect, { align: "rail" }).cssText).toBe(base);
  }
});

test("align: frame centres the plate on the frame; fontPx and bottomPx are written in px on the plate", () => {
  const s = plate("9:16", { align: "frame", fontPx: 72, bottomPx: 700 });
  expect([s.left, s.right, s.marginLeft, s.marginRight]).toEqual(["0px", "0px", "auto", "auto"]);
  expect(s.fontSize).toBe("72px");
  expect(s.bottom).toBe("700px");
  // no maxWidthPx: the token, capped clear of the right rail: 2 * ((1080 - 230) - 540) = 620 (Chrome computes 620px)
  expect(s.maxWidth).toBe("min(var(--caption-max-w), 620px)");
  // untouched: the rail plate still reads the tokens
  const r = plate("9:16", { fontPx: 72 });
  expect([r.left, r.right, r.fontSize, r.bottom]).toEqual(["var(--safe-left)", "var(--safe-rail-right)", "72px", "var(--safe-bottom)"]);
});

test("maxWidthPx is capped to the room the alignment has: rail between --safe-left and --safe-rail-right, frame inside both side insets and clear of the rail", () => {
  // 9:16: rail band 1080 - 70 - 230 = 780; frame 1080 - 2 * max(70, 70, 230) = 620
  expect(plate("9:16", { maxWidthPx: 500 }).maxWidth).toBe("500px");
  expect(plate("9:16", { maxWidthPx: 900 }).maxWidth).toBe("780px");
  expect(plate("9:16", { align: "frame", maxWidthPx: 900 }).maxWidth).toBe("620px");
  expect(plate("9:16", { align: "frame", maxWidthPx: 500 }).maxWidth).toBe("500px"); // a maxWidthPx only shrinks the cap
  // 16:9: 1920 - 96 - 96 = 1728 either way
  expect(plate("16:9", { maxWidthPx: 2000 }).maxWidth).toBe("1728px");
  expect(plate("16:9", { align: "frame", maxWidthPx: 1000 }).maxWidth).toBe("1000px");
  // 16:9 frame without maxWidthPx: the cap (1728) is above the token (1440), so the token still sets the width
  expect(plate("16:9", { align: "frame" }).maxWidth).toBe("min(var(--caption-max-w), 1728px)");
});

test("tokens.css: a frame plate without maxWidthPx is capped to the frame-centred room the tokens leave (side insets and right rail)", () => {
  const css = readFileSync(TOKENS_CSS, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [aspect, w] of [["16:9", 1920], ["9:16", 1080]] as const) {
    const block = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => m[1]!.trim() === `:root[data-aspect="${aspect}"]`)![2]!;
    const px = (n: string) => Number(new RegExp(`${n}\\s*:\\s*([\\d.]+)px`).exec(block)![1]);
    const room = w - 2 * Math.max(px("--safe-left"), px("--safe-right"), px("--safe-rail-right"));
    expect({ aspect, maxWidth: plate(aspect, { align: "frame" }).maxWidth })
      .toEqual({ aspect, maxWidth: `min(var(--caption-max-w), ${room}px)` });
  }
});

test("the word-break check wraps at the effective plate width (maxWidthPx after the cap, minus the side padding)", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(TOKENS_CSS, "utf8");
  document.head.append(style);
  document.documentElement.setAttribute("data-aspect", "16:9");
  const proto = HTMLElement.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "offsetWidth")!;
  // 16:9 pad-x 28: maxWidthPx 600 wraps at 544; maxWidthPx 2000 is capped to 1728 and wraps at 1672
  const widths: Record<string, number> = { "กว้าง": 560, "แคบ": 500, "ยาวมาก": 1700, "ยาว": 1650 };
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HTMLElement) { return widths[this.textContent ?? ""] ?? 0; } });
  const broken = (layout: { maxWidthPx: number; align?: "frame" }, segments: string[]) => {
    const layer = createCaptionsLayer(document, [{ start: 0, end: 1, text: segments.join(""), segments }],
      { duration: 1, size: SIZE["16:9"], aspect: "16:9", layout });
    document.body.append(layer.el);
    layer.apply(0.5);
    const out = [...layer.caption.querySelectorAll("span.tw")].map((s) => [s.textContent, s.classList.contains("tw-break")]);
    layer.el.remove();
    return out;
  };
  try {
    expect(broken({ maxWidthPx: 600 }, ["กว้าง", " ", "แคบ"])).toEqual([["กว้าง", true], ["แคบ", false]]);
    expect(broken({ maxWidthPx: 2000, align: "frame" }, ["ยาวมาก", " ", "ยาว"])).toEqual([["ยาวมาก", true], ["ยาว", false]]);
  } finally {
    Object.defineProperty(proto, "offsetWidth", original);
    document.documentElement.removeAttribute("data-aspect");
    style.remove();
  }
});

// ---- fit: shrink (happy-dom, fake measurer) -----------------------------------------------------------------------

/**
 * A 9:16 plate with fit: shrink in a document holding tokens.css. maxWidthPx 600 leaves a 536 px line (pad-x 32);
 * `line` fakes the one-line width at a font size (Chrome measures it; happy-dom has no layout). Returns the layer and a
 * helper that applies time t and reports the plate's font and its word spans.
 */
function fitLayer(
  cues: { text: string; segments?: string[] }[],
  line: (text: string, px: number) => number,
  layout: Parameters<typeof createCaptionsLayer>[2]["layout"] = {},
) {
  const style = document.createElement("style");
  style.textContent = readFileSync(TOKENS_CSS, "utf8");
  document.head.append(style);
  document.documentElement.setAttribute("data-aspect", "9:16");
  const measured: string[] = [];
  const layer = createCaptionsLayer(
    document,
    cues.map((c, i) => ({ start: i, end: i + 1, text: c.text, segments: c.segments ?? [c.text] })),
    {
      duration: cues.length + 1, size: SIZE["9:16"], aspect: "9:16",
      layout: { align: "frame", fontPx: 68, maxWidthPx: 600, fit: "shrink", ...layout },
      measureLine: (plate) => {
        measured.push(plate.textContent ?? "");
        return line(plate.textContent ?? "", parseFloat(plate.style.fontSize));
      },
    },
  );
  document.body.append(layer.el);
  const at = (t: number) => {
    layer.apply(t);
    return { font: layer.caption.style.fontSize, breaks: [...layer.caption.querySelectorAll("span.tw")].map((s) => s.classList.contains("tw-break")) };
  };
  const done = () => { layer.el.remove(); style.remove(); document.documentElement.removeAttribute("data-aspect"); };
  return { layer, at, measured, done };
}

/** Width proportional to the font: `w68` at 68 px. */
const linear = (widths: Record<string, number>) => (text: string, px: number) => (widths[text] ?? 0) * (px / 68);

test("fit: shrink: a cue that fits keeps fontPx; one 10% too wide gets the largest whole px that fits (~90%); the next cue resets", () => {
  // 536 px of line: 500 fits; 589.6 is 10% too wide (61 px: 528.9 <= 536; 62 px would be 537.6)
  const { at, done } = fitLayer([{ text: "พอดี" }, { text: "กว้างไป" }, { text: "พอดี2" }], linear({ "พอดี": 500, "กว้างไป": 589.6, "พอดี2": 500 }));
  try {
    expect(at(0.5).font).toBe("68px");
    const wide = at(1.5).font;
    expect(wide).toBe("61px");
    expect(parseFloat(wide) / 68).toBeGreaterThan(0.88);
    expect(at(2.5).font).toBe("68px"); // the next cue starts from fontPx again
    expect(at(1.5).font).toBe("61px"); // and the same cue gets the same size whatever came before (seek order)
    expect(at(0.5).font).toBe("68px");
  } finally {
    done();
  }
  // the line is exactly the room: it fits (Chrome keeps a max-content line equal to the room on one line)
  const exact = fitLayer([{ text: "เต็ม" }, { text: "เกิน" }], linear({ "เต็ม": 536, "เกิน": 536.02 }));
  try {
    expect([exact.at(0.5).font, exact.at(1.5).font]).toEqual(["68px", "67px"]);
  } finally {
    exact.done();
  }
});

test("fit: shrink: a cue that cannot fit at minFontPx stays at the minimum (default ceil(80%): 55 for 68) and wraps; the next cue resets", () => {
  // 900 px at 68 is 728 px at 55: still over 536, so it wraps at 55
  const { at, done } = fitLayer([{ text: "ยาวมาก" }, { text: "พอดี" }], linear({ "ยาวมาก": 900, "พอดี": 500 }));
  try {
    expect(defaultMinFontPx(68)).toBe(55);
    expect(defaultMinFontPx(52)).toBe(42);
    expect(at(0.5).font).toBe("55px");
    expect(at(1.5).font).toBe("68px");
    expect(at(5).font).toBe("68px"); // no cue: the hidden plate is back at fontPx too
  } finally {
    done();
  }
  const own = fitLayer([{ text: "ยาวมาก" }], linear({ "ยาวมาก": 900 }), { minFontPx: 60 });
  try {
    expect(own.at(0.5).font).toBe("60px");
  } finally {
    own.done();
  }
  const none = fitLayer([{ text: "ยาวมาก" }], linear({ "ยาวมาก": 900 }), { minFontPx: 68 }); // no room: wraps at fontPx
  try {
    expect(none.at(0.5).font).toBe("68px");
  } finally {
    none.done();
  }
});

test("fit: shrink measures each candidate size (glyph advances do not scale exactly with the font): the largest whole px that fits", () => {
  // Both are 589.6 px at 68 px. The proportional estimate is 61 px either way; measuring corrects it.
  const slow = (px: number) => 100 + 7.2 * px; // shrinks slower than the font: 61 -> 539.2 (too wide), 60 -> 532
  const fast = (px: number) => -100 + (689.6 / 68) * px; // shrinks faster: 62 -> 528.8, 63 -> 538.9 (too wide)
  for (const [line, want] of [[slow, "60px"], [fast, "62px"]] as const) {
    const { at, done } = fitLayer([{ text: "x" }], (_t, px) => line(px));
    try {
      expect(at(0.5).font).toBe(want);
    } finally {
      done();
    }
  }
});

test("fit: shrink decides the word-break (tw-break) at the final font size", () => {
  // one word 560 px at 68: wider than the 536 px line (tw-break at 68), 535.3 px at the fitted 65 px (66 px: 543.5)
  const proto = HTMLElement.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "offsetWidth")!;
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("tw") ? 560 * (parseFloat(this.parentElement!.style.fontSize) / 68) : 0;
    },
  });
  const { at, done } = fitLayer([{ text: "คำยาว" }], linear({ "คำยาว": 560 }));
  try {
    expect(at(0.5)).toEqual({ font: "65px", breaks: [false] });
  } finally {
    done();
    Object.defineProperty(proto, "offsetWidth", original);
  }
});

test("fit off: the layer never measures a line or touches the font size, and the plate has no data-fit", () => {
  const { layer, at, measured, done } = fitLayer([{ text: "กว้างไป" }], linear({ "กว้างไป": 900 }), { fit: undefined });
  try {
    expect(at(0.5).font).toBe("68px");
    expect(measured).toEqual([]);
    expect(layer.caption.hasAttribute("data-fit")).toBe(false);
  } finally {
    done();
  }
  const on = fitLayer([{ text: "x" }], linear({}));
  try {
    expect(on.layer.caption.getAttribute("data-fit")).toBe("shrink"); // the audit's caption-wraps reads it
  } finally {
    on.done();
  }
});
