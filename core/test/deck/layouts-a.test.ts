// Classic layouts A (title, statement, bullets, agenda, end) and the shared build helpers, in happy-dom:
// structure, holds and determinism. Nothing here measures a laid-out size (no layout engine): layouts-browser.test.ts
// does that.
import { test, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { LAYOUTS } from "../../src/deck/runtime/layouts/index.ts";
import { ART, artSplit, mountArt, picture } from "../../src/deck/runtime/art.ts";
import { buildSteps, displayEl, markPhrase, restBox, textEl } from "../../src/deck/runtime/layouts/shared.ts";
import { FRAME, GEOMETRY, LISTS, REST } from "../../src/deck/runtime/motion.ts";
import type { ImageRef, SlideCtx, SlideResult } from "../../src/deck/runtime/types.ts";
import { gsap } from "../../src/kit/util.ts";
import { createCamera } from "../../src/runtime/camera.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import { expectDeterministic, host, textCtx } from "../kit/helpers.ts";

beforeEach(() => { host(); });

const A = ["title", "statement", "bullets", "agenda", "end"] as const;
type Name = (typeof A)[number];

const LOGO: ImageRef = { url: "assets/mark.png", w: 400, h: 100 };
/** An icon as the build hands it to a layout: the markup of an .svg file (here one of the gallery's). */
const PAGE_SVG = readFileSync(new URL("../fixtures/deck/gallery/assets/icons/bell.svg", import.meta.url), "utf8");

/** Invented content. `title` is the slide's common title; `derived` = strings a layout makes itself (agenda numbers, minutes). */
interface Sample { title?: string; params: Record<string, unknown>; derived?: string[] }
const SAMPLES: Record<Name, Sample> = {
  title: { title: "A calmer week for the field team", params: { kicker: "Spring planning", subtitle: "Three changes we can make before June" } },
  statement: { params: { text: "Every job has one owner, from the first call to the signed report", sub: "Nobody chases a status by phone any more" } },
  bullets: {
    params: {
      items: ["Fewer handoffs between crews", { text: "One shared job board", sub: ["Searchable by site", "Updated by the owner"] }, "Reminders before a visit is due"],
      build: "each",
    },
  },
  agenda: {
    params: { items: [{ label: "Where we are today", minutes: 5 }, { label: "What changes", tag: "Part two", minutes: 15 }, { label: "Questions" }], current: 2 },
    derived: ["1", "2", "3", "5 min", "15 min"],
  },
  end: { title: "Thank you", params: { lines: ["hello@example.com", "example.com/field"] } },
};

/** `n` bullets (invented), the first `subs` of them with two sub lines each. */
function bulletsSample(n: number, subs = 0, build: "all" | "each" = "all"): Sample {
  const items = Array.from({ length: n }, (_, i) => (i < subs ? { text: `Change ${i + 1} for the crews`, sub: [`Site note ${i + 1}a`, `Site note ${i + 1}b`] } : `Change ${i + 1} for the crews`));
  return { params: { items, build } };
}
/** An agenda of `n` items (invented): a tag on every third, minutes on all; `current` optional. */
function agendaSample(n: number, current?: number): Sample {
  const items = Array.from({ length: n }, (_, i) => ({ label: `Section ${i + 1} of the plan`, ...(i % 3 === 1 ? { tag: `Part ${i + 1}` } : {}), minutes: 5 + (i % 3) * 5 }));
  return {
    params: { items, ...(current === undefined ? {} : { current }) },
    derived: items.flatMap((it, i) => [String(i + 1), `${it.minutes} min`]),
  };
}
/**
 * The loader's caps (spec.ts): bullets 8 items, agenda 12. These samples check holds, determinism and styles, not
 * fit: the bullets one (8 items, 4 sub lines in all) runs past ctx.content in Chrome, and the check does not report
 * that (it flags text past its own box or the stage, not ctx.content).
 */
const AT_CAP: [Name, Sample][] = [["bullets", bulletsSample(8, 2, "each")], ["agenda", agendaSample(12, 9)]];

/** Every string leaf of the sample (what a deck.yaml slide gives the layout), in order. */
function given(s: Sample): string[] {
  const out: string[] = s.title ? [s.title] : [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(s.params);
  // build modes are options, not shown text
  return out.filter((x) => x !== "each" && x !== "all");
}

const SAFE = SAFE_AREA["16:9"];
const SAFE_BOX = { x: SAFE.left, y: SAFE.top, w: 1920 - SAFE.left - SAFE.right, h: 1080 - SAFE.top - SAFE.bottom };

interface Mounted { root: HTMLElement; tl: gsap.core.Timeline; holds: number[]; calls: string[] }

/** Mounts layout `name` on a fresh root, the way the player would (title and end have chrome off). */
function mount(name: Name, o: { params?: Record<string, unknown>; brand?: SlideCtx["brand"]; sample?: Sample } = {}): Mounted {
  const s = o.sample ?? SAMPLES[name];
  const root = document.createElement("div");
  document.body.append(root);
  const t = textCtx([...given(s), ...(s.derived ?? [])]);
  const chrome = name !== "title" && name !== "end";
  const ctx: SlideCtx = {
    size: { w: 1920, h: 1080 }, aspect: "16:9", safe: { ...SAFE },
    content: chrome ? { ...FRAME.content } : { ...SAFE_BOX },
    text: t.text, camera: createCamera(root, { w: 1920, h: 1080 }), gsap,
    params: structuredClone(o.params ?? s.params), slide: { id: name, title: s.title }, brand: o.brand,
  };
  const out = LAYOUTS[name]!.mount(root, ctx) as SlideResult;
  expect(Array.isArray(out.holds)).toBe(true);
  return { root, tl: out.tl, holds: out.holds!, calls: t.calls };
}

const shown = (e: HTMLElement) => e.style.visibility !== "hidden" && e.style.opacity === "1";

test("LAYOUTS has the five layouts of this set", () => {
  for (const name of A) expect(typeof LAYOUTS[name]?.mount).toBe("function");
});

test.each(["title", "statement", "agenda", "end"] as const)("%s has one hold at the end of its timeline", (name) => {
  const m = mount(name);
  expect(m.tl.paused()).toBe(true);
  expect(m.tl.duration()).toBeGreaterThan(0);
  expect(m.holds).toHaveLength(1);
  expect(m.holds[0]).toBeCloseTo(m.tl.duration(), 6);
});

test("bullets build: each has one hold per item, build: all has one", () => {
  const items = SAMPLES.bullets.params.items;
  const each = mount("bullets", { params: { items, build: "each" } });
  expect(each.holds).toHaveLength(3);
  expect(each.holds[0]! < each.holds[1]! && each.holds[1]! < each.holds[2]!).toBe(true);
  expect(each.holds[2]).toBeCloseTo(each.tl.duration(), 6);
  const all = mount("bullets", { params: { items, build: "all" } });
  expect(all.holds).toHaveLength(1);
  expect(all.holds[0]).toBeCloseTo(all.tl.duration(), 6);
  // no build given: the whole list at once
  expect(mount("bullets", { params: { items } }).holds).toHaveLength(1);
});

test("bullets: at hold k exactly k+1 items are visible", () => {
  const m = mount("bullets");
  const items = [...m.root.querySelectorAll<HTMLElement>(".l-item")];
  expect(items).toHaveLength(3);
  m.tl.totalTime(0, true);
  expect(items.filter(shown)).toHaveLength(0);
  m.holds.forEach((h, k) => {
    m.tl.totalTime(h, true);
    expect({ k, visible: items.map(shown) }).toEqual({ k, visible: items.map((_, i) => i <= k) });
  });
  // a bullet's sub lines are inside its item: they appear with it
  expect(items[1]!.querySelectorAll(".l-subline")).toHaveLength(2);
});

// Long lists: the loader accepts up to 8 bullets and 12 agenda items, more than fit ctx.content at full size.
// The layouts mark the count (data-n) and step to a compact list / two columns past LISTS; styles.css sizes them.
const box = (m: Mounted) => m.root.querySelector<HTMLElement>(".deck-layout")!;

test("bullets: more than LISTS.bulletsCompact rows (items + sub lines) take the compact step", () => {
  const k = LISTS.bulletsCompact;
  const at = (s: Sample) => {
    const b = box(mount("bullets", { sample: s }));
    return { n: b.dataset.n, compact: b.classList.contains("is-compact") };
  };
  expect(at(bulletsSample(k))).toEqual({ n: String(k), compact: false });
  expect(at(bulletsSample(k + 1))).toEqual({ n: String(k + 1), compact: true });
  // sub lines count as rows: k - 2 items, one with two sub lines = k rows; k - 1 items with one = k + 1
  expect(at(bulletsSample(k - 2, 1))).toEqual({ n: String(k - 2), compact: false });
  expect(at(bulletsSample(k - 1, 1))).toEqual({ n: String(k - 1), compact: true });
});

test("agenda: LISTS.agendaSplit items or more are set on two sheets, the left one filled first", () => {
  const k = LISTS.agendaSplit;
  const rowsPerSheet = (b: HTMLElement) => [...b.querySelectorAll(".l-sheet")].map((s) => s.querySelectorAll(".l-row").length);
  const short = box(mount("agenda", { sample: agendaSample(k - 1) }));
  expect(short.dataset.n).toBe(String(k - 1));
  expect(short.classList.contains("is-split")).toBe(false);
  expect(rowsPerSheet(short)).toEqual([k - 1]);
  for (const n of [k, k + 1, 12]) {
    const b = box(mount("agenda", { sample: agendaSample(n) }));
    expect({ n: b.dataset.n, split: b.classList.contains("is-split"), sheets: rowsPerSheet(b) })
      .toEqual({ n: String(n), split: true, sheets: [Math.ceil(n / 2), Math.floor(n / 2)] });
    // rows stay in reading order in the DOM
    expect([...b.querySelectorAll(".l-num")].map((e) => e.textContent)).toEqual(Array.from({ length: n }, (_, i) => String(i + 1)));
  }
});

test.each(AT_CAP)("%s at the loader's cap keeps its holds", (name, s) => {
  const m = mount(name, { sample: s });
  expect(m.holds).toHaveLength(name === "bullets" ? 8 : 1);
  expect(m.holds.at(-1)).toBeCloseTo(m.tl.duration(), 6);
});

test.each(A)("every string %s shows goes through ctx.text.th", (name) => {
  const m = mount(name, { brand: { logo: LOGO } });
  for (const s of given(SAMPLES[name])) expect({ s, n: m.calls.filter((c) => c === s).length }).toEqual({ s, n: 1 });
  // and nothing reaches the page around it
  expect(m.root.textContent!.replace(/\s/g, "")).toBe(m.calls.join("").replace(/\s/g, ""));
});

test("no text element is a flex or grid container", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(new URL("../../src/deck/runtime/styles.css", import.meta.url), "utf8");
  document.head.append(style);
  try {
    const cases: [Name, Sample | undefined][] = [...A.map((n): [Name, undefined] => [n, undefined]), ...AT_CAP];
    for (const [name, sample] of cases) {
      const m = mount(name, { sample });
      // the stylesheet applies (else this test would prove nothing)
      expect(getComputedStyle(m.root.querySelector(".deck-layout")!).position).toBe("absolute");
      const spans = [...m.root.querySelectorAll("span.tw")];
      expect(spans.length).toBeGreaterThan(0);
      for (const span of spans) {
        const display = getComputedStyle(span.parentElement!).display;
        expect({ name, text: span.parentElement!.textContent, display }).toEqual({ name, text: span.parentElement!.textContent, display: expect.not.stringMatching(/flex|grid/) });
      }
    }
    // the long-list steps in styles.css answer to the hooks the layouts set
    expect(getComputedStyle(box(mount("agenda", { sample: agendaSample(12) }))).display).toBe("grid");
    expect(getComputedStyle(box(mount("agenda", { sample: agendaSample(LISTS.agendaSplit - 1) }))).display).toBe("flex");
    const pad = (s: Sample) => getComputedStyle(mount("bullets", { sample: s }).root.querySelector(".l-item")!).paddingTop;
    expect(pad(bulletsSample(LISTS.bulletsCompact + 1))).not.toBe(pad(bulletsSample(LISTS.bulletsCompact)));
  } finally {
    style.remove();
  }
});

function deterministic(name: Name, sample?: Sample) {
  const probe = mount(name, { brand: { logo: LOGO }, sample });
  const times = [0];
  let prev = 0;
  for (const h of probe.holds) {
    times.push((prev + h) / 2, h);
    prev = h;
  }
  expectDeterministic(() => {
    const m = mount(name, { brand: { logo: LOGO }, sample });
    return { el: m.root, tl: m.tl };
  }, times);
}
test.each(A)("%s is deterministic at 0, each hold and between", (name) => deterministic(name));
test.each(AT_CAP)("%s at the loader's cap is deterministic at 0, each hold and between", (name, s) => deterministic(name, s));

test("agenda marks the current item", () => {
  const m = mount("agenda");
  const cur = m.root.querySelectorAll('[data-current="true"]');
  expect(cur).toHaveLength(1);
  expect(cur[0]!.textContent).toContain("What changes");
  const items = SAMPLES.agenda.params.items;
  expect(mount("agenda", { params: { items } }).root.querySelectorAll('[data-current="true"]')).toHaveLength(0);
});

test("title uses the brand logo when the deck has one", () => {
  const m = mount("title", { brand: { logo: LOGO } });
  const mark = m.root.querySelector<HTMLElement>(".k-logo")!;
  expect(mark).not.toBeNull();
  expect(mark.querySelector("image")!.getAttribute("href")).toBe(LOGO.url);
  // in the logo slot, never taller or wider than it
  const w = parseFloat(mark.querySelector("svg")!.getAttribute("width")!);
  const h = parseFloat(mark.querySelector("svg")!.getAttribute("height")!);
  expect(h).toBeLessThanOrEqual(FRAME.logo.h);
  expect(w).toBeLessThanOrEqual(FRAME.logo.w);
  expect(w / h).toBeCloseTo(LOGO.w / LOGO.h, 3);
  expect(parseFloat(mark.style.left)).toBe(FRAME.logo.x);
  expect(parseFloat(mark.style.top)).toBe(FRAME.logo.y);
  // it enters with the slide and is there at the hold
  m.tl.totalTime(0, true);
  expect(shown(mark)).toBe(false);
  m.tl.totalTime(m.holds[0]!, true);
  expect(shown(mark)).toBe(true);
  // no brand, no mark
  expect(mount("title").root.querySelector(".k-logo")).toBeNull();
});

test("buildSteps: all is one step (lead, then the groups); each is lead + group 0, then one step per group", () => {
  const div = () => document.body.appendChild(document.createElement("div"));
  const groups = [[div()], [div(), div()], [div()]];
  let leads = 0;
  const lead = (tl: gsap.core.Timeline) => {
    leads++;
    tl.to({}, { duration: 0.5 });
  };
  const all = buildSteps(groups, "all", lead);
  expect(leads).toBe(1);
  expect(all.holds).toEqual([all.tl.duration()]);
  all.tl.totalTime(0.5, true);                       // the lead is over, the groups only start now
  expect(groups.flat().some(shown)).toBe(false);
  all.tl.totalTime(all.holds[0]!, true);
  expect(groups.flat().every(shown)).toBe(true);

  const each = buildSteps(groups, "each", lead);
  expect(leads).toBe(2);
  expect(each.holds).toHaveLength(3);
  each.tl.totalTime(each.holds[0]!, true);
  expect(groups.map((g) => g.every(shown))).toEqual([true, false, false]);
  each.tl.totalTime(each.holds[1]!, true);
  expect(groups.map((g) => g.every(shown))).toEqual([true, true, false]);
  expect(buildSteps(groups, "each").holds).toHaveLength(3);
});

test("textEl is a block of the given tag and class whose text went through th", () => {
  const t = textCtx(["Two words"]);
  const el = textEl({ text: t.text } as SlideCtx, "div", "l-text", "Two words");
  expect(el.tagName).toBe("DIV");
  expect(el.className).toBe("l-text");
  expect(el.textContent).toBe("Two words");
  expect(el.querySelectorAll("span.tw")).toHaveLength(2);
  expect(t.calls).toEqual(["Two words"]);
});

// ---- illustration on classic slides: icons, marks, the art column ---------------------------------------------

test("an item's icon is a picture in its own colours: an svg as a kit sticker, a raster on a paper tile", () => {
  const svg = picture(PAGE_SVG, 56, { cls: "l-icon" });
  expect(svg.className).toBe("d-pic l-icon d-pic-sticker");
  expect(svg.style.height).toBe("56px");
  // the art, its ink outline and its flat shadow; nothing is recoloured (the art's own fills are still there)
  expect([...svg.querySelector("svg")!.children].map((c) => c.getAttribute("class"))).toEqual(["d-pic-shadow", "k-outline", "k-art"]);
  const fills = (PAGE_SVG.match(/fill="#[0-9a-fA-F]{3,8}"/g) ?? []).map((f) => f.slice(6, -1));
  expect(fills.length).toBeGreaterThan(0);
  for (const f of fills) expect(svg.querySelector(".k-art")!.innerHTML).toContain(f);
  // the picture's own pixels are not the slide's text and rules
  expect(svg.dataset.audit).toBe("small-ok");
  const raster = picture({ url: "media/pic.png", w: 320, h: 180 }, 100);
  expect(raster.className).toBe("d-pic d-pic-tile");
  expect(raster.style.height).toBe("100px");
  expect(raster.querySelector("image")!.getAttribute("href")).toBe("media/pic.png");
  // maxW caps the width: the picture then gets less tall, its ratio kept
  const capped = picture({ url: "media/pic.png", w: 320, h: 180 }, 100, { maxW: 100 });
  expect(parseFloat(capped.style.width)).toBeCloseTo(100, 3);
  expect(parseFloat(capped.style.height)).toBeLessThan(100);
});

test("bullets and agenda take an icon per item; once one bullet has one, every bullet keeps the column", () => {
  const b = mount("bullets", { sample: { params: { items: [{ text: "With a picture", icon: PAGE_SVG }, "Without one"] } } });
  expect(box(b).classList.contains("has-icons")).toBe(true);
  const pins = [...b.root.querySelectorAll(".l-item > .l-pin")];
  expect(pins.map((p) => p.firstElementChild!.className)).toEqual(["d-pic l-icon d-pic-sticker", "d-dot"]);
  expect(box(mount("bullets")).classList.contains("has-icons")).toBe(false);
  const a = mount("agenda", { sample: { params: { items: [{ label: "First", icon: PAGE_SVG }, { label: "Second" }] }, derived: ["1", "2"] } });
  const rows = [...a.root.querySelectorAll(".l-row")];
  expect(rows.map((r) => [...r.children].map((c) => c.className))).toEqual([["d-badge l-num", "d-pic l-icon d-pic-sticker", "l-label"], ["d-badge l-num", "l-label"]]);
});

test("a bullet's icon is at most GEOMETRY.icon.wide times as wide as it is tall, and the pin column is as wide as the widest", () => {
  const { bullet, bulletCompact, wide } = GEOMETRY.icon;
  const WIDE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="#3a7bd5"/></svg>';
  const widths = (items: unknown[]) => {
    const m = mount("bullets", { sample: { params: { items } } });
    return { icons: [...m.root.querySelectorAll<HTMLElement>(".l-icon")].map((i) => [parseFloat(i.style.width), parseFloat(i.style.height)]), pin: box(m).style.getPropertyValue("--l-pin") };
  };
  // a 4:1 raster and a 4:1 svg: both as wide as allowed, less tall than a square icon, their shape kept
  const w = widths([{ text: "A wide raster", icon: { url: "media/wide.png", w: 400, h: 100 } }, { text: "A wide drawing", icon: WIDE_SVG }, "No picture"]);
  expect(w.icons.map(([iw]) => iw)).toEqual([bullet * wide, bullet * wide]);
  for (const [iw, ih] of w.icons) {
    expect(ih!).toBeLessThan(bullet);
    expect(iw! / ih!).toBeGreaterThan(wide);
  }
  // the column: the widest icon and 2 px either side (styles.css sets a square icon's 60 px when --l-pin is not given)
  expect(w.pin).toBe(`${bullet * wide + 4}px`);
  // a 16:9 raster is under the cap: drawn at the full height, the column as wide as it is
  const r = widths([{ text: "A screenshot", icon: { url: "media/pic.png", w: 320, h: 180 } }]);
  expect(r.icons[0]![1]).toBe(bullet);
  expect(r.icons[0]![0]!).toBeGreaterThan(60);
  expect(parseFloat(r.pin)).toBeCloseTo(r.icons[0]![0]! + 4, 3);
  // square icons leave the column to styles.css, at both icon sizes
  expect(widths([{ text: "A square icon", icon: PAGE_SVG }]).pin).toBe("");
  const compact = widths([...Array.from({ length: LISTS.bulletsCompact }, (_, i) => `Change ${i + 1} for the crews`), { text: "A wide raster", icon: { url: "media/wide.png", w: 400, h: 100 } }]);
  expect(compact.icons[0]![0]).toBe(bulletCompact * wide);
  expect(compact.pin).toBe(`${bulletCompact * wide + 4}px`);
});

test("a mark wraps the words of its phrase and the highlighter swipes them as the text enters", () => {
  const text = "Every job has one owner, from the first call to the signed report";
  const m = mount("statement", { sample: { params: { text, mark: "one owner" } } });
  const mark = m.root.querySelector<HTMLElement>(".l-statement .d-mark")!;
  // whole words: the comma belongs to the word "owner,"
  expect(mark.textContent).toBe("one owner,");
  expect(m.root.querySelector(".l-statement")!.textContent).toBe(text);
  m.tl.totalTime(0, true);
  expect(mark.style.backgroundSize).toBe("0% 47%");
  m.tl.totalTime(m.holds[0]!, true);
  expect(mark.style.backgroundSize).toBe("100% 47%");
  expect(m.holds).toHaveLength(1);
  // no mark, no span
  expect(mount("statement").root.querySelector(".d-mark")).toBeNull();
  // on a bullet: swiped on the press that brings its item
  const b = mount("bullets", { sample: { params: { items: ["Plain", { text: "Reminders before each deadline", mark: "before each" }], build: "each" } } });
  const bm = b.root.querySelector<HTMLElement>(".l-item .d-mark")!;
  expect(bm.textContent).toBe("before each");
  b.tl.totalTime(b.holds[0]!, true);
  expect(bm.style.backgroundSize).toBe("0% 47%");
  b.tl.totalTime(b.holds[1]!, true);
  expect(bm.style.backgroundSize).toBe("100% 47%");
  // markPhrase: a phrase that is not in the text marks nothing (the loader refuses it before it gets here)
  const t = textCtx(["Two words"]);
  const el = textEl({ text: t.text } as SlideCtx, "div", "l-text", "Two words");
  expect(markPhrase(el, "Two words", "three")).toBeNull();
  expect(markPhrase(el, "Two words", "wo wo")!.textContent).toBe("Two words");
});

test("a display line with no Thai is marked is-latin; one with Thai is not", () => {
  const t = textCtx(["Know before the water stops", "ปั๊มน้ำ"]);
  const ctx = { text: t.text } as SlideCtx;
  expect(displayEl(ctx, "div", "l-headline", "Know before the water stops").className).toBe("l-headline is-latin");
  expect(displayEl(ctx, "div", "l-headline", "ปั๊มน้ำ").className).toBe("l-headline");
  expect(mount("title").root.querySelector(".l-headline")!.classList.contains("is-latin")).toBe(true);
  expect(mount("statement").root.querySelector(".l-statement")!.classList.contains("is-latin")).toBe(true);
});

test("the statement's note is taped to the sheet: one stack, the sheet first", () => {
  const m = mount("statement");
  const stack = m.root.querySelector(".layout-statement > .l-stack")!;
  expect([...stack.children].map((c) => c.className)).toEqual(["d-plate has-bar l-quote", "k-label k-sticky d-label l-note"]);
  expect(mount("statement", { sample: { params: { text: "Every job has one owner, from the first call to the signed report" } } }).root.querySelector(".l-note")).toBeNull();
});

test("artSplit: the art column takes `size` of the content width on its side, ART.gap from the text column", () => {
  const C = FRAME.content;
  const right = artSplit(C, { side: "right", size: 0.36 });
  expect(right.art.w).toBe(Math.round(C.w * 0.36));
  expect(right.text).toEqual({ x: C.x, y: C.y, w: C.w - right.art.w - ART.gap, h: C.h });
  expect(right.art).toEqual({ x: C.x + right.text.w + ART.gap, y: C.y, w: right.art.w, h: C.h });
  const left = artSplit(C, { side: "left", size: 0.25 });
  expect(left.art).toEqual({ x: C.x, y: C.y, w: C.w * 0.25, h: C.h });
  expect(left.text).toEqual({ x: C.x + left.art.w + ART.gap, y: C.y, w: C.w - left.art.w - ART.gap, h: C.h });
});

test("buildSteps: the art column's timeline plays in the first step, which lasts until it has finished", () => {
  const div = () => document.body.appendChild(document.createElement("div"));
  for (const mode of ["all", "each"] as const) {
    const groups = [[div()], [div()], [div()]];
    const state = { v: 0 };
    const art = { tl: gsap.timeline({ paused: true }).to(state, { v: 1, duration: 3, ease: "none" }, 0) };
    const plain = buildSteps(groups, mode);
    const withArt = buildSteps(groups, mode, undefined, undefined, art);
    // the same number of holds; the first one waits for the art, the later steps are as long as they were
    expect(withArt.holds).toHaveLength(plain.holds.length);
    expect(plain.holds[0]!).toBeLessThan(3);
    expect(withArt.holds[0]!).toBeGreaterThanOrEqual(3);
    withArt.tl.totalTime(withArt.holds[0]!, true);
    expect(state.v).toBe(1);
    expect(groups[0]!.every(shown)).toBe(true);
    withArt.tl.totalTime(1.5, true);
    expect(state.v).toBeCloseTo(0.5, 6);
    withArt.tl.totalTime(withArt.tl.duration(), true);
    expect(state.v).toBe(1);
    for (let k = 1; k < plain.holds.length; k++) expect(withArt.holds[k]! - withArt.holds[k - 1]!).toBeCloseTo(plain.holds[k]! - plain.holds[k - 1]!, 6);
  }
});

test("mountArt: a picture is fitted into the art box and rises in; a scene gets the box as its content", () => {
  const world = document.body.appendChild(document.createElement("div"));
  const boxA = { x: 1200, y: 288, w: 624, h: 672 };
  const ctx = { content: boxA, gsap } as unknown as SlideCtx;
  const pic = mountArt(world, { picture: PAGE_SVG, side: "right", size: 0.36 }, boxA, ctx, undefined);
  const root = world.querySelector<HTMLElement>(".deck-art")!;
  expect([root.dataset.x, root.dataset.y, root.dataset.w, root.dataset.h]).toEqual(["1200", "288", "624", "672"]);
  const el = root.querySelector<HTMLElement>(".d-art-pic")!;
  const r = { x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: parseFloat(el.style.width), h: parseFloat(el.style.height) };
  // inside the box, centred in it
  expect(r.x).toBeGreaterThanOrEqual(boxA.x);
  expect(r.x + r.w).toBeLessThanOrEqual(boxA.x + boxA.w);
  expect(r.y).toBeGreaterThanOrEqual(boxA.y);
  expect(r.y + r.h).toBeLessThanOrEqual(boxA.y + boxA.h);
  expect(r.x + r.w / 2).toBeCloseTo(boxA.x + boxA.w / 2, 3);
  expect(r.y + r.h / 2).toBeCloseTo(boxA.y + boxA.h / 2, 3);
  pic.tl.totalTime(0, true);
  expect(shown(el)).toBe(false);
  pic.tl.totalTime(pic.tl.duration(), true);
  expect(shown(el)).toBe(true);

  let got: SlideCtx | undefined;
  let disposed = 0;
  const scene = mountArt(world, { scene: true, side: "right", size: 0.36 }, boxA, ctx, {
    mount(r2, c) {
      got = c;
      r2.append(document.createElement("b"));
      return { tl: gsap.timeline({ paused: true }).to({}, { duration: 2 }), holds: [1, 2], dispose: () => { disposed++; } };
    },
  });
  expect(got!.content).toEqual(boxA);
  expect(scene.tl.duration()).toBe(2);
  expect(world.querySelectorAll(".deck-art")[1]!.querySelector("b")).not.toBeNull();
  scene.dispose!();
  expect(disposed).toBe(1);
  expect(() => mountArt(world, { scene: true, side: "right", size: 0.36 }, boxA, ctx, undefined)).toThrow(/art scene's module is missing/);
});

test("restBox moves a short layout down by REST.share of the free height, its data-y with it; a full one stays", () => {
  /** A layout box `h` px tall whose children end `used` px down (laid-out sizes faked: happy-dom has no layout). */
  const make = (h: number, used: number) => {
    const box = document.body.appendChild(document.createElement("div"));
    box.style.top = "288px";
    const child = box.appendChild(document.createElement("div"));
    child.dataset.y = "303";
    Object.defineProperty(box, "clientHeight", { value: h });
    Object.defineProperty(child, "offsetTop", { value: 0 });
    Object.defineProperty(child, "offsetHeight", { value: used });
    return { box, child };
  };
  const short = make(672, 372);
  expect(restBox(short.box)).toBe(Math.round(300 * REST.share));
  expect(short.box.style.top).toBe(`${288 + 300 * REST.share}px`);
  expect(short.child.dataset.y).toBe(String(303 + 300 * REST.share));
  for (const used of [672, 700]) {
    const full = make(672, used);
    expect(restBox(full.box)).toBe(0);
    expect([full.box.style.top, full.child.dataset.y]).toEqual(["288px", "303"]);
  }
  // nothing laid out (the probe mount): left alone
  const bare = box(mount("bullets"));
  const top = bare.style.top;
  expect(restBox(bare)).toBe(0);
  expect(bare.style.top).toBe(top);
});
