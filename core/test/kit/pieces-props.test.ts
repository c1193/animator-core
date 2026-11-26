// The iso props under happy-dom. Points are read back from the polygons the kit writes and from the inline styles of
// the board's screen; the calls on a board's row are checked by seeking timelines built in different ways to the same
// times. iso.ts gained two exports here, so the first tests hold its markup to what it drew before.
import { test, expect, beforeEach } from "bun:test";
import { createHash } from "node:crypto";
import {
  PLATE_SHADOW, faceQuad, faces, flatPoly, htmlEl, iso, isoBlock, isoBuilding, isoDesk, isoFactory, isoScene, isoServer, isoTile, isoTree,
  place, preroll, props, ptsAttr, schedule, svgEl, tl0, type IsoFrame, type Pt, type Timeline,
} from "../../src/kit/index.ts";
import * as deck from "../../src/deck/index.ts";
import { expectDeterministic, host, norm, textCtx } from "./helpers.ts";

let root: HTMLElement;
beforeEach(() => { root = host(); });
const F: IsoFrame = { ox: 800, oy: 300, u: 60 };

/** The points of a polygon (or polyline) as numbers. */
const pointsOf = (el: Element): Pt[] =>
  el.getAttribute("points")!.trim().split(/\s+/).map((p) => { const [x, y] = p.split(",").map(Number); return { x: x!, y: y! }; });
const near = (a: Pt, b: Pt) => {
  expect(a.x).toBeCloseTo(b.x, 2);
  expect(a.y).toBeCloseTo(b.y, 2);
};

test("the kit and the deck entry carry one props namespace: frames, island, board, boardH", () => {
  expect(deck.props).toBe(props);
  expect(Object.keys(props).sort()).toEqual(["board", "boardH", "frames", "island"]);
});

// ---- iso.ts: two helpers exported, every block drawn as before --------------------------------------------------------

test("iso blocks draw the markup they drew before ptsAttr and flatPoly were exported", () => {
  const b = isoBlock(F, { x: 0.5, y: 0.25, w: 1.5, d: 1, h: 0.75, material: "system" });
  expect(b.el.outerHTML).toBe('<g class="k-iso-block" visibility="visible"><polygon class="k-left" style="fill: color-mix(in oklab, var(--system), var(--paper) 6%); stroke: color-mix(in oklab, var(--system), var(--paper) 6%); stroke-width: 0.6; stroke-linejoin: round;" points="755,300.75 845,345.75 845,397.5 755,352.5"></polygon><polygon class="k-right" style="fill: color-mix(in oklab, var(--system), var(--ink) 26%); stroke: color-mix(in oklab, var(--system), var(--ink) 26%); stroke-width: 0.6; stroke-linejoin: round;" points="905,315.75 845,345.75 845,397.5 905,367.5"></polygon><polygon class="k-top" style="fill: color-mix(in oklab, var(--system), var(--paper) 30%); stroke: color-mix(in oklab, var(--system), var(--paper) 30%); stroke-width: 0.6; stroke-linejoin: round;" points="815,270.75 905,315.75 845,345.75 755,300.75"></polygon><polyline class="k-rim" style="fill: none; stroke: var(--paper); stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; opacity: 0.55;" points="755,300.75 845,345.75 905,315.75"></polyline></g>');
  expect(faceQuad(b, "left", 0.2, 0.2, 0.8, 0.7, "var(--paper)").outerHTML).toBe('<polygon class="k-quad" style="fill: var(--paper); stroke: var(--paper); stroke-width: 0.6; stroke-linejoin: round;" points="773,351.15 827,378.15 827,352.275 773,325.275"></polygon>');
  // a plate, and a scene of every prefab seeked to four times: digests of the markup the kit drew before the change
  expect(createHash("sha256").update(isoTile(F, { x: 1, y: 1, w: 3, d: 2 }).el.outerHTML).digest("hex"))
    .toBe("e2dd7e7a22588d57cae3013c022cc8df95fe6d0cc6763d107aef711e448cbc45");
  const make = () => isoScene(F, {
    plate: { x: 0, y: 0, w: 8, d: 6, at: 0.1 },
    items: [
      isoServer(F, { x: 6, y: 2, at: 0.6, blink: { from: 1, to: 3 } }),
      isoFactory(F, { x: 0.5, y: 0.5, at: 0.3, smoke: { from: 1, to: 3.5 } }),
      isoBuilding(F, { x: 4, y: 0.5, at: 0.4 }),
      isoDesk(F, { x: 3, y: 4, at: 0.5 }),
      isoTree(F, { x: 0.5, y: 4.5, at: 0.7 }),
    ],
  });
  const h = createHash("sha256");
  for (const t of [0, 0.5, 1.2, 3.5]) {
    const s = make();
    s.tl.totalTime(t, true);
    h.update(norm(s.el.outerHTML));
  }
  expect(h.digest("hex")).toBe("6239f5c917454fa4db7f5a0e8c40d66144c0b975c60d005635957d5dc87e76a2");
});

test("PLATE_SHADOW is what isoTile draws: bands stepping down and right, the last one reaching `down` and `right` past the front corners", () => {
  expect(PLATE_SHADOW.bands).toEqual([0.07, 0.05, 0.035]);
  expect([PLATE_SHADOW.step, PLATE_SHADOW.slant]).toEqual([0.22, 0.55]);
  expect(PLATE_SHADOW.down).toBeCloseTo(0.66, 12);
  expect(PLATE_SHADOW.right).toBeCloseTo(0.363, 12);
  const o = { x: 1, y: 0.5, w: 3, d: 2 };
  const bands = [...isoTile(F, o).el.querySelectorAll(".k-plate-shadow polygon")];
  expect(bands.map((b) => (b as SVGElement).style.opacity)).toEqual(PLATE_SHADOW.bands.map(String));
  // each band: the right, front and left corners at ground level, then the same three moved, in reverse order
  const front = [iso(F, o.x + o.w, o.y), iso(F, o.x + o.w, o.y + o.d), iso(F, o.x, o.y + o.d)];
  bands.forEach((b, i) => {
    const p = pointsOf(b);
    const k = (i + 1) / PLATE_SHADOW.bands.length;
    front.forEach((q, j) => near(p[j]!, q));
    front.slice().reverse().forEach((q, j) => near(p[3 + j]!, { x: q.x + k * PLATE_SHADOW.right * F.u, y: q.y + k * PLATE_SHADOW.down * F.u }));
  });
});

test("ptsAttr writes points to three decimals; flatPoly is a polygon stroked in its own fill, as a block's faces are", () => {
  expect(ptsAttr([{ x: 1.23456, y: -0.0001 }, { x: 10, y: 20.5 }])).toBe("1.235,0 10,20.5");
  const p = flatPoly("var(--leaf)", "my-face");
  expect(p.tagName.toLowerCase()).toBe("polygon");
  expect(p.getAttribute("class")).toBe("my-face");
  const top = isoBlock(F, { x: 0, y: 0, w: 1, d: 1, h: 1, material: { top: "var(--leaf)", left: "red", right: "blue" } }).el.querySelector(".k-top")!;
  expect(p.getAttribute("style")).toBe(top.getAttribute("style"));
  expect(flatPoly("var(--ok)", "x", ";opacity:0.5").style.opacity).toBe("0.5");
});

// ---- frames ------------------------------------------------------------------------------------------------------------

/** The middle of a polygon's corners. */
const middle = (el: Element): Pt => {
  const p = pointsOf(el);
  return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length };
};

test("frames: the plate drawn from `plate` on F has its top face's middle at (cx, cy), and Fi's ground is that face", () => {
  for (const [cx, cy, u, w, d, h] of [[960, 540, 60, 8, 6, 0.4], [700, 420, 72, 5, 7, 0.6], [1200, 600, 50, 4, 4, 0]] as const) {
    const fr = props.frames(cx, cy, u, w, d, h);
    expect(fr.plate).toEqual({ x: 0, y: 0, w, d, h });
    const tile = isoTile(fr.F, fr.plate);
    near(middle(tile.el.querySelector(".k-top")!), { x: cx, y: cy });
    for (const [x, y] of [[0, 0], [w, 0], [w / 2, d / 3], [w, d]] as const) near(iso(fr.Fi, x, y), iso(fr.F, x, y, h));
  }
  // with no thickness given, the plate is as thick as isoTile draws one by default
  const fr = props.frames(960, 540, 60, 8, 6);
  near(middle(isoTile(fr.F, { x: 0, y: 0, w: 8, d: 6 }).el.querySelector(".k-top")!), { x: 960, y: 540 });
  expect(() => props.frames(960, 540, 0, 8, 6)).toThrow(/u, w and d must be above 0/);
  expect(() => props.frames(960, 540, 60, 8, 6, -1)).toThrow(/h at least 0/);
});

// ---- island ------------------------------------------------------------------------------------------------------------

test("island: it stands on the grid's ground; P lands on its top face and its corners are the top face's corners", () => {
  const slab = props.island(F, { x: 1, y: 2, w: 3, d: 2, h: 0.5, at: 0 });
  const top = slab.el.querySelector(".k-iso-block .k-top")!;
  // the top face is the rectangle (1..4, 2..4) of the island's own grid
  expect(pointsOf(top).map((p) => `${p.x},${p.y}`)).toEqual(
    [[1, 2], [4, 2], [4, 4], [1, 4]].map(([x, y]) => slab.P(x!, y!)).map((p) => `${+p.x.toFixed(3)},${+p.y.toFixed(3)}`));
  near(middle(top), slab.P(2.5, 3));
  // its grid is the ground's, lifted by its thickness; z climbs from the top face
  near(slab.P(2, 3), iso(F, 2, 3, 0.5));
  near(slab.P(2, 3, 1), iso(F, 2, 3, 1.5));
  near(iso(slab.f, 2, 3), slab.P(2, 3));
  // its foot is on the ground: the lower corner of its front faces is the ground point under it
  const left = pointsOf(slab.el.querySelector(".k-iso-block .k-left")!);
  near(left[3]!, iso(F, 1, 4, 0));
  // `drop` sinks it, top and foot alike
  const sunk = props.island(F, { x: 1, y: 2, w: 3, d: 2, h: 0.5, drop: 0.2, at: 0 });
  near(sunk.P(2, 3), iso(F, 2, 3, 0.3));
  near(pointsOf(sunk.el.querySelector(".k-iso-block .k-left")!)[3]!, iso(F, 1, 4, -0.2));
  // its box is the slab's, the stepped shadow left out
  expect(slab.box).toEqual(isoBlock(F, { x: 1, y: 2, w: 3, d: 2, h: 0.5 }).box);
  expect(() => props.island(F, { x: 0, y: 0, w: 2, d: 0, h: 0.5, at: 0 })).toThrow(/w, d and h must be above 0/);
});

/** The paper share in a `color-mix(in oklab, var(--x), var(--paper) N%)`. */
const paperShare = (c: string) => Number(/var\(--paper\) ([\d.]+)%\)$/.exec(c)?.[1] ?? NaN);

test("island: by default the system's colour, with a pale top, so a person in that colour reads on it", () => {
  const fill = (m?: Parameters<typeof props.island>[1]["material"]) =>
    [".k-top", ".k-left", ".k-right"].map((c) => (props.island(F, { x: 0, y: 0, w: 2, d: 2, h: 0.4, material: m, at: 0 }).el.querySelector(`.k-iso-block ${c}`) as SVGElement).style.fill);
  const [top, left, right] = fill();
  expect(fill("system")).toEqual([top, left, right]);
  // the system's top is its own pale token, not the 30 % paler blue of a block; the shaded side is the colour itself
  expect(faces("system").top).not.toBe(top);
  expect(top).toBe("var(--system-soft)");
  expect(left).toMatch(/^color-mix\(in oklab, var\(--system\), var\(--paper\) [\d.]+%\)$/);
  expect(right).toBe("var(--system)");
  // another colour: its top far paler than a block's (mixed past the middle toward paper), its lit side less so
  const [okTop, okLeft, okRight] = fill("ok");
  expect(paperShare(faces("ok").top)).toBe(30);
  expect(paperShare(okTop!)).toBeGreaterThan(70);
  expect(paperShare(okLeft!)).toBeLessThan(paperShare(okTop!));
  expect(okRight).toBe("var(--ok)");
  // concrete and a triplet as any block draws them
  const c = faces("concrete");
  expect(fill("concrete")).toEqual([c.top, c.left, c.right]);
  expect(fill({ top: "var(--paper)", left: "var(--ink)", right: "var(--night)" })).toEqual(["var(--paper)", "var(--ink)", "var(--night)"]);
});

test("island: hidden by opacity until it settles in at `at`, so the blocks inside, which set their own visibility, stay unseen", () => {
  const slab = props.island(F, { x: 0, y: 0, w: 2, d: 2, h: 0.4, at: 0.5 });
  expect(slab.el.getAttribute("opacity")).toBe("0");
  // the block inside turns itself visible regardless: only the opacity of the group hides it
  expect(slab.el.querySelector(".k-iso-block")!.getAttribute("visibility")).toBe("visible");
  slab.tl.totalTime(0.5, true);
  expect(slab.el.getAttribute("opacity")).toBe("0");
  slab.tl.totalTime(slab.tl.duration(), true);
  expect(slab.el.getAttribute("opacity")).toBe("1");
  expectDeterministic(() => props.island(F, { x: 0, y: 0, w: 2, d: 2, h: 0.4, at: 0.5 }), [0, 0.4, 0.6, 0.8, 1.2]);
});

// ---- board ---------------------------------------------------------------------------------------------------------------

const TONES = ["--ok", "--warn", "--ok", "--bad"];
const TITLE = "Pumps";
const ctx = () => textCtx([TITLE]);
const OPTS = { x: 1, y: 0.5, w: 3.5, leg: 0.5, rows: TONES, title: TITLE, at: 0.2 };
const make = (o: Partial<typeof OPTS> = {}) => props.board(ctx(), F, { ...OPTS, ...o });

/** The board's two layers in one host, for snapshots. */
const hostOf = (b: props.Board) => {
  const el = htmlEl("div", "", "board-host");
  const svg = svgEl("svg");
  svg.append(b.body);
  el.append(svg, b.face);
  return el;
};

test("board: the skewed page's four corners are the corners of the panel's lit side, its top edge on the grid's x slope", () => {
  const b = make();
  b.tl.totalTime(b.tl.duration(), true);
  const blocks = b.body.querySelectorAll(":scope > .k-iso-block");
  expect(blocks.length).toBe(3);
  // the third block is the board; its front (left) face is the screen's place: top left, top right, foot right, foot left
  const front = pointsOf(blocks[2]!.querySelector(".k-left")!);
  near(b.at(0, 0), front[0]!);
  near(b.at(1, 0), front[1]!);
  near(b.at(1, 1), front[2]!);
  near(b.at(0, 1), front[3]!);
  // along x: as long as the board, half a px down per px across
  expect(b.at(1, 0).x - b.at(0, 0).x).toBeCloseTo(OPTS.w * F.u, 6);
  expect(b.at(1, 0).y - b.at(0, 0).y).toBeCloseTo(OPTS.w * F.u / 2, 6);
  // the HTML: a zero-size anchor at the top left corner, a page of W × H px sheared by x
  expect([b.face.style.left, b.face.style.top]).toEqual([`${+b.at(0, 0).x.toFixed(3)}px`, `${+b.at(0, 0).y.toFixed(3)}px`]);
  const page = b.face.querySelector<HTMLElement>(".kp-board-page")!;
  expect(page.style.transform).toBe("matrix(1, 0.5, 0, 1, 0, 0)");
  expect(parseFloat(page.style.width)).toBeCloseTo(OPTS.w * F.u, 3);
  expect(parseFloat(page.style.height)).toBeCloseTo(b.at(0, 1).y - b.at(0, 0).y, 3);
  // the legs are `leg` units tall, and the board's foot is that far above the ground
  const leg = pointsOf(blocks[0]!.querySelector(".k-left")!);
  expect(leg[3]!.y - leg[0]!.y).toBeCloseTo(iso(F, 0, 0, 0).y - iso(F, 0, 0, OPTS.leg).y, 6);
  // the screen's foot at its left end is a point of the grid at x, z = leg: its depth read from across, its height checked
  const foot = b.at(0, 1);
  const depth = OPTS.x - (foot.x - F.ox) / F.u;
  expect(depth).toBeGreaterThan(OPTS.y);
  expect(depth).toBeLessThan(OPTS.y + 0.3);
  near(foot, iso(F, OPTS.x, depth, OPTS.leg));
  // its box holds the legs and the board
  for (const blk of blocks) {
    for (const p of [...blk.querySelectorAll("polygon")].flatMap(pointsOf)) {
      expect(p.x).toBeGreaterThanOrEqual(b.box.x - 1e-6);
      expect(p.x).toBeLessThanOrEqual(b.box.x + b.box.w + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(b.box.y - 1e-6);
      expect(p.y).toBeLessThanOrEqual(b.box.y + b.box.h + 1e-6);
    }
  }
});

test("board: a page as tall as its rows need, the title on a 30 px line in its own fixed box, one row per colour", () => {
  const c = ctx();
  const three = props.board(c, F, { ...OPTS, rows: TONES.slice(0, 3) });
  const four = make();
  const pageH = (b: props.Board) => parseFloat(b.face.querySelector<HTMLElement>(".kp-board-page")!.style.height);
  // one more row adds one row and its gap; the board grows with it
  expect(pageH(four) - pageH(three)).toBe(29);
  expect(four.at(0, 1).y - four.at(0, 0).y - (three.at(0, 1).y - three.at(0, 0).y)).toBeCloseTo(29, 6);
  expect(c.calls).toEqual([TITLE]);
  const title = four.face.querySelector<HTMLElement>(".kp-board-title")!;
  expect(title.textContent).toBe(TITLE);
  expect([title.style.fontSize, title.style.lineHeight, title.style.fontWeight]).toEqual(["30px", "45px", "700"]);
  // left and right both set: a title too long for the screen overflows this box instead of widening it
  expect([title.style.left, title.style.right, title.style.whiteSpace]).toEqual(["14px", "14px", "nowrap"]);
  const dots = [...four.face.querySelectorAll<HTMLElement>(".kp-board-dot")].map((d) => d.style.getPropertyValue("--kp-dot"));
  expect(dots).toEqual(TONES.map((t) => `var(${t})`));
});

test("boardH(rows) is the height of the page board() draws for that many rows, known before any board exists", () => {
  // 10 of bezel twice, a 6 px band over a 45 px heading, then a 5 px gap and a 24 px row for each row, and 5 more
  expect(props.boardH(3)).toBe(20 + 6 + 45 + 3 * 29 + 5);
  for (let n = 1; n <= 6; n++) {
    const b = props.board(ctx(), F, { ...OPTS, rows: TONES.concat(TONES).slice(0, n) });
    expect({ n, h: parseFloat(b.face.querySelector<HTMLElement>(".kp-board-page")!.style.height) }).toEqual({ n, h: props.boardH(n) });
  }
  for (const bad of [0, -1, 1.5, NaN, "3"]) expect(() => props.boardH(bad as number)).toThrow(/props\.boardH: rows must be a whole number above 0/);
});

/** The page coordinates of a stage point on the board's screen (undoing the shear). */
const onPage = (b: props.Board, p: Pt) => {
  const o = b.at(0, 0);
  const px = p.x - o.x;
  return { x: px, y: p.y - o.y - px * 0.5 };
};
/** An element's box in page px, from the inline left/top/width/height of it and its offset parents up to the page. */
const pageBox = (el: HTMLElement) => {
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e && !e.classList.contains("kp-board-page"); e = e.parentElement) {
    const inset = e.style.inset ? parseFloat(e.style.inset) : NaN;
    x += Number.isFinite(inset) ? inset : parseFloat(e.style.left || "0");
    y += Number.isFinite(inset) ? inset : parseFloat(e.style.top || "0");
  }
  return { x, y, w: parseFloat(el.style.width), h: parseFloat(el.style.height) };
};

test("board: dot(i) and rowV(i) point inside row i, and later rows sit lower on the page", () => {
  const b = make();
  const rows = [...b.face.querySelectorAll<HTMLElement>(".kp-board-row")];
  const dots = [...b.face.querySelectorAll<HTMLElement>(".kp-board-dot")];
  expect(rows.length).toBe(TONES.length);
  let last = -Infinity;
  rows.forEach((row, i) => {
    const p = onPage(b, b.dot(i));
    const d = pageBox(dots[i]!);
    expect(p.x).toBeCloseTo(d.x + d.w / 2, 6);
    expect(p.y).toBeCloseTo(d.y + d.h / 2, 6);
    // inside the row: across from its left end, down within its height
    const top = pageBox(row).y, h = parseFloat(row.style.height);
    const left = pageBox(row).x;
    expect(p.x).toBeGreaterThan(left);
    expect(p.y).toBeGreaterThan(top);
    expect(p.y).toBeLessThan(top + h);
    // rowV(i) is the same height down the screen
    expect(onPage(b, b.at(0.5, b.rowV(i))).y).toBeCloseTo(top + h / 2, 6);
    expect(b.rowV(i)).toBeGreaterThan(last);
    last = b.rowV(i);
  });
  expect(() => b.dot(4)).toThrow(/no row 4 \(the board has rows 0 to 3\)/);
  expect(() => b.rowV(-1)).toThrow(/no row -1/);
  expect(() => b.notice(tl0(), 1.5, 0)).toThrow(/no row 1.5/);
  expect(() => props.board(ctx(), F, { ...OPTS, rows: [] })).toThrow(/at least one row/);
  expect(() => props.board(ctx(), F, { ...OPTS, w: 0 })).toThrow(/w must be above 0/);
  expect(() => b.settle(tl0(), 1, 0, "")).toThrow(/needs a colour/);
});

test("board: nothing shows before `at`; the legs, the board, the screen and the rows come in that order", () => {
  const b = make({ at: 0.5 });
  const host = hostOf(b);
  root.append(host);
  const [leg1, leg2, slab] = [...b.body.querySelectorAll(":scope > .k-iso-block")];
  const rows = [...b.face.querySelectorAll<HTMLElement>(".kp-board-row")];
  const state = (t: number) => {
    b.tl.totalTime(t, true);
    return {
      legs: [leg1!, leg2!].map((l) => l.getAttribute("visibility")),
      slab: slab!.getAttribute("visibility"),
      face: b.face.style.visibility,
      rows: rows.map((r) => r.style.visibility),
    };
  };
  expect(state(0.5)).toEqual({ legs: ["hidden", "hidden"], slab: "hidden", face: "hidden", rows: ["hidden", "hidden", "hidden", "hidden"] });
  expect(state(0.6).legs).toEqual(["visible", "visible"]);
  expect(state(0.6).slab).toBe("hidden");
  expect(state(0.8).slab).toBe("visible");
  expect(state(0.8).face).toBe("hidden");
  const end = state(b.tl.duration());
  expect(end).toEqual({ legs: ["visible", "visible"], slab: "visible", face: "inherit", rows: ["inherit", "inherit", "inherit", "inherit"] });
  expect(b.face.style.opacity).toBe("1");
});

/** Row i's mark (reach across, opacity, visibility) and dot colour, now. */
const rowState = (b: props.Board, i: number) => {
  const mark = b.face.querySelectorAll<HTMLElement>(".kp-board-mark")[i]!;
  const dot = b.face.querySelectorAll<HTMLElement>(".kp-board-dot")[i]!;
  return { mark: `${mark.style.transform} ${mark.style.opacity} ${mark.style.visibility}`, dot: dot.style.getPropertyValue("--kp-dot") };
};
const UNMARKED = "scaleX(0) 0 hidden";
const MARKED = "scaleX(1) 1 inherit";

/** A board put on a slide's timeline at 0 with `calls` on separate timelines placed at given times. */
function slide(calls: { when: number; put: (b: props.Board, tl: Timeline) => void }[], order: number[] = calls.map((_, i) => i)) {
  const b = make();
  const main = tl0();
  place(main, b, 0);
  const tls = calls.map(() => tl0());
  // the calls are made in `order`; the timelines are placed by their own times whatever that order is
  for (const i of order) calls[i]!.put(b, tls[i]!);
  calls.forEach((c, i) => place(main, tls[i]!, c.when));
  preroll(main);
  return { b, el: hostOf(b), tl: main };
}

test("notice() sweeps a mark across the row and leaves it; settle() turns the dot, then lifts the mark", () => {
  const { b, tl } = slide([
    { when: 3, put: (bd, t) => bd.notice(t, 1, 0) },
    { when: 5, put: (bd, t) => bd.settle(t, 1, 0, "--ok") },
  ]);
  tl.totalTime(3, true);
  expect(rowState(b, 1)).toEqual({ mark: UNMARKED, dot: "var(--warn)" });
  tl.totalTime(3.2, true);
  const half = rowState(b, 1).mark;
  expect(half).toMatch(/^scaleX\(0\.\d+\) 1 inherit$/);
  tl.totalTime(4, true);
  expect(rowState(b, 1)).toEqual({ mark: MARKED, dot: "var(--warn)" });
  // mid turn: a mix of the two colours, the mark still there
  tl.totalTime(5.2, true);
  expect(rowState(b, 1).dot).toMatch(/^color-mix\(in oklab, var\(--warn\), var\(--ok\) [\d.]+%\)$/);
  expect(rowState(b, 1).mark).toBe(MARKED);
  tl.totalTime(tl.duration(), true);
  expect(rowState(b, 1)).toEqual({ mark: UNMARKED, dot: "var(--ok)" });
  // the other rows are untouched
  expect(rowState(b, 0)).toEqual({ mark: UNMARKED, dot: "var(--ok)" });
  expect(rowState(b, 3)).toEqual({ mark: UNMARKED, dot: "var(--bad)" });
});

const SEE = (row = 2) => (b: props.Board, t: Timeline) => b.notice(t, row, 0.1);
const FIX = (to = "--ok", row = 2) => (b: props.Board, t: Timeline) => b.settle(t, row, 0.1, to);
const TIMES = [0, 0.3, 0.9, 1.4, 2, 2.15, 2.3, 2.6, 3, 3.15, 3.4, 3.7, 4, 4.3, 4.6, 5, 6];

test("two calls on one row take effect in the order they start on the slide, whatever order they were made in", () => {
  const cases = [
    // a notice, then a settle; a settle, then a notice; two notices; two settles
    [{ when: 2, put: SEE() }, { when: 3, put: FIX() }],
    [{ when: 2, put: FIX() }, { when: 3.5, put: SEE() }],
    [{ when: 2, put: SEE() }, { when: 2.2, put: SEE() }],
    [{ when: 2, put: FIX("--bad") }, { when: 3, put: FIX("--ok") }],
  ];
  for (const calls of cases) {
    const ahead = slide(calls, [0, 1]);
    const back = slide(calls, [1, 0]);
    for (const t of TIMES) {
      ahead.tl.totalTime(t, true);
      back.tl.totalTime(t, true);
      expect({ t, html: norm(back.el.outerHTML) }).toEqual({ t, html: norm(ahead.el.outerHTML) });
    }
  }
  // what each case ends as: the mark lifted; back again; still there; the later colour
  const end = (calls: (typeof cases)[number]) => {
    const s = slide(calls, [1, 0]);
    s.tl.totalTime(s.tl.duration(), true);
    return rowState(s.b, 2);
  };
  expect(end(cases[0]!)).toEqual({ mark: UNMARKED, dot: "var(--ok)" });
  expect(end(cases[1]!)).toEqual({ mark: MARKED, dot: "var(--ok)" });
  expect(end(cases[2]!)).toEqual({ mark: MARKED, dot: "var(--ok)" });
  expect(end(cases[3]!)).toEqual({ mark: UNMARKED, dot: "var(--ok)" });
  // a second notice over a mark that is there changes nothing while it sweeps
  const twice = slide(cases[2]!);
  for (const t of [2.6, 2.7, 2.8, 3]) {
    twice.tl.totalTime(t, true);
    expect(rowState(twice.b, 2).mark).toBe(MARKED);
  }
  // a settle started while the first was still turning the dot turns it on from where it had got to
  const quick = slide([{ when: 2, put: FIX("--bad") }, { when: 2.2, put: FIX("--ok") }]);
  quick.tl.totalTime(2.4, true);
  // (row 2 starts green)
  expect(rowState(quick.b, 2).dot).toMatch(/^color-mix\(in oklab, color-mix\(in oklab, var\(--ok\), var\(--bad\) [\d.]+%\), var\(--ok\) [\d.]+%\)$/);
});

/** Row i's mark as painted: its extent across the row (0 when hidden) and its opacity. */
const painted = (b: props.Board, i: number) => {
  const m = b.face.querySelectorAll<HTMLElement>(".kp-board-mark")[i]!;
  if (m.style.visibility === "hidden") return { extent: 0, opacity: 0 };
  return { extent: Number(/scaleX\(([\d.]+)\)/.exec(m.style.transform)![1]), opacity: Number(m.style.opacity) };
};

test("a notice that starts while a settle is fading the mark keeps the mark's extent and brings its opacity back", () => {
  // first notice 2.1 to 2.55; settle 3.1, its fade 3.55 to 3.85; the second notice starts at 3.7, inside that fade
  const { b, tl } = slide([{ when: 2, put: SEE() }, { when: 3, put: FIX() }, { when: 3.6, put: SEE() }]);
  tl.totalTime(3.7, true);
  let last = painted(b, 2);
  expect(last.extent).toBe(1);
  expect(last.opacity).toBeGreaterThan(0.2);
  expect(last.opacity).toBeLessThan(1);
  // every 10 ms through the second notice and past it: the mark never gets shorter or fainter
  for (let k = 1; k <= 60; k++) {
    tl.totalTime(3.7 + k / 100, true);
    const now = painted(b, 2);
    expect({ t: 3.7 + k / 100, shrank: now.extent < last.extent, faded: now.opacity < last.opacity }).toEqual({ t: 3.7 + k / 100, shrank: false, faded: false });
    last = now;
  }
  expect(rowState(b, 2).mark).toBe(MARKED);
});

test("the order of calls on one row follows the slide's clock through every level of nesting and every timeScale", () => {
  const end = (tl: Timeline, b: props.Board) => {
    preroll(tl);
    tl.totalTime(tl.duration(), true);
    return rowState(b, 2).mark;
  };
  // a board placed on the second step, a settle on the board's own timeline 0.1 s in, a notice 0.9 s into the first
  // step: on the slide the settle comes later, so the mark is lifted
  {
    const s = schedule(["see", "build"] as const);
    const b = make({ at: 0.3 });
    s.on("see", (tl) => b.notice(tl, 2, 0.9));
    s.on("build", (tl) => place(tl, b, 0));
    b.settle(b.tl, 2, 0.1, "--bad");
    const { tl } = s.done();
    tl.totalTime(tl.duration(), true);
    expect(rowState(b, 2)).toEqual({ mark: UNMARKED, dot: "var(--bad)" });
  }
  // a notice 0.2 s into a timeline at 1.5 in a timeline at 1 (2.7 on the slide), after a settle at 2: marked
  {
    const b = make();
    const main = tl0(), mid = tl0(), inner = tl0();
    place(main, b, 0);
    b.settle(main, 2, 2, "--bad");
    b.notice(inner, 2, 0.2);
    place(mid, inner, 1.5);
    place(main, mid, 1);
    expect(end(main, b)).toBe(MARKED);
  }
  // a notice 1.6 s into a timeline running at twice the speed, placed at 1 (1.8 on the slide), before a settle at 2:
  // lifted
  {
    const b = make();
    const main = tl0(), fast = tl0();
    place(main, b, 0);
    b.settle(main, 2, 2, "--bad");
    fast.timeScale(2);
    b.notice(fast, 2, 1.6);
    place(main, fast, 1);
    expect(end(main, b)).toBe(UNMARKED);
  }
  // a notice 0.2 s into a timeline at 2.1 and a settle at 2.3 start at one instant, though 2.1 + 0.2 is not 2.3 in
  // floating point: the one made later applies later
  expect(2.1 + 0.2).not.toBe(2.3);
  for (const first of ["notice", "settle"] as const) {
    const b = make();
    const main = tl0(), sub = tl0();
    place(main, b, 0);
    if (first === "notice") { b.notice(sub, 2, 0.2); b.settle(main, 2, 2.3, "--bad"); } else { b.settle(main, 2, 2.3, "--bad"); b.notice(sub, 2, 0.2); }
    place(main, sub, 2.1);
    expect({ first, mark: end(main, b) }).toEqual({ first, mark: first === "notice" ? UNMARKED : MARKED });
  }
});

test("calls on the same timeline at once apply in the order made; one before the row has come on is there when it does", () => {
  // same start: a settle made after a notice lifts it, a notice made after a settle stays
  const same = (first: "see" | "fix") => {
    const b = make();
    const tl = tl0();
    place(tl, b, 0);
    if (first === "see") { b.notice(tl, 0, 3); b.settle(tl, 0, 3, "--bad"); } else { b.settle(tl, 0, 3, "--bad"); b.notice(tl, 0, 3); }
    preroll(tl);
    tl.totalTime(tl.duration(), true);
    return rowState(b, 0);
  };
  expect(same("see")).toEqual({ mark: UNMARKED, dot: "var(--bad)" });
  expect(same("fix")).toEqual({ mark: MARKED, dot: "var(--bad)" });
  // a notice on the board's own timeline, before the screen is on: the row arrives marked
  const b = make({ at: 1 });
  b.notice(b.tl, 3, 0.2);
  b.settle(b.tl, 0, 0.2, "--warn");
  preroll(b.tl);
  b.tl.totalTime(1, true);
  expect(b.face.querySelectorAll<HTMLElement>(".kp-board-row")[3]!.style.visibility).toBe("hidden");
  expect(rowState(b, 3).mark).toBe(MARKED);
  b.tl.totalTime(b.tl.duration(), true);
  expect(b.face.querySelectorAll<HTMLElement>(".kp-board-row")[3]!.style.visibility).toBe("inherit");
  expect(rowState(b, 3).mark).toBe(MARKED);
  expect(rowState(b, 0).dot).toBe("var(--warn)");
});

test("a board seeks to the same DOM whatever the path, with calls before, during and after its build and on later steps", () => {
  expectDeterministic(() => {
    const b = make({ at: 0.4 });
    // during the build, on its own timeline: before the screen is on, and as the rows come in
    b.notice(b.tl, 1, 0.3);
    b.notice(b.tl, 3, 1.4);
    preroll(b.tl);
    return { el: hostOf(b), tl: b.tl };
  }, [0, 0.3, 0.5, 0.7, 0.9, 1.1, 1.3, 1.5, 1.7, 1.9, 2.2]);
  for (const order of ["in-order", "reversed"] as const) {
    expectDeterministic(() => {
      const s = schedule(["build", "see", "fix"] as const);
      const b = make({ at: 0.3 });
      const layer = htmlEl("div");
      const build = () => s.on("build", (tl) => place(tl, b, 0));
      const see = () => s.on("see", (tl) => { b.notice(tl, 2, 0.1); b.notice(tl, 0, 0.3); });
      const fix = () => s.on("fix", (tl) => { b.settle(tl, 2, 0.1, "--ok"); b.notice(tl, 2, 0.6); });
      if (order === "in-order") { build(); see(); fix(); } else { fix(); see(); build(); }
      layer.append(hostOf(b));
      return { el: layer, tl: s.done().tl };
    }, [0, 0.5, 1, 1.5, 2, 2.1, 2.3, 2.5, 2.7, 2.9, 3, 3.2, 3.4, 3.6, 3.9, 4.2]);
  }
});
