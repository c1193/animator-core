// Iso props: ready-made parts of a diorama on the kit's 2:1 grid (iso.ts).
// - frames() works out where a plate's grid has to start for the plate's top face to be centred on a stage point.
// - island() draws a slab with isoTile and hands back a grid raised onto it, so a scene places things on the slab in
//   the same (x, y) units it used for the slab. Its material is the scene's choice; the kit gives it no meaning.
// - board() draws a dark panel on two legs and builds its screen in HTML: a page laid out flat in px, then skewed
//   with a CSS matrix until its edges meet the panel's lit side. Each of its rows is a coloured dot and grey bars, and
//   notice() and settle() change a row later on.
// Grid units or stage px, as each option says; every box comes from iso maths, never from the DOM. Browser code,
// deterministic.
import { faces, iso, isoBlock, isoTile, type Faces, type IsoFrame, type IsoMaterial, type IsoPart } from "../iso.ts";
import { RISE, fader, hideRows, rowsIn } from "../show.ts";
import { TEXT, lineBox, textLine } from "../type.ts";
import type { TextCtx } from "../label.ts";
import { BEAT, EASE, channel, clamp, cssColor, gsap, htmlEl, mixVar, n3, preroll, svgEl, tl0, type Box, type Pt, type Timeline } from "../util.ts";

/** px a frame's grid moves up the screen per unit of z: iso()'s own vertical scale, read from iso() itself. */
const zPx = (f: IsoFrame): number => -iso({ ox: 0, oy: 0, u: f.u, zs: f.zs }, 0, 0, 1).y;

/** A plate's thickness in grid units when frames() is not told one: isoTile's own default. */
const PLATE_H = 0.35;

/** What frames() gives back. */
export interface Frames {
  /** The grid of the table: draw the plate on it. */
  F: IsoFrame;
  /** F moved up by the plate's thickness: draw on it whatever stands on the plate. */
  Fi: IsoFrame;
  /** Options for isoTile(F, …) or isoScene's `plate`: the plate at the grid's origin, `w` × `d`, `h` thick. */
  plate: { x: 0; y: 0; w: number; d: number; h: number };
}

/**
 * Solves for the grid that centres a plate's top face on the stage point (cx, cy). On that grid the plate covers x from
 * 0 to `w` (toward the lower right) and y from 0 to `d` (toward the lower left), is `h` thick (default 0.35, as isoTile
 * draws one) and has `u` px to a unit. Typical use: isoScene(F, { plate: { ...plate, at }, items }), the items drawn
 * on Fi, where iso(Fi, x, y) is a point of the plate's top.
 */
export function frames(cx: number, cy: number, u: number, w: number, d: number, h: number = PLATE_H): Frames {
  if (!(u > 0 && w > 0 && d > 0 && h >= 0)) throw new Error(`props.frames: u, w and d must be above 0 and h at least 0, got u ${u}, w ${w}, d ${d}, h ${h}`);
  const lift = h * zPx({ ox: 0, oy: 0, u });
  // the top face's middle is (w/2, d/2) at height h: move the origin so that point lands on (cx, cy)
  const F: IsoFrame = { ox: cx - ((w - d) / 2) * u, oy: cy - ((w + d) / 4) * u + lift, u };
  return { F, Fi: { ...F, oy: F.oy - lift }, plate: { x: 0, y: 0, w, d, h } };
}

/** How far toward paper an island's top is taken from its colour: pale, so what stands on it reads against it. */
const PALE_TOP = 0.78;
/** How far toward paper its lit side is taken. */
const SIDE_LIGHT = 0.25;

/**
 * The faces of an island in `m`. concrete, paper and ground, and a triplet, are drawn as faces() draws them; any other
 * name (system, auto, ok, …) gets a pale top, a lit side a little paler than the colour, and the colour itself on the
 * side in shade. The pale top of `system` is its own light token, --system-soft (the kit's glass and screens): mixed
 * toward the warm paper, the blue would turn grey. Other colours have no such token and are mixed.
 */
function islandFaces(m: IsoMaterial): Faces {
  if (typeof m !== "string" || m === "concrete" || m === "paper" || m === "ground") return faces(m);
  const t = `--${m}`;
  const top = m === "system" ? "var(--system-soft)" : mixVar(t, "--paper", PALE_TOP);
  return { top, left: mixVar(t, "--paper", SIDE_LIGHT), right: `var(${t})` };
}

export interface IslandOpts {
  /** Its corner nearest the back, and its size across (x) and down (y), in the units of the grid it stands on. */
  x: number;
  y: number;
  w: number;
  d: number;
  /** Its thickness in grid units. */
  h: number;
  /** Units it is sunk below the grid's z = 0 (default 0: it stands on z = 0). */
  drop?: number;
  /**
   * A kit material (iso.ts). Default "system". A colour name gives a pale top and the colour down the sides (so a
   * person in that colour still stands out on it); concrete, paper, ground and triplets look as on any block.
   */
  material?: IsoMaterial;
  /** When it drops into place (isoTile's settle-in); before that it is at opacity 0. */
  at: number;
}

export interface Island extends IsoPart {
  /** A copy of the grid the slab stands on, moved up to the slab's top: draw on it what stands on the slab. */
  f: IsoFrame;
  /** iso(f, x, y, z): the stage point over (x, y) of the slab, `z` units (default 0) above its top. */
  P(x: number, y: number, z?: number): Pt;
}

/**
 * A slab standing on z = 0 of `f` (lowered by `drop`), drawn by isoTile with its stepped shadow, its rim and its
 * settle-in at `at`. Before `at` the slab is hidden by opacity, which hides the blocks inside it too, for the eye and
 * for the deck's check alike. Its `box` is the slab without its shadow. Points on its top face come from `P`; a board,
 * a block or a person stands on it when drawn on `f`.
 */
export function island(f: IsoFrame, o: IslandOpts): Island {
  if (!(o.w > 0 && o.d > 0 && o.h > 0)) throw new Error(`props.island: w, d and h must be above 0, got w ${o.w}, d ${o.d}, h ${o.h}`);
  const zp = zPx(f);
  const ground: IsoFrame = { ...f, oy: f.oy + (o.drop ?? 0) * zp };
  const slab = isoTile(ground, { x: o.x, y: o.y, w: o.w, d: o.d, h: o.h, material: islandFaces(o.material ?? "system"), at: o.at });
  const top: IsoFrame = { ...ground, oy: ground.oy - o.h * zp };
  return { ...slab, f: top, P: (x, y, z = 0) => iso(top, x, y, z) };
}

// ---- the board ----------------------------------------------------------------------------------------------------

/** Grid units: how deep the panel is, and a leg's footprint. */
const BOARD_D = 0.14;
const LEG = { w: 0.12, d: 0.1 } as const;
/** The panel's faces: grey on its top edge, ink on the lit side round the screen, ink toward night on the end. */
const BOARD_FACES: Faces = { top: mixVar("--ink", "--paper", 0.3), left: "var(--ink)", right: mixVar("--ink", "--night", 0.5) };
/**
 * Measures of the page, in its own px (the skew leaves them as they are). bezel: the ink margin; band: the system-blue
 * rule on top of the heading; titlePx: the heading's type size; row, gap: a row's height and the space under it;
 * inset: how far rows stay in from the screen's sides; dot, dotIn: the status dot's size and its distance from the
 * row's left end; bar: the height of a grey bar.
 */
const SCREEN = { bezel: 10, band: 6, titlePx: 30, row: 24, gap: 5, inset: 8, dot: 14, dotIn: 8, bar: 9 } as const;
/** The grey bars of a row, as shares of the room right of the dot: they vary, so the rows read as different entries. */
const BARS = [0.66, 0.5, 0.74, 0.58, 0.7, 0.46] as const;
/** How far a row climbs as it comes on, px of the page. */
const ROW_RISE = 12;
/** The board's build, in seconds from `at`: each leg's rise, then the board's, then the screen fades on. */
const BUILD = { leg: 0.3, slabAt: 2 * BEAT.stagger, slab: BEAT.pop, face: RISE.dur / 2 } as const;
/** notice(): the mark sweeps across the row. settle(): the dot turns, then the mark fades. */
const NOTICE = RISE.dur;
const SETTLE = { turn: RISE.dur, fade: BEAT.exit } as const;
const SETTLE_DUR = SETTLE.turn + SETTLE.fade;
/** The mark: amber, the system's own attention (STYLE.md §2), laid over the paper of the row. */
const MARK = mixVar("--paper", "--auto", 0.45);

export interface BoardOpts {
  /** Grid units on `f`: (x, y) is the footprint corner with the least x and y, `w` how far the panel runs along x. */
  x: number;
  y: number;
  w: number;
  /** Grid units of clear space under the panel. */
  leg: number;
  /** How many rows, and the starting colour of each one's dot, top first: "--ok" style token names or CSS colours. */
  rows: string[];
  /** The heading, set at 30 px in a 45 px line box. Its box is the screen's width, so a word that does not fit
   *  spills past it, and that is what the deck's check reports. */
  title: string;
  /** When the legs start to rise. The last row has come on about 1.3 s later, plus RISE.each for each row after the
   *  first. */
  at: number;
}

export interface Board {
  /** SVG group of the iso blocks. Scenes usually keep it with the rest of the diorama. */
  body: SVGGElement;
  /** HTML holder of the page, anchored at the stage point the page skews from. It has to sit above `body` in the
   *  stacking order; people meant to stand before the board go above it. */
  face: HTMLDivElement;
  /** Paused build timeline; place(tl, board, 0) puts it on a step. */
  tl: Timeline;
  /** Stage rectangle around legs and panel, from iso maths; the page never leaves it. */
  box: Box;
  /** Maps page fractions to the stage: u = 0..1 from the page's left edge to its right, v = 0..1 from top to bottom. */
  at(u: number, v: number): Pt;
  /** Where row `i`'s centre line falls as a v fraction; at(1, rowV(i)) aims a path out of that row's right end. */
  rowV(i: number): number;
  /** Where row `i`'s status dot is centred, in stage px. */
  dot(i: number): Pt;
  /** At `at` on `tl`, an amber highlight wipes over row `i`, left to right, and holds. */
  notice(tl: Timeline, i: number, at: number): void;
  /** At `at` on `tl`, row `i`'s dot blends to colour `to` (token name or CSS colour); after that, a highlight left
   *  on the row fades out. */
  settle(tl: Timeline, i: number, at: number, to: string): void;
}

/** A colour `t` of the way from `a` to `b`, any two CSS colours, written as mixVar() writes a mix; a or b at the ends. */
function between(a: string, b: string, t: number): string {
  const p = Math.round(clamp(t) * 1000) / 10;
  if (p <= 0) return a;
  if (p >= 100) return b;
  return `color-mix(in oklab, ${a}, ${b} ${p}%)`;
}

/**
 * Where time `at` of `tl` falls on the clock of the outermost timeline `tl` sits in, through each parent's start time
 * and speed. Calls on one row are put in this order when the row is drawn, so it holds whatever timelines they went
 * on and in whatever order they were made.
 */
function clockOf(tl: Timeline, at: number): number {
  let t = at;
  for (let a: Timeline | null = tl; a; a = a.parent) t = a.startTime() + t / (a.timeScale() || 1);
  return t;
}

/** One notice() or settle() on a row: its own channel counts seconds into it, so each call is a pure function of time. */
interface RowCall { kind: "notice" | "settle"; tl: Timeline; at: number; n: number; to: string; s: { v: number } }

/**
 * Builds a status board on z = 0 of `f`. Nothing about its height is an option: the page needs bezel, heading and
 * one row step per entry in `rows`, and the panel is made exactly that many px tall. Timing from `at`: legs extrude
 * BEAT.stagger apart, the panel extrudes on top, the page fades in, then rowsIn() brings the rows up RISE.each apart.
 *
 * Why the page's text keeps its size: the skew, matrix(1, 0.5, 0, 1, 0, 0), only adds half of each px of x to y,
 * which is the slope of the grid's x axis, and has determinant 1. The deck's check scales a font size by the root of
 * that determinant, so it sees a 30 px heading as 30 px, the same as the eye does down the page.
 *
 * notice() and settle() may go on any timeline, at any time, before, during or after the build, as often as needed.
 * The calls on one row are applied in the order they start on the slide's clock (the outermost timeline), and those
 * that start together in the order they were made; so a settle after a notice lifts its mark, a notice after a settle
 * lays a new one, and a second settle turns the dot on from the colour the first left it. Throws on a row that is not
 * there, an empty `rows`, a `w` that is not above 0 or a `leg` below 0.
 */
export function board(ctx: TextCtx, f: IsoFrame, o: BoardOpts): Board {
  const n = o.rows.length;
  if (n === 0) throw new Error("props.board: a board needs at least one row");
  if (!(o.w > 0 && o.leg >= 0)) throw new Error(`props.board: w must be above 0 and leg at least 0, got w ${o.w}, leg ${o.leg}`);
  const S = SCREEN;
  const head = S.band + lineBox(S.titlePx);
  const W = o.w * f.u;
  const H = 2 * S.bezel + head + n * (S.row + S.gap) + S.gap;
  // the board is as tall, in grid units, as the page is in px
  const h = H / zPx(f);
  const tl = tl0();

  // ---- the legs and the panel: iso blocks that extrude in ----------------------------------------------------------------
  const inset = Math.min(0.3, o.w * 0.12);
  const legs = [o.x + inset, o.x + o.w - inset - LEG.w].map((lx) =>
    isoBlock(f, { x: lx, y: o.y + (BOARD_D - LEG.d) / 2, w: LEG.w, d: LEG.d, h: o.leg, material: "ink", edge: false }));
  const slab = isoBlock(f, { x: o.x, y: o.y, z: o.leg, w: o.w, d: BOARD_D, h, material: BOARD_FACES, edge: false });
  legs.forEach((l, i) => l.rise(tl, o.at + i * BEAT.stagger, BUILD.leg));
  slab.rise(tl, o.at + BUILD.slabAt, BUILD.slab);
  const body = svgEl("g", { class: "kp-board" });
  body.append(...legs.map((l) => l.el), slab.el);
  const parts = [...legs, slab].map((b) => b.box);
  const bx = Math.min(...parts.map((b) => b.x)), by = Math.min(...parts.map((b) => b.y));
  const box = { x: bx, y: by, w: Math.max(...parts.map((b) => b.x + b.w)) - bx, h: Math.max(...parts.map((b) => b.y + b.h)) - by };

  // ---- the page: W × H px of HTML, skewed into place from an anchor at the top left of the panel's lit side -----------
  const corner = iso(f, o.x, o.y + BOARD_D, o.leg + h);
  const face = htmlEl("div", `position:absolute;left:${n3(corner.x)}px;top:${n3(corner.y)}px;width:0;height:0`, "kp-board-face");
  const page = htmlEl("div", `position:absolute;left:0;top:0;width:${n3(W)}px;height:${n3(H)}px;transform-origin:0 0;`
    + "transform:matrix(1, 0.5, 0, 1, 0, 0)", "kp-board-page");
  const screen = htmlEl("div", `position:absolute;inset:${S.bezel}px;background:var(--system-soft);border-radius:6px;overflow:hidden`, "kp-board-screen");
  const band = htmlEl("div", `position:absolute;left:0;right:0;top:0;height:${head}px;box-sizing:border-box;`
    + `background:var(--paper);border-top:${S.band}px solid var(--system)`, "kp-board-head");
  // a fixed width: a title too long for the screen runs out of its own box, where the deck's check sees it
  const title = textLine(ctx, o.title, `position:absolute;left:14px;right:14px;top:0;${TEXT.name}`);
  title.classList.add("kp-board-title");
  band.append(title);
  screen.append(band);
  const rowTop = (i: number) => head + S.gap + i * (S.row + S.gap);
  // the bars start 12 px right of the dot and stop at least 14 px short of the row's right end
  const barX = S.dotIn + S.dot + 12;
  const room = W - 2 * S.bezel - 2 * S.inset - barX - 14;
  const rows = o.rows.map((tone, i) => {
    const row = htmlEl("div", `position:absolute;left:${S.inset}px;right:${S.inset}px;top:${rowTop(i)}px;height:${S.row}px;`
      + "background:var(--paper);border-radius:7px;overflow:hidden", "kp-board-row");
    const mark = htmlEl("div", `position:absolute;inset:0;background:${MARK};transform-origin:0 50%`, "kp-board-mark");
    const dot = htmlEl("div", `position:absolute;left:${S.dotIn}px;top:${(S.row - S.dot) / 2}px;width:${S.dot}px;height:${S.dot}px;`
      + `border-radius:50%;background:var(--kp-dot);--kp-dot:${cssColor(tone)}`, "kp-board-dot");
    const bar = htmlEl("div", `position:absolute;left:${barX}px;top:${(S.row - S.bar) / 2}px;`
      + `width:${n3(room * BARS[i % BARS.length]!)}px;height:${S.bar}px;border-radius:${S.bar / 2}px;`
      + "background:color-mix(in srgb, var(--ink) 26%, transparent)", "kp-board-bar");
    row.append(mark, dot, bar);
    screen.append(row);
    return { row, mark, dot, tone: cssColor(tone), calls: [] as RowCall[] };
  });
  page.append(screen);
  face.append(page);

  // ---- the build of the screen ---------------------------------------------------------------------------------------
  const faceOn = o.at + BUILD.slabAt + BUILD.slab;
  const seen = fader(face, 0);
  tl.to(seen, { v: 1, duration: BUILD.face, ease: EASE.enter }, faceOn);
  hideRows(rows.map((r) => r.row), ROW_RISE);
  rowsIn(tl, rows.map((r) => r.row), faceOn + BUILD.face);

  // ---- a row's state: every call on it, in clock order, folded into one mark and one dot colour --------------------------
  const enter = gsap.parseEase(EASE.enter), move = gsap.parseEase(EASE.move), exit = gsap.parseEase(EASE.exit);
  let made = 0;
  const draw = (r: (typeof rows)[number]) => {
    const calls = [...r.calls].sort((a, b) => clockOf(a.tl, a.at) - clockOf(b.tl, b.at) || a.n - b.n);
    // the mark: how far it reaches across the row, and how opaque it is
    let reach = 0, alpha = 0, colour = r.tone;
    for (const c of calls) {
      const s = c.s.v;
      if (!(s > 0)) continue;
      if (c.kind === "notice") {
        // a new mark sweeps in over whatever is left of an older one
        reach = Math.max(reach * alpha, enter(clamp(s / NOTICE)));
        alpha = 1;
      } else {
        colour = between(colour, c.to, move(clamp(s / SETTLE.turn)));
        alpha *= 1 - exit(clamp((s - SETTLE.turn) / SETTLE.fade));
      }
    }
    const shown = reach * alpha > 0.001;
    r.mark.style.transform = `scaleX(${n3(shown ? reach : 0)})`;
    r.mark.style.opacity = n3(shown ? alpha : 0);
    r.mark.style.visibility = shown ? "inherit" : "hidden";
    // through a custom property: settle() writes color-mix() values, which a colour property of happy-dom refuses
    r.dot.style.setProperty("--kp-dot", colour);
  };
  rows.forEach(draw);
  const rowOf = (i: number) => {
    const r = Number.isInteger(i) ? rows[i] : undefined;
    if (!r) throw new Error(`props.board: no row ${i} (the board has rows 0 to ${n - 1})`);
    return r;
  };
  const call = (kind: RowCall["kind"], t: Timeline, i: number, at: number, dur: number, to = "") => {
    const r = rowOf(i);
    const s = channel(0, () => draw(r));
    r.calls.push({ kind, tl: t, at, n: made++, to, s });
    t.to(s, { v: dur, duration: dur, ease: EASE.linear }, at);
  };

  preroll(tl);
  const pageX = (px: number) => corner.x + px;
  const pageY = (px: number, py: number) => corner.y + px * 0.5 + py;
  const rowMid = (i: number) => S.bezel + rowTop(i) + S.row / 2;
  return {
    body, face, tl, box,
    at: (u, v) => ({ x: pageX(u * W), y: pageY(u * W, v * H) }),
    rowV(i) {
      rowOf(i);
      return rowMid(i) / H;
    },
    dot(i) {
      rowOf(i);
      const px = S.bezel + S.inset + S.dotIn + S.dot / 2;
      return { x: pageX(px), y: pageY(px, rowMid(i)) };
    },
    notice(t, i, at) { call("notice", t, i, at, NOTICE); },
    settle(t, i, at, to) {
      if (!to) throw new Error("props.board: settle needs a colour to turn the dot to");
      call("settle", t, i, at, SETTLE_DUR, cssColor(to));
    },
  };
}
