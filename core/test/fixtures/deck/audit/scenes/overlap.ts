// Fixture scene for the deck audit: text on text. Reported: two labels set on top of each other, and a label on the
// page frame's title. Not reported: text nested in text (an ancestor and its descendant), two overlapping labels
// inside data-audit="overlap-ok", and two labels one above the other whose glyph boxes just touch.
import { FRAME, type SlideCtx } from "../../../../../src/deck/index.ts";

export const texts = [
  "First label", "Second label", "On the title", "Outer text", "inner text", "Allowed one", "Allowed two", "Upper line", "Lower line",
];

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y } = ctx.content;
  const label = (parent: HTMLElement, cls: string, text: string, left: number, top: number) => {
    const el = document.createElement("div");
    el.className = cls;
    el.style.cssText = `position:absolute;left:${left}px;top:${top}px;font-size:44px;line-height:1.65;white-space:nowrap;color:var(--deck-ink)`;
    ctx.text.th(el, text);
    parent.append(el);
    return el;
  };
  label(root, "first", "First label", x, y);
  label(root, "second", "Second label", x + 60, y + 20);
  label(root, "on-title", "On the title", FRAME.title.x + 40, FRAME.title.y + 10);

  const outer = label(root, "outer", "Outer text", x + 900, y);
  const inner = document.createElement("span");
  inner.className = "inner";
  inner.style.cssText = "margin-left:-120px";
  ctx.text.th(inner, "inner text");
  outer.append(" ", inner);

  const allowed = document.createElement("div");
  allowed.dataset.audit = "overlap-ok";
  root.append(allowed);
  label(allowed, "allowed-1", "Allowed one", x, y + 240);
  label(allowed, "allowed-2", "Allowed two", x + 60, y + 260);

  // 44 px at line-height 1.65 (IBM Plex Sans Thai's glyph box): line boxes 72.6 px tall, set exactly one line apart
  label(root, "upper", "Upper line", x + 900, y + 240);
  label(root, "lower", "Lower line", x + 900, y + 240 + 72.6);
  return ctx.gsap.timeline({ paused: true });
}
