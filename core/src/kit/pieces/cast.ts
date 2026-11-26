// The cast: the people of a scene, dressed in the colour of the side they stand for, each with the thing they carry,
// and still pictures of them (or of any emoji) for rows of paper.
// - SIDE holds the three sides (ours, theirs, neutral), one record each: a person's jacket and a roster's or a note's
//   bar (`bar: side.key`) read the same token, so a side changes colour in one place. A paper.banner takes a tone
//   name instead: `system` for ours, `auto` for theirs.
// - suit(side, hair) turns the source colours of a figure (figures.ts) into tokens: the clothes take the side, the
//   face keeps the colours it was drawn with, and the tie is ink on every side.
// - person() stands a figure on the stage. It pops in, its prop follows, and a mate may stand half behind it.
// - picture() and bust() are still pictures of a given height for a paper.roster entry or a diagram.node row.
// character() does the drawing: the recolour map, the ink sticker outline, the contact shadow, the pop, the hop. The
// figures come with faces, so they get no kit eyes. Each figure, mate and prop stays undrawn until its own pop
// (hiddenUntil). Positions and sizes are stage px; boxes are worked out from the art's view box and never read from
// the DOM. Browser code, deterministic.
import { character, type Character } from "../character.ts";
import { hiddenUntil } from "../show.ts";
import { BEAT, mixVar, n3, place, preroll, svgEl, tl0, type Box, type Timeline } from "../util.ts";
import { FIGURES, FIGURE_COLORS } from "./figures.ts";

/** Art to draw: flat SVG markup (an emoji), and a map from its source colours to tokens (as character() takes it). */
export interface Emoji { svg: string; colors?: Record<string, string> }

/**
 * A side of the story and its colours, each a token name or a CSS colour (cssColor() makes a CSS value of either):
 * `key` is the side's own colour (a jacket, a bar), `ink` the colour of text set on a fill of `key`, and `soft` a
 * paler colour of the same side (a lapel).
 */
export interface Side { key: string; ink: string; soft: string }

/**
 * The three sides. ours: the system blue, the colour of what is ours (STYLE.md §2); theirs: amber, the other party;
 * neutral: soft ink, for a person who stands for no side. A slide gives each colour one meaning (STYLE.md §5.1).
 */
export const SIDE = {
  ours: { key: "--system", ink: "--paper", soft: mixVar("--system", "--paper", 0.32) },
  theirs: { key: "--auto", ink: "--ink", soft: mixVar("--auto", "--paper", 0.5) },
  neutral: { key: "--ink-soft", ink: "--paper", soft: mixVar("--ink-soft", "--paper", 0.4) },
} as const satisfies Record<string, Side>;

/**
 * Hair colours, so a row of people is not one person repeated: the brown the figures are drawn with (null: kept as it
 * is), ink black, or grey. The eyebrows share the hair's colour and follow it.
 */
export const HAIR = { brown: null, black: "--ink", grey: mixVar("--ink-soft", "--paper", 0.4) } as const;
export type Hair = keyof typeof HAIR;
/** The three figures: `person` (no gender shown), `woman`, `man`. */
export type Figure = keyof typeof FIGURES;
type Part = keyof typeof FIGURE_COLORS;

/** The outline of figures, props and pictures, px: the paper pieces' outline width, so people and paper match. */
const LINE = 3;
/** Seconds between a figure's pop and its prop's. */
const PROP_LAG = 0.22;
/** A mate's place and size as shares of the figure's height: this far to one side, this far up (so farther back). */
const MATE = { dx: 0.5, dy: 0.1, size: 0.94 } as const;
/** A prop's centre and size as shares of the figure's height: this far to one side, this far down (so in front). */
const PROP = { dx: 0.4, dy: 0.04, size: 0.54 } as const;
/** Every figure's view box is 32 units square (pinned by the tests). */
const VIEW = 32;
/**
 * The square bust() keeps, in view box units: from the top, wide enough for both shoulders and deep enough for the
 * collar and the knot of the tie.
 */
const BUST = { x: 5, y: 0, side: 22 } as const;

/** What each part of a figure is coloured on `side`; null keeps the colour the figure is drawn with. */
function dress(side: Side, hair: Hair): Record<Part, string | null> {
  return {
    jacket: side.key,
    lapel: side.soft,
    shirt: "--paper-shade",
    collar: "--paper",
    // ink whatever the side: in a status colour the tie would pass a verdict on whoever wears it
    tie: "--ink",
    hair: HAIR[hair],
    skin: null, ear: null, neck: null, nose: null, mouth: null, eyeLight: null, iris: null, eyeDark: null,
  };
}

/**
 * The recolour map for a figure of `side` with `hair` (default brown), keyed by every colour the figures are painted
 * with (figures.ts), so no source colour is left to chance. The clothes take the side: the jacket its `key`, the lapels
 * its `soft`, shirt and collar paper, the tie ink. The hair (and the eyebrows) take `hair`. The face, ears, neck and
 * eyes map to their own colours. Throws on a hair it does not know.
 */
export function suit(side: Side, hair: Hair = "brown"): Record<string, string> {
  if (!Object.hasOwn(HAIR, hair)) throw new Error(`cast: unknown hair "${hair}" (one of ${Object.keys(HAIR).join(", ")})`);
  const to = dress(side, hair);
  return Object.fromEntries((Object.keys(FIGURE_COLORS) as Part[]).map((p) => [FIGURE_COLORS[p], to[p] ?? FIGURE_COLORS[p]]));
}

/** The markup of figure `fig`; throws on a name that is not one (scenes are bundled without a type check). */
function figure(fig: Figure): string {
  if (!Object.hasOwn(FIGURES, fig)) throw new Error(`cast: unknown figure "${fig}" (one of ${Object.keys(FIGURES).join(", ")})`);
  return FIGURES[fig];
}

const grow = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });

/** The smallest box holding all of `boxes`. */
function union(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

export interface PersonOpts {
  /** The foot point: the middle of the figure's bottom edge, stage px. */
  x: number;
  y: number;
  /** The figure's height, px. */
  size: number;
  side: Side;
  fig: Figure;
  hair?: Hair;
  /** What the person carries, held by the right hip (by the left with `propSide: -1`), in the colours of its own map. */
  prop?: Emoji;
  propSide?: 1 | -1;
  /** A second figure of the same side, half hidden behind the first on the side away from the prop: a group. */
  mate?: { fig: Figure; hair?: Hair };
  /** When the figure pops in, s, on the timeline the person is placed in (with schedule's put: the step's start). */
  at: number;
}

export interface Person {
  /** A group holding the mate, the figure and the prop, painted in that order. */
  el: SVGGElement;
  /** The entrance, paused; place it at 0. It is over when the last part has settled: at its duration(). */
  tl: Timeline;
  /** What is painted, the mate and the prop and their outlines included, the contact shadows left out. */
  box: Box;
  /**
   * A small hop of the figure alone, a nod to what was just said, starting at `at` on `tl` (0.61 s). The hop moves
   * the same scale channels as the pop: on the timeline that brings the person in, start it no earlier than
   * this person's tl.duration().
   */
  hop(tl: Timeline, at: number): void;
}

/**
 * A person of `side` with its foot point at (x, y), `size` px tall: one of the three figures, its clothes in the
 * side's colours (suit). At `at` it pops in, squashing and stretching (character()'s pop, 0.56 s), its prop
 * PROP_LAG s later, and its mate, if it has one, BEAT.stagger s after it. Each of the three is hidden, by visibility,
 * until its own pop begins. Outlines are 3 px, the paper's; the figure and the mate cast a contact shadow, the prop
 * none.
 */
export function person(o: PersonOpts): Person {
  if (!(o.size > 0)) throw new Error(`cast: a person needs a size above 0, got ${o.size}`);
  const S = o.size;
  const dir = o.propSide ?? 1;
  const el = svgEl("g", { class: "kp-person" });
  const tl = tl0();
  const boxes: Box[] = [];
  const add = (cls: string, art: string, colors: Record<string, string>, x: number, y: number, size: number, at: number, shadow: "contact" | "none"): Character => {
    const c = character(art, { x, y, size, colors, eyes: false, outline: LINE, shadow, enter: { at, kind: "pop" } });
    c.el.setAttribute("class", `k-char ${cls}`);
    hiddenUntil(c.el, tl, at);
    place(tl, c, 0);
    el.append(c.el);
    boxes.push(grow(c.box, LINE));
    return c;
  };
  if (o.mate) {
    add("kp-mate", figure(o.mate.fig), suit(o.side, o.mate.hair), o.x - dir * S * MATE.dx, o.y - S * MATE.dy, S * MATE.size, o.at + BEAT.stagger, "contact");
  }
  const main = add("kp-figure", figure(o.fig), suit(o.side, o.hair), o.x, o.y, S, o.at, "contact");
  if (o.prop) {
    add("kp-prop", o.prop.svg, o.prop.colors ?? {}, o.x + dir * S * PROP.dx, o.y + S * PROP.dy, S * PROP.size, o.at + PROP_LAG, "none");
  }
  preroll(tl);
  return { el, tl, box: union(boxes), hop: (t, at) => main.hop(t, at) };
}

/**
 * `a` as a still picture exactly `h` px tall, its outline included, for a row of paper: an `<svg>` as wide as the art
 * is at that height. The art is drawn h - 2 × (outline + 1) px tall in the middle, with an ink outline of `outline` px
 * (default 3, the paper's) and no shadow. For a one-line roster entry, picture(a, lineBox(28)) is 42 px tall and, for
 * square art, 42 px wide: the entry's height and the default width of its picture column.
 */
export function picture(a: Emoji, h: number, outline: number = LINE): SVGSVGElement {
  const pad = outline + 1;
  const size = h - 2 * pad;
  if (!(size > 0)) throw new Error(`cast: a picture ${h} px tall leaves no room for art inside a ${outline} px outline`);
  const c = character(a.svg, { x: 0, y: 0, size, colors: a.colors ?? {}, eyes: false, outline, shadow: "none" });
  const w = c.box.w + 2 * pad;
  const svg = svgEl("svg", { class: "kp-picture", width: n3(w), height: n3(h), viewBox: `${n3(-w / 2)} ${n3(-size - pad)} ${n3(w)} ${n3(h)}` });
  svg.style.cssText = "display:block;flex:none;overflow:visible";
  svg.append(c.el);
  return svg;
}

/**
 * The head and shoulders of a figure of `side`, as a still picture `h` px square, for a line about a person of that
 * side (a roster entry, a node). The figure is cut square under the shoulders (BUST) and drawn as large as that square
 * allows inside its 3 px outline, so the face is about half as large again as in picture() of the whole figure at the
 * same height. The cut edge itself has no outline: the jacket runs to the bottom of the picture.
 */
export function bust(side: Side, fig: Figure, hair: Hair, h: number): SVGSVGElement {
  const pad = LINE + 1;
  const unit = (h - 2 * pad) / BUST.side;
  if (!(unit > 0)) throw new Error(`cast: a bust ${h} px tall leaves no room for the figure inside its outline`);
  const c = character(figure(fig), { x: 0, y: 0, size: VIEW * unit, colors: suit(side, hair), eyes: false, outline: LINE, shadow: "none" });
  // the square about the figure's foot point (the middle of its view box's bottom edge), with the outline's room
  const x0 = (BUST.x - VIEW / 2) * unit - pad;
  const y0 = (BUST.y - VIEW) * unit - pad;
  const svg = svgEl("svg", { class: "kp-bust", width: n3(h), height: n3(h), viewBox: `${n3(x0)} ${n3(y0)} ${n3(h)} ${n3(h)}` });
  svg.style.cssText = "display:block;flex:none;overflow:hidden";
  svg.append(c.el);
  return svg;
}
