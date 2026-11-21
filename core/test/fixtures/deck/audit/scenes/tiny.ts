// Fixture scene for the deck audit: text sizes on screen. Reported: a 20 px label and a 40 px label drawn at half
// size. Not reported: the same 20 px label inside data-audit="small-ok", and a 16 px label drawn at twice its size.
import type { SlideCtx } from "../../../../../src/deck/index.ts";

export const texts = ["Tiny label", "Exempt label", "Scaled down", "Scaled up"];

function box(parent: HTMLElement, cls: string, css: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = cls;
  el.style.cssText = `position:absolute;${css}`;
  parent.append(el);
  return el;
}

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y } = ctx.content;
  const label = (parent: HTMLElement, cls: string, text: string, css: string) =>
    ctx.text.th(box(parent, cls, `line-height:1.65;color:var(--deck-ink);${css}`), text);

  label(root, "tiny", "Tiny label", `left:${x}px;top:${y}px;font-size:20px`);
  const exempt = box(root, "exempt", `left:${x}px;top:${y + 100}px`);
  exempt.dataset.audit = "small-ok";
  label(exempt, "exempt-label", "Exempt label", "left:0;top:0;font-size:20px");
  const half = box(root, "half", `left:${x}px;top:${y + 200}px;transform:scale(0.5);transform-origin:0 0`);
  label(half, "scaled-down", "Scaled down", "left:0;top:0;font-size:40px;white-space:nowrap");
  const twice = box(root, "twice", `left:${x}px;top:${y + 300}px;transform:scale(2);transform-origin:0 0`);
  label(twice, "scaled-up", "Scaled up", "left:0;top:0;font-size:16px;white-space:nowrap");
  return ctx.gsap.timeline({ paused: true });
}
