// The cast: figures of people for a scene, coloured by the side of the story each belongs to, and still pictures of
// them (or of any emoji) small enough for a row of paper.
// - SIDE: three records (ours, theirs, neutral), each a fill colour, the text colour that goes on it and a paler tone.
//   suit() paints a jacket with the fill; a note or a roster of the same side takes it as its `bar` (`bar: side.key`).
//   paper.banner is the exception: it wants a tone name (`system` for ours, `auto` for theirs).
// - suit(side, hair): a recolour map for the figures of figures.ts. Clothes follow the side; the mouth becomes a dark
//   ink; skin, ears, neck, nose and eyes stay as drawn; the tie is ink for every side.
// - figure(): a dressed figure as an Emoji, for picture().
// - person(): a figure on the stage that pops in, followed by its prop; a mate can stand half behind it; hop() lifts
//   the figure and its prop on a group of their own, so a hop can go anywhere on the timeline, even across the pop.
// - picture() and bust(): stills of a fixed height, for a paper.roster entry or a row of a diagram.node.
// character() draws every part: the recolouring, the ink outline, the squash and stretch of the pop. The figures have
// faces of their own and get no kit eyes. Every drawn part is visibility-hidden until its pop starts (hiddenUntil).
// Stage px throughout; boxes come from the measured art extent (FIGURE_ART) and the view boxes, not from the DOM.
// Browser code, deterministic.
import { character, type Character } from "../character.ts";
import { hiddenUntil } from "../show.ts";
import { BEAT, EASE, channel, clamp, gsap, mixVar, n3, place, preroll, svgEl, tl0, type Box, type Timeline } from "../util.ts";
import { FIGURES, FIGURE_ART, FIGURE_COLORS } from "./figures.ts";

/** Art to draw: flat SVG markup (an emoji), and a map from its source colours to tokens (as character() takes it). */
export interface Emoji { svg: string; colors?: Record<string, string> }

/**
 * A side of the story as three colours, each a token name or a CSS colour (cssColor() turns either into a CSS value):
 * `key` fills a jacket or a bar, `ink` is for text set on `key`, `soft` is the paler tone of the lapels.
 */
export interface Side { key: string; ink: string; soft: string }

/**
 * The three sides, in order of lightness: ours, the system blue of STYLE.md §2 (dark); neutral, soft ink lifted
 * toward paper (middle); theirs, amber (light). Neutral's mix sits between the other two by contrast, so the three
 * jackets stay apart in greyscale too. Each colour keeps one meaning on a slide (STYLE.md §5.1).
 */
export const SIDE = {
  ours: { key: "--system", ink: "--paper", soft: mixVar("--system", "--paper", 0.32) },
  theirs: { key: "--auto", ink: "--ink", soft: mixVar("--auto", "--paper", 0.5) },
  neutral: { key: mixVar("--ink-soft", "--paper", 0.28), ink: "--ink", soft: mixVar("--ink-soft", "--paper", 0.6) },
} as const satisfies Record<string, Side>;

/**
 * The hair a person can be given. `brown` is null: the drawn colour stays. `black` is ink and `grey` a pale mix of
 * soft ink and paper. The eyebrows are drawn in the hair's colour and change with it.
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
/** The mate, in shares of `size`: its offset across (away from the prop), its offset up, its size. */
const MATE = { dx: 0.5, dy: 0.1, size: 0.94 } as const;
/** The prop, in shares of `size`: its offset across (to `propSide`), its offset down, its size. */
const PROP = { dx: 0.4, dy: 0.04, size: 0.54 } as const;
/** Every figure's view box is 32 units square (pinned by the tests). */
const VIEW = 32;
/**
 * The square bust() keeps, in view box units: from the top, wide enough for both shoulders and deep enough for the
 * collar and the knot of the tie.
 */
const BUST = { x: 5, y: 0, side: 22 } as const;
/** The contact shadow under a figure: its radii as shares of `size` (ry at least 4 px) and its ink alpha. */
const CONTACT = { rx: 0.42, ry: 0.06, alpha: 0.16 } as const;
/** Seconds the contact shadow takes to spread to full size once the pop starts. */
const CONTACT_IN = 0.26;
/**
 * A hop as keyframes: seconds from its start, then the lift (a share of `size`, negative is up), the squash across and
 * the stretch down, and the ease into that key. Its length is the last key's time.
 */
const HOP = [
  { t: 0.17, y: -0.16, sx: 0.94, sy: 1.08, ease: "power2.out" },
  { t: 0.32, y: 0, sx: 1, sy: 1, ease: "power2.in" },
  { t: 0.39, y: 0, sx: 1.1, sy: 0.9, ease: "power1.out" },
  { t: 0.61, y: 0, sx: 1, sy: 1, ease: EASE.pop },
] as const;
const HOP_DUR = HOP[HOP.length - 1]!.t;

/** The lift and scale of a hop `u` s after it started: rest before 0 and after its end. A pure function of `u`. */
function hopAt(u: number): { y: number; sx: number; sy: number } {
  let from = { t: 0, y: 0, sx: 1, sy: 1 };
  for (const key of HOP) {
    if (u > from.t && u <= key.t) {
      const k = gsap.parseEase(key.ease)((u - from.t) / (key.t - from.t));
      return { y: from.y + (key.y - from.y) * k, sx: from.sx + (key.sx - from.sx) * k, sy: from.sy + (key.sy - from.sy) * k };
    }
    from = key;
  }
  return { y: 0, sx: 1, sy: 1 };
}

/** The colour each part of a figure takes on `side`; null leaves the colour it was drawn with. */
function dress(side: Side, hair: Hair): Record<Part, string | null> {
  return {
    jacket: side.key,
    lapel: side.soft,
    shirt: "--paper-shade",
    collar: "--paper",
    // ink on every side: a tie in a status colour would be read as a verdict
    tie: "--ink",
    hair: HAIR[hair],
    // drawn crimson, which is too close to the status red on a slide: a dark ink keeps the smile without that meaning
    mouth: mixVar("--ink", "--ink-soft", 0.5),
    skin: null, ear: null, neck: null, nose: null, eyeLight: null, iris: null, eyeDark: null,
  };
}

/**
 * Source colour to new colour, for a figure of `side` with `hair` (default brown). It has a key for each of the
 * fourteen colours the figures are drawn in (FIGURE_COLORS), so a colour can only go unmapped if figures.ts changes.
 * Jacket: the side's `key`; lapels: its `soft`; shirt and collar: paper; tie: ink; hair and eyebrows: `hair`; mouth: a
 * mix of ink and soft ink. Skin, ears, neck, nose and eyes map to the colour they already have. Throws on an unknown
 * hair.
 */
export function suit(side: Side, hair: Hair = "brown"): Record<string, string> {
  if (!Object.hasOwn(HAIR, hair)) throw new Error(`cast: unknown hair "${hair}" (one of ${Object.keys(HAIR).join(", ")})`);
  const to = dress(side, hair);
  return Object.fromEntries((Object.keys(FIGURE_COLORS) as Part[]).map((p) => [FIGURE_COLORS[p], to[p] ?? FIGURE_COLORS[p]]));
}

/** The markup of figure `fig`; throws on a name that is not one (scenes are bundled without a type check). */
function markup(fig: Figure): string {
  if (!Object.hasOwn(FIGURES, fig)) throw new Error(`cast: unknown figure "${fig}" (one of ${Object.keys(FIGURES).join(", ")})`);
  return FIGURES[fig];
}

/** Figure `fig` dressed for `side` with `hair`, as an Emoji: picture(figure(side, fig), h) is a still of the whole figure. */
export function figure(side: Side, fig: Figure, hair: Hair = "brown"): Emoji {
  return { svg: markup(fig), colors: suit(side, hair) };
}

const grow = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });

/** The smallest box holding all of `boxes`. */
function union(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** The painted part of a figure `size` px tall whose view box has its bottom middle at (x, y), stage px. */
const painted = (x: number, y: number, size: number): Box => {
  const u = size / VIEW;
  return { x: x + (FIGURE_ART.x - VIEW / 2) * u, y: y + (FIGURE_ART.y - VIEW) * u, w: FIGURE_ART.w * u, h: FIGURE_ART.h * u };
};

/**
 * A person to stand on the stage. (x, y) is the middle of the bottom edge of the figure's 32-unit view box: the
 * jacket's lower edge lies size / 16 px above it, the figure is centred on x, and the contact shadow is centred on the
 * point itself. `size` is the view box's height in px (the painted figure is 7/8 of it). `side`, `fig` and `hair`
 * choose and dress the drawing (suit). A `prop` is drawn at 0.54 of `size`, 0.4 of `size` to the right of x (to the
 * left when `propSide` is -1) and 0.04 of `size` lower. A `mate`, another figure of the same side at 0.94 of `size`, is
 * placed half a size the other way and a tenth of a size higher, and painted first. `at` is the time of the figure's
 * pop, on the clock of the timeline the person is placed in (with schedule().put, the step's).
 */
export interface PersonOpts {
  x: number;
  y: number;
  size: number;
  side: Side;
  fig: Figure;
  hair?: Hair;
  prop?: Emoji;
  propSide?: 1 | -1;
  mate?: { fig: Figure; hair?: Hair };
  at: number;
}

export interface Person {
  /** A group of, in paint order: the mate, the figure's contact shadow, and the hop group holding figure and prop. */
  el: SVGGElement;
  /** Paused, and holds the whole entrance; put it on a timeline at 0 (schedule().put does). Its duration() is when
   *  the last part has settled. */
  tl: Timeline;
  /**
   * The painted figure, mate and prop at rest, each grown by its 3 px outline: the figures by their measured art
   * extent (FIGURE_ART), the prop by its view box. Contact shadows are not in it.
   */
  box: Box;
  /**
   * Adds a hop of 0.61 s from `at` on `tl`: the figure and its prop rise by 0.16 of `size`, land, squash and settle,
   * and the contact shadow shrinks while they are up. Its own channel drives a group around them, apart from the
   * pop's, so a hop may start before, during or after the entrance, on the person's timeline or any other; any
   * number of hops add up. The mate does not hop.
   */
  hop(tl: Timeline, at: number): void;
}

/**
 * Builds a person of `side` (PersonOpts says where each part stands), dressed by suit(). Timing: the figure's pop
 * (character()'s, 0.56 s) starts at `at`, the prop's PROP_LAG s after it, the mate's BEAT.stagger s after it, and the
 * contact shadow spreads with the figure's. Each part is visibility-hidden until its own pop starts. Outlines are 3 px,
 * the paper's. Throws on an unknown figure or hair, a size that is not above 0, or a propSide other than 1 and -1.
 */
export function person(o: PersonOpts): Person {
  if (!(o.size > 0)) throw new Error(`cast: a person needs a size above 0, got ${o.size}`);
  if (o.propSide !== undefined && o.propSide !== 1 && o.propSide !== -1) throw new Error(`cast: propSide is 1 or -1, got ${String(o.propSide)}`);
  const S = o.size;
  const dir = o.propSide ?? 1;
  const el = svgEl("g", { class: "kp-person" });
  const tl = tl0();
  const boxes: Box[] = [];
  const add = (layer: Element, cls: string, art: string, colors: Record<string, string>, x: number, y: number, size: number, at: number, shadow: "contact" | "none"): Character => {
    const c = character(art, { x, y, size, colors, eyes: false, outline: LINE, shadow, enter: { at, kind: "pop" } });
    c.el.setAttribute("class", `k-char ${cls}`);
    hiddenUntil(c.el, tl, at);
    place(tl, c, 0);
    layer.append(c.el);
    return c;
  };

  if (o.mate) {
    const [mx, my, ms] = [o.x - dir * S * MATE.dx, o.y - S * MATE.dy, S * MATE.size];
    add(el, "kp-mate", markup(o.mate.fig), suit(o.side, o.mate.hair), mx, my, ms, o.at + BEAT.stagger, "contact");
    boxes.push(grow(painted(mx, my, ms), LINE));
  }

  // the figure's contact shadow stays on the ground, outside the group that hops
  const contact = svgEl("g", { class: "kp-contact", transform: `translate(${n3(o.x)} ${n3(o.y)})` });
  const ellipse = svgEl("ellipse", { cx: 0, cy: 0, rx: n3(S * CONTACT.rx), ry: n3(Math.max(4, S * CONTACT.ry)) });
  ellipse.style.cssText = `fill:var(--ink);opacity:${CONTACT.alpha}`;
  contact.append(ellipse);
  hiddenUntil(contact, tl, o.at);
  const lifted = svgEl("g", { class: "kp-hop" });
  el.append(contact, lifted);

  // every hop has its own progress channel (seconds into it); the group's transform and the shadow are a pure function
  // of all of them and of the shadow's spread, whatever order a seek visits them in
  const hops: { v: number }[] = [];
  let spread: { v: number } | undefined;
  const write = () => {
    let y = 0, sx = 1, sy = 1;
    for (const h of hops) {
      const s = hopAt(h.v);
      y += s.y * S;
      sx *= s.sx;
      sy *= s.sy;
    }
    if (y === 0 && sx === 1 && sy === 1) lifted.removeAttribute("transform");
    else lifted.setAttribute("transform", `translate(${n3(o.x)} ${n3(o.y + y)}) scale(${n3(sx)} ${n3(sy)}) translate(${n3(-o.x)} ${n3(-o.y)})`);
    const up = clamp(-y / (S * 0.6));
    const k = (spread?.v ?? 0) * (1 - 0.45 * up);
    ellipse.setAttribute("transform", `scale(${n3(k)} ${n3(k)})`);
  };
  spread = channel(0, write);
  tl.to(spread, { v: 1, duration: CONTACT_IN, ease: "power2.out" }, o.at);

  add(lifted, "kp-figure", markup(o.fig), suit(o.side, o.hair), o.x, o.y, S, o.at, "none");
  boxes.push(grow(painted(o.x, o.y, S), LINE));
  if (o.prop) {
    const c = add(lifted, "kp-prop", o.prop.svg, o.prop.colors ?? {}, o.x + dir * S * PROP.dx, o.y + S * PROP.dy, S * PROP.size, o.at + PROP_LAG, "none");
    boxes.push(grow(c.box, LINE));
  }
  preroll(tl);
  return {
    el, tl, box: union(boxes),
    hop(t, at) {
      const h = channel(0, write);
      hops.push(h);
      t.to(h, { v: HOP_DUR, duration: HOP_DUR, ease: EASE.linear }, at);
    },
  };
}

/**
 * An `<svg>` of height `h` holding `a`, drawn by character() at h - 2 × (outline + 1) px with an ink outline of
 * `outline` px (default 3) and no shadow, so art and outline both stay inside `h`. Its width follows the art's view box
 * at that size, plus the same room each side. Sized for paper: with h = lineBox(28) = 42, a square art gives 42 × 42,
 * the height of a one-line roster entry and the default width of its picture column.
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
 * An `h` px square still of the top of a figure dressed for `side`: hair, face, collar, shoulders. Of the 32-unit view
 * box it shows units 5 to 27 across and 0 to 22 down (BUST), scaled so that square and 4 px of room round it fill
 * `h`; the svg clips at its edges, so the jacket runs flat into the bottom edge with no outline along it. At the same
 * `h` the face comes out 32/22 times as large as in picture(figure(side, fig), h).
 */
export function bust(side: Side, fig: Figure, hair: Hair, h: number): SVGSVGElement {
  const pad = LINE + 1;
  const unit = (h - 2 * pad) / BUST.side;
  if (!(unit > 0)) throw new Error(`cast: a bust ${h} px tall leaves no room for the figure inside its outline`);
  const c = character(markup(fig), { x: 0, y: 0, size: VIEW * unit, colors: suit(side, hair), eyes: false, outline: LINE, shadow: "none" });
  // the square about the figure's foot point (the middle of its view box's bottom edge), with the outline's room
  const x0 = (BUST.x - VIEW / 2) * unit - pad;
  const y0 = (BUST.y - VIEW) * unit - pad;
  const svg = svgEl("svg", { class: "kp-bust", width: n3(h), height: n3(h), viewBox: `${n3(x0)} ${n3(y0)} ${n3(h)} ${n3(h)}` });
  svg.style.cssText = "display:block;flex:none;overflow:hidden";
  svg.append(c.el);
  return svg;
}
