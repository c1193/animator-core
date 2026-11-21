// Layout `stats`: 1 to 4 figures side by side (equal shares of ctx.content, styles.css), each on a rule with the
// accent tab: the value, its label under it and an optional note, smaller, under that. A whole number >= 0 rolls up
// from 0 with the kit counter (thousands separated) on its own entrance; a string value rises in as it is. `prefix`
// and `suffix` are static text either side of the value. The kit counter rolls whole numbers only, so a value with
// decimals (`decimals` > 0, or a fraction in the yaml when `decimals` is not given) or below 0 is set as text with
// that many decimals and rises in like a string. The number is GEOMETRY.stats.size px (the counter takes px), set
// on the box as --l-stat-size for the text around it. `build: each` brings one figure per press, its number rolling
// on that press; `all` (the default) every figure at once.
import { counter, type Counter } from "../../../kit/counter.ts";
import { htmlEl, n3, place } from "../../../kit/util.ts";
import { GEOMETRY } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, textEl } from "./shared.ts";

interface StatItem { value: number | string; label: string; prefix?: string; suffix?: string; decimals?: number; note?: string }
interface StatsParams { items: StatItem[]; build?: "all" | "each" }

/** Digits after the point: `decimals`, else as many as the yaml number has. */
const places = (v: number, decimals?: number): number => decimals ?? (String(v).split(".")[1]?.length ?? 0);
/** `v` with `d` decimals and the counter's thousands separator. */
const format = (v: number, d: number): string => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export const stats: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as StatsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "stats");
    const size = GEOMETRY.stats.size;
    box.style.setProperty("--l-stat-size", `${n3(size)}px`);
    const rolls: (Counter | null)[] = [];
    const groups = p.items.map((it) => {
      const item = htmlEl("div", "", "l-stat");
      const value = htmlEl("div", "", "l-stat-value");
      const rise: HTMLElement[] = [];
      const add = (el: HTMLElement) => {
        value.append(el);
        rise.push(el);
      };
      if (it.prefix) add(textEl(ctx, "div", "l-stat-affix", it.prefix));
      let roll: Counter | null = null;
      if (typeof it.value === "number" && places(it.value, it.decimals) === 0 && it.value >= 0) {
        roll = counter(ctx, { x: 0, y: 0, from: 0, to: Math.round(it.value), at: 0, size, anchor: "left" });
        // in flow beside the prefix and suffix (the kit places it absolutely; that anchoring is static)
        roll.el.style.position = "relative";
        roll.el.style.transform = "none";
        value.append(roll.el);
      } else {
        const text = typeof it.value === "number" ? format(it.value, places(it.value, it.decimals)) : it.value;
        add(textEl(ctx, "div", "l-stat-text", text));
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
    return buildSteps(groups, p.build ?? "all", undefined, (tl, i, at) => {
      const roll = rolls[i];
      if (roll) place(tl, roll, at);
    });
  },
};
