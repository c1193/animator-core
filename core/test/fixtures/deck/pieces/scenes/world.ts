// Fixture slide for props and cast together, in the invented Harbour Court estate. At the left, in a 560 px column, a
// banner and a three-line note. At the right, a concrete plate (frames) with a three-storey block and two trees on it;
// on the plate's left half a blue slab for Brimble (island); on the slab a "Pumps" board with four green rows (board).
// Brimble's engineer stands on the slab, the estate's caretaker on the concrete in front of the block. Colours: the
// engineer in our side's, the caretaker in the neutral side's; amber only on the path, its bell and the row's mark.
// Presses, one hold each:
//   estate   all of the above comes in; the note's first line
//   alert    row 2's dot turns red and the row is marked; a bell runs down a dashed path from the row to the caretaker;
//            the note's second line
//   fixed    row 2's dot turns green again and its mark fades; the caretaker hops; the note's third line
// Three holds rather than two: with the alert and the fix on one press, no still would show a marked row with its path,
// the state notice() is for, and the check would never see the mark at rest.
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
  // in front of the block's left corner and clear of it: her head has plain concrete behind it, not the block's door
  const careAt = iso(fr.Fi, 8.8, 4.9);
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

  // ---- alert (press 2): settle row HOT to --bad, notice it, draw the path from level with the row to above her head ------
  const from = pumps.at(1.04, pumps.rowV(HOT));
  // the arrow stops 24 px above the middle of her head, so her hop (0.16 of SIZE, about 20 px) stays under it; bowed out to
  // the right, the path crosses open concrete between the slab's corner and the block
  const to = { x: caretaker.box.x + caretaker.box.w / 2 - 14, y: caretaker.box.y - 24 };
  const bell = character(bellSvg, { x: 0, y: 22, size: 44, eyes: false, outline: 3, shadow: "none" }).el;
  const path = travel(arrowPath(from, to, -0.4), { token: bell, at: 0.55, dur: 0.95, width: 5, head: true });
  actors.append(path.el);
  s.on("alert", (tl) => {
    pumps.settle(tl, HOT, 0.05, "--bad");
    pumps.notice(tl, HOT, 0.2);
    place(tl, path, 0);
    rowsIn(tl, [note.rows[1]!], 0.6);
  });

  // ---- fixed (press 3): settle row HOT back to --ok, which also fades the mark; the caretaker hops ---------------------------
  s.on("fixed", (tl) => {
    pumps.settle(tl, HOT, 0.1, "--ok");
    caretaker.hop(tl, 0.75);
    rowsIn(tl, [note.rows[2]!], 0.5);
  });

  // painter's order inside `actors`: the engineer is deeper in the picture than the caretaker, so he is appended first
  s.put("estate", actors, engineer);
  s.put("estate", actors, caretaker);
  return s.done();
}
