// Layout `stats`: 1 to 4 figures side by side, each on its own card of paper (equal shares of ctx.content, at most
// GEOMETRY.stats.max wide): the value, its label under it and an optional note, smaller, under that; an optional
// icon (a picture) stands on the card's top edge at the right, in a square of GEOMETRY.icon.stat px (a picture wider
// than it is tall is drawn less tall, centred on the square; the square is no wider than the card's inner width).
// The value line may run under the icon, so the icon stands clear above its ink (see INK): the smaller the number,
// the higher the icon, one height for every icon of the slide; where it would leave the card (a Thai value's marks
// reach the top of the line) the value lines of the slide's cards move down instead. A
// numeric value rolls up from 0 (thousands separated); a string value rises in as it is. `prefix` and `suffix` are
// static text either side of the value, at half its size, on its baseline. A whole number >= 0 rolls on the kit
// counter; the kit counter rolls whole numbers >= 0 only (and is frozen), so a value with decimals (`decimals` > 0,
// or a fraction in the yaml when `decimals` is not given) or below 0 rolls on `roller()` below, the same odometer
// (the kit's odometerDigit) with a point and a sign. Either number enters with the deck rise like the text around
// it: the kit counter's own entrance is dropped.
// The number's size: GEOMETRY.stats.size px, stepped down so that the widest value of the slide fits its card (every
// figure of a slide is set at one size), and no further than GEOMETRY.stats.floor; a string value that is still too
// wide wraps. The size is computed from the characters, not measured, so it is the same wherever the slide mounts.
// `build: each` brings one figure per press, its number rolling on that press; `all` (the default) every figure at
// once. With `art` the art column stands beside the cards.
import { counter, odometerDigit } from "../../../kit/counter.ts";
import { EASE, channel, clamp, htmlEl, n3, type Timeline } from "../../../kit/util.ts";
import { paintsBelow } from "../art.ts";
import { GEOMETRY } from "../motion.ts";
import type { Picture, SlideModule } from "../types.ts";
import { buildSteps, iconEl, layoutBox, plate, slots, textEl } from "./shared.ts";

interface StatItem { value: number | string; label: string; prefix?: string; suffix?: string; decimals?: number; note?: string; icon?: Picture }
interface StatsParams { items: StatItem[]; build?: "all" | "each" }

/** Roll length (s): the kit counter's default, for both rollers. */
const ROLL = 1.6;
/**
 * Widths in em of the number's font size, for choosing that size before anything is drawn: the widest digit of the
 * deck face (Kanit's "0" is 0.67 em; its digits are not tabular), a separator cell (the kit counter's), an average
 * letter of a string value.
 */
const EM = { digit: 0.67, sep: 0.28, letter: 0.6 };

/**
 * Where the ink of a value line starts, for standing an icon clear of it; em of the number's font size, from the
 * characters like the size itself. A value's first line is 1.2 em tall (a number's cell, a string's line) with the
 * face's glyph box centred on it, so its baseline lies `base` under the line's top (Kanit: (1.2 − 1.495) / 2 + 1.1).
 * How far above the baseline the ink reaches: a number, to the top of its digits (0.654; the half-size prefix and
 * suffix stay under that whatever they hold); a string of ASCII, to the top of its tallest signs (brackets, "/",
 * "$": 0.735); any other string, to the top of the glyph box (a Thai tone mark over a vowel reaches it).
 */
const INK = { base: 0.9525, number: 0.66, ascii: 0.74, any: 1.1 };

/** The ink of an item's value line starts this far under the line's top, in em of the number's font size (< 0: above it). */
const inkTopEm = (v: number | string): number =>
  INK.base - (typeof v === "number" ? INK.number : /^[\x20-\x7e]*$/.test(v) ? INK.ascii : INK.any);

/**
 * The advance of each digit 0–9 in em, measured in `box` in the number's face (styles.css .l-stat-value); null where
 * nothing is laid out (the probe mount, tests without a layout engine).
 */
function digitWidths(box: HTMLElement): number[] | null {
  const PX = 1000;
  const probe = htmlEl("div", `position:absolute;visibility:hidden;font-size:${PX}px`, "l-stat-value");
  probe.dataset.audit = "small-ok overlap-ok";
  const cells = Array.from({ length: 10 }, (_, d) => {
    const c = htmlEl("div", "flex:none");
    c.textContent = String(d);
    probe.append(c);
    return c;
  });
  box.append(probe);
  const w = cells.map((c) => c.offsetWidth / PX);
  probe.remove();
  return w.every((x) => x > 0) ? w : null;
}

/**
 * Sets a rolled number as text is set: each digit column as wide as the digit it comes to rest on (`digits`, one per
 * column), where the rollers' own columns are all one width, which leaves a proportional face's "1" standing in a gap
 * and cuts its "0" off. The strip is centred on its column and the window clips above and below only, so a wider
 * digit passing through a narrow column is whole while it rolls. `cols` are the windows (.k-digit, .l-roll-digit),
 * `size` the number's font size in px. A no-op without measured widths.
 */
function setDigits(cols: HTMLElement[], digits: string, size: number, widths: number[] | null): void {
  if (!widths) return;
  cols.forEach((col, i) => {
    const strip = col.firstElementChild as HTMLElement;
    col.style.width = `${n3(widths[Number(digits[i])]! * size)}px`;
    col.style.overflow = "visible";
    col.style.clipPath = `inset(0 ${n3(-size)}px)`;
    strip.style.left = "50%";
    strip.style.width = `${n3(size)}px`;
    strip.style.marginLeft = `${n3(-size / 2)}px`;
  });
}

/**
 * Whether the kit counter shows every digit of the whole number `to` at rest. It fades a column in over a tenth of
 * its place value past the carry, so a number just past a power of ten (100–108, 1,000–1,098) rests with a faint
 * leading digit: those roll on the deck's roller, which shows the column in full at the carry.
 */
function kitShowsAll(to: number): boolean {
  const need = 10 ** (String(to).length - 1);
  return need === 1 || to - need + 1 >= Math.max(1, need * 0.1);
}

/** Digits after the point: `decimals`, else as many as the yaml number has. */
const places = (v: number, decimals?: number): number => decimals ?? (String(v).split(".")[1]?.length ?? 0);

/** The width of an item's value line in em of the number's font size (prefix and suffix are set at half of it). */
function widthEm(it: StatItem): number {
  const affix = ([...(it.prefix ?? "")].length + [...(it.suffix ?? "")].length) * EM.letter * 0.5;
  if (typeof it.value === "string") return [...it.value].length * EM.letter + affix;
  const d = places(it.value, it.decimals);
  const whole = String(Math.floor(Math.abs(it.value))).length;
  const seps = Math.floor((whole - 1) / 3) + (d > 0 ? 1 : 0) + (it.value < 0 ? 1 : 0);
  return (whole + d) * EM.digit + seps * EM.sep + affix;
}

/**
 * `v` with `d` decimals rolling up from 0, an odometer like the kit counter: one fixed-width column per digit, a
 * vertical strip of 0–9 moved by a pure function of the value (odometerDigit on v × 10^d, so carries are the kit's),
 * the "," thousands separator and the "." point in fixed cells, a "−" in front of a value below 0. The units column
 * and the decimals always show (0.0 at the start, never .0); a higher column, and the separator before it, fades in
 * over the carry that brings it to 1 (from 10^p − 1 to 10^p on the scaled value), so at rest every digit the value
 * has is fully shown (the kit's wider ramp, a tenth of the place value, leaves 100–109 with a faint leading "1"; not
 * copied). No entrance of its own (the layout rises it); every size is styles.css
 * (em of the number's font size, the kit counter's proportions). `roll(tl, at)` adds the roll to `tl`.
 */
function roller(v: number, d: number): { el: HTMLDivElement; digits: string; roll(tl: Timeline, at: number): void } {
  const to = Math.round(Math.abs(v) * 10 ** d);
  const n = Math.max(d + 1, String(to).length);
  const el = htmlEl("div", "", "l-roll");
  // a fixed 1.2 em cell (styles.css), below the face's 1.495 em glyph box: the glyph may overhang it (audit opt-out, as
  // the kit's), the sign's as much as the separator's and the point's
  const cell = (cls: string, text: string) => {
    const c = htmlEl("div", "", cls);
    c.textContent = text;
    c.dataset.audit = "clip-ok";
    el.append(c);
    return c;
  };
  if (v < 0) cell("l-roll-sign", "−");
  const cols: { strip: HTMLDivElement; col: HTMLDivElement; p: number }[] = [];
  for (let i = 0; i < n; i++) {
    const p = n - 1 - i;
    const q = p - d; // place in the whole part (< 0: a decimal)
    if (i > 0 && q >= 2 && q % 3 === 2) cell("l-roll-sep", ",");
    if (q === -1) cell("l-roll-point", ".");
    const col = htmlEl("div", "", "l-roll-digit");
    col.dataset.audit = "clip-ok"; // clip window onto the digit strip (audit opt-out)
    const strip = htmlEl("div", "", "l-roll-strip");
    for (let k = 0; k <= 10; k++) {
      const c = htmlEl("div");
      c.textContent = String(k % 10);
      strip.append(c);
    }
    col.append(strip);
    el.append(col);
    cols.push({ strip, col, p });
  }
  const write = (s: number) => {
    for (const c of cols) {
      // the strip is 11 cells: one digit = 100/11 % of its own height
      c.strip.style.transform = `translateY(${n3((-odometerDigit(s, c.p) * 100) / 11)}%)`;
      const need = 10 ** c.p;
      c.col.style.opacity = c.p <= d ? "1" : n3(clamp(s - need + 1));
    }
    // a separator shows with the column on its left ("210", never ",210")
    for (const sep of el.querySelectorAll<HTMLElement>(".l-roll-sep")) sep.style.opacity = (sep.previousElementSibling as HTMLElement).style.opacity;
  };
  const value = channel(0, write);
  return { el, digits: String(to).padStart(n, "0"), roll: (tl, at) => { tl.to(value, { v: to, duration: ROLL, ease: EASE.roll }, at); } };
}

export const stats: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as StatsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "stats");
    const G = GEOMETRY.stats;
    // one size for every figure of the slide: the largest at which the widest value line fits its card
    const cardW = Math.min(G.max, slots(ctx.content.w, p.items.length, G.gap)[0]!.w);
    const widest = Math.max(...p.items.map(widthEm));
    const size = Math.round(clamp((cardW - 2 * G.pad) / widest, G.floor, G.size));
    box.style.setProperty("--l-stat-size", `${n3(size)}px`);
    box.style.setProperty("--l-stat-w", `${n3(cardW)}px`);
    box.style.setProperty("--l-gap", `${n3(G.gap)}px`);
    const widths = digitWidths(box);
    const rolls: (((tl: Timeline, at: number) => void) | null)[] = [];
    // each icon and how far under its square's top its picture ends; `below`: the most an icon of the slide paints
    // under its picture; `ink`: the highest ink of the value lines that have an icon over them, px under the line's top
    const icons: { el: HTMLElement; bottom: number }[] = [];
    let below = 0;
    let ink = Infinity;
    const groups = p.items.map((it) => {
      const item = plate("l-stat");
      const value = htmlEl("div", "", "l-stat-value");
      const rise: HTMLElement[] = [item];
      const add = (el: HTMLElement, moving: HTMLElement = el) => {
        value.append(el);
        rise.push(moving);
      };
      if (it.icon !== undefined) {
        const el = iconEl(it.icon, GEOMETRY.icon.stat, Math.min(GEOMETRY.icon.stat, cardW - 2 * G.pad));
        const h = parseFloat(el.style.height);
        icons.push({ el, bottom: (GEOMETRY.icon.stat + h) / 2 });
        below = Math.max(below, paintsBelow(it.icon, h));
        ink = Math.min(ink, inkTopEm(it.value) * size);
        item.append(el);
      }
      if (it.prefix) add(textEl(ctx, "div", "l-stat-affix", it.prefix));
      let roll: ((tl: Timeline, at: number) => void) | null = null;
      if (typeof it.value === "number") {
        const d = places(it.value, it.decimals);
        if (d === 0 && it.value >= 0 && kitShowsAll(Math.round(it.value))) {
          const to = Math.round(it.value);
          const c = counter(ctx, { x: 0, y: 0, from: 0, to, at: 0, size, anchor: "left" });
          // the kit's own timeline (its 18 px / 0.4 s entrance and its roll) is never placed, and kill() takes it
          // off the global timeline: the body (which the kit hid) takes the deck rise with the text around it, and
          // the roll is added again on the layout's timeline (rollTo, in the enter hook)
          c.tl.kill();
          // in flow beside the prefix and suffix (the kit places it absolutely; that anchoring is static)
          c.el.style.position = "relative";
          c.el.style.transform = "none";
          add(c.el, c.el.querySelector<HTMLElement>(".k-counter-body")!);
          setDigits([...c.el.querySelectorAll<HTMLElement>(".k-digit")], String(to), size, widths);
          roll = (tl, at) => c.rollTo(tl, at, to, ROLL);
        } else {
          const r = roller(it.value, d);
          add(r.el);
          setDigits([...r.el.querySelectorAll<HTMLElement>(".l-roll-digit")], r.digits, size, widths);
          roll = r.roll;
        }
      } else {
        value.classList.add("is-text");
        const text = textEl(ctx, "div", "l-stat-text", it.value);
        // set in a line as tall as a number's cell (1.2 em, styles.css), so every card's label starts on one line:
        // like the cell, lower than the face's glyph box (audit opt-out, as the kit counter's)
        text.dataset.audit = "clip-ok";
        add(text);
      }
      if (it.suffix) add(textEl(ctx, "div", "l-stat-affix", it.suffix));
      const label = textEl(ctx, "div", "l-stat-label", it.label);
      item.append(value, label);
      rise.push(label);
      if (it.note) {
        const note = textEl(ctx, "div", "l-stat-note", it.note);
        item.append(note);
        rise.push(note);
      }
      box.append(item);
      rolls.push(roll);
      return rise;
    });
    // what an icon paints ends G.iconClear px above that ink: the icon is raised for it (never lowered: it stands
    // G.iconUp px above the card's inner top at least; icons of one height stand on one line) while G.iconBite px
    // of its picture stay in the card; past that the value lines of every card start lower (the cards' labels stay
    // on one line)
    const top = icons.length > 0 ? Math.max(G.top, G.iconBite + G.iconClear + below - ink) : G.top;
    box.style.setProperty("--l-stat-top", `${n3(top)}px`);
    for (const i of icons) i.el.style.top = `${n3(Math.min(-G.iconUp, top + ink - G.iconClear - below - i.bottom))}px`;
    return buildSteps(groups, p.build ?? "all", undefined, (tl, i, at) => rolls[i]?.(tl, at), ctx.art);
  },
};
