// Classic layouts A (title, statement, bullets, agenda, end) and the shared build helpers, in happy-dom:
// structure, holds and determinism. Nothing here measures a laid-out size (no layout engine): Task 20 does that.
import { test, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { LAYOUTS } from "../../src/deck/runtime/layouts/index.ts";
import { buildSteps, textEl } from "../../src/deck/runtime/layouts/shared.ts";
import { FRAME, LISTS } from "../../src/deck/runtime/motion.ts";
import type { ImageRef, SlideCtx, SlideResult } from "../../src/deck/runtime/types.ts";
import { gsap } from "../../src/kit/util.ts";
import { createCamera } from "../../src/runtime/camera.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import { expectDeterministic, host, textCtx } from "../kit/helpers.ts";

beforeEach(() => { host(); });

const A = ["title", "statement", "bullets", "agenda", "end"] as const;
type Name = (typeof A)[number];

const LOGO: ImageRef = { url: "assets/mark.png", w: 400, h: 100 };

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

test("agenda: LISTS.agendaSplit items or more are set in two columns, the left one filled first", () => {
  const k = LISTS.agendaSplit;
  const short = box(mount("agenda", { sample: agendaSample(k - 1) }));
  expect(short.dataset.n).toBe(String(k - 1));
  expect(short.classList.contains("is-split")).toBe(false);
  expect(short.style.getPropertyValue("--l-rows")).toBe("");
  for (const n of [k, k + 1, 12]) {
    const b = box(mount("agenda", { sample: agendaSample(n) }));
    expect({ n: b.dataset.n, split: b.classList.contains("is-split"), rows: b.style.getPropertyValue("--l-rows") })
      .toEqual({ n: String(n), split: true, rows: String(Math.ceil(n / 2)) });
    // rows stay in reading order in the DOM (the CSS grid flows them by column)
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
