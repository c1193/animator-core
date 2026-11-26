// The paper pieces on one slide, in three columns that build one per press:
//   now     how the estate's pumps are looked after today: a banner with a chip, a note on shaded paper, an ink pill
//   watch   what the service does instead: a blue banner with an ink chip, a numbered note in two columns under a
//           head, a roster of who and what takes part (gallery icons as pictures), a blue pill under it
//   price   the monthly charge: a card that names the plan, the bill hanging from it (rows drawn in, a sum line,
//           the total), a dashed pill pointing down at a dashed bill for an extra that may not be needed
// Everything is placed in stage px from ctx.content; heights come from the pieces' own maths (noteH, rosterH, billH).
import {
  TEXT, character, hideRows, htmlEl, lineBox, paper, rowsIn, schedule, svgEl, textLine,
  type SlideCtx,
} from "../../../../../src/deck/index.ts";
import bellSvg from "../../gallery/assets/icons/bell.svg";
import mechanicSvg from "../../gallery/assets/icons/mechanic-medium.svg";
import sensorSvg from "../../gallery/assets/icons/satellite-antenna.svg";

const T = {
  now: "Today", weekly: "Once a week",
  onFoot: "A caretaker on foot",
  walks: "Walks to every pump room",
  book: "Writes the readings in a book",
  dry: "Finds a fault when the taps run dry",
  nights: "9 of 14 breakdowns at night",
  brimble: "With Brimble", pumps: "Every pump",
  steps: "How an alert travels",
  sense: "Sense", compare: "Compare", alert: "Alert", repair: "Repair",
  sensor: "A sensor on each pump",
  message: "One message per fault",
  duty: "The caretaker on duty",
  before: "fixes it before it stops",
  every: "Every ten minutes",
  plan: "Watch and repair",
  alerts: "Sensor and alerts", p40: "40",
  check: "Yearly pump check", p15: "15",
  fix: "Repair within 48 hours", p10: "10",
  month: "Per pump and month", p65: "65",
  spare: "Spare pump on site", p45: "+45",
  ifAsked: "Only if you ask",
};
export const texts = [...Object.values(T), "1", "2", "3", "4"];

/** A gallery icon as a still sticker `h` px tall, centred in a square svg box `h` + 8 px across (room for its outline). */
function sticker(svg: string, h: number): SVGSVGElement {
  const pad = 4;
  const s = svgEl("svg", { width: h + 2 * pad, height: h + 2 * pad, viewBox: `${-h / 2 - pad} ${-h - pad} ${h + 2 * pad} ${h + 2 * pad}` });
  s.style.cssText = "display:block;overflow:visible";
  s.append(character(svg, { x: 0, y: 0, size: h, eyes: false, outline: 3, shadow: "none" }).el);
  return s;
}

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const C = ctx.content;
  const GAP = 54;
  const W = (C.w - 2 * GAP) / 3;
  const X = [0, 1, 2].map((i) => C.x + i * (W + GAP));
  const ui = htmlEl("div", "position:absolute;left:0;top:0", "pieces-ui");
  root.append(ui);
  const s = schedule(["now", "watch", "price"] as const);

  // ---- now: a banner, the note under it, and an ink pill under that -----------------------------------------------------
  const b1 = paper.banner(ctx, { x: X[0]!, y: C.y, name: T.now, chip: T.weekly });
  const n1 = paper.note(ctx, {
    x: X[0]!, y: C.y + b1.h + 14, w: W, head: T.onFoot, lines: [T.walks, T.book, T.dry], bar: "--ink-soft", fill: "--paper-shade",
  });
  const n1Y = C.y + b1.h + 14;
  const nights = paper.pill(ctx, T.nights, { cx: X[0]! + W / 2, y: n1Y + n1.h + 30, tone: "ink", tail: "up" });
  ui.append(b1.el, n1.el, nights.el);
  s.on("now", (tl) => {
    b1.show(tl, 0.05);
    n1.show(tl, 0.3);
    nights.show(tl, 0.8);
  });

  // ---- watch: a banner, a numbered note, a roster and a pill ------------------------------------------------------------
  const b2 = paper.banner(ctx, { x: X[1]!, y: C.y, name: T.brimble, chip: T.pumps, tone: "system" });
  const n2 = paper.note(ctx, {
    x: X[1]!, y: C.y + b2.h + 14, w: W, head: T.steps, lines: [T.sense, T.compare, T.alert, T.repair], nums: true, cols: 2, bar: "--system",
  });
  const rosterY = C.y + b2.h + 14 + n2.h + 22;
  const people = paper.roster(ctx, {
    x: X[1]!, y: rosterY, w: W, bar: "--system",
    rows: [
      // 34 px stickers in 42 px boxes: as tall as a one-line entry, as wide as the picture column
      { pic: sticker(sensorSvg, 34), lines: [T.sensor] },
      { pic: sticker(bellSvg, 34), lines: [T.message] },
      { pic: sticker(mechanicSvg, 34), lines: [T.duty, T.before] },
    ],
  });
  const ten = paper.pill(ctx, T.every, { cx: X[1]! + W / 2, y: rosterY + people.h + 30, tone: "system", tail: "up" });
  hideRows(people.rows);
  ui.append(b2.el, n2.el, people.el, ten.el);
  s.on("watch", (tl) => {
    b2.show(tl, 0.05);
    n2.show(tl, 0.3);
    people.show(tl, 0.55);
    rowsIn(tl, people.rows, 0.75);
    ten.show(tl, 1.25);
  });

  // ---- price: the plan, its bill, and an extra that may not come --------------------------------------------------------
  // one line of 30 px text: as tall as a one-line note at that size
  const head = paper.card({ x: X[2]!, y: C.y, w: W, h: paper.noteH(1, { px: 30 }) });
  // the plan's name centred over the bill, as a receipt's heading
  head.inner.style.cssText += ";display:flex;justify-content:center";
  head.inner.append(textLine(ctx, T.plan, TEXT.name));
  const right = (t: string, css: string) => {
    const el = textLine(ctx, t, css);
    el.style.marginLeft = "auto";
    return el;
  };
  const line = lineBox(28);
  const items = [
    paper.row(line, textLine(ctx, T.alerts, TEXT.body), right(T.p40, TEXT.strong)),
    paper.row(line, textLine(ctx, T.check, TEXT.body), right(T.p15, TEXT.strong)),
    paper.row(line, textLine(ctx, T.fix, TEXT.body), right(T.p10, TEXT.strong)),
  ];
  const sum = paper.rule({ strong: true, above: 10, below: 6 });
  const total = paper.row(lineBox(40), textLine(ctx, T.month, TEXT.strong), right(T.p65, TEXT.big));
  const TUCK = 30;
  const mainY = C.y + head.h - TUCK;
  const main = paper.bill({ x: X[2]! + 10, y: mainY, w: W - 20, tuck: TUCK, content: 3 * line + sum.h + lineBox(40) });
  main.inner.append(...items, sum.el, total);
  hideRows([...items, total]);

  const ifAskedY = mainY + main.h + 26;
  const ifAsked = paper.pill(ctx, T.ifAsked, { cx: X[2]! + W / 2, y: ifAskedY, dashed: true, tail: "down" });
  const extra = [
    paper.row(line, textLine(ctx, T.spare, TEXT.body), right(T.p45, TEXT.strong)),
    paper.row(line, textLine(ctx, T.month, TEXT.soft)),
  ];
  const between = paper.rule();
  // past the tail's tip, 13 px of air before the bill it points at
  const maybeY = ifAskedY + ifAsked.h + ifAsked.reach + 13;
  const maybe = paper.bill({ x: X[2]! + 10, y: maybeY, w: W - 20, content: 2 * line + between.h, dashed: true });
  maybe.inner.append(extra[0]!, between.el, extra[1]!);
  // the bills under the card they hang from
  ui.append(main.el, maybe.el, head.el, ifAsked.el);
  s.on("price", (tl) => {
    head.show(tl, 0.05);
    main.show(tl, 0.3);
    const last = rowsIn(tl, items, 0.55);
    sum.draw(tl, last + 0.25);
    rowsIn(tl, [total], last + 0.5);
    ifAsked.show(tl, last + 0.9);
    maybe.show(tl, last + 1.15);
    between.draw(tl, last + 1.4);
  });
  return s.done();
}
