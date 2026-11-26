// The flat diagram pieces on one slide: a repair at Harbour Court, read left to right, built in three presses.
//   call   the caretaker, standing on a paper pad, and the node that names him
//   book   a solid ink line (he books the visit himself) reaches the Brimble node, lower down; the bill for the
//          visit hangs under it, its rows coming in one by one
//   send   a dashed amber line (Brimble sends the crew on its own) climbs to the crew's node; their toolbox, on a
//          concrete pad, rises above it
// Three columns across ctx.content: the two side nodes level with each other, the middle one lower, so each line bends
// twice on its way across. The line comes first, then the node it points at (diagram.reveal). Heights come from the
// pieces' own maths (noteH, billH); the boxes the lines join are the nodes' own.
import {
  RISE, TEXT, character, diagram, elbow, hideRows, htmlEl, lineBox, mixVar, paper, rowsIn, schedule, svgEl, svgLayer,
  textLine, type SlideCtx,
} from "../../../../../src/deck/index.ts";
import mechanicSvg from "../../gallery/assets/icons/mechanic-medium.svg";
import sensorSvg from "../../gallery/assets/icons/satellite-antenna.svg";
import toolboxSvg from "../../gallery/assets/icons/toolbox.svg";

const T = {
  caretaker: "Caretaker on duty", phone: "Books a visit by phone",
  brimble: "Brimble", plans: "Plans the visit",
  visit: "Visit within 48 hours", included: "Included",
  seal: "New pump seal", p18: "18",
  repair: "This repair",
  crew: "Repair crew", nextDay: "On site the next day",
};
export const texts = Object.values(T);

/** A gallery icon as a still sticker `h` px tall, in a square svg box `h` + 8 px across (room for its outline). */
function sticker(svg: string, h: number): SVGSVGElement {
  const pad = 4;
  const s = svgEl("svg", { width: h + 2 * pad, height: h + 2 * pad, viewBox: `${-h / 2 - pad} ${-h - pad} ${h + 2 * pad} ${h + 2 * pad}` });
  s.style.cssText = "display:block;overflow:visible";
  s.append(character(svg, { x: 0, y: 0, size: h, eyes: false, outline: 3, shadow: "none" }).el);
  return s;
}

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const C = ctx.content;
  // three columns: the middle one takes the bill, the gaps take the lines' middle legs
  const SIDE = 420, MID = 580;
  const GAP = (C.w - 2 * SIDE - MID) / 2;
  const X = [C.x, C.x + SIDE + GAP, C.x + C.w - SIDE] as const;
  const W = [SIDE, MID, SIDE] as const;
  /** Every node holds two 28 px lines: as tall as a two-line note. */
  const NODE_H = paper.noteH(2);
  /** How much lower the middle node sits than the side ones. */
  const DROP = 100;
  /** A figure's height, and the pads they stand on (grid units, px per unit). */
  const FIG = 150;
  const PAD = { size: 1.4, u: 56 } as const;
  /** From the top of a side node up to the middle of its pad's top face. */
  const PAD_ABOVE = 96;

  // the bill's rows, so its height is known before anything is placed
  const line = lineBox(28);
  const right = (t: string, css: string) => {
    const el = textLine(ctx, t, css);
    el.style.marginLeft = "auto";
    return el;
  };
  const items = [
    paper.row(line, textLine(ctx, T.visit, TEXT.body), right(T.included, TEXT.strong)),
    paper.row(line, textLine(ctx, T.seal, TEXT.body), right(T.p18, TEXT.strong)),
  ];
  const sum = paper.rule({ strong: true, above: 10, below: 6 });
  const total = paper.row(lineBox(40), textLine(ctx, T.repair, TEXT.strong), right(T.p18, TEXT.big));
  const TUCK = 30;
  const billH = paper.billH(2 * line + sum.h + lineBox(40), { tuck: TUCK });

  // the whole picture, from the top of a figure to the foot of the bill, centred down the content box
  const tall = FIG + PAD_ABOVE + DROP + NODE_H - TUCK + billH;
  const Y_SIDE = C.y + (C.h - tall) / 2 + FIG + PAD_ABOVE;
  const Y_MID = Y_SIDE + DROP;

  // ---- layers, in paint order: the lines, the pads and what stands on them, then the paper -----------------------------
  const lines = svgLayer(root, ctx.size, "k-layer flow-lines");
  const world = svgLayer(root, ctx.size, "k-layer flow-world");
  const ui = htmlEl("div", "position:absolute;left:0;top:0", "flow-ui");
  root.append(ui);
  const s = schedule(["call", "book", "send"] as const);

  /** A node of two lines, a name over what it does, with an optional sticker before them. */
  const named = (i: 0 | 1 | 2, y: number, name: string, what: string, o: { tone?: "system"; pic?: SVGSVGElement } = {}) => {
    const n = diagram.node({ x: X[i], y, w: W[i], h: NODE_H, tone: o.tone });
    const words = htmlEl("div", "display:flex;flex-direction:column", "flow-words");
    words.append(textLine(ctx, name, `${TEXT.strong};color:${n.ink}`), textLine(ctx, what, `${TEXT.soft}${o.tone ? `;color:${n.ink}` : ""}`));
    if (o.pic) n.inner.append(o.pic);
    n.inner.append(words);
    return n;
  };
  /** A pad over the middle of side column `i`, with `figure` standing on it. */
  const stand = (i: 0 | 2, figure: string, size: number, material: "paper" | "concrete", colors?: Record<string, string>) => {
    const at = { x: X[i] + W[i] / 2, y: Y_SIDE - PAD_ABOVE };
    const p = diagram.pad(at, { ...PAD, material });
    p.el.append(character(figure, { x: at.x, y: at.y - 4, size, colors, eyes: false, outline: 3.5, shadow: "contact" }).el);
    world.append(p.el);
    return p;
  };

  // ---- call: the caretaker and his node -----------------------------------------------------------------------------------
  const caretaker = stand(0, mechanicSvg, FIG, "paper");
  const n1 = named(0, Y_SIDE, T.caretaker, T.phone);
  s.on("call", (tl) => {
    caretaker.show(tl, 0.05);
    n1.show(tl, 0.05 + RISE.each * 3);
  });

  // ---- book: an ink line to the Brimble node, and its bill ------------------------------------------------------------------
  const n2 = named(1, Y_MID, T.brimble, T.plans, { tone: "system", pic: sticker(sensorSvg, 64) });
  const booked = elbow(n1.box, n2.box);
  lines.append(booked.el);
  const bill = paper.bill({ x: X[1] + 10, y: Y_MID + NODE_H - TUCK, w: MID - 20, tuck: TUCK, content: 2 * line + sum.h + lineBox(40) });
  bill.inner.append(...items, sum.el, total);
  hideRows([...items, total]);
  s.on("book", (tl) => {
    const end = diagram.reveal(tl, booked, n2, 0.05);
    bill.show(tl, end - 0.15);
    const last = rowsIn(tl, items, end + 0.1);
    sum.draw(tl, last + 0.25);
    rowsIn(tl, [total], last + 0.5);
  });

  // ---- send: a dashed amber line up to the crew, and their toolbox ----------------------------------------------------------
  const n3 = named(2, Y_SIDE, T.crew, T.nextDay);
  // the system acts by itself: amber dashes (STYLE.md §2, §7)
  const sent = elbow(n2.box, n3.box, { color: "--auto", dashed: true });
  lines.append(sent.el);
  // the toolbox in the system's blue, not its own red (red means trouble)
  const toolbox = stand(2, toolboxSvg, 104, "concrete", { "#d5533f": "--system", "#a83d2d": mixVar("--system", "--ink", 0.35) });
  s.on("send", (tl) => {
    const end = diagram.reveal(tl, sent, n3, 0.05);
    toolbox.show(tl, end - 0.2);
  });

  // the bill under the node it hangs from
  ui.append(n1.el, bill.el, n2.el, n3.el);
  return s.done();
}
