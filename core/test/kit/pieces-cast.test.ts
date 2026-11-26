// The cast pieces under happy-dom. The figure markup is checked byte for byte against the sha256 of what the Iconify
// API served for each icon, and its colours against the parts figures.ts names; suit() is read as a plain map; a
// person is read back from the attributes character() and hiddenUntil() write, by seeking its timeline either side of
// each pop; pictures and busts from the size and view box of their <svg>.
import { test, expect, beforeEach } from "bun:test";
import { createHash } from "node:crypto";
import { cast, colorsOf, lineBox, paper, preroll, svgLayer, type Box } from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { FIGURES, FIGURE_COLORS, FIGURE_ICONS } from "../../src/kit/pieces/figures.ts";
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
  expect(Object.keys(cast).sort()).toEqual(["HAIR", "SIDE", "bust", "person", "picture", "suit"]);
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

test("the clothes take the side, the face keeps its own colours, and the tie is ink on every side", () => {
  const plain = new Set(["skin", "ear", "neck", "nose", "mouth", "eyeLight", "iris", "eyeDark"]);
  // a side in the status red is still dressed by the same rule: the tie stays ink
  const red: cast.Side = { key: "--bad", ink: "--paper", soft: "--paper-deep" };
  for (const [name, side] of [...SIDES, ["red", red] as const]) {
    const map = cast.suit(side);
    const of = (p: keyof typeof FIGURE_COLORS) => map[FIGURE_COLORS[p]];
    expect({ name, jacket: of("jacket"), lapel: of("lapel"), shirt: of("shirt"), collar: of("collar"), tie: of("tie") })
      .toEqual({ name, jacket: side.key, lapel: side.soft, shirt: "--paper-shade", collar: "--paper", tie: "--ink" });
    for (const p of PARTS.filter((p) => plain.has(p))) expect({ name, p, to: of(p) }).toEqual({ name, p, to: FIGURE_COLORS[p] });
  }
  // the three sides and every hair: no status colour anywhere in the map
  for (const [name, side] of SIDES) {
    for (const hair of HAIRS) expect({ name, hair, status: Object.values(cast.suit(side, hair)).filter((v) => STATUS.test(v)) }).toEqual({ name, hair, status: [] });
  }
});

test("the sides read the tokens of STYLE.md: ours the system blue, theirs amber, neutral soft ink", () => {
  expect(Object.keys(cast.SIDE)).toEqual(["ours", "theirs", "neutral"]);
  expect(SIDES.map(([n, s]) => [n, s.key, s.ink])).toEqual([
    ["ours", "--system", "--paper"], ["theirs", "--auto", "--ink"], ["neutral", "--ink-soft", "--paper"],
  ]);
  // each soft colour is its own key paled with paper
  for (const [, s] of SIDES) expect(s.soft).toMatch(new RegExp(`^color-mix\\(in oklab, var\\(${s.key}\\), var\\(--paper\\) \\d+(\\.\\d+)?%\\)$`));
});

test("hair: brown as drawn, black in ink, grey; an unknown hair or figure throws", () => {
  const hairOf = (h: cast.Hair) => cast.suit(cast.SIDE.ours, h)[FIGURE_COLORS.hair];
  expect(hairOf("brown")).toBe(FIGURE_COLORS.hair);
  expect(cast.suit(cast.SIDE.ours)[FIGURE_COLORS.hair]).toBe(FIGURE_COLORS.hair);
  expect(hairOf("black")).toBe("--ink");
  expect(hairOf("grey")).toBe(cast.HAIR.grey);
  expect(() => cast.suit(cast.SIDE.ours, "blond" as cast.Hair)).toThrow('cast: unknown hair "blond"');
  expect(() => cast.person({ x: 0, y: 0, size: 70, side: cast.SIDE.ours, fig: "boss" as cast.Figure, at: 0 })).toThrow('cast: unknown figure "boss"');
  expect(() => cast.person({ x: 0, y: 0, size: 70, side: cast.SIDE.ours, fig: "man", mate: { fig: "crowd" as cast.Figure }, at: 0 })).toThrow("unknown figure");
  expect(() => cast.person({ x: 0, y: 0, size: 0, side: cast.SIDE.ours, fig: "man", at: 0 })).toThrow("size above 0");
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

test("a person pops in at `at`, hidden by visibility until then, and its prop pops 0.22 s later", () => {
  const p = make({ prop: PROP });
  expect([...p.el.children].map((c) => c.getAttribute("class"))).toEqual(["k-char kp-figure", "k-char kp-prop"]);
  // hidden up to and at the pop, at scale 0; drawn once it has begun
  expect(stateAt(p, "kp-figure", 0.49)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  expect(stateAt(p, "kp-figure", 0.5)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  expect(stateAt(p, "kp-figure", 0.53).vis).toBe("inherit");
  expect(stateAt(p, "kp-prop", 0.71)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  expect(stateAt(p, "kp-prop", 0.72)).toEqual({ vis: "hidden", body: "scale(0 0)" });
  const prop = stateAt(p, "kp-prop", 0.75);
  expect(prop.vis).toBe("inherit");
  expect(prop.body).not.toBe("scale(0 0)");
  // settled: the prop's pop (0.56 s) is the last thing, and then every part is at rest
  expect(p.tl.duration()).toBeCloseTo(0.5 + 0.22 + 0.56, 6);
  expect(stateAt(p, "kp-figure", p.tl.duration())).toEqual({ vis: "inherit", body: null });
  expect(stateAt(p, "kp-prop", p.tl.duration())).toEqual({ vis: "inherit", body: null });
});

test("with a mate the figure still pops at `at` and its prop 0.22 s later; the mate follows a stagger after it", () => {
  const p = make({ prop: PROP, mate: { fig: "man", hair: "grey" } });
  expect([...p.el.children].map((c) => c.getAttribute("class"))).toEqual(["k-char kp-mate", "k-char kp-figure", "k-char kp-prop"]);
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
  const roots = [...p.el.children];
  expect(roots.map((r) => r.getAttribute("visibility"))).toEqual(["hidden", "hidden", "hidden"]);
  // the visibility attributes are the three roots' and nobody else's: a descendant writing "visible" would be drawn
  expect([...p.el.querySelectorAll("[visibility]")]).toEqual(roots);
  expect([...p.el.querySelectorAll("*")].filter((e) => (e as SVGElement).style?.visibility)).toEqual([]);
});

test("the mate stands half behind on the side away from the prop, the prop by the hip, mirrored by propSide", () => {
  const at = (p: { el: Element }, cls: string) => part(p, cls).getAttribute("transform");
  const right = make({ prop: PROP, mate: { fig: "man" } });
  expect([at(right, "kp-figure"), at(right, "kp-mate"), at(right, "kp-prop")]).toEqual(["translate(500 600)", "translate(450 590)", "translate(540 604)"]);
  const left = make({ prop: PROP, mate: { fig: "man" }, propSide: -1 });
  expect([at(left, "kp-figure"), at(left, "kp-mate"), at(left, "kp-prop")]).toEqual(["translate(500 600)", "translate(550 590)", "translate(460 604)"]);
  // the mate is a little smaller, so farther back; the prop about half the figure's height
  const size = (p: { el: Element }, cls: string) => Number(/scale\(([\d.]+)\)/.exec(part(p, cls).querySelector(".k-art")!.getAttribute("transform")!)![1]) * 32;
  expect([size(right, "kp-figure"), size(right, "kp-mate"), size(right, "kp-prop")].map((v) => Math.round(v * 1000) / 1000)).toEqual([100, 94, 54]);
});

test("a person's box holds what is painted, outlines included, and leaves the contact shadows out", () => {
  // the figure 100 px at (500, 600), the mate 94 at (450, 590), the prop 54 at (540, 604), each grown by its 3 px outline
  expect(make({ prop: PROP, mate: { fig: "man" } }).box).toEqual<Box>({ x: 400, y: 493, w: 170, h: 114 });
  expect(make().box).toEqual<Box>({ x: 447, y: 497, w: 106, h: 106 });
  expect(make({ prop: PROP, propSide: -1 }).box).toEqual<Box>({ x: 430, y: 497, w: 123, h: 110 });
});

test("figures, props and pictures carry the paper's 3 px ink outline", () => {
  /** The outline's width in px: the silhouette's stroke (two outlines wide, in art units) times the art's scale. */
  const outlinePx = (char: Element) => {
    const scale = Number(/scale\(([\d.]+)\)/.exec(char.querySelector(".k-outline")!.getAttribute("transform")!)![1]);
    const shape = char.querySelector(".k-outline path") as SVGElement;
    expect(shape.style.stroke).toBe("var(--ink)");
    return Math.round((Number(shape.style.strokeWidth) * scale) / 2 * 1000) / 1000;
  };
  const p = make({ prop: PROP, mate: { fig: "man" }, size: 70 });
  expect([...p.el.children].map(outlinePx)).toEqual([3, 3, 3]);
  expect(outlinePx(cast.picture(PROP, 42).firstElementChild!)).toBe(3);
  expect(outlinePx(cast.bust(cast.SIDE.ours, "man", "brown", 42).firstElementChild!)).toBe(3);
});

test("the figure is dressed by suit(): its jacket path is filled with the side's token", () => {
  const jacket = (side: cast.Side) => {
    const p = make({ side });
    return [...p.el.querySelectorAll(".kp-figure .k-art path")].filter((e) => e.getAttribute("fill") === FIGURE_COLORS.jacket)
      .map((e) => (e as SVGElement).style.fill);
  };
  expect(jacket(cast.SIDE.ours)).toEqual(["var(--system)"]);
  expect(jacket(cast.SIDE.theirs)).toEqual(["var(--auto)"]);
  expect(jacket(cast.SIDE.neutral)).toEqual(["var(--ink-soft)"]);
});

test("hop() lifts the figure alone and puts it back down", () => {
  const p = make({ prop: PROP, mate: { fig: "man" } });
  const at = p.tl.duration();
  p.hop(p.tl, at);
  preroll(p.tl);
  expect(p.tl.duration()).toBeCloseTo(at + 0.61, 6);
  // at the top of the hop: 16 % of its height up, stretched; the mate and the prop stand still
  expect(stateAt(p, "kp-figure", at + 0.17).body).toBe("translate(0 -16) scale(0.94 1.08)");
  expect(stateAt(p, "kp-mate", at + 0.17).body).toBe(null);
  expect(stateAt(p, "kp-prop", at + 0.17).body).toBe(null);
  expect(stateAt(p, "kp-figure", at + 0.61).body).toBe(null);
});

test("a person seeks to the same DOM whatever the path: fresh, round trip, stepping", () => {
  expectDeterministic(() => {
    const p = make({ prop: PROP, mate: { fig: "person", hair: "black" }, side: cast.SIDE.theirs });
    p.hop(p.tl, 1.4);
    preroll(p.tl);
    return p;
  }, [0, 0.3, 0.5, 0.52, 0.56, 0.62, 0.72, 0.75, 0.9, 1.1, 1.3, 1.5, 1.7, 2.1]);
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
  const pics = [cast.picture(PROP, L), cast.bust(cast.SIDE.theirs, "woman", "grey", L)];
  for (const p of pics) {
    // the roster's rule: at most lines × lineBox(28) tall, and as wide as its picture column (default lineBox(28))
    expect(Number(p.getAttribute("height"))).toBeLessThanOrEqual(L);
    expect(Number(p.getAttribute("width"))).toBeLessThanOrEqual(L);
  }
  const r = paper.roster(textCtx(["One", "Two"]), { x: 0, y: 0, w: 400, bar: cast.SIDE.theirs.key, rows: [{ pic: pics[0]!, lines: ["One"] }, { pic: pics[1]!, lines: ["Two"] }] });
  root.append(r.el);
  expect(r.rows.map((row) => row.style.height)).toEqual([`${L}px`, `${L}px`]);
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
  // the whole figure is drawn 32 units tall at that unit, so 32/22 as large as in picture() of the same height
  const artScale = (e: Element) => Number(/scale\(([\d.]+)\)/.exec(e.querySelector(".k-art")!.getAttribute("transform")!)![1]);
  expect(artScale(b)).toBeCloseTo(unit, 9);
  expect(artScale(b) / artScale(cast.picture({ svg: FIGURES.man }, 42))).toBeCloseTo(32 / 22, 9);
  expect(b.style.overflow).toBe("hidden");
  // dressed as a person of that side, with that hair
  const fills = (e: Element, hex: string) => [...e.querySelectorAll(".k-art path")].filter((p) => p.getAttribute("fill") === hex).map((p) => (p as SVGElement).style.fill);
  expect(fills(b, FIGURE_COLORS.jacket)).toEqual(["var(--auto)"]);
  expect(new Set(fills(b, FIGURE_COLORS.hair))).toEqual(new Set(["var(--ink)"]));
  expect(() => cast.bust(cast.SIDE.ours, "man", "brown", 8)).toThrow("no room");
});
