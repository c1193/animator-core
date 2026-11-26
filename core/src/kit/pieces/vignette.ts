// Helpers for a scene that shows a picture already complete and only brings it on. Most often that is the `art` scene
// beside the text of a classic layout, where the picture must also fit whatever box the slide gives it. In the order a
// scene calls them:
// - fit(): the frame (origin and unit) that sets a picture of a known extent, in grid units, as large as a box allows.
// - stage(): four empty full-size layers on the scene's root, in paint order: world (SVG), faces (HTML), actors
//   (SVG), ui (HTML).
// - finished(): runs a part's own build to its end at once, so the part is drawn complete and nothing replays it.
// - group() / wrap(): a new container on a layer for finished parts (SVG / HTML), hidden and lowered until its show()
//   brings it in with the kit's entrance (show.ts). Only the container is ever moved; nothing is written on the parts.
//   A piece with an entrance of its own (a paper piece, diagram.pad, prints.lay) never goes in one: riseIn takes it.
// - riseIn(): puts the show() of every entry it is given on the timeline of a single step, each EACH s after the one
//   before, and hands back that step.
// Stage px and grid units as each says; nothing is measured. Browser code, deterministic.
import type { IsoFrame } from "../iso.ts";
import { riser, rises, type Shown } from "../show.ts";
import { schedule } from "../steps.ts";
import { SVG_NS, gsap, htmlEl, svgLayer, tl0, type Box, type Timeline } from "../util.ts";

/** The layers stage() makes. */
export interface Layers {
  /** SVG at the bottom: the ground and what is built on it (slabs, blocks, a board's posts and panel). */
  world: SVGSVGElement;
  /** HTML above the world layer, for pages mapped onto its surfaces, such as a board's `face`. */
  faces: HTMLDivElement;
  /** SVG above the faces: people, and whatever else stands in front of the pages. */
  actors: SVGSVGElement;
  /** HTML on top of everything: pills and other words. */
  ui: HTMLDivElement;
}

/** What a caller's class name may be: a letter, then letters, digits and hyphens. */
const NAME = /^[a-z][a-z0-9-]*$/i;

function className(fn: string, cls: unknown): string {
  if (typeof cls !== "string" || !NAME.test(cls)) throw new Error(`vignette.${fn}: cls must be a class name (a letter, then letters, digits or -), got ${JSON.stringify(cls)}`);
  return cls;
}

/**
 * Appends the four Layers to `root`, each the full `size` (the stage, ctx.size: an art scene's root sits at
 * the stage's origin, so its parts are placed in stage px). Each layer has the class kp-<layer> and <cls>-<layer>.
 * Throws on a size not above 0 or a cls that is not a class name.
 */
export function stage(root: HTMLElement, size: { w: number; h: number }, cls: string): Layers {
  if (!(size?.w > 0 && size?.h > 0)) throw new Error(`vignette.stage: size needs w and h above 0, got ${JSON.stringify(size)}`);
  className("stage", cls);
  const d = root.ownerDocument;
  const world = svgLayer(root, size, `k-layer kp-world ${cls}-world`);
  const faces = htmlEl("div", "position:absolute;left:0;top:0", `kp-faces ${cls}-faces`, d);
  root.append(faces);
  const actors = svgLayer(root, size, `k-layer kp-actors ${cls}-actors`);
  const ui = htmlEl("div", "position:absolute;left:0;top:0", `kp-ui ${cls}-ui`, d);
  root.append(ui);
  return { world, faces, actors, ui };
}

/**
 * Seconds from which finished() takes a timeline to be endless. No part lasts that long (about three years), and GSAP
 * reports a timeline that repeats forever as lasting about 1e10 s.
 */
const ENDLESS = 1e8;

/** A paused timeline that is on no other timeline, GSAP's root included. */
function loose(): Timeline {
  const t = tl0();
  t.parent?.remove(t);
  return t;
}

/**
 * Shows a part complete without playing its build. `part.tl` (paused, never placed) is taken to its end with events
 * off. Then every tween in it comes out, however deeply nested, while the timelines nested in it stay where they are
 * (a board's or a person's inside a part made of several). The emptied timeline's start is moved back so that it ends
 * at time 0, and it is taken off GSAP's root. The part gets a new empty paused timeline as its `tl`, also on no
 * timeline, so placing the part later (schedule().put, place) adds nothing. Returns the same object.
 *
 * What still moves after this: only what the scene adds on its own timelines. A person's hop(tl, at) and a board's
 * notice() and settle() keep working from the finished state. A board orders the calls on a row by their start on the
 * outermost clock they reach. A call made before finishing, on the part's timeline or on one nested in it, now reaches
 * the emptied timeline and starts at or before 0 there; a call on the slide starts at 0 or later (the deck keeps its
 * root timelines paused on GSAP's root, which starts at 0). So a settle on the slide fades a mark noticed before.
 * Four cases are not covered. A timeline that was inside the part, kept by the caller and placed afterwards (the old
 * `tl`, or the `tl` of a board inside a part made of several) replays nothing, being empty, but the calls made on it
 * then start on the slide's clock, where a board may order them after the slide's own. A call made after finishing on
 * such a timeline, left unplaced, is never played: after finishing, calls go on the slide's timelines. Calls from two
 * finishes of one board (finished, given more calls on its new `tl`, then finished again, alone or inside a part made
 * of several) are not ordered among themselves: finish a part once. And the ordering needs the slide's root timeline
 * to start at or after 0 on GSAP's root, as the deck's paused roots do; a root seeked while it plays moves its start
 * below 0 and keeps it there once paused.
 *
 * For parts built with an `at` and a `tl` of their own (props.island, props.board, cast.person, label(), character(),
 * iso blocks with a rise…). A paper piece has no `tl`: it needs no finishing, its own show() goes into riseIn().
 * Throws on a part with no timeline, on one whose timeline is already on another timeline (it is no longer the part's
 * own to settle), and on one that repeats without end.
 */
export function finished<P extends { tl: Timeline }>(part: P): P {
  const tl = (part as { tl?: Partial<Timeline> } | undefined)?.tl;
  if (!tl || typeof tl.totalDuration !== "function" || typeof tl.clear !== "function") {
    throw new Error("vignette.finished: give it a part with its own timeline `tl` (an island, a board, a person, a label…)");
  }
  const t = tl as Timeline;
  if (t.parent && t.parent !== gsap.globalTimeline) {
    throw new Error("vignette.finished: the part's timeline is already on another timeline, which now decides its state; finish a part before anything places it");
  }
  const end = t.totalDuration();
  // a timeline that repeats forever, or holds a child that does, has a length of about 1e10 s here, not Infinity
  if (!(end < ENDLESS)) throw new Error("vignette.finished: the part's timeline repeats without end, so it has no finished state");
  t.paused(true);
  t.totalTime(end, true);
  // tweens only: a timeline nested in t keeps t as its parent, so the calls made on it keep t's clock
  for (const tw of t.getChildren(true, true, false)) tw.parent?.remove(tw);
  // back to 0, with nothing left in it to draw: under a playhead left at the end, whatever is added later is drawn at once
  t.totalTime(0, true);
  // the start before leaving the root: on a timeline with no parent, startTime() puts it back on the root
  t.startTime(-end / (t.timeScale() || 1));
  t.parent?.remove(t);
  (part as { tl: Timeline }).tl = loose();
  return part;
}

/** Throws unless every one of `els` is an element in the SVG namespace (`svg`) or an HTML element or <svg> root. */
function checkEls(fn: string, els: unknown[], svg: boolean): Element[] {
  if (els.length === 0) throw new Error(`vignette.${fn}: nothing to put in it (pass one element or more)`);
  els.forEach((e, i) => {
    const ok = e instanceof Element && (svg
      ? e.namespaceURI === SVG_NS
      : e instanceof HTMLElement || e.tagName.toLowerCase() === "svg");
    if (!ok) {
      const what = e instanceof Element ? `<${e.tagName.toLowerCase()}>` : "not an element (a part? pass its el)";
      throw new Error(`vignette.${fn}: element ${i + 1} is ${what}; ${svg ? "group() takes SVG elements" : "wrap() takes HTML elements and <svg> roots"}`);
    }
  });
  return els as Element[];
}

/**
 * A new `<g class="kp-group <cls>">` on the SVG `layer`, holding `els` (moved into it, in order), with the kit's
 * entrance (riser): from now on it is transparent, hidden and RISE.px lower; its show(tl, at) brings it to its place.
 * For finished parts and plain elements only. The element of a piece with its own show() (diagram.pad, a paper piece,
 * prints.lay) stays hidden inside a group, and nothing here can tell it apart, since such a piece may hide its own
 * element or only what is inside it: pass that piece to riseIn() instead. Throws on an HTML layer, an empty `els`,
 * anything in `els` that is not an SVG element, or a cls that is not a class name.
 */
export function group(layer: Element, cls: string, ...els: Element[]): Shown & { el: SVGGElement } {
  className("group", cls);
  if (!(layer instanceof Element) || layer.namespaceURI !== SVG_NS) throw new Error("vignette.group: layer must be an SVG element (stage().world or .actors); for HTML use wrap()");
  const g = riser(`kp-group ${cls}`, ...checkEls("group", els, true));
  layer.append(g.el);
  return g;
}

/**
 * A new `<div class="kp-wrap <cls>">` at the origin of the HTML `layer` (absolute, no size, so the parts in it keep
 * their stage px), holding `els`, with the kit's entrance (rises): hidden and RISE.px lower from now on, until its
 * show(tl, at). As with group(), a piece with its own show() (a paper piece, prints.lay) goes to riseIn(), not in
 * here, or it stays hidden. Throws on an SVG layer, an empty `els`, an element that is neither HTML nor an <svg> root,
 * or a cls that is not a class name.
 */
export function wrap(layer: Element, cls: string, ...els: Element[]): Shown & { el: HTMLDivElement } {
  className("wrap", cls);
  if (!(layer instanceof HTMLElement)) throw new Error("vignette.wrap: layer must be an HTML element (stage().faces or .ui); for SVG use group()");
  const d = htmlEl("div", "position:absolute;left:0;top:0", `kp-wrap ${cls}`, layer.ownerDocument);
  d.append(...checkEls("wrap", els, false));
  layer.append(d);
  return rises(d);
}

/**
 * The gap, in seconds, from one group's start to the next in riseIn(). It is wider than RISE.each (0.08 s), which spaces
 * the rows of one list so that the eye takes them in as a single block. A group here is a whole part of the picture:
 * 0.14 s apart, each is about a third of the way through its RISE.dur when the next one starts, and the picture is seen
 * to build part by part.
 */
export const EACH = 0.14;

/**
 * When riseIn's first group starts, s into the step. An art scene's step starts with the slide's first step, as the
 * text column starts to rise; the picture follows it by this much.
 */
const LEAD = 0.05;

/**
 * Makes a schedule() of one step and, on that step's timeline, calls show(tl, LEAD + i * EACH) on entry i of `groups`,
 * or on each member of entry i when it is an array. Returns the schedule's done(): the paused timeline, its one hold
 * TAIL after the last tween ends, and the step's id, which is what a scene's mount() returns.
 * An entry is anything with a show(tl, at): what group() and wrap() return, or a piece with an entrance of its own
 * (a paper piece, diagram.pad, prints.lay), which goes in as it is and never inside a group, where it would stay
 * hidden. Throws on no groups, an empty array, an entry with no show(), and an entry given twice.
 */
export function riseIn(groups: (Shown | Shown[])[]): { tl: Timeline; holds: number[]; ids: string[] } {
  if (!Array.isArray(groups) || groups.length === 0) throw new Error("vignette.riseIn: no groups to bring in");
  const seen = new Set<unknown>();
  const lists = groups.map((g, i) => {
    const list: unknown[] = Array.isArray(g) ? g : [g];
    if (list.length === 0) throw new Error(`vignette.riseIn: group ${i + 1} is an empty list`);
    for (const s of list) {
      if (typeof (s as Partial<Shown> | null)?.show !== "function") {
        throw new Error(`vignette.riseIn: group ${i + 1} holds something with no show(tl, at); pass what group() or wrap() returns`);
      }
      if (seen.has(s)) throw new Error(`vignette.riseIn: group ${i + 1} brings in an entry that is already in an earlier group`);
      seen.add(s);
    }
    return list as Shown[];
  });
  const s = schedule(["picture"] as const);
  s.on("picture", (tl) => lists.forEach((list, i) => { for (const p of list) p.show(tl, LEAD + i * EACH); }));
  return s.done();
}

/**
 * A picture's extent in grid units, as it falls on the screen: `w` across and `h` down, and how far its left edge lies
 * left of the frame origin's stage point (`left`) and its top edge above it (`up`). Across, a point (x, y, z) of the
 * grid lies x − y units right of the origin; down, (x + y) / 2 − 1.15 z units below it (iso()). So `w` is not the
 * slab's w or d but the spread of x − y over the picture, and anything that sticks out counts: an isoTile's stepped
 * shadow reaches 0.66 units below its front corners and 0.363 right. `left` and `up` may be negative or larger than
 * `w` and `h` when the origin lies outside the picture.
 */
export interface Span { w: number; h: number; left: number; up: number }

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * The frame { ox, oy, u } (iso's default z scale) at which the picture `span` describes is as large as `box` allows,
 * centred in it: u is the smaller of box.w / span.w and box.h / span.h, and never above `max` (default: no cap). The
 * picture then covers ox − left·u to ox + (w − left)·u across and oy − up·u to oy + (h − up)·u down, and either its
 * width or its height equals the box's, unless `max` set u.
 *
 * Only what is drawn in grid units grows with u. Anything set in px stays the same size at every u: a board's page
 * (its height comes from its rows, not from u), outlines, and a figure given a size in px. Give a figure a size in
 * units of u (size = k · u), and take a fixed px reach off the box before the call (a board's panel, which carries
 * its page, stands props.boardH(rows) px above the top of its posts: move box.y down and cut box.h by that).
 * Throws on a box with a w or h not above 0 or a non-finite x or y, a span with a w or h not above 0 or a non-finite
 * left or up, a max that is not a number above 0, and a box and span so far apart in size that u comes out 0 or
 * Infinity (or the origin not a finite point).
 */
export function fit(box: Box, span: Span, max: number = Infinity): IsoFrame {
  if (!(finite(box?.x) && finite(box?.y) && finite(box?.w) && finite(box?.h) && box.w > 0 && box.h > 0)) {
    throw new Error(`vignette.fit: box needs a finite x and y and a w and h above 0, got ${JSON.stringify(box)}`);
  }
  if (!(finite(span?.w) && finite(span?.h) && finite(span?.left) && finite(span?.up) && span.w > 0 && span.h > 0)) {
    throw new Error(`vignette.fit: span needs a w and h above 0 and a finite left and up, got ${JSON.stringify(span)}`);
  }
  if (!(typeof max === "number" && max > 0)) throw new Error(`vignette.fit: max must be a number above 0, got ${String(max)}`);
  const u = Math.min(box.w / span.w, box.h / span.h, max);
  const f = { ox: box.x + (box.w - span.w * u) / 2 + span.left * u, oy: box.y + (box.h - span.h * u) / 2 + span.up * u, u };
  // sizes many orders of magnitude apart overflow to Infinity or round to 0
  if (!(u > 0 && Number.isFinite(u) && Number.isFinite(f.ox) && Number.isFinite(f.oy))) {
    throw new Error(`vignette.fit: box and span are too far apart in size to give a frame (u comes out ${u}): give both in sensible units`);
  }
  return f;
}
