// Screenshots on the table: each picture in a frame that says what it was taken from, and the frame read as a print
// of paper lying beside the notes (ink outline, the sheet's hard shadow).
// - desktop: the kit's browser window (browser-frame.ts), sized so its screen is exactly the picture;
// - phone: a phone body of shaded paper with round corners, a speaker slot in its top band, the picture behind an ink
//   edge of glass.
// One call puts 1 to 4 pictures in a box the caller gives. fit() is the arithmetic alone (no DOM, so a scene or a test
// can know every box first); lay() builds the prints at those boxes. A picture is shown at its own pixels or smaller,
// never larger, never cropped, and its width and height come from the caller: the kit does not load pictures to
// measure them. Nothing stands in for a missing picture.
// Entrances: each print rises in with the kit's entrance (show.ts); all of them together rise one after another, the
// kit's row stagger apart. Browser code, deterministic.
import { BROWSER_FRAME, browserFrame } from "../browser-frame.ts";
import { RISE, hard, rises, type Shown } from "../show.ts";
import { htmlEl, n3, type Box } from "../util.ts";
import { SHEET_SHADOW } from "./paper.ts";

export type ShotKind = "desktop" | "phone";

/** One picture to frame. */
export interface Shot {
  /** The picture's URL, as an `<img>` takes it (a .png, .jpg or .webp import gives one). */
  src: string;
  /** Its own width and height in px, as the file is: the frame is worked out from them. */
  w: number;
  h: number;
  /** desktop (default): in the kit's browser frame. phone: in a phone frame. */
  kind?: ShotKind;
}

/**
 * The phone frame, px: its ink outline, the band of paper between the outline and the picture at the sides (`side`) and
 * at the top and foot (`end`), its outer corner, the picture's own corner, and the ink edge round the picture (drawn
 * inside the band, over none of the picture).
 */
export const PHONE = { outline: 3, side: 12, end: 26, radius: 36, glass: 18, edge: 2 } as const;
/** px between two prints, across and down: well past the sheet shadow, so no shadow reaches the next print. */
export const GAP = 40;
/** Width of a phone's cell in a row, as a fraction of the width a desktop's cell gets. */
export const PHONE_SHARE = 0.35;

/** Where one print lands: its frame (`box`, no shadow), its picture (`screen`) and the factor the picture is drawn at. */
export interface Placed { kind: ShotKind; box: Box; screen: Box; scale: number }

/** What the frame of `kind` adds to its picture across and down, and the picture's offset from the frame's corner. */
function chrome(kind: ShotKind): { w: number; h: number; left: number; top: number } {
  if (kind === "desktop") {
    const F = BROWSER_FRAME;
    return { w: 2 * F.outline, h: 2 * F.outline + F.bar, left: F.outline, top: F.outline + F.bar };
  }
  const P = PHONE;
  return { w: 2 * (P.outline + P.side), h: 2 * (P.outline + P.end), left: P.outline + P.side, top: P.outline + P.end };
}

interface Row { shots: { shot: Shot; kind: ShotKind; scale: number; fw: number; fh: number }[]; w: number; h: number }

/** The rows of one arrangement in an area `w` × `h`, or undefined when a frame cannot fit in its cell. */
function arrange(groups: Shot[][], w: number, h: number): { rows: Row[]; shown: number } | undefined {
  const rowH = (h - (groups.length - 1) * GAP) / groups.length;
  let shown = 0;
  const rows: Row[] = [];
  for (const group of groups) {
    const kinds = group.map((s) => s.kind ?? "desktop");
    const weights = kinds.map((k) => (k === "phone" ? PHONE_SHARE : 1));
    const unit = (w - (group.length - 1) * GAP) / weights.reduce((a, b) => a + b, 0);
    const row: Row = { shots: [], w: (group.length - 1) * GAP, h: 0 };
    for (const [i, shot] of group.entries()) {
      const c = chrome(kinds[i]!);
      const scale = Math.min(1, (unit * weights[i]! - c.w) / shot.w, (rowH - c.h) / shot.h);
      if (!(scale > 0)) return undefined;
      const fw = shot.w * scale + c.w;
      const fh = shot.h * scale + c.h;
      row.shots.push({ shot, kind: kinds[i]!, scale, fw, fh });
      row.w += fw;
      row.h = Math.max(row.h, fh);
      shown += shot.w * scale * shot.h * scale;
    }
    rows.push(row);
  }
  return { rows, shown };
}

/**
 * Where each of 1 to 4 shots lands inside `box`, in stage px, worked out without the DOM. The prints and their sheet
 * shadows stay inside the box.
 * The shots lie in one row, or in two (the first row takes the first half, rounded up) when two rows show more of
 * the pictures, counted in px of picture on screen. A row is split into cells across, a desktop's cell 1 part and a
 * phone's PHONE_SHARE, GAP apart, each as tall as the row; each picture is scaled by one factor to fit its cell with its
 * frame, at most 1. Then each row is packed GAP apart and centred across, its prints centred on the row's middle line,
 * and the rows are centred down the box. Throws on fewer than 1 or more than 4 shots, on a size that is not above 0, and
 * on a box too small for the frames.
 */
export function fit(shots: Shot[], box: Box): { rows: number; prints: Placed[] } {
  if (shots.length < 1 || shots.length > 4) throw new Error(`prints: give 1 to 4 shots, got ${shots.length}`);
  for (const [i, s] of shots.entries()) {
    if (!(s.w > 0 && s.h > 0 && Number.isFinite(s.w) && Number.isFinite(s.h))) {
      throw new Error(`prints: shot ${i + 1} needs its own size in px (w and h above 0), got ${s.w} × ${s.h}`);
    }
    // a frame with no picture in it would show an empty ink screen: a missing picture is the scene's error
    if (typeof s.src !== "string" || s.src === "") throw new Error(`prints: shot ${i + 1} has no src (the picture's URL)`);
    // the type rules other kinds out; a scene is bundled without a type check
    if (s.kind !== undefined && s.kind !== "desktop" && s.kind !== "phone") {
      throw new Error(`prints: shot ${i + 1} has kind "${String(s.kind)}" (desktop or phone)`);
    }
  }
  // the area the frames may take: the box less the room their shadows fall into
  const w = box.w - SHEET_SHADOW.x;
  const h = box.h - SHEET_SHADOW.y;
  const half = Math.ceil(shots.length / 2);
  const one = arrange([shots], w, h);
  const two = shots.length > 1 ? arrange([shots.slice(0, half), shots.slice(half)], w, h) : undefined;
  const best = one && two ? (two.shown > one.shown ? two : one) : (one ?? two);
  if (!best) throw new Error(`prints: the box ${n3(box.w)} × ${n3(box.h)} is too small for ${shots.length} framed shots`);

  const prints: Placed[] = [];
  const tall = best.rows.reduce((s, r) => s + r.h, 0) + (best.rows.length - 1) * GAP;
  let y = box.y + (h - tall) / 2;
  for (const row of best.rows) {
    let x = box.x + (w - row.w) / 2;
    for (const p of row.shots) {
      const c = chrome(p.kind);
      const frame = { x, y: y + (row.h - p.fh) / 2, w: p.fw, h: p.fh };
      prints.push({
        kind: p.kind, scale: p.scale, box: frame,
        screen: { x: frame.x + c.left, y: frame.y + c.top, w: p.shot.w * p.scale, h: p.shot.h * p.scale },
      });
      x += p.fw + GAP;
    }
    y += row.h + GAP;
  }
  return { rows: best.rows.length, prints };
}

/** One print on the stage. */
export interface Print extends Placed, Shown {
  el: HTMLDivElement;
  /** `box` and its hard shadow (paper.SHEET_SHADOW wider and taller): the box a connector joins, as diagram.node's. */
  link: Box;
}

/** The picture as an `<img>` at the size it is drawn. */
function picture(src: string, w: number, h: number): HTMLImageElement {
  const img = htmlEl("img", `display:block;width:${n3(w)}px;height:${n3(h)}px`, "kp-print-shot");
  img.alt = "";
  img.decoding = "sync";
  img.loading = "eager";
  img.src = src;
  return img;
}

/** A solid ink border `px` wide, as longhands (a shorthand holding var() cannot be split into them). */
const ink = (px: number) => `border-width:${px}px;border-style:solid;border-color:var(--ink)`;

/** The phone frame at `p.box`, the picture at `p.screen`. */
function phone(src: string, p: Placed): HTMLDivElement {
  const P = PHONE;
  const { box, screen } = p;
  const el = htmlEl("div", `position:absolute;left:${n3(box.x)}px;top:${n3(box.y)}px;width:${n3(box.w)}px;height:${n3(box.h)}px;`
    + `box-sizing:border-box;${ink(P.outline)};border-radius:${P.radius}px;background:var(--paper-shade)`, "kp-print kp-print-phone");
  // the slot sits in the middle of the top band; children are placed from the inside of the outline
  const slot = { w: 44, h: 8 };
  el.append(htmlEl("div", `position:absolute;left:${n3((box.w - 2 * P.outline - slot.w) / 2)}px;top:${n3((P.end - slot.h) / 2)}px;`
    + `width:${slot.w}px;height:${slot.h}px;border-radius:${slot.h / 2}px;background:var(--ink-soft)`, "kp-print-slot"));
  // the glass: an ink edge just outside the picture, its corners round with it, clipping the picture's corners
  const glass = htmlEl("div", `position:absolute;left:${P.side - P.edge}px;top:${P.end - P.edge}px;`
    + `width:${n3(screen.w + 2 * P.edge)}px;height:${n3(screen.h + 2 * P.edge)}px;box-sizing:border-box;`
    + `${ink(P.edge)};border-radius:${P.glass + P.edge}px;overflow:hidden;background:var(--ink)`, "kp-print-glass");
  glass.append(picture(src, screen.w, screen.h));
  el.append(glass);
  return el;
}

/**
 * Makes one print per shot and places each where fit() says, given the same shots and box. `el` is a layer at the
 * stage's origin that holds them all: append it where the scene's paper goes. Every print starts hidden; `show(tl, at)` brings them in
 * in order, RISE.each apart, and each print's own `show` brings in that one alone (use one or the other).
 */
export function lay(shots: Shot[], box: Box): Shown & { el: HTMLDivElement; rows: number; prints: Print[] } {
  const placed = fit(shots, box);
  const el = htmlEl("div", "position:absolute;left:0;top:0", "kp-prints");
  const prints = placed.prints.map((p, i): Print => {
    const src = shots[i]!.src;
    let frame: HTMLDivElement;
    if (p.kind === "desktop") {
      const f = browserFrame({ x: p.box.x, y: p.box.y, w: p.box.w, h: p.box.h });
      f.screen.append(picture(src, p.screen.w, p.screen.h));
      // a print casts the same shadow as the paper beside it
      f.el.style.boxShadow = hard(SHEET_SHADOW.x, SHEET_SHADOW.y);
      f.el.classList.add("kp-print", "kp-print-desktop");
      frame = f.el;
    } else {
      frame = phone(src, p);
      frame.style.boxShadow = hard(SHEET_SHADOW.x, SHEET_SHADOW.y);
    }
    el.append(frame);
    const { show } = rises(frame);
    return { ...p, el: frame, link: { ...p.box, w: p.box.w + SHEET_SHADOW.x, h: p.box.h + SHEET_SHADOW.y }, show };
  });
  return {
    el, rows: placed.rows, prints,
    show(tl, at) { prints.forEach((p, i) => p.show(tl, at + i * RISE.each)); },
  };
}
