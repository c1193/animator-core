// Classic layouts B (table, columns, stats, timeline, figure) in happy-dom: structure, holds, the geometry the
// layouts compute in code, and determinism. Nothing here measures a laid-out size (no layout engine): wrapping,
// fitting text and the table's font step-down are tested in the browser (layouts-browser.test.ts).
import { test, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { LAYOUTS } from "../../src/deck/runtime/layouts/index.ts";
import { buildSteps } from "../../src/deck/runtime/layouts/shared.ts";
import { timelineTrack } from "../../src/deck/runtime/layouts/timeline.ts";
import { FRAME, GEOMETRY, MOTION } from "../../src/deck/runtime/motion.ts";
import type { ImageRef, SlideCtx, SlideResult } from "../../src/deck/runtime/types.ts";
import { gsap, type Box } from "../../src/kit/util.ts";
import { createCamera } from "../../src/runtime/camera.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import { expectDeterministic, host, PAGE_SVG, textCtx } from "../kit/helpers.ts";

beforeEach(() => { host(); });

const B = ["table", "columns", "stats", "timeline", "figure"] as const;
type Name = (typeof B)[number];

const IMG: ImageRef = { url: "media/0a1b2c3d-board.png", w: 320, h: 180 };

/** Invented content. `derived` = strings a layout makes itself (tick labels, formatted numbers). */
interface Sample { params: Record<string, unknown>; derived?: string[] }
const SAMPLES: Record<Name, Sample> = {
  table: {
    params: {
      columns: ["Today", "With the board", "How we measure it"],
      rows: [
        ["Paper job cards", "One shared board", "Cards lost per month"],
        ["Calls to ask for a status", "", "Calls per week"],
        ["Late visits", "Reminders a week ahead", "Visits on time"],
      ],
      build: "rows",
      emphasis: 1,
    },
  },
  columns: {
    params: {
      items: [
        { heading: "Before", text: "Jobs live on paper", points: ["Lost cards", "Phone chasing"], icon: PAGE_SVG },
        { heading: "Setup", text: "One week with the crews", icon: PAGE_SVG },
        { heading: "After", points: ["One board for everyone"], icon: PAGE_SVG },
      ],
      build: "each",
      arrows: true,
    },
  },
  stats: {
    params: {
      items: [
        { value: 118, label: "Jobs closed", note: "In the first month" },
        { value: "0.91–2.41M", label: "Yearly range", prefix: "~" },
        { value: 2.5, decimals: 2, label: "Hours saved", suffix: "h" },
      ],
      build: "each",
    },
  },
  timeline: {
    params: {
      total: 18,
      unit: "W",
      phases: [{ label: "Plan", from: 0, to: 2, note: "Two weeks" }, { label: "Build", from: 2, to: 12 }, { label: "Roll out", from: 12, to: 18 }],
      milestones: [{ label: "Pilot", at: 8 }, { label: "Go-live", at: 18 }],
      build: "each",
    },
    derived: ["W", "1", "4", "7", "10", "13", "16"],
  },
  figure: {
    params: {
      src: IMG,
      caption: "The job board on a Monday",
      spots: [{ x: 10, y: 10, w: 50, h: 20, label: "Jobs for today" }, { x: 200, y: 100, w: 80, h: 40, label: "Late visits" }],
    },
  },
};

/** Fields that are options or files, not shown text; `unit` is shown on every tick (a derived string). */
const NOT_TEXT = new Set(["build", "src", "icon", "unit"]);
/** Every string the slide's params give the layout to show, in order. */
function given(params: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!NOT_TEXT.has(k)) walk(x);
  };
  walk(params);
  // empty table cells show nothing
  return out.filter((s) => s !== "");
}

const SAFE = SAFE_AREA["16:9"];
const C = FRAME.content;

interface Mounted { root: HTMLElement; tl: gsap.core.Timeline; holds: number[]; calls: string[] }

/** Mounts layout `name` on a fresh root, the way the player would (these layouts keep the page frame). */
function mount(name: Name, o: { params?: Record<string, unknown>; derived?: string[]; content?: Box } = {}): Mounted {
  const s = SAMPLES[name];
  const params = o.params ?? s.params;
  const root = document.createElement("div");
  document.body.append(root);
  const t = textCtx([...given(params), ...(o.derived ?? s.derived ?? [])]);
  const ctx: SlideCtx = {
    size: { w: 1920, h: 1080 }, aspect: "16:9", safe: { ...SAFE },
    content: { ...(o.content ?? C) },
    text: t.text, camera: createCamera(root, { w: 1920, h: 1080 }), gsap,
    params: structuredClone(params), slide: { id: name, title: "A slide title" },
  };
  const out = LAYOUTS[name]!.mount(root, ctx) as SlideResult;
  expect(Array.isArray(out.holds)).toBe(true);
  expect(out.tl.paused()).toBe(true);
  expect(out.holds!.at(-1)).toBeCloseTo(out.tl.duration(), 6);
  return { root, tl: out.tl, holds: out.holds!, calls: t.calls };
}

const shown = (e: Element) => (e as HTMLElement).style.visibility !== "hidden" && (e as HTMLElement).style.opacity === "1";
const all = (m: Mounted, sel: string) => [...m.root.querySelectorAll<HTMLElement>(sel)];
/** The stage box a layout wrote on an element (data-x/y/w/h). */
const boxOf = (e: HTMLElement): Box => ({ x: Number(e.dataset.x), y: Number(e.dataset.y ?? 0), w: Number(e.dataset.w), h: Number(e.dataset.h ?? 0) });
const apart = (a: Box, b: Box) => a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6;
/** A kit drawn path (arrow) is on screen when its group is visible. */
const drawn = (svg: Element) => svg.querySelector(".k-path")!.getAttribute("visibility") === "visible";

/** The number a kit counter shows: each visible digit column decoded from its strip offset, separators as they are. */
function counterText(el: Element): string {
  let out = "";
  for (const c of el.querySelectorAll<HTMLElement>(".k-digit, .k-sep")) {
    // a cell is 1.2 × the size the number is drawn at (stats.ts steps it down to fit the card)
    const cell = parseFloat(c.style.height);
    if (c.style.opacity === "0") continue;
    if (c.classList.contains("k-sep")) {
      out += c.textContent;
      continue;
    }
    const ty = Number(/translateY\((-?[\d.]+)px\)/.exec(c.querySelector<HTMLElement>(".k-strip")!.style.transform)![1]);
    out += String(Math.round(-ty / cell) % 10);
  }
  return out;
}

/** The number the stats roller shows: each visible digit column decoded from its strip offset (a share of its 11
 * cells), the sign, separators and point as they are. */
function rollText(el: Element): string {
  const r = el.matches(".l-roll") ? el : el.querySelector(".l-roll")!;
  let out = "";
  for (const c of r.children as HTMLCollectionOf<HTMLElement>) {
    if (c.style.opacity === "0") continue;
    if (!c.classList.contains("l-roll-digit")) {
      out += c.textContent;
      continue;
    }
    const ty = Number(/translateY\((-?[\d.]+)%\)/.exec(c.querySelector<HTMLElement>(".l-roll-strip")!.style.transform)![1]);
    out += String(Math.round((-ty * 11) / 100) % 10);
  }
  return out;
}

/** Shown share of an element (autoAlpha: hidden = 0). */
const alpha = (e: HTMLElement) => (e.style.visibility === "hidden" ? 0 : Number(e.style.opacity || 1));

test("LAYOUTS has the five layouts of this set", () => {
  for (const name of B) expect(typeof LAYOUTS[name]?.mount).toBe("function");
});

// ---- table -------------------------------------------------------------------------------------------------------

test("table build: rows has one hold per row and rows appear in order", () => {
  const m = mount("table");
  const head = m.root.querySelector<HTMLElement>(".l-thead")!;
  // the sheet arrives with its header: the header has no entrance of its own
  const sheet = m.root.querySelector<HTMLElement>(".l-table")!;
  const rule = m.root.querySelector<HTMLElement>(".l-rule")!;
  const rows = all(m, ".l-tr");
  expect(rows).toHaveLength(3);
  expect(m.holds).toHaveLength(3);
  // cells in yaml order; an empty cell stays an (empty) cell
  const p = SAMPLES.table.params as { columns: string[]; rows: string[][] };
  expect([...head.children].map((c) => c.textContent)).toEqual(p.columns);
  expect(rows.map((r) => [...r.children].map((c) => c.textContent))).toEqual(p.rows);
  m.tl.totalTime(0, true);
  expect([sheet, ...rows].some(shown)).toBe(false);
  expect(rule.style.clipPath).toBe("inset(0 100% 0 0)");
  // hold 0 = header, its rule and row 0; then one more row per hold
  m.holds.forEach((h, k) => {
    m.tl.totalTime(h, true);
    expect({ k, head: shown(sheet), rows: rows.map(shown) }).toEqual({ k, head: true, rows: rows.map((_, i) => i <= k) });
    expect(rule.style.clipPath).toBe("inset(0 0% 0 0)");
  });
  // build: all (or no build) brings the whole table on one press
  const rowsOnly = { columns: p.columns, rows: p.rows };
  for (const params of [{ ...rowsOnly, build: "all" }, rowsOnly]) {
    const a = mount("table", { params });
    expect(a.holds).toHaveLength(1);
    a.tl.totalTime(a.holds[0]!, true);
    expect(all(a, ".l-table, .l-tr").every(shown)).toBe(true);
  }
});

test("table emphasis marks one column", () => {
  const m = mount("table");
  const lines = all(m, ".l-thead, .l-tr");
  expect(lines).toHaveLength(4);
  for (const line of lines) {
    expect([...line.children].map((c) => c.hasAttribute("data-emphasis"))).toEqual([false, true, false]);
  }
  const p = SAMPLES.table.params as { columns: string[]; rows: string[][] };
  expect(mount("table", { params: { columns: p.columns, rows: p.rows } }).root.querySelectorAll("[data-emphasis]")).toHaveLength(0);
});

test("table widths are relative column weights; without them the columns are equal", () => {
  const p = SAMPLES.table.params as { columns: string[]; rows: string[][] };
  const cols = (params: Record<string, unknown>) => mount("table", { params }).root.querySelector<HTMLElement>(".l-table")!.style.getPropertyValue("--l-cols");
  expect(cols({ columns: p.columns, rows: p.rows, widths: [1, 2.5, 1] })).toBe("minmax(0, 1fr) minmax(0, 2.5fr) minmax(0, 1fr)");
  expect(cols({ columns: p.columns, rows: p.rows })).toBe("minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)");
});

// ---- columns -----------------------------------------------------------------------------------------------------

test("columns accepts 2 to 4 items and lays them out without overlap", () => {
  for (const n of [2, 3, 4]) {
    const items = Array.from({ length: n }, (_, i) => ({ heading: `Step ${i + 1}` }));
    const m = mount("columns", { params: { items, arrows: true } });
    const cols = all(m, ".l-col");
    expect(cols).toHaveLength(n);
    const boxes = cols.map(boxOf);
    // the columns are a css grid of n equal tracks, GEOMETRY.columns.gap apart: data-x/data-w say where each lies
    const grid = m.root.querySelector<HTMLElement>(".deck-layout")!;
    expect([grid.style.getPropertyValue("--l-cols"), grid.style.getPropertyValue("--l-gap")]).toEqual([`repeat(${n}, minmax(0, 1fr))`, `${GEOMETRY.columns.gap}px`]);
    const w = (C.w - (n - 1) * GEOMETRY.columns.gap) / n;
    boxes.forEach((b, i) => {
      // equal columns filling ctx.content, the drawn position is the one in data-x/data-w
      expect(b.w).toBeCloseTo(w, 3);
      expect(b.x).toBeCloseTo(C.x + i * (w + GEOMETRY.columns.gap), 3);
      expect(b.x).toBeGreaterThanOrEqual(C.x);
      expect(b.x + b.w).toBeLessThanOrEqual(C.x + C.w + 1e-6);
      for (const c of boxes.slice(i + 1)) expect(apart(b, c)).toBe(true);
    });
    // one arrow in each gap
    const arrows = all(m, ".l-arrow");
    expect(arrows).toHaveLength(n - 1);
    arrows.forEach((a, i) => {
      expect(parseFloat(a.style.left) + C.x).toBeCloseTo(boxes[i]!.x + boxes[i]!.w, 3);
      expect(parseFloat(a.style.width)).toBeCloseTo(GEOMETRY.columns.gap, 3);
    });
    expect(mount("columns", { params: { items } }).root.querySelectorAll(".l-arrow")).toHaveLength(0);
  }
});

test("columns: icons at their size, and with build: each an arrow comes with the later column", () => {
  const m = mount("columns");
  // an icon is a picture in its own colours (a kit sticker), GEOMETRY.columns.icon px tall
  const h = `${GEOMETRY.columns.icon}px`;
  expect(all(m, ".l-col .l-icon").map((s) => [s.className, s.style.height])).toEqual([0, 1, 2].map(() => ["d-pic l-icon d-pic-sticker", h]));
  expect(m.holds).toHaveLength(3);
  const cols = all(m, ".l-col");
  const arrows = all(m, ".l-arrow");
  m.tl.totalTime(0, true);
  expect([...cols.map(shown), ...arrows.map(drawn)]).toEqual([false, false, false, false, false]);
  m.holds.forEach((h, k) => {
    m.tl.totalTime(h, true);
    expect({ k, cols: cols.map(shown), arrows: arrows.map(drawn) })
      .toEqual({ k, cols: cols.map((_, i) => i <= k), arrows: arrows.map((_, i) => i + 1 <= k) });
  });
  // no icon given, no icon drawn
  expect(mount("columns", { params: { items: [{ heading: "One" }, { heading: "Two" }] } }).root.querySelectorAll(".l-icon")).toHaveLength(0);
});

// ---- stats -------------------------------------------------------------------------------------------------------

test("stats rolls a numeric value and shows a string value as is", () => {
  const m = mount("stats", { params: { items: [{ value: 118, label: "Jobs closed" }, { value: "0.91–2.41M", label: "Yearly range" }] } });
  expect(m.holds).toHaveLength(1);
  const [num, str] = all(m, ".l-stat");
  m.tl.totalTime(0, true);
  expect(counterText(num!)).toBe("0");
  m.tl.totalTime(m.holds[0]! / 3, true);
  expect(Number(counterText(num!.querySelector(".k-counter")!))).toBeLessThan(118);
  m.tl.totalTime(m.holds[0]!, true);
  expect(counterText(num!)).toBe("118");
  expect(shown(num!.querySelector(".k-counter-body")!)).toBe(true);
  const text = str!.querySelector<HTMLElement>(".l-stat-text")!;
  expect(text.textContent).toBe("0.91–2.41M");
  expect(shown(text)).toBe(true);
  expect(str!.querySelector(".k-counter")).toBeNull();
  // label under the number
  expect([...num!.children].map((c) => c.className)).toEqual(["l-stat-value", "l-stat-label"]);
});

test("stats: prefix and suffix are static text; decimals are respected; thousands get a separator", () => {
  const items = [
    { value: 1200, label: "Visits", prefix: "~", suffix: "+", note: "Across all sites" },
    { value: 2.5, decimals: 2, label: "Hours saved" },
    { value: 7, decimals: 1, label: "Crews" },
  ];
  const m = mount("stats", { params: { items } });
  const [a, b, c] = all(m, ".l-stat");
  m.tl.totalTime(0, true);
  expect([rollText(b!), rollText(c!)]).toEqual(["0.00", "0.0"]);
  m.tl.totalTime(m.holds[0]!, true);
  expect(counterText(a!)).toBe("1,200");
  expect([...a!.querySelectorAll(".l-stat-affix")].map((e) => e.textContent)).toEqual(["~", "+"]);
  expect([...a!.querySelector(".l-stat-value")!.children].map((e) => e.className)).toEqual(["l-stat-affix", "k-counter", "l-stat-affix"]);
  expect(a!.querySelector(".l-stat-note")!.textContent).toBe("Across all sites");
  // the kit counter rolls whole numbers only: a value with decimals rolls on the deck's roller, as many as asked
  expect([b, c].map((e) => e!.querySelector(".k-counter"))).toEqual([null, null]);
  expect([rollText(b!), rollText(c!)]).toEqual(["2.50", "7.0"]);
  expect(m.root.querySelector(".l-stat-text")).toBeNull();
});

test("stats: a whole number just past a power of ten rests with every digit shown in full", () => {
  // the kit counter leaves the leading digit of 100–108 and 1,000–1,098 faint at rest: those roll on the deck's roller
  const items = [100, 108, 109, 1000, 1098, 1099, 10].map((value) => ({ value, label: `Count ${value}` }));
  const m = mount("stats", { params: { items } });
  m.tl.totalTime(m.holds[0]!, true);
  const cards = all(m, ".l-stat");
  expect(cards.map((c) => (c.querySelector(".k-counter") ? "kit" : "deck"))).toEqual(["deck", "deck", "kit", "deck", "deck", "kit", "kit"]);
  expect(cards.map((c) => (c.querySelector(".k-counter") ? counterText(c) : rollText(c)))).toEqual(["100", "108", "109", "1,000", "1,098", "1,099", "10"]);
  // every column and separator at full opacity
  for (const c of cards) expect([...c.querySelectorAll<HTMLElement>(".k-digit, .k-sep, .l-roll > div")].map((e) => e.style.opacity || "1").every((o) => o === "1")).toBe(true);
});

test("stats rolls decimals and values below 0 from 0, decimals respected", () => {
  const cases: [Record<string, unknown>, string, string][] = [
    [{ value: 2.5, decimals: 1 }, "0.0", "2.5"],
    [{ value: 0.75 }, "0.00", "0.75"],                       // no `decimals`: as many as the yaml number has
    [{ value: 2.567, decimals: 1 }, "0.0", "2.6"],
    [{ value: 1234.5, decimals: 1 }, "0.0", "1,234.5"],
    [{ value: -12 }, "−0", "−12"],
    [{ value: -3.5, decimals: 2 }, "−0.00", "−3.50"],
    // values just past a column's carry: the new leading digit has come in fully
    [{ value: 100.5, decimals: 1 }, "0.0", "100.5"],
    [{ value: 10.2, decimals: 1 }, "0.0", "10.2"],
    [{ value: -100 }, "−0", "−100"],
  ];
  for (const [v, start, end] of cases) {
    const m = mount("stats", { params: { items: [{ ...v, label: "A figure" }] } });
    const r = m.root.querySelector<HTMLElement>(".l-roll")!;
    expect(m.root.querySelector(".k-counter")).toBeNull();
    m.tl.totalTime(0, true);
    expect({ v, text: rollText(r) }).toEqual({ v, text: start });
    // on its way: below the value in size (sign aside)
    m.tl.totalTime(m.holds[0]! / 3, true);
    const mid = Number(rollText(r).replace(/[−,]/g, ""));
    expect(mid).toBeLessThan(Number(end.replace(/[−,]/g, "")));
    m.tl.totalTime(m.holds[0]!, true);
    expect({ v, text: rollText(r) }).toEqual({ v, text: end });
    // at rest every cell of the number is fully shown, none half faded
    expect({ v, faint: [...r.children].map((c) => (c as HTMLElement).style.opacity || "1").filter((o) => o !== "1") }).toEqual({ v, faint: [] });
    // every cell is fixed at 1.2 em, below the display font's glyph box: the digit windows clip their strips, and the
    // sign, separator and point glyphs overhang their cells, all on purpose (the audit's opt-out, as the kit counter's)
    const cells = [...r.children].map((c) => ({ cls: c.className, audit: (c as HTMLElement).dataset.audit }));
    expect({ v, cells }).toEqual({ v, cells: cells.map((c) => ({ ...c, audit: "clip-ok" })) });
  }
});

test("stats: the number rises with the deck entrance, one stagger after its prefix (kit counter and roller)", () => {
  const items = [{ value: 118, prefix: "~", label: "Jobs closed" }, { value: 2.5, decimals: 1, prefix: "~", label: "Hours saved" }];
  const m = mount("stats", { params: { items } });
  for (const item of all(m, ".l-stat")) {
    const prefix = item.querySelector<HTMLElement>(".l-stat-affix")!;
    const num = item.querySelector<HTMLElement>(".k-counter, .l-roll")!;
    // every layer of the number (the kit counter's body inside its box): one entrance, not two stacked
    const layers = [num, ...num.querySelectorAll<HTMLElement>(":scope > .k-counter-body")];
    const read = (els: HTMLElement[]) => ({
      y: els.reduce((s, e) => s + Number(gsap.getProperty(e, "y")), 0),
      a: els.reduce((s, e) => s * alpha(e), 1),
    });
    m.tl.totalTime(0, true);
    expect(read(layers)).toEqual({ y: MOTION.rise, a: 0 });
    for (let t = MOTION.stagger; t <= m.holds[0]!; t += 0.02) {
      m.tl.totalTime(t, true);
      const got = read(layers);
      m.tl.totalTime(t - MOTION.stagger, true);
      const want = read([prefix]);
      expect({ t, y: got.y, a: got.a }).toEqual({ t, y: expect.closeTo(want.y, 3), a: expect.closeTo(want.a, 3) });
    }
  }
});

test("stats build: each brings one item per press, and its number rolls on that press", () => {
  const m = mount("stats");
  expect(m.holds).toHaveLength(3);
  const items = all(m, ".l-stat");
  const label = (i: number) => items[i]!.querySelector(".l-stat-label")!;
  m.tl.totalTime(m.holds[0]!, true);
  expect(counterText(items[0]!)).toBe("118");
  expect(items.map((_, i) => shown(label(i)))).toEqual([true, false, false]);
  m.tl.totalTime(m.holds[1]!, true);
  expect(items.map((_, i) => shown(label(i)))).toEqual([true, true, false]);
  m.tl.totalTime(m.holds[2]!, true);
  expect(items.map((_, i) => shown(label(i)))).toEqual([true, true, true]);
});

// ---- timeline ----------------------------------------------------------------------------------------------------

test("timeline with total places phases proportionally", () => {
  const m = mount("timeline");
  expect(m.root.querySelector(".is-scaled")).not.toBeNull();
  const bars = all(m, ".l-phase-bar");
  const boxes = bars.map(boxOf);
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  // the scale lies on the sheet's track, right of the phase names
  const T = timelineTrack(C);
  const X = C.x + T.x;
  const want = [[0, 2], [2, 12], [12, 18]].map(([f, t]) => ({ x: X + (T.w * f!) / 18, w: (T.w * (t! - f!)) / 18 }));
  boxes.forEach((b, i) => {
    expect({ i, x: near(b.x, want[i]!.x), w: near(b.w, want[i]!.w) }).toEqual({ i, x: true, w: true });
    expect(parseFloat(bars[i]!.style.width)).toBeCloseTo(b.w, 3);
  });
  // milestones are flags at `at` on the same scale: a pill on a pole
  const ms = all(m, ".l-ms");
  expect(ms.map((e) => near(boxOf(e).x, X + (T.w * [8, 18][ms.indexOf(e)]!) / 18))).toEqual([true, true]);
  expect(ms.map((e) => [...e.children].map((c) => c.className))).toEqual([["l-ms-label", "l-ms-mark"], ["l-ms-label", "l-ms-mark"]]);
  // ticks: 1-based unit labels, the smallest step (1, 2, 3, 4, 5, 6, 8 × 10^k) that keeps them to GEOMETRY.timeline.ticks
  const ticks = all(m, ".l-tick");
  expect(ticks.map((t) => t.textContent)).toEqual(["W1", "W4", "W7", "W10", "W13", "W16"]);
  expect(ticks.map((t) => near(boxOf(t).x, X + (T.w * 3 * ticks.indexOf(t)) / 18))).toEqual(ticks.map(() => true));
  // the unit and the number are two strings (a Thai unit cannot be joined to a number unsegmented)
  expect(m.calls.filter((c) => c === "W")).toHaveLength(6);
});

test("timeline without total uses equal blocks", () => {
  const phases = [{ label: "Listen", note: "Two site visits" }, { label: "Shape" }, { label: "Ship" }];
  for (const params of [{ phases }, { phases, total: 12, milestones: [{ label: "Pilot", at: 3 }, { label: "Review", at: 9 }] }]) {
    // the blocks are numbered: the badge numbers are text the layout makes
    const m = mount("timeline", { params, derived: ["1", "2", "3"] });
    expect(m.root.querySelector(".is-blocks")).not.toBeNull();
    expect(all(m, ".l-block .l-step").map((e) => e.textContent)).toEqual(["1", "2", "3"]);
    expect(m.root.querySelectorAll(".l-tick")).toHaveLength(0);
    const boxes = all(m, ".l-phase-bar").map(boxOf);
    const w = (C.w - 2 * GEOMETRY.timeline.gap) / 3;
    boxes.forEach((b, i) => {
      expect(b.w).toBeCloseTo(w, 3);
      expect(b.x).toBeCloseTo(C.x + i * (w + GEOMETRY.timeline.gap), 3);
      for (const c of boxes.slice(i + 1)) expect(apart(b, c)).toBe(true);
    });
    // joined by arrows, one in each gap
    const arrows = all(m, ".l-arrow");
    expect(arrows).toHaveLength(2);
    arrows.forEach((a, i) => expect(parseFloat(a.style.left) + C.x).toBeCloseTo(boxes[i]!.x + boxes[i]!.w, 3));
  }
  // a total without from/to is ignored: milestones are spread evenly by their order
  const m = mount("timeline", { params: { phases, total: 12, milestones: [{ label: "Pilot", at: 3 }, { label: "Review", at: 9 }] }, derived: ["1", "2", "3"] });
  const xs = all(m, ".l-ms").map((e) => boxOf(e).x);
  expect(xs).toHaveLength(2);
  xs.forEach((x, k) => expect(x).toBeCloseTo(C.x + (C.w * (k + 1)) / 3, 2));
});

test("timeline build: each has one hold per phase; bars wipe in and milestones join the phase that contains them", () => {
  const m = mount("timeline");
  expect(m.holds).toHaveLength(3);
  // a phase's row (its name, bar and note) enters as one
  const heads = all(m, ".l-phase");
  const bars = all(m, ".l-phase-bar");
  const ms = all(m, ".l-ms");
  m.tl.totalTime(0, true);
  expect(bars.map((b) => b.style.clipPath)).toEqual(bars.map(() => "inset(0 100% 0 0)"));
  // Pilot (8) is inside Build (2–12), Go-live (18) inside Roll out (12–18)
  const at = (k: number) => {
    m.tl.totalTime(m.holds[k]!, true);
    return { heads: heads.map(shown), bars: bars.map((b) => b.style.clipPath === "inset(0 0% 0 0)"), ms: ms.map(shown) };
  };
  expect(at(0)).toEqual({ heads: [true, false, false], bars: [true, false, false], ms: [false, false] });
  expect(at(1)).toEqual({ heads: [true, true, false], bars: [true, true, false], ms: [true, false] });
  expect(at(2)).toEqual({ heads: [true, true, true], bars: [true, true, true], ms: [true, true] });
  // on a shared boundary the earlier phase wins; outside every phase, the last phase that has started (else the first)
  const gapped = { total: 18, phases: [{ label: "Plan", from: 1, to: 2 }, { label: "Build", from: 2, to: 10 }, { label: "Roll out", from: 12, to: 17 }], build: "each",
    milestones: [{ label: "Kickoff", at: 0 }, { label: "Pilot", at: 2 }, { label: "Freeze", at: 11 }, { label: "Go-live", at: 18 }] };
  const g = mount("timeline", { params: gapped, derived: SAMPLES.timeline.derived!.slice(1) });
  const gms = all(g, ".l-ms");
  const firstShown = gms.map((e) => g.holds.findIndex((h) => (g.tl.totalTime(h, true), shown(e))));
  expect(firstShown).toEqual([0, 0, 1, 2]);
});

test("a stat card's icon is raised clear of the ink of the value lines; where it would leave the card the value lines start lower instead", () => {
  const G = GEOMETRY.stats;
  const stat = GEOMETRY.icon.stat;
  const WIDE: ImageRef = { url: "media/wide.png", w: 400, h: 100 };
  const read = (items: Record<string, unknown>[]) => {
    const m = mount("stats", { params: { items } });
    return { top: parseFloat(all(m, ".layout-stats")[0]!.style.getPropertyValue("--l-stat-top")), icons: all(m, ".l-icon").map((i) => parseFloat(i.style.top)) };
  };
  /** A square sticker paints its outline (3 px) and its shadow's offset (5 % of its height) under its box. */
  const below = 3 + stat * 0.05;
  /** The value line's baseline lies 0.9525 em under its top; a number's ink reaches 0.66 em above the baseline. */
  const ink = (size: number, reach = 0.66) => (0.9525 - reach) * size;
  // no icon: the card's own padding
  expect(read([{ value: 1, label: "A figure" }])).toEqual({ top: G.top, icons: [] });
  // one card, the number at full size: the icon's shadow ends G.iconClear px above the digits' ink
  const one = read([{ value: 1, label: "A figure", icon: PAGE_SVG }]);
  expect(one.top).toBe(G.top);
  expect(one.icons[0]!).toBeCloseTo(G.top + ink(G.size) - G.iconClear - below - stat, 2);
  expect(one.icons[0]!).toBeLessThan(-G.iconUp);
  // four cards of seven digits: the number is smaller, its ink higher on the card, the icon higher with it; it
  // stops with G.iconBite px in the card, and the value lines start lower for the rest (all four icons on one line)
  const size = Math.round((Math.min(G.max, (C.w - 3 * G.gap) / 4) - 2 * G.pad) / (7 * 0.67 + 2 * 0.28));
  expect(size).toBeGreaterThan(G.floor);
  const four = read([0, 1, 2, 3].map((i) => ({ value: 1250000 + i, label: "A figure", icon: PAGE_SVG })));
  expect(four.icons).toEqual([0, 1, 2, 3].map(() => G.iconBite - stat));
  expect(four.top).toBeCloseTo(G.iconBite + G.iconClear + below - ink(size), 2);
  expect(four.top).toBeGreaterThan(G.top);
  // a value with marks above the line (its ink is taken to the top of the glyph box, 1.1 em above the baseline): the
  // icon cannot stand on the card and clear it, so the lines of every card of the slide start lower
  const marks = read([{ value: "ทุก 10 นาที", label: "A figure", icon: PAGE_SVG }, { value: 7, label: "A figure" }]);
  expect(marks.icons).toEqual([G.iconBite - stat]);
  // (two cards as wide as a card may be; the string's 11 characters at 0.6 em each set the size)
  expect(marks.top).toBeCloseTo(G.iconBite + G.iconClear + below - ink(Math.round((G.max - 2 * G.pad) / (11 * 0.6)), 1.1), 2);
  // only a value under an icon counts: the same marks on a card without one move nothing
  expect(read([{ value: "ทุก 10 นาที", label: "A figure" }, { value: 7, label: "A figure", icon: PAGE_SVG }]).top).toBe(G.top);
  // a picture drawn less tall ends higher in its square: it is not raised off the card for room it does not need
  expect(read([{ value: 1, label: "A figure", icon: WIDE }])).toEqual({ top: G.top, icons: [-G.iconUp] });
});

test("a wide icon on a stat card or a timeline block is capped: a square on the card, GEOMETRY.icon.wide times its height on the block, and the room its slot has", () => {
  const WIDE: ImageRef = { url: "media/wide.png", w: 400, h: 100 };
  const { stat, phase, wide } = GEOMETRY.icon;
  const width = (m: Mounted) => all(m, ".l-icon").map((i) => parseFloat(i.style.width));
  const cards = (n: number, content?: Box) => mount("stats", { params: { items: Array.from({ length: n }, (_, i) => ({ value: i + 1, label: "A figure", icon: WIDE })) }, ...(content ? { content } : {}) });
  // four cards across the content box: the square a square icon takes, the picture less tall and centred in it
  // (its margins make up the square's height)
  const four = all(cards(4), ".l-icon");
  expect(four.map((i) => parseFloat(i.style.width))).toEqual([0, 1, 2, 3].map(() => stat));
  for (const i of four) {
    const h = parseFloat(i.style.height);
    expect(h).toBeLessThan(stat / 2);
    expect(parseFloat(i.style.marginTop)).toBeCloseTo((stat - h) / 2, 3);
    expect(parseFloat(i.style.marginBottom)).toBeCloseTo((stat - h) / 2, 3);
  }
  // four cards in a narrow text column: no wider than the card's inner width
  const narrow = { ...C, w: 600 };
  const cardW = (narrow.w - 3 * GEOMETRY.stats.gap) / 4;
  expect(cardW - 2 * GEOMETRY.stats.pad).toBeLessThan(stat);
  for (const w of width(cards(4, narrow))) expect(w).toBeCloseTo(cardW - 2 * GEOMETRY.stats.pad, 3);
  // a square icon is not touched
  expect(all(mount("stats", { params: { items: [{ value: 1, label: "A figure", icon: PAGE_SVG }] } }), ".l-icon").map((i) => [i.style.height, i.style.margin])).toEqual([[`${stat}px`, ""]]);

  const blocks = (n: number) => mount("timeline", { params: { phases: Array.from({ length: n }, (_, i) => ({ label: `Step ${i + 1}`, icon: WIDE })) }, derived: Array.from({ length: n }, (_, i) => String(i + 1)) });
  expect(width(blocks(3))).toEqual([0, 1, 2].map(() => phase * wide));
  // eight blocks: what the block leaves beside its number badge (still wider than a square icon, which is untouched)
  const blockW = (C.w - 7 * GEOMETRY.timeline.gap) / 8;
  const room = blockW - GEOMETRY.timeline.iconClear;
  expect(room).toBeGreaterThanOrEqual(phase);
  expect(room).toBeLessThan(phase * wide);
  for (const w of width(blocks(8))) expect(w).toBeCloseTo(room, 3);
  // rows that make room for their icon (a scaled timeline's names) leave it as wide as it comes
  const scaled = mount("timeline", { params: { total: 4, phases: [{ label: "One", from: 0, to: 2, icon: WIDE }, { label: "Two", from: 2, to: 4, icon: WIDE }] }, derived: ["0", "1", "2", "3", "4"] });
  for (const w of width(scaled)) expect(w).toBeGreaterThan(phase * wide);
});

// ---- figure ------------------------------------------------------------------------------------------------------

test("figure has one hold plus one per spot, and maps spot rectangles to the displayed box", () => {
  // ctx.content chosen so the 320×180 image is fitted at exactly 2× (contain: the height binds, the picture is
  // centred); its paper frame lies GEOMETRY.figure.frame px outside it on every side
  const F = GEOMETRY.figure.frame;
  const content = { x: 96, y: 288, w: 1728, h: 360 + 2 * F + GEOMETRY.figure.caption };
  const m = mount("figure", { content });
  expect(m.holds).toHaveLength(3);
  const frame = m.root.querySelector<HTMLElement>(".l-plate")!;
  const plate = frame.querySelector<HTMLElement>(".l-shot")!;
  const pb = boxOf(plate);
  expect(pb).toEqual({ x: 96 + (1728 - 640) / 2, y: 288 + F, w: 640, h: 360 });
  expect([plate.style.width, plate.style.height]).toEqual(["640px", "360px"]);
  expect([frame.style.width, frame.style.height, frame.style.marginLeft]).toEqual([`${640 + 2 * F}px`, `${360 + 2 * F}px`, `${(1728 - 640) / 2 - F}px`]);
  expect(plate.querySelector("image")!.getAttribute("href")).toBe(IMG.url);
  const layer = plate.querySelector<SVGSVGElement>(".k-spotlight")!;
  const ring = layer.querySelector(".k-spot-ring")!;
  const rect = () => ["x", "y", "width", "height"].map((k) => Number(ring.getAttribute(k)));
  const pad = GEOMETRY.figure.pad;
  const labels = all(m, ".l-spot-label");
  expect(labels.map((l) => l.textContent)).toEqual(["Jobs for today", "Late visits"]);
  const cap = m.root.querySelector<HTMLElement>(".l-figcap")!;
  // hold 0: the whole figure, no spotlight
  m.tl.totalTime(m.holds[0]!, true);
  expect([shown(frame), shown(cap)]).toEqual([true, true]);
  expect(layer.style.opacity).toBe("0");
  expect(labels.map(shown)).toEqual([false, false]);
  // hold 1: spot {10,10,50,20} at 2× → hole at plate + (20, 20), 100 × 40 (the ring is `pad` outside it)
  m.tl.totalTime(m.holds[1]!, true);
  expect(layer.style.opacity).toBe("1");
  expect(rect()).toEqual([20 - pad, 20 - pad, 100 + 2 * pad, 40 + 2 * pad]);
  expect(labels.map(shown)).toEqual([true, false]);
  // hold 2: the next spot; the earlier label has gone
  m.tl.totalTime(m.holds[2]!, true);
  expect(rect()).toEqual([400 - pad, 200 - pad, 160 + 2 * pad, 80 + 2 * pad]);
  expect(labels.map(shown)).toEqual([false, true]);
  // the ring takes the deck accent
  expect((ring as SVGElement).style.stroke).toBe("var(--deck-accent)");
  // a spot label sits next to its spot, outside the hole
  const l0 = labels[0]!;
  expect(parseFloat(l0.style.left) + content.x).toBeGreaterThanOrEqual(pb.x + 20 + 100 + pad);
  // no spots: one hold and no spotlight
  const bare = mount("figure", { params: { src: IMG } });
  expect(bare.holds).toHaveLength(1);
  expect(bare.root.querySelector(".k-spotlight")).toBeNull();
  expect(bare.root.querySelector(".l-figcap")).toBeNull();
});

test("figure sets a spot label right of its spot when it fits, else left of it, else under it; in the lower half it grows upward", () => {
  // fitted to the width (it binds): the picture lies `frame` px inside ctx.content on the left and at the top
  const src = { url: "wide.png", w: 1600, h: 400 };
  const spots = [
    { x: 10, y: 100, w: 100, h: 50, label: "Right of it" },
    { x: 1400, y: 100, w: 100, h: 50, label: "Left of it" },
    { x: 400, y: 100, w: 800, h: 50, label: "Under it" },
    { x: 10, y: 300, w: 100, h: 50, label: "Right of it, low" },
    { x: 400, y: 300, w: 800, h: 50, label: "Above it" },
  ];
  const m = mount("figure", { params: { src, spots } });
  const { pad, gap, label, frame } = GEOMETRY.figure;
  const s = (C.w - 2 * frame) / src.w;
  const ring = (i: number) => {
    const sp = spots[i]!;
    return { left: frame + sp.x * s - pad, right: frame + (sp.x + sp.w) * s + pad, top: frame + sp.y * s - pad, bottom: frame + (sp.y + sp.h) * s + pad };
  };
  const [r, l, u, low, above] = all(m, ".l-spot-label");
  // a spot in the lower half of the picture: the label is set against the spot's bottom, or above the spot, and so
  // grows upward, away from the caption
  expect(low!.style.top).toBe("");
  expect(parseFloat(low!.style.left)).toBeCloseTo(ring(3).right + gap, 3);
  expect(C.h - parseFloat(low!.style.bottom)).toBeCloseTo(ring(3).bottom, 3);
  expect(above!.style.top).toBe("");
  expect(parseFloat(above!.style.left)).toBeCloseTo(ring(4).left, 3);
  expect(C.h - parseFloat(above!.style.bottom)).toBeCloseTo(ring(4).top - gap, 3);
  expect(parseFloat(r!.style.left)).toBeCloseTo(ring(0).right + gap, 3);
  expect(parseFloat(r!.style.top)).toBeCloseTo(ring(0).top, 3);
  // no room on the right: its right edge `gap` before the ring
  expect(l!.style.left).toBe("");
  expect(C.w - parseFloat(l!.style.right)).toBeCloseTo(ring(1).left - gap, 3);
  expect(parseFloat(l!.style.top)).toBeCloseTo(ring(1).top, 3);
  // room on neither side
  expect(parseFloat(u!.style.left)).toBeCloseTo(ring(2).left, 3);
  expect(parseFloat(u!.style.top)).toBeCloseTo(ring(2).bottom + gap, 3);
  for (const e of [r, l, u]) expect(e!.style.maxWidth).toBe(`${label}px`);
});

test("figure fits wide and tall images inside ctx.content", () => {
  for (const src of [{ url: "wide.png", w: 4000, h: 1000 }, { url: "tall.png", w: 600, h: 1800 }]) {
    const m = mount("figure", { params: { src, caption: "A caption" } });
    // the picture, with its paper frame around it, stays inside ctx.content above the caption's room
    const F = GEOMETRY.figure.frame;
    const b = boxOf(m.root.querySelector<HTMLElement>(".l-shot")!);
    expect(b.w / b.h).toBeCloseTo(src.w / src.h, 3);
    expect(b.x - F).toBeGreaterThanOrEqual(C.x - 1e-6);
    expect(b.x + b.w + F).toBeLessThanOrEqual(C.x + C.w + 1e-6);
    expect(b.y - F).toBeCloseTo(C.y, 6);
    expect(b.y + b.h + F).toBeLessThanOrEqual(C.y + C.h - GEOMETRY.figure.caption + 1e-6);
    // one side binds
    expect(Math.abs(b.w + 2 * F - C.w) < 1e-6 || Math.abs(b.h + 2 * F - (C.h - GEOMETRY.figure.caption)) < 1e-6).toBe(true);
  }
});

// ---- all five ----------------------------------------------------------------------------------------------------

test("hold counts: one per press for every build mode", () => {
  const counts = (name: Name, params: Record<string, unknown>) => mount(name, { params }).holds.length;
  const t = SAMPLES.table.params;
  expect([counts("table", { ...t, build: "rows" }), counts("table", { ...t, build: "all" })]).toEqual([3, 1]);
  const c = SAMPLES.columns.params;
  expect([counts("columns", { ...c, build: "each" }), counts("columns", { ...c, build: "all" }), counts("columns", { items: c.items })]).toEqual([3, 1, 1]);
  const s = SAMPLES.stats.params;
  expect([counts("stats", { ...s, build: "each" }), counts("stats", { ...s, build: "all" }), counts("stats", { items: s.items })]).toEqual([3, 1, 1]);
  const l = SAMPLES.timeline.params;
  expect([counts("timeline", { ...l, build: "each" }), counts("timeline", { ...l, build: "all" }), counts("timeline", { phases: l.phases, total: 18 })]).toEqual([3, 1, 1]);
  const f = SAMPLES.figure.params;
  expect([counts("figure", f), counts("figure", { src: IMG, spots: [{ x: 0, y: 0, w: 10, h: 10 }] })]).toEqual([3, 2]);
});

test.each(B)("every string %s shows goes through ctx.text.th", (name) => {
  const m = mount(name);
  for (const s of given(SAMPLES[name].params)) expect({ s, n: m.calls.filter((c) => c === s).length }).toEqual({ s, n: 1 });
  // and nothing else reaches the page (the digit strips of the kit counter and the roller aside); order aside, the
  // same characters
  const copy = m.root.cloneNode(true) as HTMLElement;
  for (const k of copy.querySelectorAll(".k-counter, .l-roll")) k.remove();
  const chars = (s: string) => [...s.replace(/\s/g, "")].sort().join("");
  expect(chars(copy.textContent!)).toBe(chars(m.calls.join("")));
});

test("no text element is a flex or grid container, and none is named caption", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(new URL("../../src/deck/runtime/styles.css", import.meta.url), "utf8");
  document.head.append(style);
  try {
    for (const name of B) {
      const m = mount(name);
      expect(getComputedStyle(m.root.querySelector(".deck-layout")!).position).toBe("absolute");
      const spans = all(m, "span.tw");
      expect(spans.length).toBeGreaterThan(0);
      for (const span of spans) {
        const display = getComputedStyle(span.parentElement!).display;
        expect({ name, text: span.parentElement!.textContent, display }).toEqual({ name, text: span.parentElement!.textContent, display: expect.not.stringMatching(/flex|grid/) });
      }
      // the audit treats .caption as a video caption plate
      expect(m.root.querySelector(".caption")).toBeNull();
    }
    // the table's rows are grids on the shared column template
    expect(getComputedStyle(mount("table").root.querySelector(".l-tr")!).display).toBe("grid");
  } finally {
    style.remove();
  }
});

function deterministic(name: Name, o: { params?: Record<string, unknown>; derived?: string[] } = {}) {
  const probe = mount(name, o);
  const times = [0];
  let prev = 0;
  for (const h of probe.holds) {
    times.push((prev + h) / 2, h);
    prev = h;
  }
  expectDeterministic(() => {
    const m = mount(name, o);
    return { el: m.root, tl: m.tl };
  }, times);
}
test.each(B)("%s is deterministic", (name) => deterministic(name));

// The loader's caps (spec.ts): table 6 columns, columns and stats 4 items, timeline 8 phases. Holds and
// determinism only: whether they fit ctx.content is measured in the browser (layouts-browser.test.ts).
const n8 = Array.from({ length: 8 }, (_, i) => i);
const AT_CAP: [string, Name, Record<string, unknown>, string[], number][] = [
  ["table", "table", {
    columns: ["Area", "Today", "With the board", "Owner", "Measure", "Target"],
    rows: [0, 1, 2, 3].map((r) => ["Area", "Today", "With the board", "Owner", "Measure", "Target"].map((c) => `${c} ${r + 1}`)),
    build: "rows", emphasis: 5, widths: [1, 2, 2, 1, 2, 1],
  }, [], 4],
  ["columns", "columns", {
    items: [0, 1, 2, 3].map((i) => ({ heading: `Step ${i + 1}`, text: `What happens in step ${i + 1}`, points: [`Point ${i + 1}a`, `Point ${i + 1}b`], icon: PAGE_SVG })),
    arrows: true, build: "each",
  }, [], 4],
  ["stats", "stats", {
    items: [{ value: 118, label: "Full" }, { value: 21, label: "Partial", suffix: " items" }, { value: "0.91–2.41M", label: "Range" }, { value: -2.41, decimals: 2, label: "Ratio" }],
    build: "each",
  }, [], 4],
  ["timeline (scaled)", "timeline", {
    total: 24, unit: "M", build: "each",
    phases: n8.map((i) => ({ label: `Phase ${i + 1}`, from: i * 3, to: i * 3 + 4 > 24 ? 24 : i * 3 + 4, note: `Note ${i + 1}` })),
    milestones: [{ label: "Start", at: 0 }, { label: "Middle", at: 12 }, { label: "End", at: 24 }],
  }, ["M", "1", "4", "7", "10", "13", "16", "19", "22"], 8],
  ["timeline (blocks)", "timeline", {
    total: 8, build: "each",
    phases: n8.map((i) => ({ label: `Phase ${i + 1}` })),
    milestones: [{ label: "Start", at: 0 }, { label: "End", at: 8 }],
  }, n8.map((i) => String(i + 1)), 8],
];
test.each(AT_CAP)("%s at the loader's cap keeps one hold per press and is deterministic", (_label, name, params, derived, holds) => {
  const m = mount(name, { params, derived });
  expect(m.holds).toHaveLength(holds);
  m.tl.totalTime(m.tl.duration(), true);
  expect(all(m, ".l-tr, .l-col, .l-stat-label, .l-phase, .l-block, .l-ms").every(shown)).toBe(true);
  deterministic(name, { params, derived });
  // the scaled timeline at its cap is the heaviest mount of the set (8 rows, their bars and notes, the ruler, 3 flags),
  // mounted once per seek order: on a loaded machine it runs past the default 5 s
}, 30_000);

test("buildSteps enter: each calls it at its step's start (after the lead), all when the group's first element rises", () => {
  const div = () => document.body.appendChild(document.createElement("div"));
  const groups = [[div(), div()], [div()], [div(), div(), div()]];
  const lead = (tl: gsap.core.Timeline) => { tl.to({}, { duration: 0.5 }); };
  let marks = groups.map(() => ({ v: 0 }));
  const seen: [number, number][] = [];
  const enter = (tl: gsap.core.Timeline, i: number, at: number) => {
    seen.push([i, at]);
    tl.to(marks[i]!, { v: 1, duration: 0.1 }, at);
  };
  // each: times are in the step's own timeline, so 0 except after the lead in the first step
  const each = buildSteps(groups, "each", lead, enter);
  expect(seen).toEqual([[0, 0.5], [1, 0], [2, 0]]);
  each.holds.forEach((h, k) => {
    each.tl.totalTime(h, true);
    expect({ k, v: marks.map((x) => x.v) }).toEqual({ k, v: marks.map((_, i) => (i <= k ? 1 : 0)) });
  });
  // all: one step; group i starts when its first element rises (elements before it × MOTION.stagger after the lead)
  seen.length = 0;
  marks = groups.map(() => ({ v: 0 }));
  const one = buildSteps(groups, "all", lead, enter);
  expect(seen.map(([i]) => i)).toEqual([0, 1, 2]);
  seen.forEach(([, at], k) => expect(at).toBeCloseTo(0.5 + [0, 2, 3][k]! * MOTION.stagger, 9));
  one.tl.totalTime(0.5, true);
  expect(marks.map((x) => x.v)).toEqual([0, 0, 0]);
  one.tl.totalTime(one.holds[0]!, true);
  expect(marks.map((x) => x.v)).toEqual([1, 1, 1]);
});
