// Fixture scene for the deck audit: rules and strokes on screen. Reported: a 1 px border, a 1 px stroke and a 4 px
// stroke drawn at a quarter of its size. Not reported: a 2 px border, a 2 px stroke, a shape with no stroke, a 1 px
// border inside data-audit="small-ok", and a 1 px stroke inside a <mask> (never drawn as a line).
import type { SlideCtx } from "../../../../../src/deck/index.ts";

const SVG = "http://www.w3.org/2000/svg";

function svgEl(tag: string, attrs: Record<string, string>, css = ""): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (css) el.setAttribute("style", css);
  return el;
}

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const { x, y } = ctx.content;
  const rule = (cls: string, css: string) => {
    const el = document.createElement("div");
    el.className = cls;
    el.style.cssText = `position:absolute;width:240px;height:120px;${css}`;
    root.append(el);
    return el;
  };
  rule("thin-border", `left:${x}px;top:${y}px;border:1px solid var(--deck-ink)`);
  rule("ok-border", `left:${x + 320}px;top:${y}px;border:2px solid var(--deck-ink)`);
  rule("exempt-border", `left:${x + 640}px;top:${y}px;border:1px solid var(--deck-ink)`).dataset.audit = "small-ok";

  const svg = svgEl("svg", { width: "1200", height: "300", viewBox: "0 0 1200 300" }, `position:absolute;left:${x}px;top:${y + 240}px`);
  const line = (cls: string, x1: number, width: string) =>
    svgEl("line", { class: cls, x1: String(x1), y1: "20", x2: String(x1 + 200), y2: "20" }, `stroke:#1b2130;stroke-width:${width}`);
  svg.append(line("thin-stroke", 0, "1"), line("ok-stroke", 300, "2"));
  const quarter = svgEl("g", { transform: "translate(600 0) scale(0.25)" });
  quarter.append(line("scaled-stroke", 0, "4"));
  svg.append(quarter);
  svg.append(svgEl("rect", { class: "no-stroke", x: "900", y: "0", width: "200", height: "100" }, "fill:#2e6db4"));
  const mask = svgEl("mask", { id: "fixture-mask" });
  mask.append(line("mask-stroke", 0, "1"));
  svg.append(mask);
  root.append(svg);
  return ctx.gsap.timeline({ paused: true });
}
