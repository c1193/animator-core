// Fixture art scene, shown beside the figures of the `vignette` stats slide: a small picture of Brimble at Harbour
// Court made with the vignette helpers. On a blue slab, a board of the estate's pumps stands at the back; nearer the
// viewer stand the caretaker (the neutral side) and Brimble's engineer (our side's blue). No path and no amber.
// Every part is built complete (vignette.finished) and the picture comes on in the slide's first step, four groups
// one after another (vignette.riseIn): slab, board, caretaker, engineer.
// vignette.fit derives the frame from ctx.content, the box the slide gives its art, so the picture takes the room it
// is given, however wide and on whichever side; the people are sized in grid units, so they grow and shrink with it.
import { cast, iso, props, vignette, type IsoFrame, type SlideCtx } from "../../../../../src/deck/index.ts";

const T = { pumps: "Pumps" };
export const texts = Object.values(T);

/** The slab: grid units across (x), down (y), and thick. */
const SLAB = { w: 4.4, d: 2.6, h: 0.3 } as const;
/** The board on the slab's top: where its panel starts and how long it is, how tall its posts are (grid units), and
 *  one status colour per row. */
const PUMPS = { x: 0.4, y: 0.3, w: 3, leg: 0.45, rows: ["--ok", "--ok", "--ok"] };
/**
 * The board's page in px: 10 of bezel at top and bottom, a 6 px band and a 45 px heading, then three rows of 24, each
 * with 5 above it, and 5 under the last. props.board sets it in px, so it is this tall at every u.
 */
const PAGE = 163;
/** Where the two people stand on the slab's top (grid units), and their size in units of u. */
const CARETAKER = { x: 1.2, y: 2 };
const ENGINEER = { x: 3.7, y: 2.15 };
const SIZE = 1.9;
/** The largest u, px: at the default art size the picture stops growing well before it fills the column. */
const MAX_U = 70;

// ---- the picture's extent, grid units from the frame's origin (the slab's back corner, on the table) -----------------
const unit: IsoFrame = { ox: 0, oy: 0, u: 1 };
/** How far an isoTile's stepped shadow reaches past the slab's front corners: right, and down. */
const SHADOW = { right: 0.363, down: 0.66 };
const leftEdge = iso(unit, 0, SLAB.d).x;
const rightEdge = iso(unit, SLAB.w, 0).x + SHADOW.right;
// the highest of the slab's back corner and the board's panel at its posts' top; the page goes above that in px
const topEdge = Math.min(iso(unit, 0, 0, SLAB.h).y, iso(unit, PUMPS.x, PUMPS.y, SLAB.h + PUMPS.leg).y);
const bottomEdge = iso(unit, SLAB.w, SLAB.d).y + SHADOW.down;
const SPAN: vignette.Span = { w: rightEdge - leftEdge, h: bottomEdge - topEdge, left: -leftEdge, up: -topEdge };

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const box = ctx.content;
  // the page is the one part that does not scale: it is kept out of the box fit() sizes the rest in
  const F = vignette.fit({ x: box.x, y: box.y + PAGE, w: box.w, h: box.h - PAGE }, SPAN, MAX_U);
  const layer = vignette.stage(root, ctx.size, "court");

  const slab = vignette.finished(props.island(F, { x: 0, y: 0, ...SLAB, at: 0 }));
  const board = vignette.finished(props.board(ctx, slab.f, { ...PUMPS, title: T.pumps, at: 0 }));
  const size = SIZE * F.u;
  const caretaker = vignette.finished(cast.person({ ...slab.P(CARETAKER.x, CARETAKER.y), size, side: cast.SIDE.neutral, fig: "woman", at: 0 }));
  const engineer = vignette.finished(cast.person({ ...slab.P(ENGINEER.x, ENGINEER.y), size, side: cast.SIDE.ours, fig: "man", hair: "black", at: 0 }));

  return vignette.riseIn([
    vignette.group(layer.world, "court-slab", slab.el),
    // the board's posts and panel are SVG, its page HTML on the layer above: the two come on together
    [vignette.group(layer.world, "court-board", board.body), vignette.wrap(layer.faces, "court-page", board.face)],
    // the caretaker stands further back than the engineer, so she is painted first
    vignette.group(layer.actors, "court-caretaker", caretaker.el),
    vignette.group(layer.actors, "court-engineer", engineer.el),
  ]);
}
