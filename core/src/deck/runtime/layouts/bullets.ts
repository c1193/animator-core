// Layout `bullets`: a list of up to 8 items, each on a rule that carries a short accent tab, with optional sub
// lines (one level). `build: each` brings one item (with its sub lines) per press; `all` (the default) the list at once.
import { htmlEl } from "../../../kit/util.ts";
import type { SlideModule } from "../types.ts";
import { buildSteps, layoutBox, textEl } from "./shared.ts";

type Bullet = string | { text: string; sub?: string[] };
interface BulletsParams { items: Bullet[]; build?: "all" | "each" }

export const bullets: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as BulletsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "bullets");
    const items = p.items.map((b) => {
      const { text, sub = [] } = typeof b === "string" ? { text: b } : b;
      const item = htmlEl("div", "", "l-item");
      item.append(textEl(ctx, "div", "l-text", text), ...sub.map((s) => textEl(ctx, "div", "l-subline", s)));
      box.append(item);
      return [item];
    });
    return buildSteps(items, p.build ?? "all");
  },
};
