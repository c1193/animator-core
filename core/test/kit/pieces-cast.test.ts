// The cast pieces under happy-dom. The figure markup is checked byte for byte against the sha256 of what the Iconify
// API served for each icon, and its colours against the parts figures.ts names; suit() is read as a plain map; the
// lightness of the three sides is worked out from the hex values of core/tokens/tokens.css; a person is read back from
// the attributes character(), hiddenUntil() and its hop group write, by seeking its timeline either side of each pop
// and through hops placed anywhere; pictures and busts from the size and view box of their <svg>.
import { test, expect, beforeEach } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cast, character, colorsOf, lineBox, paper, preroll, schedule, svgLayer, type Box } from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { FIGURES, FIGURE_ART, FIGURE_COLORS, FIGURE_ICONS } from "../../src/kit/pieces/figures.ts";
import { expectDeterministic, host, PAGE_SVG, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });

const FIGS = Object.keys(FIGURES) as cast.Figure[];
const HAIRS = Object.keys(cast.HAIR) as cast.Hair[];
const SIDES = Object.entries(cast.SIDE);
const PARTS = Object.keys(FIGURE_COLORS) as (keyof typeof FIGURE_COLORS)[];
/** Status colours: never what a person is dressed in. */
const STATUS = /--(?:ok|warn|bad)\b/;

/** The colours of `markup` that `map` has no key for. */
const unmapped = (markup: string, map: Record<string, string>) => colorsOf(markup).filter((c) => !Object.hasOwn(map, c));

test("the kit and the deck entry carry one cast namespace", () => {
  expect(deck.cast).toBe(cast);
  expect(Object.keys(cast).sort()).toEqual(["HAIR", "SIDE", "bust", "figure", "person", "picture", "suit"]);
});

test("the figures are the markup the Iconify API served for their icons, byte for byte", () => {
  expect(FIGURE_ICONS).toEqual({ person: "office-worker-medium", woman: "woman-office-worker-medium", man: "man-office-worker-medium" });
  // https://api.iconify.design/fluent-emoji-flat/<icon>.svg on 2026-11-26: these bytes and nothing else, so an edit to
  // a string (a space, a colour, a trailing newline) fails here
  const sha = (s: string) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");
  const pinned = Object.fromEntries(FIGS.map((f) => [f, [Buffer.byteLength(FIGURES[f], "utf8"), sha(FIGURES[f])]]));
  expect(pinned).toEqual({
    person: [3276, "25b08c7306e54af07f17747f08cb3101e5e8e6b390185309be58e7128f8bd2d7"],
    woman: [3510, "63065c75ed487c1d8fdf6fc025fd76820862a7d28420fe8275fa6a27792480ef"],
    man: [3230, "3ba34ab80bd16f0ddb7b48669c9a997ae116fa3f02c3637f76840b26ccf64605"],
  });
  for (const f of FIGS) {
    // the view box the cast's sizes and the bust's window are worked out in
    expect(FIGURES[f].startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 32 32">')).toBe(true);
    expect(FIGURES[f].endsWith("</svg>")).toBe(true);
  }
  // the measured painted part lies inside that view box
  expect(FIGURE_ART).toEqual({ x: 5, y: 2, w: 22, h: 28 });
});

test("every colour a figure is painted with has a part name, and every part is painted", () => {
  const named = Object.values(FIGURE_COLORS).map((c) => c.toLowerCase());
  expect(new Set(named).size).toBe(named.length);
  for (const f of FIGS) {
    // each colour comes as a fill attribute holding a hex: nothing colorsOf() could miss (a style, a stroke, a gradient)
    expect({ f, fills: [...new Set([...FIGURES[f].matchAll(/fill="([^"]*)"/g)].map((m) => /^#[0-9a-f]{3,8}$/i.test(m[1]!) ? "hex" : m[1]))].sort() })
      .toEqual({ f, fills: ["hex", "none"] });
    expect({ f, other: FIGURES[f].match(/style=|stroke|stop-color|url\(|rgb|hsl/g) }).toEqual({ f, other: null });
    expect({ f, colors: colorsOf(FIGURES[f]).sort() }).toEqual({ f, colors: [...named].sort() });
  }
});

test("suit() has a colour for every colour of every figure, on every side and with every hair", () => {
  for (const [name, side] of SIDES) {
    for (const hair of HAIRS) {
      const map = cast.suit(side, hair);
      for (const f of FIGS) expect({ name, hair, f, missing: unmapped(FIGURES[f], map) }).toEqual({ name, hair, f, missing: [] });
      expect(Object.keys(map).sort()).toEqual(Object.values(FIGURE_COLORS).sort());
    }
  }
  // the check finds a colour upstream might add: a new path in a colour figures.ts does not name
  const more = FIGURES.person.replace("</g>", '<path fill="#123456" d="M1 1h2v2H1z"/></g>');
  expect(unmapped(more, cast.suit(cast.SIDE.ours))).toEqual(["#123456"]);
});

test("the clothes take the side, the tie is ink and the mouth dark ink on every side; skin, ears, neck, nose and eyes stay as drawn", () => {
  const plain = new Set(["skin", "ear", "neck", "nose", "eyeLight", "iris", "eyeDark"]);
  // a side in the status red is still dressed by the same rule: the tie stays ink
  const red: cast.Side = { key: "--bad", ink: "--paper", soft: "--paper-deep" };
  for (const [name, side] of [...SIDES, ["red", red] as const]) {
    const map = cast.suit(side);
    const of = (p: keyof typeof FIGURE_COLORS) => map[FIGURE_COLORS[p]];
    expect({ name, jacket: of("jacket"), lapel: of("lapel"), shirt: of("shirt"), collar: of("collar"), tie: of("tie"), mouth: of("mouth") })
      .toEqual({ name, jacket: side.key, lapel: side.soft, shirt: "--paper-shade", collar: "--paper", tie: "--ink", mouth: "color-mix(in oklab, var(--ink), var(--ink-soft) 50%)" });
    for (const p of PARTS.filter((p) => plain.has(p))) expect({ name, p, to: of(p) }).toEqual({ name, p, to: FIGURE_COLORS[p] });
  }
  // the three sides and every hair: no status colour anywhere in the map
  for (const [name, side] of SIDES) {
    for (const hair of HAIRS) expect({ name, hair, status: Object.values(cast.suit(side, hair)).filter((v) => STATUS.test(v)) }).toEqual({ name, hair, status: [] });
  }
});

test("no colour of a dressed figure on the stage, in a picture or in a bust is the status red", () => {
  const layer = svgLayer(root, { w: 1920, h: 1080 });
  for (const [name, side] of SIDES) {
    for (const fig of FIGS) {
      const drawn = [
        cast.person({ x: 0, y: 0, size: 70, side, fig, hair: "black", mate: { fig: "woman", hair: "grey" }, at: 0 }).el,
        cast.picture(cast.figure(side, fig), 42),
        cast.bust(side, fig, "brown", 42),
      ];
      layer.append(...drawn);
      const fills = drawn.flatMap((d) => [...d.querySelectorAll(".k-art *")].map((e) => (e as SVGElement).style.fill || e.getAttribute("fill")));
      expect({ name, fig, red: fills.filter((f) => f && (/--bad\b/.test(f) || f.toLowerCase() === FIGURE_COLORS.mouth)) }).toEqual({ name, fig, red: [] });
    }
  }
});

/** Hex values of the core tokens, from core/tokens/tokens.css. */
const TOKENS = Object.fromEntries([...readFileSync(new URL("../../tokens/tokens.css", import.meta.url), "utf8")
  .matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1]!, m[2]!]));
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgbOf = (hex: string) => [1, 3, 5].map((i) => lin(Number.parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
/** Linear sRGB to OKLab and back (Björn Ottosson's matrices, as CSS color-mix in oklab uses). */
const toLab = ([r, g, b]: number[]) => {
  const [l, m, s] = [0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!, 0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!,
    0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!].map(Math.cbrt) as [number, number, number];
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromLab = ([L, a, b]: number[]) => {
  const [l, m, s] = [L! + 0.3963377774 * a! + 0.2158037573 * b!, L! - 0.1055613458 * a! - 0.0638541728 * b!, L! - 0.0894841775 * a! - 1.291485548 * b!].map((v) => v ** 3) as [number, number, number];
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.min(1, Math.max(0, v)));
};
/** Relative luminance (WCAG) of a token name or a `color-mix(in oklab, var(--a), var(--b) p%)` of two. */
const luminance = (c: string): number => {
  const mix = /^color-mix\(in oklab, var\((--[\w-]+)\), var\((--[\w-]+)\) ([\d.]+)%\)$/.exec(c);
  const rgb = mix
    ? fromLab(toLab(rgbOf(TOKENS[mix[1]!]!)).map((v, i) => v + (toLab(rgbOf(TOKENS[mix[2]!]!))[i]! - v) * Number(mix[3]) / 100))
    : rgbOf(TOKENS[c]!);
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
};
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

test("the three jackets are ordered by lightness, dark, middle, light, and stay apart in greyscale", () => {
  expect(Object.keys(cast.SIDE)).toEqual(["ours", "theirs", "neutral"]);
  expect(Object.entries(cast.SIDE).map(([n, s]) => [n, s.key, s.ink, s.soft])).toEqual([
    ["ours", "--system", "--paper", "color-mix(in oklab, var(--system), var(--paper) 32%)"],
    ["theirs", "--auto", "--ink", "color-mix(in oklab, var(--auto), var(--paper) 50%)"],
    ["neutral", "color-mix(in oklab, var(--ink-soft), var(--paper) 28%)", "--ink", "color-mix(in oklab, var(--ink-soft), var(--paper) 60%)"],
  ]);
  for (const t of ["--system", "--auto", "--ink-soft", "--paper", "--ink"]) expect(TOKENS[t]).toMatch(/^#[0-9a-f]{6}$/i);
  const L = { ours: luminance(cast.SIDE.ours.key), neutral: luminance(cast.SIDE.neutral.key), theirs: luminance(cast.SIDE.theirs.key) };
  // the reference values: system 0.148, auto 0.449; neutral near the middle of the two by contrast
  expect(L.ours).toBeCloseTo(0.148, 3);
  expect(L.theirs).toBeCloseTo(0.449, 3);
  expect(L.ours).toBeLessThan(L.neutral);
  expect(L.neutral).toBeLessThan(L.theirs);
  // each neighbour apart by a contrast of at least 1.5, the two steps within 5 % of each other
  const [low, high] = [contrast(L.ours, L.neutral), contrast(L.neutral, L.theirs)];
  expect(Math.min(low, high)).toBeGreaterThan(1.5);
  expect(Math.abs(low / high - 1)).toBeLessThan(0.05);
  // the soft ink alone, the old neutral, was as dark as ours: the test must tell them apart
  expect(contrast(luminance("--ink-soft"), L.ours)).toBeLessThan(1.15);
  // text on each side's colour is whichever of ink and paper reads better on it
  const best = (bg: number) => (contrast(bg, luminance("--ink")) > contrast(bg, luminance("--paper")) ? "--ink" : "--paper");
  expect(Object.entries(cast.SIDE).map(([n, s]) => [n, best(luminance(s.key))])).toEqual(Object.entries(cast.SIDE).map(([n, s]) => [n, s.ink]));
  // each lapel is paler than its jacket
  for (const [n, s] of Object.entries(cast.SIDE)) expect({ n, paler: luminance(s.soft) > luminance(s.key) }).toEqual({ n, paler: true });
});

test("hair: brown as drawn, black in ink, grey; an unknown hair, figure or propSide throws", () => {
  const hairOf = (h: cast.Hair) => cast.suit(cast.SIDE.ours, h)[FIGURE_COLORS.hair];
  expect(hairOf("brown")).toBe(FIGURE_COLORS.hair);
  expect(cast.suit(cast.SIDE.ours)[FIGURE_COLORS.hair]).toBe(FIGURE_COLORS.hair);
  expect(hairOf("black")).toBe("--ink");
  expect(hairOf("grey")).toBe(cast.HAIR.grey);
  expect(() => cast.suit(cast.SIDE.ours, "blond" as cast.Hair)).toThrow('cast: unknown hair "blond"');
  expect(() => cast.person({ x: 0, y: 0, size: 70, side: cast.SIDE.ours, fig: "boss" as cast.Figure, at: 0 })).toThrow('cast: unknown figure "boss"');
  expect(() => cast.person({ x: 0, y: 0, size: 70, side: cast.SIDE.ours, fig: "man", mate: { fig: "crowd" as cast.Figure }, at: 0 })).toThrow("unknown figure");
  expect(() => cast.person({ x: 0, y: 0, size: 0, side: cast.SIDE.ours, fig: "man", at: 0 })).toThrow("size above 0");
  for (const bad of [0, 2, -2, "left"]) {
    expect(() => cast.person({ x: 0, y: 0, size: 70, side: cast.SIDE.ours, fig: "man", propSide: bad as 1, at: 0 })).toThrow("cast: propSide is 1 or -1");
  }
  expect(() => cast.figure(cast.SIDE.ours, "boss" as cast.Figure)).toThrow('cast: unknown figure "boss"');
});

test("figure(): a figure dressed for a side, as an Emoji for picture()", () => {
  expect(cast.figure(cast.SIDE.theirs, "woman", "grey")).toEqual({ svg: FIGURES.woman, colors: cast.suit(cast.SIDE.theirs, "grey") });
  expect(cast.figure(cast.SIDE.ours, "man")).toEqual({ svg: FIGURES.man, colors: cast.suit(cast.SIDE.ours, "brown") });
  const pic = cast.picture(cast.figure(cast.SIDE.theirs, "person"), 42);
  const jacket = [...pic.querySelectorAll(".k-art path")].filter((p) => p.getAttribute("fill") === FIGURE_COLORS.jacket);
  expect(jacket.map((p) => (p as SVGElement).style.fill)).toEqual(["var(--auto)"]);
});

const PROP = { svg: PAGE_SVG, colors: { "#f3eef8": "--paper" } };
type Opts = Parameters<typeof cast.person>[0];
const make = (o: Partial<Opts> = {}) => {
  const layer = svgLayer(root, { w: 1920, h: 1080 });
  const p = cast.person({ x: 500, y: 600, size: 100, side: cast.SIDE.ours, fig: "woman", at: 0.5, ...o });
  layer.append(p.el);
  return p;
};
const part = (p: { el: Element }, cls: string) => p.el.querySelector(`.${cls}`)!;
/** A part's visibility attribute and its body's transform at time t of the person's timeline. */
const stateAt = (p: ReturnType<typeof make>, cls: string, t: number) => {
  p.tl.totalTime(t, true);
  const el = part(p, cls);
  return { vis: el.getAttribute("visibility"), body: el.querySelector(".k-body")!.getAttribute("transform") };
};
const hopOf = (p: { el: Element }) => part(p, "kp-hop").getAttribute("transform");
const shadowOf = (p: { el: Element }) => part(p, "kp-contact").querySelector("ellipse")!.getAttribute("transform");

test("the figure's pop starts at `at` and the prop's 0.22 s after it; each is visibility-hidden before its own", () => {
  const p = make({ prop: PROP });
  expect([...p.el.children].map((c) => c.getAttribute("class"))).toEqual(["kp-contact", "kp-hop"]);
  expect([...part(p, "kp-hop").children].map((c) => c.getAttribute("class"))).toEqual(["k-char kp-figure", "k-char kp-prop"]);
  // hidden up to and at the pop, at scale 0; drawn once it has begun
  expect(stateAt(p, "kp-figure", 0.49)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  expect(stateAt(p, "kp-figure", 0.5)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  expect(stateAt(p, "kp-figure", 0.53).vis).toBe("inherit");
  expect(stateAt(p, "kp-prop", 0.71)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  expect(stateAt(p, "kp-prop", 0.72)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  const prop = stateAt(p, "kp-prop", 0.75);
  expect(prop.vis).toBe("inherit");
  expect(prop.body).not.toBe("scale(0 0)");
  // the contact shadow: hidden and at no size until the pop, spread out by the time the figure has landed
  p.tl.totalTime(0.5, true);
  expect([part(p, "kp-contact").getAttribute("visibility"), shadowOf(p)]).toEqual(["hidden", "scale(0 0)"]);
  p.tl.totalTime(0.9, true);
  expect([part(p, "kp-contact").getAttribute("visibility"), shadowOf(p)]).toEqual(["inherit", "scale(1 1)"]);
  // settled: the prop's pop (0.56 s) is the last thing, and then every part is at rest
  expect(p.tl.duration()).toBeCloseTo(0.5 + 0.22 + 0.56, 6);
  expect(stateAt(p, "kp-figure", p.tl.duration())).toEqual({ vis: "inherit", body: null });
  expect(stateAt(p, "kp-prop", p.tl.duration())).toEqual({ vis: "inherit", body: null });
  expect(hopOf(p)).toBeNull();
});

test("with a mate, the figure's pop still starts at `at` and the prop's 0.22 s after it; the mate's starts a stagger after the figure's", () => {
  const p = make({ prop: PROP, mate: { fig: "man", hair: "grey" } });
  expect([...p.el.children].map((c) => c.getAttribute("class"))).toEqual(["k-char kp-mate", "kp-contact", "kp-hop"]);
  const starts = (cls: string) => {
    // the first sampled time at which the part is drawn
    for (let t = 0; t <= 2; t = Math.round((t + 0.01) * 100) / 100) if (stateAt(p, cls, t).vis === "inherit") return t;
    return NaN;
  };
  expect(starts("kp-figure")).toBeCloseTo(0.51, 6);
  expect(starts("kp-mate")).toBeCloseTo(0.59, 6);
  expect(starts("kp-prop")).toBeCloseTo(0.73, 6);
  expect(p.tl.duration()).toBeCloseTo(0.5 + 0.22 + 0.56, 6);
});

test("before its pop nothing of a person is drawn: no part under a hidden one turns itself visible", () => {
  const p = make({ prop: PROP, mate: { fig: "person" } });
  p.tl.totalTime(0, true);
  const hidden = [part(p, "kp-mate"), part(p, "kp-contact"), part(p, "kp-figure"), part(p, "kp-prop")];
  expect(hidden.map((r) => r.getAttribute("visibility"))).toEqual(["hidden", "hidden", "hidden", "hidden"]);
  // the visibility attributes are these four's and nobody else's: a descendant writing "visible" would be drawn
  expect([...p.el.querySelectorAll("[visibility]")]).toEqual(hidden);
  expect([...p.el.querySelectorAll("*")].filter((e) => (e as SVGElement).style?.visibility)).toEqual([]);
  // the hop group holds nothing but the two hidden parts
  expect([...part(p, "kp-hop").children]).toEqual([part(p, "kp-figure"), part(p, "kp-prop")]);
});

test("the mate stands half behind on the side away from the prop, the prop by the hip, mirrored by propSide", () => {
  const at = (p: { el: Element }, cls: string) => part(p, cls).getAttribute("transform");
  const right = make({ prop: PROP, mate: { fig: "man" } });
  expect([at(right, "kp-figure"), at(right, "kp-mate"), at(right, "kp-prop"), at(right, "kp-contact")])
    .toEqual(["translate(500 600)", "translate(450 590)", "translate(540 604)", "translate(500 600)"]);
  const left = make({ prop: PROP, mate: { fig: "man" }, propSide: -1 });
  expect([at(left, "kp-figure"), at(left, "kp-mate"), at(left, "kp-prop")]).toEqual(["translate(500 600)", "translate(550 590)", "translate(460 604)"]);
  // the mate is a little smaller, so farther back; the prop about half the figure's height
  const size = (p: { el: Element }, cls: string) => Number(/scale\(([\d.]+)\)/.exec(part(p, cls).querySelector(".k-art")!.getAttribute("transform")!)![1]) * 32;
  expect([size(right, "kp-figure"), size(right, "kp-mate"), size(right, "kp-prop")].map((v) => Math.round(v * 1000) / 1000)).toEqual([100, 94, 54]);
});

const closeBox = (a: Box, b: Box) => expect([a.x, a.y, a.w, a.h].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([b.x, b.y, b.w, b.h]);

test("a person's box is the painted figure, mate and prop with their outlines, the contact shadows left out", () => {
  // the figure alone: 100 px of view box, of which it paints units 5 to 27 across and 2 to 30 down (3.125 px a unit),
  // grown by the 3 px outline. So its foot is 100 / 16 = 6.25 px above the foot point, and centred on it.
  const alone = make().box;
  closeBox(alone, { x: 462.625, y: 503.25, w: 74.75, h: 93.5 });
  expect(alone.x + alone.w / 2).toBeCloseTo(500, 9);
  expect(alone.y + alone.h - 3).toBeCloseTo(600 - 100 / 16, 9);
  // the mate (94 px at 450, 590) by the same rule, the prop (54 px at 540, 604) by its view box, each grown by 3
  closeBox(make({ prop: PROP, mate: { fig: "man" } }).box, { x: 414.6875, y: 498.875, w: 155.3125, h: 108.125 });
  closeBox(make({ prop: PROP, propSide: -1 }).box, { x: 430, y: 503.25, w: 107.375, h: 103.75 });
});

test("figures, props and pictures carry the paper's 3 px ink outline", () => {
  /** The outline's width in px: the silhouette's stroke (two outlines wide, in art units) times the art's scale. */
  const outlinePx = (char: Element) => {
    const scale = Number(/scale\(([\d.]+)\)/.exec(char.querySelector(".k-outline")!.getAttribute("transform")!)![1]);
    const shape = char.querySelector(".k-outline path") as SVGElement;
    expect(shape.style.stroke).toBe("var(--ink)");
    return Math.round((Number.parseFloat(shape.style.strokeWidth) * scale) / 2 * 1000) / 1000;
  };
  const p = make({ prop: PROP, mate: { fig: "man" }, size: 70 });
  expect([...p.el.querySelectorAll(".k-char")].map(outlinePx)).toEqual([3, 3, 3]);
  expect(outlinePx(cast.picture(PROP, 42).firstElementChild!)).toBe(3);
  expect(outlinePx(cast.bust(cast.SIDE.ours, "man", "brown", 42).firstElementChild!)).toBe(3);
});

test("the figure is dressed by suit(): its jacket path is filled with the side's colour", () => {
  const jacket = (side: cast.Side) => {
    const p = make({ side });
    return [...p.el.querySelectorAll(".kp-figure .k-art path")].filter((e) => e.getAttribute("fill") === FIGURE_COLORS.jacket)
      .map((e) => (e as SVGElement).style.fill);
  };
  expect(jacket(cast.SIDE.ours)).toEqual(["var(--system)"]);
  expect(jacket(cast.SIDE.theirs)).toEqual(["var(--auto)"]);
  expect(jacket(cast.SIDE.neutral)).toHaveLength(1);
  expect(jacket(cast.SIDE.neutral)[0]!.replace(/\s+/g, " ")).toContain("var(--ink-soft)");
});

test("hop() lifts the figure and its prop on their own group, shrinks the shadow, and leaves the mate and the pop alone", () => {
  const p = make({ prop: PROP, mate: { fig: "man" } });
  const at = p.tl.duration();
  p.hop(p.tl, at);
  preroll(p.tl);
  expect(p.tl.duration()).toBeCloseTo(at + 0.61, 6);
  // at the top of the hop: 16 % of its height up, stretched about the foot point; the bodies keep no transform
  p.tl.totalTime(at + 0.17, true);
  expect(hopOf(p)).toBe("translate(500 584) scale(0.94 1.08) translate(-500 -600)");
  expect(shadowOf(p)).toBe("scale(0.88 0.88)");
  for (const cls of ["kp-figure", "kp-mate", "kp-prop"]) expect({ cls, body: stateAt(p, cls, at + 0.17).body }).toEqual({ cls, body: null });
  expect(part(p, "kp-hop").contains(part(p, "kp-mate"))).toBe(false);
  // landed: squashed, then at rest again with nothing left on the group
  p.tl.totalTime(at + 0.39, true);
  expect(hopOf(p)).toBe("translate(500 600) scale(1.1 0.9) translate(-500 -600)");
  p.tl.totalTime(at + 0.61, true);
  expect([hopOf(p), shadowOf(p)]).toEqual([null, "scale(1 1)"]);
});

test("a hop during or before the pop leaves the pop as it is: the body moves exactly as without the hop", () => {
  const plain = make();
  for (const hopAt of [0.2, 0.5, 0.7]) {
    const hopped = make();
    hopped.hop(hopped.tl, hopAt);
    preroll(hopped.tl);
    for (const t of [0.5, 0.55, 0.62, 0.7, 0.8, 0.95, 1.06]) {
      expect({ hopAt, t, body: stateAt(hopped, "kp-figure", t).body }).toEqual({ hopAt, t, body: stateAt(plain, "kp-figure", t).body });
    }
  }
  // and the hop itself is there in the middle of the pop
  const mid = make();
  mid.hop(mid.tl, 0.7);
  preroll(mid.tl);
  mid.tl.totalTime(0.87, true);
  expect(hopOf(mid)).toBe("translate(500 584) scale(0.94 1.08) translate(-500 -600)");
});

/** A hop group's transform read back as its lift (px) and its two scales; no transform is the rest state. */
const hopState = (p: { el: Element }) => {
  const t = hopOf(p);
  if (t === null) return { y: 0, sx: 1, sy: 1 };
  const m = /^translate\(500 ([-\d.]+)\) scale\(([-\d.]+) ([-\d.]+)\) translate\(-500 -600\)$/.exec(t)!;
  return { y: Number(m[1]) - 600, sx: Number(m[2]), sy: Number(m[3]) };
};
/** Each value is written rounded to 3 decimals, so a sum or product of two may differ from the written one by this. */
const near = (a: number, b: number) => Math.abs(a - b) <= 0.003;

test("hops that overlap add up: the lifts are summed and the squashes multiplied", () => {
  // two hops starting together: at the top, twice the lift, each scale squared
  const both = make();
  const at = both.tl.duration();
  both.hop(both.tl, at);
  both.hop(both.tl, at);
  preroll(both.tl);
  both.tl.totalTime(at + 0.17, true);
  expect(hopOf(both)).toBe("translate(500 568) scale(0.884 1.166) translate(-500 -600)");
  // two hops 0.1 s apart against each one alone, through the whole overlap
  const first = make(), second = make(), pair = make();
  first.hop(first.tl, at);
  second.hop(second.tl, at + 0.1);
  pair.hop(pair.tl, at);
  pair.hop(pair.tl, at + 0.1);
  for (const p of [first, second, pair]) preroll(p.tl);
  for (const t of [0.05, 0.12, 0.17, 0.22, 0.3, 0.36, 0.42, 0.5, 0.6, 0.68]) {
    for (const p of [first, second, pair]) p.tl.totalTime(at + t, true);
    const [a, b, ab] = [hopState(first), hopState(second), hopState(pair)];
    expect({ t, y: near(ab.y, a.y + b.y), sx: near(ab.sx, a.sx * b.sx), sy: near(ab.sy, a.sy * b.sy) }).toEqual({ t, y: true, sx: true, sy: true });
  }
  // the pair really overlaps: at 0.22 s both are under way and both lift
  for (const p of [first, second]) p.tl.totalTime(at + 0.22, true);
  expect([hopState(first).y < -1, hopState(second).y < -1]).toEqual([true, true]);
});

test("the cast's hop moves as character()'s own hop does, key by key and between the keys", () => {
  // character()'s hop on a figure that is already standing, beside a person hopping after its entrance
  const layer = svgLayer(root, { w: 1920, h: 1080 });
  const ch = character(FIGURES.woman, { x: 500, y: 600, size: 100, eyes: false, hops: [0] });
  layer.append(ch.el);
  const p = make();
  const at = p.tl.duration();
  p.hop(p.tl, at);
  preroll(p.tl);
  /** character()'s body transform as lift and scales: translate(0 y) scale(sx sy), each part left out at rest. */
  const bodyState = () => {
    const t = ch.el.querySelector(".k-body")!.getAttribute("transform") ?? "";
    const y = /translate\(0 ([-\d.]+)\)/.exec(t);
    const s = /scale\(([-\d.]+) ([-\d.]+)\)/.exec(t);
    return { y: y ? Number(y[1]) : 0, sx: s ? Number(s[1]) : 1, sy: s ? Number(s[2]) : 1 };
  };
  for (const t of [0.08, 0.17, 0.25, 0.32, 0.36, 0.39, 0.5]) {
    ch.tl.totalTime(t, true);
    p.tl.totalTime(at + t, true);
    const [want, got] = [bodyState(), hopState(p)];
    expect({ t, y: near(got.y, want.y), sx: near(got.sx, want.sx), sy: near(got.sy, want.sy) }).toEqual({ t, y: true, sx: true, sy: true });
  }
  // and the comparison is not of two rests: the character is up at 0.17 and squashed at 0.39
  ch.tl.totalTime(0.17, true);
  expect(bodyState().y).toBeLessThan(-10);
  ch.tl.totalTime(0.39, true);
  expect(bodyState().sx).toBeGreaterThan(1.05);
});

const TIMES = [0, 0.15, 0.3, 0.5, 0.52, 0.56, 0.62, 0.7, 0.75, 0.8, 0.87, 0.9, 1.1, 1.3, 1.5, 1.7, 2.1, 2.6];

test("a person seeks to the same DOM whatever the path: fresh, round trip, stepping; hops after, during and before the pop", () => {
  for (const hops of [[1.4], [0.7], [0.2], [0.6, 0.75, 1.4]]) {
    expectDeterministic(() => {
      const p = make({ prop: PROP, mate: { fig: "person", hair: "black" }, side: cast.SIDE.theirs });
      for (const h of hops) p.hop(p.tl, h);
      preroll(p.tl);
      return p;
    }, TIMES);
  }
});

test("hops put on a scene's steps, in the step that brings the person in (before or after it is put) and in a later one, seek the same way", () => {
  for (const order of ["on-first", "put-first"] as const) {
    expectDeterministic(() => {
      const layer = svgLayer(root, { w: 1920, h: 1080 });
      const s = schedule(["arrive", "nod"] as const);
      const p = cast.person({ x: 500, y: 600, size: 100, side: cast.SIDE.neutral, fig: "man", prop: PROP, at: 0.3 });
      if (order === "on-first") s.on("arrive", (tl) => p.hop(tl, 0.45));
      s.put("arrive", layer, p);
      if (order === "put-first") s.on("arrive", (tl) => p.hop(tl, 0.45));
      s.on("nod", (tl) => p.hop(tl, 0.1));
      return { el: layer, tl: s.done().tl };
    }, [0, 0.3, 0.4, 0.5, 0.62, 0.75, 0.9, 1.06, 1.15, 1.2, 1.4, 1.6, 1.9, 2.2]);
  }
});

test("picture(): an svg exactly h px tall, as wide as the art, the art drawn inside its outline", () => {
  const pic = cast.picture(PROP, 42);
  expect(pic.getAttribute("class")).toBe("kp-picture");
  // 42 - 2 × (3 + 1) = 34 px of art, square like its view box
  expect([pic.getAttribute("width"), pic.getAttribute("height"), pic.getAttribute("viewBox")]).toEqual(["42", "42", "-21 -38 42 42"]);
  expect(pic.querySelector(".k-art")!.getAttribute("transform")).toContain("scale(1.0625)");
  expect(pic.style.overflow).toBe("visible");
  expect(pic.querySelector(".k-contact, .k-shadow")).toBeNull();
  // a wide art keeps its proportions: 34 px tall, 68 wide, plus the outline's room either side
  const wide = cast.picture({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 32"><rect width="64" height="32" fill="#000"/></svg>' }, 42);
  expect([wide.getAttribute("width"), wide.getAttribute("height")]).toEqual(["76", "42"]);
  // a thinner outline leaves more room for the art
  expect(cast.picture(PROP, 42, 1).querySelector(".k-art")!.getAttribute("transform")).toContain("scale(1.1875)");
  expect(() => cast.picture(PROP, 8)).toThrow("no room for art");
});

test("a picture and a bust of one line box fit a roster entry of one line, and its picture column", () => {
  const L = lineBox(28);
  const pics = [cast.picture(PROP, L), cast.picture(cast.figure(cast.SIDE.ours, "man"), L), cast.bust(cast.SIDE.theirs, "woman", "grey", L)];
  for (const p of pics) {
    // the roster's rule: at most lines × lineBox(28) tall, and as wide as its picture column (default lineBox(28))
    expect(Number(p.getAttribute("height"))).toBeLessThanOrEqual(L);
    expect(Number(p.getAttribute("width"))).toBeLessThanOrEqual(L);
  }
  const r = paper.roster(textCtx(["One", "Two", "Three"]), { x: 0, y: 0, w: 400, bar: cast.SIDE.theirs.key, rows: pics.map((pic, i) => ({ pic, lines: [["One", "Two", "Three"][i]!] })) });
  root.append(r.el);
  expect(r.rows.map((row) => row.style.height)).toEqual([`${L}px`, `${L}px`, `${L}px`]);
  expect(r.rows.map((row) => row.querySelector(".kp-roster-pic")!.firstElementChild)).toEqual(pics);
});

test("bust(): the head and shoulders, cut square under the shoulders, the face larger than in a picture", () => {
  const b = cast.bust(cast.SIDE.theirs, "man", "black", 42);
  expect(b.getAttribute("class")).toBe("kp-bust");
  expect([b.getAttribute("width"), b.getAttribute("height")]).toEqual(["42", "42"]);
  // 34 px inside the outline hold 22 of the figure's 32 units: units 5 to 27 across, 0 to 22 down, 4 px of room round
  const unit = 34 / 22;
  const [x, y, w, h] = b.getAttribute("viewBox")!.split(" ").map(Number);
  expect(x).toBeCloseTo(-11 * unit - 4, 3);
  expect(y).toBeCloseTo(-32 * unit - 4, 3);
  expect([w, h]).toEqual([42, 42]);
  // the whole figure is drawn 32 units tall at that unit, so 32/22 as large as in a picture of the whole figure
  const artScale = (e: Element) => Number(/scale\(([\d.]+)\)/.exec(e.querySelector(".k-art")!.getAttribute("transform")!)![1]);
  expect(artScale(b)).toBeCloseTo(unit, 9);
  expect(artScale(b) / artScale(cast.picture(cast.figure(cast.SIDE.theirs, "man", "black"), 42))).toBeCloseTo(32 / 22, 9);
  expect(b.style.overflow).toBe("hidden");
  // theirs and black hair: amber on the jacket path, ink on the hair paths
  const fills = (e: Element, hex: string) => [...e.querySelectorAll(".k-art path")].filter((p) => p.getAttribute("fill") === hex).map((p) => (p as SVGElement).style.fill);
  expect(fills(b, FIGURE_COLORS.jacket)).toEqual(["var(--auto)"]);
  expect(new Set(fills(b, FIGURE_COLORS.hair))).toEqual(new Set(["var(--ink)"]));
  expect(() => cast.bust(cast.SIDE.ours, "man", "brown", 8)).toThrow("no room");
});
