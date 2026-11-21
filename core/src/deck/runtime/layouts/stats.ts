// Layout `stats`: 1 to 4 figures side by side (equal shares of ctx.content, styles.css), each on a rule with the
// accent tab: the value, its label under it and an optional note, smaller, under that. A numeric value rolls up from
// 0 (thousands separated); a string value rises in as it is. `prefix` and `suffix` are static text either side of the
// value. A whole number >= 0 rolls on the kit counter; the kit counter rolls whole numbers >= 0 only (and is frozen),
// so a value with decimals (`decimals` > 0, or a fraction in the yaml when `decimals` is not given) or below 0 rolls
// on `roller()` below, the same odometer (the kit's odometerDigit) with a point and a sign. Either number enters with
// the deck rise like the text around it: the kit counter's own entrance is dropped. The kit counter's number is
// GEOMETRY.stats.size px (it takes px), set on the box as --l-stat-size for the text and the roller around it.
// `build: each` brings one figure per press, its number rolling on that press; `all` (the default) every figure at once.
import { counter, odometerDigit } from "../../../kit/counter.ts";
import { EASE, channel, clamp, htmlEl, n3, type Timeline } from "../../../kit/util.ts";
import { GEOMETRY } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, textEl } from "./shared.ts";

interface StatItem { value: number | string; label: string; prefix?: string; suffix?: string; decimals?: number; note?: string }
interface StatsParams { items: StatItem[]; build?: "all" | "each" }

/** Roll length (s): the kit counter's default, for both rollers. */
const ROLL = 1.6;

/** Digits after the point: `decimals`, else as many as the yaml number has. */
const places = (v: number, decimals?: number): number => decimals ?? (String(v).split(".")[1]?.length ?? 0);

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
function roller(v: number, d: number): { el: HTMLDivElement; roll(tl: Timeline, at: number): void } {
  const to = Math.round(Math.abs(v) * 10 ** d);
  const n = Math.max(d + 1, String(to).length);
  const el = htmlEl("div", "", "l-roll");
  // a fixed 1.2 em cell (styles.css), below Anuphan's 1.3 em glyph box: the glyph may overhang it (audit opt-out, as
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
    for (const s of el.querySelectorAll<HTMLElement>(".l-roll-sep")) s.style.opacity = (s.previousElementSibling as HTMLElement).style.opacity;
  };
  const value = channel(0, write);
  return { el, roll: (tl, at) => { tl.to(value, { v: to, duration: ROLL, ease: EASE.roll }, at); } };
}

export const stats: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as StatsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "stats");
    const size = GEOMETRY.stats.size;
    box.style.setProperty("--l-stat-size", `${n3(size)}px`);
    const rolls: (((tl: Timeline, at: number) => void) | null)[] = [];
    const groups = p.items.map((it) => {
      const item = htmlEl("div", "", "l-stat");
      const value = htmlEl("div", "", "l-stat-value");
      const rise: HTMLElement[] = [];
      const add = (el: HTMLElement, moving: HTMLElement = el) => {
        value.append(el);
        rise.push(moving);
      };
      if (it.prefix) add(textEl(ctx, "div", "l-stat-affix", it.prefix));
      let roll: ((tl: Timeline, at: number) => void) | null = null;
      if (typeof it.value === "number") {
        const d = places(it.value, it.decimals);
        if (d === 0 && it.value >= 0) {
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
          roll = (tl, at) => c.rollTo(tl, at, to, ROLL);
        } else {
          const r = roller(it.value, d);
          add(r.el);
          roll = r.roll;
        }
      } else {
        add(textEl(ctx, "div", "l-stat-text", it.value));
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
    return buildSteps(groups, p.build ?? "all", undefined, (tl, i, at) => rolls[i]?.(tl, at));
  },
};
