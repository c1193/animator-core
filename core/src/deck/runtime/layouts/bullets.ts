// Layout `bullets`: a list of items (the loader accepts 1 to 8), each on a rule that carries a short accent tab,
// with optional sub lines (one level). `build: each` brings one item (with its sub lines) per press; `all` (the
// default) the list at once. More than LISTS.bulletsCompact rows (items + sub lines) take the compact step, so 8
// single-line items fit ctx.content with 2 sub lines (7 items with 4). More text than that runs past ctx.content
// onto the footer and is NOT reported yet: the check (runtime/audit.ts) flags text that overflows its own box or
// the stage, not ctx.content (Task 20 adds the content-box report). data-n on the box is the item count.
import { htmlEl } from "../../../kit/util.ts";
import { LISTS } from "../motion.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, textEl } from "./shared.ts";

type Bullet = string | { text: string; sub?: string[] };
interface BulletsParams { items: Bullet[]; build?: "all" | "each" }

export const bullets: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as BulletsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "bullets");
    let rows = 0;
    const items = p.items.map((b) => {
      const { text, sub = [] } = typeof b === "string" ? { text: b } : b;
      const item = htmlEl("div", "", "l-item");
      item.append(textEl(ctx, "div", "l-text", text), ...sub.map((s) => textEl(ctx, "div", "l-subline", s)));
      box.append(item);
      rows += 1 + sub.length;
      return [item];
    });
    box.dataset.n = String(items.length);
    if (rows > LISTS.bulletsCompact) box.classList.add("is-compact");
    return buildSteps(items, p.build ?? "all");
  },
};
