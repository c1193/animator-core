import { test, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { gsap } from "gsap";
import {
  createCamera,
  renderSegments,
  createTextHelper,
  createCaptionsLayer,
  startComposition,
  type CompositionData,
  type SequenceCtx,
  type SequenceModule,
} from "../src/runtime/index.ts";

type Win = { __animtool?: unknown };
const win = () => window as unknown as Win;

let stage: HTMLElement;

function stubFonts(fonts: unknown) {
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true, writable: true });
}

beforeEach(() => {
  document.body.innerHTML = "";
  stage = document.createElement("div");
  document.body.append(stage);
  stubFonts({ ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) });
  delete win().__animtool;
});

type Seq = CompositionData["sequences"][number];
const seq = (id: string, start: number, duration: number, extra: Partial<Seq> = {}): Seq => ({
  id, start, duration, transitionOut: "cut", cues: {}, beats: [], ...extra,
});
function comp(sequences: Seq[], captions: CompositionData["captions"] = [], segments: CompositionData["segments"] = {}): CompositionData {
  const duration = Math.max(...sequences.map((s) => s.start + s.duration));
  return { fps: 30, size: { w: 1920, h: 1080 }, aspect: "16:9", duration, sequences, captions, segments };
}
/** A sequence module whose timeline is exactly `duration` long; `build` may add content. */
function mod(duration: number, build?: (root: HTMLElement, ctx: SequenceCtx, tl: gsap.core.Timeline) => void): SequenceModule {
  return {
    mount(root, ctx) {
      const tl = ctx.gsap.timeline({ paused: true });
      tl.to({}, { duration }, 0);
      build?.(root, ctx, tl);
      return tl;
    },
  };
}
const captionText = () => stage.querySelector(".caption")!.textContent;
const seqRoot = (id: string) => stage.querySelector(`[data-seq="${id}"]`) as HTMLElement;

// ---- camera ---------------------------------------------------------------

test("camera centres world point at zoom", () => {
  const w = document.createElement("div"); const cam = createCamera(w, { w: 1920, h: 1080 });
  const tl = gsap.timeline({ paused: true }); cam.set({ x: 960, y: 540, zoom: 1 });
  cam.to(tl, 1, { x: 960, y: 540, zoom: 2 }, 1); tl.seek(2);
  expect(w.style.transform).toBe("translate(-960px, -540px) scale(2)");
  expect(w.style.transformOrigin).toMatch(/^0(px)? 0(px)?$/);
});

test("camera set writes immediately", () => {
  const w = document.createElement("div"); const cam = createCamera(w, { w: 1920, h: 1080 });
  cam.set({ x: 100, y: 200, zoom: 1.5 });
  expect(w.style.transform).toBe("translate(810px, 240px) scale(1.5)");
});

test("camera chained moves are seek-correct from a fresh timeline, both directions, events suppressed", () => {
  const w = document.createElement("div"); const cam = createCamera(w, { w: 1920, h: 1080 });
  const tl = gsap.timeline({ paused: true });
  cam.set({ x: 960, y: 540, zoom: 1 });
  cam.to(tl, 0, { x: 0, y: 0, zoom: 1 }, 1, "none");
  cam.to(tl, 2, { x: 0, y: 0, zoom: 2 }, 1, "none");
  tl.totalTime(2.5, true); // first render lands mid second move (HF workers start at arbitrary frames)
  expect(w.style.transform).toBe("translate(960px, 540px) scale(1.5)");
  tl.totalTime(0.5, true); // back into the first move
  expect(w.style.transform).toBe("translate(480px, 270px) scale(1)");
  tl.totalTime(1.5, true); // between moves
  expect(w.style.transform).toBe("translate(960px, 540px) scale(1)");
  tl.totalTime(2.5, true);
  expect(w.style.transform).toBe("translate(960px, 540px) scale(1.5)");
});

// ---- Thai spans ------------------------------------------------------------

test("renderSegments: nowrap spans, whitespace text nodes, over-wide segment breaks", () => {
  const el = document.createElement("div");
  renderSegments(el, ["พนักงานบริษัท", " ", "ใหม่"], { maxWidth: 300, measure: s => s.textContent === "พนักงานบริษัท" ? 500 : 100 });
  expect(el.textContent).toBe("พนักงานบริษัท ใหม่");
  expect([...el.querySelectorAll("span.tw")].length).toBe(2);
  expect(el.querySelector("span.tw-break")?.textContent).toBe("พนักงานบริษัท");
  expect((el.querySelector("span.tw-break") as HTMLElement).style.whiteSpace).toBe("normal");
  const plain = [...el.querySelectorAll("span.tw")].find((s) => !s.classList.contains("tw-break")) as HTMLElement;
  expect(plain.style.whiteSpace).toBe("nowrap");
  expect(el.childNodes[1]!.nodeType).toBe(3); // the space is a bare text node
});

test("renderSegments replaces previous content", () => {
  const el = document.createElement("div");
  renderSegments(el, ["ก"]); renderSegments(el, ["ข", " ", "ค"]);
  expect(el.textContent).toBe("ข ค");
  expect(el.querySelectorAll("span.tw").length).toBe(2);
});

test("text helper refuses unsegmented text", () => {
  const th = createTextHelper({ "ต่ออายุ 30 วัน": ["ต่ออายุ", " ", "30", " ", "วัน"] });
  const el = document.createElement("div");
  expect(() => th.th(el, "ไม่มีในแผนที่")).toThrow(/not pre-segmented/);
  expect(() => th.th(el, "constructor")).toThrow(/not pre-segmented/);
  th.th(el, "ต่ออายุ 30 วัน");
  expect(el.textContent).toBe("ต่ออายุ 30 วัน");
  expect([...el.querySelectorAll("span.tw")].map((s) => s.textContent)).toEqual(["ต่ออายุ", "30", "วัน"]);
});

// ---- compose ---------------------------------------------------------------

test("compose validates duration and adds cue/beat labels", async () => {
  await expect(startComposition(stage, comp([seq("s01", 0, 2)]), [mod(3)])).rejects.toThrow(/sequence s01 duration/);
  expect((win().__animtool as { error: string }).error).toMatch(/sequence s01 duration/);

  document.body.innerHTML = ""; stage = document.createElement("div"); document.body.append(stage);
  let nested: gsap.core.Timeline | undefined;
  const m: SequenceModule = { mount(root, ctx) { nested = mod(2).mount(root, ctx); return nested; } };
  const beats = [{ id: "b1", start: 0.5, end: 2, params: {} }];
  const h = await startComposition(stage, comp([seq("s01", 0, 2, { cues: { x: 1.2 }, beats })]), [m]);
  expect(nested!.labels["cue:x"]).toBeCloseTo(1.2);
  expect(nested!.labels["beat:b1"]).toBeCloseTo(0.5);
  expect(win().__animtool).toBe(h);
});

test("compose accepts a timeline within 1/fps of the planned duration", async () => {
  const h = await startComposition(stage, comp([seq("s01", 0, 2)]), [mod(2 + 1 / 60)]);
  expect(h.duration).toBeCloseTo(2);
});

test("compose waits for fonts before mounting", async () => {
  const calls: string[] = [];
  let resolve!: () => void;
  const ready = new Promise<void>((r) => { resolve = r; });
  stubFonts({ ready, check: () => true, load: (f: string) => { calls.push(`load ${f}`); return Promise.resolve([]); } });
  const m = mod(2); const mount = m.mount;
  m.mount = (root, ctx) => { calls.push("mount"); return mount(root, ctx); };
  const p = startComposition(stage, comp([seq("s01", 0, 2)]), [m]);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  expect(calls).not.toContain("mount");
  expect(calls).toContain('load 600 16px "Anuphan"');
  resolve();
  const h = await p;
  expect(calls.filter((c) => c === "mount").length).toBe(1);
  expect(calls.indexOf("mount")).toBeGreaterThan(calls.map((c) => c.startsWith("load ")).lastIndexOf(true));
  expect(h.duration).toBeCloseTo(2);
});

test("compose awaits the explicit font loads, not just fonts.ready", async () => {
  const calls: string[] = [];
  let resolveLoad!: () => void;
  const loaded = new Promise<never[]>((r) => { resolveLoad = () => r([]); });
  stubFonts({ ready: Promise.resolve(), check: () => true, load: (f: string) => { calls.push(`load ${f}`); return loaded; } });
  const m = mod(2); const mount = m.mount;
  m.mount = (root, ctx) => { calls.push("mount"); return mount(root, ctx); };
  const p = startComposition(stage, comp([seq("s01", 0, 2)]), [m]);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(calls.filter((c) => c.startsWith("load ")).length).toBe(5); // every bundled static face + variable faces
  expect(calls).not.toContain("mount"); // ready already resolved; still waiting on the loads
  resolveLoad();
  await p;
  expect(calls).toContain("mount");
});

test("compose refuses to run without document.fonts (never a fallback-font frame)", async () => {
  stubFonts(undefined);
  await expect(startComposition(stage, comp([seq("s01", 0, 2)]), [mod(2)])).rejects.toThrow(/fonts/);
  expect((win().__animtool as { error: string }).error).toMatch(/fonts/);
});

test("compose: any throw in mount sets window.__animtool.error and rejects", async () => {
  const bad: SequenceModule = { mount(root, ctx) { ctx.text.th(root, "ไม่มีในแผนที่"); return gsap.timeline(); } };
  await expect(startComposition(stage, comp([seq("s01", 0, 2)]), [bad])).rejects.toThrow(/not pre-segmented/);
  expect((win().__animtool as { error: string }).error).toMatch(/not pre-segmented/);
});

test("compose nests sequences and captions; seek shows caption text", async () => {
  const data = comp([seq("s01", 0, 2), seq("s02", 2, 3)], [{ start: 0.5, end: 1.5, text: "ก ข", segments: ["ก", " ", "ข"] }]);
  const modA = mod(2); const modB = mod(3);
  const h = await startComposition(stage, data, [modA, modB]);
  expect(h.duration).toBeCloseTo(5); h.seek(1.0);
  expect(stage.querySelector(".caption")!.textContent).toBe("ก ข"); h.seek(1.8);
  expect(stage.querySelector(".caption")!.textContent).toBe("");
  h.seek(0.7);
  expect(captionText()).toBe("ก ข");
  expect(stage.querySelectorAll(".caption span.tw").length).toBe(2);
  expect(stage.querySelectorAll(".caption").length).toBe(1);
});

test("mount receives the camera-bound world inside an absolutely positioned sequence root", async () => {
  let got: HTMLElement | undefined;
  const h = await startComposition(stage, comp([seq("s01", 0, 2)]), [mod(2, (root, ctx) => {
    got = root;
    ctx.camera.set({ x: 0, y: 0, zoom: 1 });
    expect(ctx.size).toEqual({ w: 1920, h: 1080 });
    expect(ctx.aspect).toBe("16:9");
    expect(ctx.duration).toBe(2);
  })]);
  expect(got!.classList.contains("world")).toBe(true);
  expect(got!.parentElement).toBe(seqRoot("s01"));
  expect(seqRoot("s01").style.position).toBe("absolute");
  expect(got!.style.transform).toBe("translate(960px, 540px) scale(1)");
  expect(h.master.paused()).toBe(true);
});

test("render path: master.totalTime(t, suppressEvents=true) drives captions, camera and visibility both ways", async () => {
  const data = comp(
    [seq("s01", 0, 2), seq("s02", 2, 3)],
    [
      { start: 0, end: 1, text: "หนึ่ง", segments: ["หนึ่ง"] },
      { start: 1, end: 2.5, text: "สอง สาม", segments: ["สอง", " ", "สาม"] },
    ],
  );
  let world2: HTMLElement | undefined;
  const modB = mod(3, (root, ctx, tl) => {
    world2 = root;
    ctx.camera.set({ x: 960, y: 540, zoom: 1 });
    ctx.camera.to(tl, 1, { x: 960, y: 540, zoom: 2 }, 1, "none");
  });
  const h = await startComposition(stage, data, [mod(2), modB]);
  const at = (t: number) => h.master.totalTime(t, true);

  // initial state, before any seek
  expect(captionText()).toBe("หนึ่ง");
  expect(seqRoot("s01").style.visibility).toBe("visible");
  expect(seqRoot("s02").style.visibility).toBe("hidden");

  at(4.5);
  expect(captionText()).toBe("");
  expect(world2!.style.transform).toBe("translate(-960px, -540px) scale(2)");
  expect(seqRoot("s01").style.visibility).toBe("hidden");
  expect(seqRoot("s02").style.visibility).toBe("visible");
  at(1.2);
  expect(captionText()).toBe("สอง สาม");
  expect(seqRoot("s01").style.visibility).toBe("visible");
  expect(seqRoot("s02").style.visibility).toBe("hidden");
  at(3.5);
  expect(world2!.style.transform).toBe("translate(-480px, -270px) scale(1.5)");
  at(2.2);
  expect(captionText()).toBe("สอง สาม");
  expect(world2!.style.transform).toBe("translate(0px, 0px) scale(1)");
  at(0);
  expect(captionText()).toBe("หนึ่ง");
  expect(seqRoot("s01").style.visibility).toBe("visible");
});

test("fade: root fades out over its last 0.4 s, next root fades in over its first 0.4 s", async () => {
  const data = comp([seq("s01", 0, 2, { transitionOut: "fade" }), seq("s02", 2, 3)]);
  const h = await startComposition(stage, data, [mod(2), mod(3)]);
  const op = (id: string) => parseFloat(seqRoot(id).style.opacity);
  h.seek(1.0);
  expect(op("s01")).toBeCloseTo(1);
  h.seek(1.8);
  expect(op("s01")).toBeCloseTo(0.5);
  h.seek(2.2);
  expect(op("s02")).toBeCloseTo(0.5);
  expect(seqRoot("s01").style.visibility).toBe("hidden");
  h.seek(3.0);
  expect(op("s02")).toBeCloseTo(1);
  h.master.totalTime(1.9, true);
  expect(op("s01")).toBeCloseTo(0.25);
  expect(seqRoot("s02").style.visibility).toBe("hidden");
});

test("inactive sequence is fully hidden even if a child forces visibility:visible", async () => {
  const data = comp([seq("s01", 0, 2), seq("s02", 2, 3)]);
  const h = await startComposition(stage, data, [mod(2, (root, _ctx, tl) => {
    const el = document.createElement("div"); root.append(el);
    tl.set(el, { visibility: "visible" }, 1); // an element that appears on a cue
  }), mod(3)]);
  const op = (id: string) => parseFloat(seqRoot(id).style.opacity);
  expect(op("s02")).toBe(0);
  h.seek(1.5);
  expect(op("s01")).toBe(1);
  h.seek(3.0);
  expect(op("s01")).toBe(0);
  expect(op("s02")).toBe(1);
  h.master.totalTime(1.5, true);
  expect(op("s02")).toBe(0);
});

// ---- caption plate ----------------------------------------------------------

const TOKENS_CSS = new URL("../tokens/tokens.css", import.meta.url).pathname;
const capEl = () => stage.querySelector(".caption") as HTMLElement;

test("caption plate: styles read the caption tokens and the box is sized to its text within --caption-max-w", () => {
  const layer = createCaptionsLayer(document, [], { duration: 1, size: { w: 1920, h: 1080 } });
  const css = layer.caption.style.cssText;
  for (const ref of [
    "var(--caption-plate)", "var(--caption-ink)", "var(--caption-pad-x)", "var(--caption-pad-y)",
    "var(--caption-radius)", "var(--caption-max-w)", "var(--safe-bottom)", "var(--safe-left)", "var(--safe-rail-right)",
  ]) expect({ ref, found: css.includes(ref) }).toEqual({ ref, found: true });
  expect(layer.caption.style.width).toBe("fit-content");
  expect(layer.caption.style.maxWidth).toBe("var(--caption-max-w)");
  expect(layer.caption.style.boxSizing).toBe("border-box"); // the plate, padding included, never exceeds --caption-max-w
  expect(layer.caption.style.color).toBe("var(--caption-ink)");
});

test("caption plate: hidden before the first apply, so no empty plate ever shows", () => {
  const layer = createCaptionsLayer(document, [{ start: 0.5, end: 1, text: "ก", segments: ["ก"] }], { duration: 1, size: { w: 1920, h: 1080 } });
  expect(layer.caption.style.visibility).toBe("hidden");
  stage.append(layer.el);
  layer.apply(0.2);
  expect(layer.caption.textContent).toBe("");
  expect(layer.caption.style.visibility).toBe("hidden");
});

test("caption plate: visible with its text only while a cue is active, seek-deterministic both ways (events suppressed)", async () => {
  const data = comp(
    [seq("s01", 0, 4)],
    [
      { start: 1, end: 2, text: "หนึ่ง", segments: ["หนึ่ง"] },
      { start: 2.5, end: 3, text: "สอง สาม", segments: ["สอง", " ", "สาม"] },
    ],
  );
  const h = await startComposition(stage, data, [mod(4)]);
  const at = (t: number) => h.master.totalTime(t, true);
  const state = () => ({ text: captionText(), visibility: capEl().style.visibility });
  const hidden = { text: "", visibility: "hidden" };

  expect(state()).toEqual(hidden); // t=0, before any seek: no cue
  at(1.5);
  expect(state()).toEqual({ text: "หนึ่ง", visibility: "visible" });
  at(2.2); // gap between cues
  expect(state()).toEqual(hidden);
  at(2.7);
  expect(state()).toEqual({ text: "สอง สาม", visibility: "visible" });
  at(3.5); // after the last cue
  expect(state()).toEqual(hidden);
  at(1.0); // backwards, onto a cue start (half-open [start, end))
  expect(state()).toEqual({ text: "หนึ่ง", visibility: "visible" });
  at(0.5);
  expect(state()).toEqual(hidden);
  h.seek(2.9);
  expect(state()).toEqual({ text: "สอง สาม", visibility: "visible" });
});

test("caption plate: words break against the plate's text width (--caption-max-w minus --caption-pad-x twice), whatever was shown before", () => {
  // happy-dom has no layout: real tokens.css resolves the computed max-width/padding; word widths are stubbed.
  const style = document.createElement("style");
  style.textContent = readFileSync(TOKENS_CSS, "utf8");
  document.head.append(style);
  document.documentElement.setAttribute("data-aspect", "16:9");
  const proto = HTMLElement.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "offsetWidth")!;
  const widths: Record<string, number> = { "กว้างกว่า": 1420, "พอดี": 1380, "สั้น": 40 };
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) { return widths[this.textContent ?? ""] ?? 0; },
  });
  try {
    const cs = getComputedStyle(document.documentElement);
    const wrap = parseFloat(cs.getPropertyValue("--caption-max-w")) - 2 * parseFloat(cs.getPropertyValue("--caption-pad-x"));
    expect(wrap).toBeGreaterThan(1380); // the stub widths straddle the 16:9 wrap width
    expect(wrap).toBeLessThan(1420);
    const layer = createCaptionsLayer(document, [
      { start: 0, end: 1, text: "สั้น", segments: ["สั้น"] },
      { start: 1, end: 2, text: "กว้างกว่า พอดี", segments: ["กว้างกว่า", " ", "พอดี"] },
    ], { duration: 2, size: { w: 1920, h: 1080 } });
    stage.append(layer.el);
    layer.apply(0.5); // a short cue first: the shrink-wrapped box is now narrow
    layer.apply(1.5);
    const broken = [...layer.caption.querySelectorAll("span.tw")].map((s) => [s.textContent, s.classList.contains("tw-break")]);
    expect(broken).toEqual([["กว้างกว่า", true], ["พอดี", false]]);
  } finally {
    Object.defineProperty(proto, "offsetWidth", original);
    document.documentElement.removeAttribute("data-aspect");
    style.remove();
  }
});
