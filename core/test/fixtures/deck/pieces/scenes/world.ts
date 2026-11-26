// The iso form on one slide: Harbour Court's grounds as a concrete plate with a housing block, Brimble as a blue island
// raised on it, and on the island a board where each pump of the estate has a row. Three presses:
//   estate   the plate, the island, the board and its rows; Brimble's engineer by the board, the caretaker out on the
//            grounds; on the left a blue banner names the service and the note's first line says what the board is
//   alert    a row turns hot: the board marks it, and a dashed amber path (Brimble acts by itself, so nobody on the
//            slide wears amber) carries the alert to the caretaker; the note's second line
//   fixed    the row's dot turns green and the mark lifts; the caretaker hops; the note's third line
// The paper takes a column on the left, the world the rest of ctx.content. The plate's grids come from frames(); the
// board and the engineer stand on the island's grid (its `f` and `P`), the block, the trees and the caretaker on the
// plate's.
import {
  RISE, arrowPath, cast, character, hideRows, htmlEl, iso, isoBuilding, isoScene, isoTree, mixVar, paper, place, props,
  rowsIn, schedule, svgLayer, travel, type SlideCtx,
} from "../../../../../src/deck/index.ts";
import bellSvg from "../../gallery/assets/icons/bell.svg";
import phoneSvg from "../../gallery/assets/icons/mobile-phone.svg";
import wrenchSvg from "../../gallery/assets/icons/wrench.svg";

const T = {
  brimble: "Brimble", court: "Harbour Court",
  board: "Every pump on one board",
  calls: "A hot pump calls the caretaker",
  fixed: "Fixed before the taps run dry",
  pumps: "Pumps",
};
export const texts = Object.values(T);

/** The row of the pump that runs hot, and the rows' dots before it does (all well). */
const HOT = 2;
const ROWS = ["--ok", "--ok", "--ok", "--ok"];
/** The phone's amber keys turned blue: on this slide amber is the system's path and nothing else. */
const PHONE = { "#e9bc3f": "--system-soft", "#c98a1e": mixVar("--system", "--paper", 0.45) };

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const C = ctx.content;
  /** The paper column's width. */
  const COL = 560;
  /** The plate, in grid units, and px per unit. */
  const PLATE = { w: 9.8, d: 6.2, h: 0.35 } as const;
  const U = 60;
  // the plate's right corner 10 px inside the content box; its middle low enough that the board clears the top of the box
  const fr = props.frames(C.x + C.w - 10 - (PLATE.w + PLATE.d) * U / 2, C.y + 380, U, PLATE.w, PLATE.d, PLATE.h);

  const world = svgLayer(root, ctx.size, "k-layer world-ground");
  const screens = htmlEl("div", "position:absolute;left:0;top:0", "world-screens");
  root.append(screens);
  const actors = svgLayer(root, ctx.size, "k-layer world-actors");
  const ui = htmlEl("div", "position:absolute;left:0;top:0", "world-ui");
  root.append(ui);
  const s = schedule(["estate", "alert", "fixed"] as const);

  // ---- estate: the plate, the island, the board -------------------------------------------------------------------------
  const ground = isoScene(fr.F, {
    plate: { ...fr.plate, material: "concrete", at: 0.05 },
    items: [
      isoBuilding(fr.Fi, { x: 6.7, y: 0.35, w: 2.6, d: 1.4, floors: 3, cols: 3, at: 0.45 }),
      isoTree(fr.Fi, { x: 9.45, y: 0.3, at: 0.6 }),
      isoTree(fr.Fi, { x: 7.7, y: 5.5, at: 0.7, scale: 0.85 }),
    ],
  });
  s.put("estate", world, ground);
  const brimble = props.island(fr.Fi, { x: 0.5, y: 2.5, w: 5.6, d: 3.2, h: 0.45, at: 0.35 });
  s.put("estate", world, brimble);
  const pumps = props.board(ctx, brimble.f, { x: 0.9, y: 2.8, w: 3.4, leg: 0.35, rows: ROWS, title: T.pumps, at: 0.7 });
  world.append(pumps.body);
  screens.append(pumps.face);
  s.on("estate", (tl) => place(tl, pumps, 0));

  // ---- the people: the engineer on the island, the caretaker out on the grounds -------------------------------------------
  const SIZE = 124;
  const engAt = brimble.P(4.8, 5.0);
  const engineer = cast.person({
    x: engAt.x, y: engAt.y, size: SIZE, side: cast.SIDE.ours, fig: "man", hair: "black",
    prop: { svg: wrenchSvg }, propSide: -1, at: 1.5,
  });
  const careAt = iso(fr.Fi, 8.9, 3.5);
  const caretaker = cast.person({
    x: careAt.x, y: careAt.y, size: SIZE, side: cast.SIDE.neutral, fig: "woman", hair: "brown",
    prop: { svg: phoneSvg, colors: PHONE }, at: 1.65,
  });

  // ---- the paper: a banner naming the service, a note that fills one line per press ---------------------------------------
  // the banner about a third of the way down, the note 18 px under it: the pair sits beside the island it explains
  const banner = paper.banner(ctx, { x: C.x, y: C.y + 230, name: T.brimble, chip: T.court, tone: "system" });
  const note = paper.note(ctx, {
    x: C.x, y: C.y + 230 + banner.h + 18, w: COL, lines: [T.board, T.calls, T.fixed], bar: "--system",
  });
  hideRows(note.rows);
  ui.append(banner.el, note.el);
  s.on("estate", (tl) => {
    banner.show(tl, 0.05);
    note.show(tl, 0.3);
    rowsIn(tl, [note.rows[0]!], 0.3 + RISE.each);
  });

  // ---- alert: the hot row is marked, and the board reaches the caretaker by itself -----------------------------------------
  const from = pumps.at(1.04, pumps.rowV(HOT));
  const to = { x: caretaker.box.x - 6, y: caretaker.box.y + 18 };
  const bell = character(bellSvg, { x: 0, y: 22, size: 44, eyes: false, outline: 3, shadow: "none" }).el;
  const path = travel(arrowPath(from, to, -0.28), { token: bell, at: 0.55, dur: 0.95, width: 5, head: true });
  actors.append(path.el);
  s.on("alert", (tl) => {
    pumps.settle(tl, HOT, 0.05, "--bad");
    pumps.notice(tl, HOT, 0.2);
    place(tl, path, 0);
    rowsIn(tl, [note.rows[1]!], 0.6);
  });

  // ---- fixed: the dot turns green, the mark lifts, the caretaker hops ------------------------------------------------------
  s.on("fixed", (tl) => {
    pumps.settle(tl, HOT, 0.1, "--ok");
    caretaker.hop(tl, 0.75);
    rowsIn(tl, [note.rows[2]!], 0.5);
  });

  // the actors layer is above the screens; within it the engineer, who is further back, goes in first
  s.put("estate", actors, engineer);
  s.put("estate", actors, caretaker);
  return s.done();
}
