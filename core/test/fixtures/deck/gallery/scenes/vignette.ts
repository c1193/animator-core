// Gallery art scene: a small vignette built with the kit, shown in the art column of a classic slide (`art.scene`).
// The picture is the pitch in one look: a housing block with its pump house on one plate, and beside it a blue
// island (the service) where the caretaker stands. The sensor on the pump house notices that the pump runs hot and
// tells the caretaker by itself: a DASHED AMBER path (kit grammar: the system did it), with a bell riding along it.
// An art scene gets a SlideCtx whose `content` is the art box: everything is laid out from that box, so the same
// module fits any `art.size` and either side. One step: the layout plays it inside its own first step.
import {
  arrowPath, character, htmlEl, isoBlock, isoBuilding, isoScene, isoTile, isoTree, iso, label, place, steps, svgEl, svgLayer, travel,
  type IsoFrame, type SlideCtx,
} from "../../../../../src/deck/index.ts";
import bellSvg from "../assets/icons/bell.svg";
import dropSvg from "../assets/icons/droplet.svg";
import sensorSvg from "../assets/icons/satellite-antenna.svg";
import workerSvg from "../assets/icons/mechanic-medium.svg";

const T = { hot: "Pump 3 runs hot", told: "Caretaker knows" };
export const texts = Object.values(T);

/** The picture in iso units: 11.2 wide (x − y from −5 to 6.2) and about 10.4 tall, the block's roof and the lower name included. */
const SPAN = { w: 11.2, left: 5, up: 2.3, h: 10.4 };

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const B = ctx.content;
  // the largest unit at which the picture fits the box, centred in it
  const u = Math.min(B.w / SPAN.w, B.h / SPAN.h, 76);
  const F: IsoFrame = { ox: B.x + (B.w - SPAN.w * u) / 2 + SPAN.left * u, oy: B.y + (B.h - SPAN.h * u) / 2 + SPAN.up * u, u };
  const P = (x: number, y: number, z = 0) => iso(F, x, y, z);

  const world = svgLayer(root, ctx.size, "k-layer vg-world");
  const actors = svgLayer(root, ctx.size, "k-layer vg-actors");
  const ui = htmlEl("div", "position:absolute;left:0;top:0", "vg-ui");
  root.append(ui);

  // ---- the estate: a plate, the housing block, a lower wing, the pump house, trees -------------------------------
  const TOP = 0.35;                                // the plate's top face: everything on it stands at this height
  const G: IsoFrame = { ...F, oy: F.oy - TOP * u * 1.15 };   // the same grid, lifted onto the plate
  const house = isoBlock(G, { x: 3.95, y: 3.25, w: 1.4, d: 1.2, h: 0.8, material: "paper", rise: { at: 0.95 } });
  const roof = isoBlock(G, { x: 3.87, y: 3.17, z: 0.8, w: 1.56, d: 1.36, h: 0.14, material: "system", rise: { at: 1.25, dur: 0.3 } });
  const estate = isoScene(F, {
    plate: { x: 0, y: 0, w: 6, d: 5, h: TOP, at: 0.1 },
    items: [
      isoBuilding(G, { x: 0.6, y: 0.5, w: 2.3, d: 1.9, floors: 4, cols: 3, at: 0.5 }),
      isoBuilding(G, { x: 3.6, y: 0.4, w: 1.7, d: 1.5, floors: 2, cols: 2, at: 0.7 }),
      house, roof,
      isoTree(G, { x: 5.25, y: 2.3, at: 1.1 }),
      isoTree(G, { x: 0.3, y: 2.9, at: 1.2, scale: 1.2 }),
      isoTree(G, { x: 2.7, y: 4.25, at: 1.3 }),
    ],
  });
  // ---- the service: a blue island beside the estate --------------------------------------------------------------
  const isle = isoTile(F, { x: 6.9, y: 3.7, w: 2.0, d: 1.9, h: 0.3, material: "system", at: 1.15 });
  world.append(estate.el, isle.el);

  // ---- the actors --------------------------------------------------------------------------------------------------
  // the water: a drop with the kit's eyes, standing in front of the housing block
  const dropAt = iso(G, 1.5, 3.85);
  const drop = character(dropSvg, {
    x: dropAt.x, y: dropAt.y, size: u * 1.25, eyes: { y: 0.62, size: u * 0.13 }, mood: "worried", look: { dx: 0.8, dy: -0.3 },
    enter: { at: 1.5, kind: "drop" }, blinks: [2.1, 3.4], moods: [{ at: 3.25, mood: "happy" }], hops: [3.35],
  });
  // the sensor on the pump house roof
  const roofTop = iso(G, 4.65, 3.85, 0.94);
  const sensor = character(sensorSvg, { x: roofTop.x, y: roofTop.y + u * 0.1, size: u * 1.15, eyes: false, outline: 3, shadow: "none", enter: { at: 1.7, kind: "pop" }, shakes: [{ at: 2.15, dur: 0.35, amp: 3 }] });
  // the caretaker on the island
  const standAt = P(7.9, 4.65, 0.3);
  const worker = character(workerSvg, { x: standAt.x, y: standAt.y, size: u * 1.5, eyes: false, outline: 3.5, enter: { at: 1.75, kind: "pop" }, hops: [3.2] });

  // the alert: from the sensor to the caretaker, by itself
  const from = { x: roofTop.x + u * 0.5, y: roofTop.y - u * 0.7 };
  const to = { x: standAt.x - u * 0.2, y: standAt.y - u * 1.75 };
  const bell = character(bellSvg, { x: 0, y: u * 0.28, size: u * 0.56, eyes: false, outline: 3, shadow: "none" }).el;
  const alert = travel(arrowPath(from, to, -0.3), { token: bell, at: 2.3, dur: 0.85, width: 5, head: true });
  const paths = svgEl("g", { class: "vg-paths" });
  paths.append(alert.el);
  actors.append(paths, sensor.el, drop.el, worker.el);

  // ---- two names: what the sensor saw, and who knows now -----------------------------------------------------------
  const hot = label(ctx, T.hot, { x: roofTop.x + u * 0.05, y: roofTop.y - u * 1.45, variant: "pill", size: "sm", tone: "warn", tail: "down", anchor: "bottom", enter: { at: 2.0 } });
  const told = label(ctx, T.told, { x: standAt.x, y: standAt.y + u * 0.95, variant: "pill", size: "sm", tone: "system", anchor: "top", enter: { at: 3.15 } });
  ui.append(hot.el, told.el);

  const s = steps();
  s.step("vignette", (tl) => {
    for (const part of [estate, isle, drop, sensor, worker, alert, hot, told]) place(tl, part, 0);
    // a short tail, so the hold never rests on the last frame of a tween
    tl.to({}, { duration: 0.06 }, tl.duration());
  });
  return s.done();
}
