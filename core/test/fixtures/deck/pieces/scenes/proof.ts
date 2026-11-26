// Screenshot prints on one slide, in two presses:
//   claim   on the left, a note that says Brimble is already running at Harbour Court, and the caretaker on a pad
//           under it
//   proof   on the right, two prints rise one after the other, each lying a little turned: the pump list on a desktop
//           and an alert on a phone; then an ink pill under them says where the screens were taken
// Nothing is drawn on the right half before the second press: no empty frame waits there.
// Everything prints.lay draws, turned corners and shadows too, stays inside the box it is given, so the pill goes under
// that box; the rest is placed from ctx.content.
import {
  RISE, character, diagram, htmlEl, paper, prints, schedule, svgLayer, type SlideCtx,
} from "../../../../../src/deck/index.ts";
import screenSvg from "../../gallery/assets/screen.svg";
import mechanicSvg from "../../gallery/assets/icons/mechanic-medium.svg";
import phoneSvg from "../assets/phone-screen.svg";

const T = {
  head: "Running at Harbour Court",
  pumps: "62 pumps in two buildings",
  first: "The hottest pump comes first",
  alert: "Its alert reaches the caretaker",
  taken: "Taken from the pilot in March",
};
export const texts = Object.values(T);

/**
 * The build gives an .svg import as its markup, and an `<img>` wants a URL: so the fixture, whose two screens are
 * drawn as svg, hands them over as data URLs. A deck's real screenshots are .png files, whose import is a URL already.
 */
const asUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const C = ctx.content;
  /** The left column takes the claim; the prints take the rest of the width, this far to its right. */
  const LEFT = 560, SPLIT = 72;
  /** Room kept under the prints for the pill: its body, its drop and the air above it. */
  const PILL_ROOM = 54 + 6 + 26;

  const world = svgLayer(root, ctx.size, "k-layer proof-world");
  const ui = htmlEl("div", "position:absolute;left:0;top:0", "proof-ui");
  root.append(ui);
  const s = schedule(["claim", "proof"] as const);

  // ---- claim: the note, and the caretaker on a pad under it ---------------------------------------------------------
  const note = paper.note(ctx, { x: C.x, y: C.y, w: LEFT, head: T.head, lines: [T.pumps, T.first, T.alert], bar: "--system" });
  /** The figure's height, the pad it stands on, and the room the pad's long shadow takes under it. */
  const FIG = 250, PAD = { size: 2.4, u: 64, material: "paper" } as const, PAD_SHADOW = 40;
  // how far the pad reaches under its top face's middle, from a pad that is never mounted
  const probe = diagram.pad({ x: 0, y: 0 }, PAD).box;
  const under = probe.y + probe.h + PAD_SHADOW;
  // the figure and its pad centred down the room under the note
  const top = C.y + note.h + paper.SHEET_SHADOW.y;
  const at = { x: C.x + LEFT / 2, y: top + (C.y + C.h - top - (FIG + 4 + under)) / 2 + FIG + 4 };
  const pad = diagram.pad(at, PAD);
  pad.el.append(character(mechanicSvg, { x: at.x, y: at.y - 4, size: FIG, eyes: false, outline: 3.5, shadow: "contact" }).el);
  world.append(pad.el);
  s.on("claim", (tl) => {
    note.show(tl, 0.05);
    pad.show(tl, 0.05 + RISE.each * 3);
  });

  // ---- proof: the two prints, then the pill under them -----------------------------------------------------------------
  const box = { x: C.x + LEFT + SPLIT, y: C.y, w: C.w - LEFT - SPLIT, h: C.h - PILL_ROOM };
  const shots = prints.lay([
    { src: asUrl(screenSvg), w: 1600, h: 900, kind: "desktop" },
    { src: asUrl(phoneSvg), w: 390, h: 844, kind: "phone" },
  ], box);
  const taken = paper.pill(ctx, T.taken, { cx: box.x + box.w / 2, y: box.y + box.h + 26, tone: "ink" });
  ui.append(note.el, shots.el, taken.el);
  s.on("proof", (tl) => {
    shots.show(tl, 0.05);
    taken.show(tl, 0.05 + RISE.each + RISE.dur);
  });
  return s.done();
}
