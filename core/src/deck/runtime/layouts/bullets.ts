// Layout `bullets`: a list of items (the loader accepts 1 to 8) on one sheet of paper with the accent bar down its
// left edge, a rule between items. An item is text, or { text, sub, icon, mark }: `sub` lines (one level) sit under
// it, smaller, each behind a short dash; `icon` (a picture) stands in front of it in place of the dot (once one item
// has an icon, every item keeps that column: it is as wide as the slide's widest icon, and an icon is at most
// GEOMETRY.icon.wide times as wide as it is tall); `mark` is a phrase of the text that the highlighter swipes as the
// item enters. `build: each` brings one item (with its sub lines) per press; `all` (the default) the list at once.
// More than LISTS.bulletsCompact rows (items + sub lines) take the compact step; a list still taller than
// ctx.content takes the tight one where it can be measured (fitSteps). More text than that runs past ctx.content
// and the check reports it. data-n on the box is the item count.
import { htmlEl, n3 } from "../../../kit/util.ts";
import { GEOMETRY, LISTS, MOTION } from "../motion.ts";
import type { Picture, SlideModule } from "../types.ts";
import { buildSteps, fitSteps, iconEl, layoutBox, markPhrase, plate, riseIn, swipe, textEl } from "./shared.ts";

type Bullet = string | { text: string; sub?: string[]; icon?: Picture; mark?: string };
interface BulletsParams { items: Bullet[]; build?: "all" | "each" }

/** Room either side of the widest icon in its pin column, px (styles.css: a 56 px icon in the 60 px column). */
const PIN_MARGIN = 2;

export const bullets: SlideModule = {
  mount(root, ctx) {
    const p = ctx.params as unknown as BulletsParams;   // shape checked by the loader (spec.ts)
    const box = layoutBox(root, ctx, "bullets");
    const sheet = plate("l-sheet", true);
    box.append(sheet);
    const list = p.items.map((b) => (typeof b === "string" ? { text: b } : b));
    const rows = list.reduce((n, b) => n + 1 + (b.sub?.length ?? 0), 0);
    const compact = rows > LISTS.bulletsCompact;
    if (compact) box.classList.add("is-compact");
    const icons = list.some((b) => b.icon !== undefined);
    if (icons) box.classList.add("has-icons");
    const iconH = compact ? GEOMETRY.icon.bulletCompact : GEOMETRY.icon.bullet;
    let widest = 0;
    const marks: (HTMLElement | null)[] = [];
    const items = list.map((b) => {
      const item = htmlEl("div", "", "l-item");
      const pin = htmlEl("div", "", "l-pin");
      if (b.icon !== undefined) {
        const icon = iconEl(b.icon, iconH, iconH * GEOMETRY.icon.wide);
        widest = Math.max(widest, parseFloat(icon.style.width));
        pin.append(icon);
      } else pin.append(htmlEl("div", "", "d-dot"));
      const body = htmlEl("div", "", "l-body");
      const text = textEl(ctx, "div", "l-text", b.text);
      marks.push(b.mark ? markPhrase(text, b.text, b.mark) : null);
      body.append(text, ...(b.sub ?? []).map((s) => textEl(ctx, "div", "l-subline", s)));
      item.append(pin, body);
      sheet.append(item);
      return [item];
    });
    box.dataset.n = String(items.length);
    // the pin column (styles.css: made for a square icon) widens to the slide's widest icon, PIN_MARGIN px either side
    if (widest > GEOMETRY.icon.bullet) box.style.setProperty("--l-pin", `${n3(widest + 2 * PIN_MARGIN)}px`);
    fitSteps(box, compact ? ["is-tight"] : ["is-compact", "is-tight"]);
    return buildSteps(items, p.build ?? "all", undefined, (tl, i, at) => {
      // the sheet arrives with the first item; the others land on it
      if (i === 0) riseIn(tl, sheet, at);
      const m = marks[i];
      if (m) swipe(tl, m, at + MOTION.enter * 0.6);
    }, ctx.art);
  },
};
