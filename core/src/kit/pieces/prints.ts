// Screenshots on the table: each picture in a frame that says what it was taken from, and the frame read as a print
// of paper lying beside the notes (ink outline, the sheet's hard shadow).
// - desktop: the kit's browser window (browser-frame.ts), sized so its screen is exactly the picture;
// - phone: a phone body of shaded paper with round corners, a speaker slot in its top band, the picture behind an ink
//   edge of glass.
// One call puts 1 to 4 pictures in a box the caller gives. fit() is the arithmetic alone (no DOM, so a scene or a test
// can know every box first); lay() builds the prints at those boxes. A picture is shown at its own pixels or smaller,
// never larger; its sides are never cut, only its corners are rounded by the frame. Its width and height come from
// the caller: the kit does not load pictures to measure them. Nothing stands in for a missing picture.
// Each print lies a little turned, as if dropped on the table: a fixed angle under 2 degrees by its place (TURN), the
// sign changing from one print to the next; `turn: false` lays them straight. fit() makes room for the turned corners
// and shadows, so they too stay inside the box and apart. `box`, `screen` and `link` stay the unturned rectangles about
// each print's middle: a line or a highlight aimed at them misses a turned corner by up to about 13 px on a print that
// fills the content box (about 17 px on one that fills a slide without the page frame).
// The browser frame's bar keeps its height on a small print, where it then weighs more: in a half-width box four
// desktop shots each give about a fifth of their print to the bar.
// What the deck's check does not see: a wrong `w`/`h` stretches the picture and nothing reports it (read the size from
// the file); a file that loads but does not decode shows as an empty dark screen and checks clean (a missing import
// fails the build, a 404 fails the check); the check reads text, so a print laid over other content is not reported
// (give the prints their own box and look at the stills).
// Entrances: each print rises in with the kit's entrance (show.ts); all of them together rise one after another, the
// kit's row stagger apart. The turn is the print's resting pose, never animated. Browser code, deterministic.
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
  /** Optional, default desktop: in the kit's browser frame. phone: in a phone frame. */
  kind?: ShotKind;
}

/**
 * The phone frame, px: its ink outline, the band of paper between the outline and the picture at the sides (`side`) and
 * at the top and foot (`end`), its outer corner, the picture's own corner (at most: 8 % of a narrow picture's width),
 * and the ink edge round the picture (drawn inside the band, over none of the picture).
 */
export const PHONE = { outline: 3, side: 12, end: 26, radius: 36, glass: 18, edge: 2 } as const;
/** px between two prints, across and down: well past the sheet shadow, so no shadow reaches the next print. */
export const GAP = 40;
/** Width of a phone's cell in a row, as a fraction of the width a desktop's cell gets. */
export const PHONE_SHARE = 0.35;
/**
 * px: the least a picture may keep on its short side once shrunk to fit. Below that a screenshot proves nothing, so a
 * box that leaves less throws. A picture shown at its own size is never held to more than its own short side.
 */
export const MIN_SHOWN = 48;
/**
 * Degrees each print is turned by, clockwise, by its place in reading order (first row left to right, then the second):
 * small enough to read as a print set down by hand, never as a mistake, and alternating so no two neighbours lean alike.
 */
export const TURN = [-1.1, 1.5, -0.9, 1.2] as const;

export interface PrintsOpts {
  /** Turn each print by its TURN angle (default true); false lays every print straight. */
  turn?: boolean;
}

/**
 * Where one print lands: its frame (`box`, unturned, no shadow), its picture (`screen`, unturned), the factor the picture
 * is drawn at, and the degrees the print is turned by about the middle of `box` (0 when straight).
 */
export interface Placed { kind: ShotKind; box: Box; screen: Box; scale: number; angle: number }

/** A value as an error message shows it: a string in quotes, so "800" never reads as the number 800. */
const quoted = (v: unknown) => (typeof v === "string" ? JSON.stringify(v) : String(v));

/** Cosine and sine of `deg` degrees. */
const trig = (deg: number) => ({ cos: Math.cos((deg * Math.PI) / 180), sin: Math.sin((deg * Math.PI) / 180) });

/** What the frame of `kind` adds to its picture across and down, and the picture's offset from the frame's corner. */
function chrome(kind: ShotKind): { w: number; h: number; left: number; top: number } {
  if (kind === "desktop") {
    const F = BROWSER_FRAME;
    return { w: 2 * F.outline, h: 2 * F.outline + F.bar, left: F.outline, top: F.outline + F.bar };
  }
  const P = PHONE;
  return { w: 2 * (P.outline + P.side), h: 2 * (P.outline + P.end), left: P.outline + P.side, top: P.outline + P.end };
}

/**
 * One print in a row: its frame `fw` × `fh` and, turned by `angle`, the box that frame then covers (`bw` × `bh`, about
 * the same middle, its shadow not counted).
 */
interface Row {
  shots: { shot: Shot; kind: ShotKind; angle: number; scale: number; fw: number; fh: number; bw: number; bh: number }[];
  w: number;
  h: number;
}

/**
 * The rows of one arrangement (the shots by index, row by row) in an area `w` × `h`, with the px of picture shown in
 * all and by the print that shows least; or the index of the first shot that would be shown under MIN_SHOWN. A frame w × h turned by a covers w·cos a + h·sin a across and w·sin a + h·cos a down; both grow
 * with the picture's scale in a straight line, so the largest scale whose turned frame fits the cell is one division
 * per side. Straight (a = 0) this is the frame itself.
 */
function arrange(shots: Shot[], angles: number[], groups: number[][], w: number, h: number):
  { rows: Row[]; shown: number; least: number } | { short: number } {
  const rowH = (h - (groups.length - 1) * GAP) / groups.length;
  let shown = 0;
  let least = Infinity;
  const rows: Row[] = [];
  for (const group of groups) {
    const kinds = group.map((i) => shots[i]!.kind ?? "desktop");
    const weights = kinds.map((k) => (k === "phone" ? PHONE_SHARE : 1));
    const unit = (w - (group.length - 1) * GAP) / weights.reduce((a, b) => a + b, 0);
    const row: Row = { shots: [], w: (group.length - 1) * GAP, h: 0 };
    for (const [j, i] of group.entries()) {
      const shot = shots[i]!;
      const angle = angles[i]!;
      const c = chrome(kinds[j]!);
      const { cos, sin } = trig(Math.abs(angle));
      const scale = Math.min(1,
        (unit * weights[j]! - c.w * cos - c.h * sin) / (shot.w * cos + shot.h * sin),
        (rowH - c.w * sin - c.h * cos) / (shot.w * sin + shot.h * cos));
      const own = Math.min(shot.w, shot.h);
      if (!(own * scale >= Math.min(MIN_SHOWN, own))) return { short: i };
      const fw = shot.w * scale + c.w;
      const fh = shot.h * scale + c.h;
      const bw = fw * cos + fh * sin;
      const bh = fw * sin + fh * cos;
      row.shots.push({ shot, kind: kinds[j]!, angle, scale, fw, fh, bw, bh });
      row.w += bw;
      row.h = Math.max(row.h, bh);
      const area = shot.w * scale * shot.h * scale;
      shown += area;
      least = Math.min(least, area);
    }
    rows.push(row);
  }
  return { rows, shown, least };
}

/**
 * Where each of 1 to 4 shots lands inside `box`, in stage px, worked out without the DOM. The prints and their sheet
 * shadows stay inside the box, turned or not (`o.turn`, default true: see TURN).
 * The shots lie in one row, or in two (the first row takes the first half, rounded up) when two rows show the print
 * that shows least larger, in px of picture on screen, or, as large, show more in all; otherwise one. A row is split into cells across, a desktop's cell 1 part and a
 * phone's PHONE_SHARE, GAP apart, each as tall as the row; each picture is scaled by one factor to fit its cell with its
 * frame (as turned), at most 1. Then each row is packed GAP apart and centred across, its prints centred on the row's
 * middle line, and the rows are centred down the box. GAP and the room kept for the shadows are counted from the
 * turned frames, so turned prints keep them too. Throws on fewer than 1 or more than 4 shots, on a shot without a
 * src, on a size or a box value that is not a finite number (and a size not above 0), on an unknown kind, and on a box
 * too small to show every picture at MIN_SHOWN px on its short side (or at its own size, when that is smaller).
 */
export function fit(shots: Shot[], box: Box, o: PrintsOpts = {}): { rows: number; prints: Placed[] } {
  if (shots.length < 1 || shots.length > 4) throw new Error(`prints: give 1 to 4 shots, got ${shots.length}`);
  const bad = [box.x, box.y, box.w, box.h].some((v) => typeof v !== "number" || !Number.isFinite(v));
  if (bad) throw new Error(`prints: the box needs finite numbers for x, y, w and h, got ${[box.x, box.y, box.w, box.h].map(quoted).join(", ")}`);
  for (const [i, s] of shots.entries()) {
    if (!(typeof s.w === "number" && typeof s.h === "number" && Number.isFinite(s.w) && Number.isFinite(s.h) && s.w > 0 && s.h > 0)) {
      throw new Error(`prints: shot ${i + 1} needs its own size in px as numbers above 0 (w and h), got ${quoted(s.w)} × ${quoted(s.h)}`);
    }
    // a frame with no picture in it would show an empty ink screen: a missing picture is the scene's error
    if (typeof s.src !== "string" || s.src === "") throw new Error(`prints: shot ${i + 1} has no src (the picture's URL)`);
    // the type rules other kinds out; a scene is bundled without a type check
    if (s.kind !== undefined && s.kind !== "desktop" && s.kind !== "phone") {
      throw new Error(`prints: shot ${i + 1} has kind "${String(s.kind)}" (desktop or phone)`);
    }
  }
  // a falsy turn (false, or a 0 from a scene bundled without a type check) lays the prints straight
  const turned = o.turn === undefined || Boolean(o.turn);
  const angles = shots.map((_, i) => (turned ? TURN[i]! : 0));
  // the area the frames may take: the box less the room their shadows fall into. A shadow is its frame moved by
  // SHEET_SHADOW in the frame's own axes, so on a turned frame it moves by that offset turned; at these angles it still
  // falls right and down, and the widest such move over the prints is kept free at the right and at the foot
  const drop = angles.map((a) => {
    const { cos, sin } = trig(a);
    return { x: SHEET_SHADOW.x * cos - SHEET_SHADOW.y * sin, y: SHEET_SHADOW.x * sin + SHEET_SHADOW.y * cos };
  });
  const w = box.w - Math.max(...drop.map((d) => d.x));
  const h = box.h - Math.max(...drop.map((d) => d.y));
  const all = shots.map((_, i) => i);
  const half = Math.ceil(shots.length / 2);
  const one = arrange(shots, angles, [all], w, h);
  const two = shots.length > 1 ? arrange(shots, angles, [all.slice(0, half), all.slice(half)], w, h) : undefined;
  // the smallest print decides, so no picture is sacrificed for the others; the total breaks a tie, and one row wins
  // a full tie
  const best = "rows" in one
    ? (two && "rows" in two && (two.least > one.least || (two.least === one.least && two.shown > one.shown)) ? two : one)
    : (two && "rows" in two ? two : undefined);
  if (!best) {
    throw new Error(`prints: the box ${n3(box.w)} × ${n3(box.h)} is too small to show shot ${("short" in one ? one.short : 0) + 1} `
      + `legibly (at least ${MIN_SHOWN} px on its short side)`);
  }

  const prints: Placed[] = [];
  const tall = best.rows.reduce((s, r) => s + r.h, 0) + (best.rows.length - 1) * GAP;
  let y = box.y + (h - tall) / 2;
  for (const row of best.rows) {
    let x = box.x + (w - row.w) / 2;
    for (const p of row.shots) {
      const c = chrome(p.kind);
      // the turned frame's box is packed and centred; the frame shares its middle
      const frame = { x: x + (p.bw - p.fw) / 2, y: y + (row.h - p.bh) / 2 + (p.bh - p.fh) / 2, w: p.fw, h: p.fh };
      prints.push({
        kind: p.kind, scale: p.scale, angle: p.angle, box: frame,
        screen: { x: frame.x + c.left, y: frame.y + c.top, w: p.shot.w * p.scale, h: p.shot.h * p.scale },
      });
      x += p.bw + GAP;
    }
    y += row.h + GAP;
  }
  return { rows: best.rows.length, prints };
}

/** One print on the stage. */
export interface Print extends Placed, Shown {
  /** Placed at `box`, unturned: the element that rises in. The frame inside it is the one turned by `angle`. */
  el: HTMLDivElement;
  /**
   * `box` and its hard shadow (paper.SHEET_SHADOW wider and taller), unturned: the box a connector joins, as
   * diagram.node's.
   */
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

/** The corner of a phone's picture, px: PHONE.glass, or 8 % of the picture's width when that is less. */
const glassRadius = (w: number) => Math.min(PHONE.glass, 0.08 * w);

/** The phone frame, as large as `p.box`, at the corner of the print's element; the picture is `p.screen`'s size. */
function phone(src: string, p: Placed): HTMLDivElement {
  const P = PHONE;
  const { box, screen } = p;
  const el = htmlEl("div", `position:absolute;left:0;top:0;width:${n3(box.w)}px;height:${n3(box.h)}px;`
    + `box-sizing:border-box;${ink(P.outline)};border-radius:${P.radius}px;background:var(--paper-shade)`, "kp-print-phone");
  // the slot sits in the middle of the top band, at most half as wide as the inside of the body; children are placed
  // from the inside of the outline
  const inside = box.w - 2 * P.outline;
  const slot = { w: Math.min(44, inside / 2), h: 8 };
  el.append(htmlEl("div", `position:absolute;left:${n3((inside - slot.w) / 2)}px;top:${n3((P.end - slot.h) / 2)}px;`
    + `width:${n3(slot.w)}px;height:${slot.h}px;border-radius:${slot.h / 2}px;background:var(--ink-soft)`, "kp-print-slot"));
  // the glass: an ink edge just outside the picture, its corners round with it, clipping the picture's corners; the
  // corner shrinks with a narrow picture, so it never takes much of it
  const r = glassRadius(screen.w);
  const glass = htmlEl("div", `position:absolute;left:${P.side - P.edge}px;top:${P.end - P.edge}px;`
    + `width:${n3(screen.w + 2 * P.edge)}px;height:${n3(screen.h + 2 * P.edge)}px;box-sizing:border-box;`
    + `${ink(P.edge)};border-radius:${n3(r + P.edge)}px;overflow:hidden;background:var(--ink)`, "kp-print-glass");
  glass.append(picture(src, screen.w, screen.h));
  el.append(glass);
  return el;
}

/**
 * Makes one print per shot and places each where fit() says, given the same shots, box and options. `el` is a layer at
 * the stage's origin that holds them all: append it where the scene's paper goes. Each print is an element at its
 * `box` that rises in, holding the frame, which alone carries the turn: the entrance and the turn never write the same
 * transform. Every print starts hidden; `show(tl, at)` brings them in in order, RISE.each apart, and each print's own
 * `show` brings in that one alone (use one or the other).
 */
export function lay(shots: Shot[], box: Box, o: PrintsOpts = {}): Shown & { el: HTMLDivElement; rows: number; prints: Print[] } {
  const placed = fit(shots, box, o);
  const el = htmlEl("div", "position:absolute;left:0;top:0", "kp-prints");
  const prints = placed.prints.map((p, i): Print => {
    const src = shots[i]!.src;
    const slot = htmlEl("div", `position:absolute;left:${n3(p.box.x)}px;top:${n3(p.box.y)}px;width:${n3(p.box.w)}px;height:${n3(p.box.h)}px`,
      `kp-print kp-print-${p.kind}`);
    let frame: HTMLDivElement;
    if (p.kind === "desktop") {
      const f = browserFrame({ x: 0, y: 0, w: p.box.w, h: p.box.h });
      f.screen.append(picture(src, p.screen.w, p.screen.h));
      frame = f.el;
    } else {
      frame = phone(src, p);
    }
    frame.classList.add("kp-print-body");
    // a print casts the same shadow as the paper beside it, turned with it
    frame.style.boxShadow = hard(SHEET_SHADOW.x, SHEET_SHADOW.y);
    // about the frame's middle (the default origin), which is the middle of `box`
    if (p.angle !== 0) frame.style.transform = `rotate(${p.angle}deg)`;
    slot.append(frame);
    el.append(slot);
    const { show } = rises(slot);
    return { ...p, el: slot, link: { ...p.box, w: p.box.w + SHEET_SHADOW.x, h: p.box.h + SHEET_SHADOW.y }, show };
  });
  return {
    el, rows: placed.rows, prints,
    show(tl, at) { prints.forEach((p, i) => p.show(tl, at + i * RISE.each)); },
  };
}
