// Iso props: ready-made parts of a diorama on the kit's 2:1 grid (iso.ts).
// - frames() works out where a plate's grid has to start for the plate's top face to be centred on a stage point.
// - island() draws a slab with isoTile and hands back a grid raised onto it, so a scene places things on the slab in
//   the same (x, y) units it used for the slab. Its material is the scene's choice; the kit gives it no meaning.
// - board() returns two things to mount: an SVG group of three iso blocks (two ink posts and a thin panel) and an
//   HTML div. The div holds a page of px, a heading over a list of rows, each row a status dot and one bar, and a CSS
//   matrix maps that page onto the panel. notice() and settle() put changes to one row on any timeline.
// - boardH() is that page's height in px for a number of rows, known before any board is built.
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
  /** z = 0 at table height. isoTile/isoScene take it, with `plate`, to draw the plate. */
  F: IsoFrame;
  /** Same ox and u as F; oy smaller by h times the grid's z scale, which puts z = 0 at the height of the plate's
   *  upper face. */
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
  /** The input grid with oy shifted up by (h - drop) times its z scale, so that z = 0 is the slab's top surface. */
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
 * row's left end; bar: the height of the row's one bar.
 */
const SCREEN = { bezel: 10, band: 6, titlePx: 30, row: 24, gap: 5, inset: 8, dot: 14, dotIn: 8, bar: 9 } as const;
/**
 * The height in px of the page on a board with `rows` rows, which is also the height of the panel's lit side: a bezel
 * above and below, the heading under its band, and for each row a gap and the row, with one more gap under the last.
 * It is set in px, so it is the same at every grid unit; a scene sizing a picture with a board in it (vignette.fit)
 * takes it off the box. Throws on a count that is not a whole number above 0.
 */
export function boardH(rows: number): number {
  if (!(Number.isInteger(rows) && rows > 0)) throw new Error(`props.boardH: rows must be a whole number above 0, got ${rows}`);
  const S = SCREEN;
  return 2 * S.bezel + S.band + lineBox(S.titlePx) + rows * (S.row + S.gap) + S.gap;
}

/** Bar lengths as shares of the free width right of the dot, taken in turn by row index, so neighbours differ. */
const BARS = [0.66, 0.5, 0.74, 0.58, 0.7, 0.46] as const;
/**
 * Page px a row climbs while it comes on: half of RISE.px. The kit's full rise is 24 px, a whole row here (SCREEN.row),
 * so a row would start where the next one sits and the bottom row would start mostly below the screen's clipped edge.
 */
const ROW_RISE = RISE.px / 2;
/**
 * The build on `tl`, seconds. leg: each post's rise. It is not the 0.55 s isoBlock uses by default: a post is short and
 * thin, and at 0.3 s both are fully up (the second starts BEAT.stagger late) while the panel, starting at slabAt, is
 * less than half way through its BEAT.pop. face: the page's fade, half a RISE.
 */
const BUILD = { leg: 0.3, slabAt: 2 * BEAT.stagger, slab: BEAT.pop, face: RISE.dur / 2 } as const;
/** Seconds of one notice() (the mark's growth) and of a settle()'s two phases (dot colour, then mark opacity). */
const NOTICE = RISE.dur;
const SETTLE = { turn: RISE.dur, fade: BEAT.exit } as const;
const SETTLE_DUR = SETTLE.turn + SETTLE.fade;
/** The mark: amber, the system's own attention (STYLE.md §2), laid over the paper of the row. */
const MARK = mixVar("--paper", "--auto", 0.45);

export interface BoardOpts {
  /** Placement on `f`, grid units: the panel's footprint spans x .. x + w and y .. y + 0.14; the posts stand
   *  inside it. */
  x: number;
  y: number;
  w: number;
  /** Grid units of clear space under the panel. */
  leg: number;
  /** One string per row, from the top: the dot's first colour, read by cssColor() ("--bad" is var(--bad), a CSS
   *  colour is kept as written). The array's length is the row count. */
  rows: string[];
  /** The heading, set at 30 px in a 45 px line box. Its box is the screen's width, so a word that does not fit
   *  spills past it, and that is what the deck's check reports. */
  title: string;
  /** When the legs start to rise. The last row has come on about 1.3 s later, plus RISE.each for each row after the
   *  first. */
  at: number;
}

export interface Board {
  /** `g.kp-board`: the three `k-iso-block`s. The scene picks its SVG layer. */
  body: SVGGElement;
  /** `div.kp-board-face`: zero size, at the stage px of the panel's upper left front corner; the transformed page
   *  hangs from it. The scene picks its HTML layer, which must paint after `body`'s and before any part meant to
   *  overlap the board. */
  face: HTMLDivElement;
  /** Paused build timeline; place(tl, board, 0) puts it on a step. */
  tl: Timeline;
  /** Stage rectangle around legs and panel, from iso maths; the page never leaves it. */
  box: Box;
  /**
   * For aiming paths and pills: at(u, v) converts a spot given as fractions of the page (u of its width, v of its
   * height, from the upper left) to stage px, through the same matrix the page has; rowV(i) is the v of row i's
   * centre line, so at(1, rowV(i)) is level with row i on the page's right edge; dot(i) gives the stage px where
   * row i's status dot is centred. Plain arithmetic, so they hold before the board is built and while it is hidden.
   */
  at(u: number, v: number): Pt;
  rowV(i: number): number;
  dot(i: number): Pt;
  /**
   * Adds to `tl`, at `at`, a linear channel tween of NOTICE s (RISE.dur). From it row i's `kp-board-mark`, an amber
   * layer behind the dot and bar, takes scaleX from 0 to 1 about its left edge (EASE.enter) at full opacity, and
   * keeps it after the tween ends. Over a mark still showing, the extent is kept and the opacity is brought back to 1.
   */
  notice(tl: Timeline, i: number, at: number): void;
  /**
   * Adds to `tl`, at `at`, a linear channel tween of RISE.dur + BEAT.exit s. In its first RISE.dur the row's
   * `--kp-dot` is a color-mix() from the colour the dot had to `to` (a token name or CSS colour, EASE.move); in its
   * last BEAT.exit the mark's opacity is multiplied down to 0 (EASE.exit), after which the mark is hidden.
   */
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
 * on and in whatever order they were made. Sums of start times differ in the last bits (2.1 + 0.2 is not 2.3), so the
 * row rounds this to the microsecond before comparing.
 */
function clockOf(tl: Timeline, at: number): number {
  let t = at;
  for (let a: Timeline | null = tl; a; a = a.parent) t = a.startTime() + t / (a.timeScale() || 1);
  return t;
}

/** A row's mark: how far across the row it reaches (its scaleX) and its opacity. */
interface Mark { reach: number; alpha: number }
/** A mark whose extent times opacity is at or below this is not painted. */
const SHOWN = 0.001;
/** One notice() or settle() on a row: its own channel counts seconds into it, so each call is a pure function of time. */
interface RowCall { kind: "notice" | "settle"; tl: Timeline; at: number; dur: number; n: number; to: string; s: { v: number } }

/**
 * Builds a status board on z = 0 of `f`. Nothing about its height is an option: the page needs bezel, heading and
 * one row step per entry in `rows`, and the panel is made exactly that many px tall.
 *
 * `tl`, in seconds after `at`: posts at 0 and BEAT.stagger (BUILD.leg each); panel at 2 * BEAT.stagger (BEAT.pop);
 * page fade over BUILD.face from the panel's end; rowsIn() from the fade's end, rows RISE.each apart, ROW_RISE px.
 *
 * Why the page's text keeps its size: the skew, matrix(1, 0.5, 0, 1, 0, 0), only adds half of each px of x to y,
 * which is the slope of the grid's x axis, and has determinant 1. The deck's check scales a font size by the root of
 * that determinant, so it sees a 30 px heading as 30 px, the same as the eye does down the page.
 *
 * Row calls compose. Each keeps its own channel, and every redraw of the row sorts all its calls by their start on
 * the outermost timeline's clock (to the microsecond; equal starts by call order) and replays them from the row's
 * first state. A settle multiplies the mark's opacity down and mixes the dot on from whatever colour the calls before
 * it left. A notice reads the mark as the earlier calls had it at the notice's own start: if it was showing, the
 * notice keeps its extent and raises its opacity back to 1 over NOTICE; if not, it grows a new mark from the left. So
 * calls may go on any timeline, before, during or after the build, in any number and order, and the row is still a
 * pure function of the seek. Throws on a row that is not there, an empty `rows`, a `w` not above 0 or a `leg` below 0.
 */
export function board(ctx: TextCtx, f: IsoFrame, o: BoardOpts): Board {
  const n = o.rows.length;
  if (n === 0) throw new Error("props.board: a board needs at least one row");
  if (!(o.w > 0 && o.leg >= 0)) throw new Error(`props.board: w must be above 0 and leg at least 0, got w ${o.w}, leg ${o.leg}`);
  const S = SCREEN;
  const head = S.band + lineBox(S.titlePx);
  const W = o.w * f.u;
  const H = boardH(n);
  // the board is as tall, in grid units, as the page is in px
  const h = H / zPx(f);
  const tl = tl0();

  // ---- SVG: two ink posts and the panel block, each given rise() on tl ----------------------------------------------------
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

  // ---- HTML: a zero-size anchor at `corner`, and under it a W × H page transformed by matrix(1, 0.5, 0, 1, 0, 0) --------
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
  // the bar starts 12 px right of the dot and stops at least 14 px short of the row's right end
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

  // ---- a row's state: every call on it, in clock order, replayed into one mark and one dot colour ------------------------
  const enter = gsap.parseEase(EASE.enter), move = gsap.parseEase(EASE.move), exit = gsap.parseEase(EASE.exit);
  let made = 0;
  const draw = (r: (typeof rows)[number]) => {
    // each call's start on the slide's clock, to the microsecond, and the clock seconds one of its own seconds takes
    const calls = r.calls
      .map((c) => ({ c, start: Math.round(clockOf(c.tl, c.at) * 1e6) / 1e6, k: clockOf(c.tl, 1) - clockOf(c.tl, 0) }))
      .sort((a, b) => a.start - b.start || a.c.n - b.c.n);
    // seconds into call m at the moment call j starts, from the clock alone
    const into = (m: number, j: number) => {
      const a = calls[m]!, b = calls[j]!;
      return clamp((b.start - a.start) / (a.k || 1), 0, a.c.dur);
    };
    // the mark (extent across the row, opacity) the first `upto` calls make, call m being `sOf(m)` seconds in
    const was: Mark[] = [];
    const mark = (upto: number, sOf: (m: number) => number): Mark => {
      let reach = 0, alpha = 0;
      for (let j = 0; j < upto; j++) {
        const s = sOf(j);
        if (!(s > 0)) continue;
        if (calls[j]!.c.kind === "notice") {
          const grow = enter(clamp(s / NOTICE));
          const then = (was[j] ??= mark(j, (m) => into(m, j)));
          if (then.reach * then.alpha > SHOWN) {
            // a mark is showing as this notice starts: it keeps its extent and comes back to full opacity
            reach = Math.max(reach, grow);
            alpha = then.alpha + (1 - then.alpha) * grow;
          } else {
            reach = grow;
            alpha = 1;
          }
        } else {
          alpha *= 1 - exit(clamp((s - SETTLE.turn) / SETTLE.fade));
        }
      }
      return { reach, alpha };
    };
    const now = mark(calls.length, (m) => calls[m]!.c.s.v);
    let colour = r.tone;
    for (const { c } of calls) if (c.kind === "settle" && c.s.v > 0) colour = between(colour, c.to, move(clamp(c.s.v / SETTLE.turn)));
    const shown = now.reach * now.alpha > SHOWN;
    r.mark.style.transform = `scaleX(${n3(shown ? now.reach : 0)})`;
    r.mark.style.opacity = n3(shown ? now.alpha : 0);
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
    r.calls.push({ kind, tl: t, at, dur, n: made++, to, s });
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
