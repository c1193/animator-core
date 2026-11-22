import { test, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { fit, createStage } from "../../src/deck/runtime/stage.ts";
import { renderChrome } from "../../src/deck/runtime/chrome.ts";
import { FRAME, MOTION } from "../../src/deck/runtime/motion.ts";
import { createDeckText } from "../../src/deck/runtime/text.ts";
import { SAFE_AREA } from "../../src/runtime/safe-area.ts";
import type { Box } from "../../src/kit/util.ts";
import type { SlideData } from "../../src/deck/runtime/types.ts";

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.append(host);
});

const slide = (over: Partial<SlideData> = {}): SlideData => ({
  id: "s", layout: "statement", transition: "swap", chrome: true, appendix: false, params: {}, ...over,
});
const at = (el: HTMLElement, b: Box) => {
  expect(el.style.left).toBe(`${b.x}px`);
  expect(el.style.top).toBe(`${b.y}px`);
};

test("fit keeps the whole stage visible", () => {
  expect(fit({ w: 1920, h: 1080 })).toEqual({ scale: 1, x: 0, y: 0 });
  expect(fit({ w: 960, h: 1080 })).toEqual({ scale: 0.5, x: 0, y: 270 });      // letterbox top/bottom
  expect(fit({ w: 3840, h: 1080 })).toEqual({ scale: 1, x: 960, y: 0 });       // pillarbox
  expect(fit({ w: 1536, h: 730 }).scale).toBeCloseTo(730 / 1080);              // 125 % zoom on 1920×1080-ish window
  expect(fit({ w: 0, h: 0 }).scale).toBeGreaterThan(0);                         // never 0 or NaN
  expect(Number.isNaN(fit({ w: Number.NaN, h: 0 }).x)).toBe(false);
});

test("createStage builds #stage with a background and adds slides as .seq > .world", () => {
  const stage = createStage(host, { w: 1920, h: 1080 });
  expect(stage.el.id).toBe("stage");
  expect(stage.el.parentElement).toBe(host);
  expect(stage.el.firstElementChild!.className).toBe("deck-bg");
  expect(stage.el.style.width).toBe("1920px");
  // fitted to happy-dom's window
  const f = fit({ w: window.innerWidth, h: window.innerHeight });
  expect(stage.el.style.transform).toBe(`translate(${f.x}px, ${f.y}px) scale(${f.scale})`);

  const { root, world } = stage.addSlide("intro");
  expect(root.matches('.seq[data-seq="intro"]')).toBe(true);
  expect(root.parentElement).toBe(stage.el);
  expect(world.className).toBe("world");
  expect(world.parentElement).toBe(root);
  expect(root.style.visibility).toBe("hidden");          // the player shows the current slide

  stage.addSlide("next");
  stage.removeSlide("intro");
  expect([...stage.el.querySelectorAll(".seq")].map((s) => (s as HTMLElement).dataset.seq)).toEqual(["next"]);

  const blank = host.querySelector(".deck-blank") as HTMLElement;
  expect(blank.style.display).toBe("none");
  stage.setBlank(true);
  expect(blank.style.display).toBe("block");
  stage.setBlank(false);
  expect(blank.style.display).toBe("none");
});

test("renderChrome puts title and tag in fixed slots and skips empty ones", () => {
  const text = createDeckText({});
  const full = renderChrome(slide({ title: "What we heard", tag: "III · V.h" }), { footer: "Example Co · Pitch" }, text, { n: 3, of: 19 });
  expect(full.className).toBe("deck-chrome");
  const title = full.querySelector(".deck-title") as HTMLElement;
  const tag = full.querySelector(".deck-tag") as HTMLElement;
  expect(title.textContent).toBe("What we heard");
  expect(tag.textContent).toBe("III · V.h");
  at(title, FRAME.title);
  at(tag, FRAME.tag);
  expect(full.querySelector(".deck-footer-text")!.textContent).toBe("Example Co · Pitch");
  expect(full.querySelector(".deck-page")!.textContent).toBe("3 / 19");
  // the same slot whatever the slide
  const other = renderChrome(slide({ title: "Another, much longer title", tag: "B1" }), undefined, text, { n: 7, of: 19 });
  at(other.querySelector(".deck-title") as HTMLElement, FRAME.title);

  const bare = renderChrome(slide({ title: "", tag: undefined }), undefined, text, null);
  expect(bare.className).toBe("deck-chrome");
  expect(bare.querySelector(".deck-title")).toBeNull();
  expect(bare.querySelector(".deck-tag")).toBeNull();
  expect(bare.querySelector(".deck-footer-text")).toBeNull();
  expect(bare.querySelector(".deck-page")).toBeNull();     // appendix slides carry no page number
});

test("renderChrome shows the brand logo at its end state, right-aligned in the footer", () => {
  const logo = { url: "media/logo.png", w: 200, h: 50 };
  const el = renderChrome(slide(), { logo }, createDeckText({}), { n: 1, of: 2 });
  const mark = el.querySelector(".k-logo") as HTMLElement;
  expect(mark).not.toBeNull();
  expect(mark.style.opacity).toBe("1");
  expect(mark.style.visibility).not.toBe("hidden");
  expect(el.querySelector("image")!.getAttribute("href")).toBe("media/logo.png");
  const w = FRAME.footer.h * (logo.w / logo.h);
  expect(parseFloat(mark.style.left) + w).toBeCloseTo(FRAME.footer.x + FRAME.footer.w);
});

test("deck.css defines the deck tokens as plain literals under the 16:9 selector", () => {
  const css = readFileSync(new URL("../../tokens/deck.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)];
  expect(blocks.map((b) => b[1]!.trim())).toEqual([':root[data-aspect="16:9"]']);
  const vars = Object.fromEntries([...blocks[0]![2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]));
  for (const name of ["--deck-bg", "--deck-ink", "--deck-ink-soft", "--deck-accent", "--deck-rule", "--deck-plate"]) {
    expect({ name, v: vars[name] }).toEqual({ name, v: expect.stringMatching(/^#[0-9a-f]{6}$/) });
  }
  for (const name of ["--fs-deck-title", "--fs-deck-body", "--fs-deck-small"]) {
    expect({ name, v: vars[name] }).toEqual({ name, v: expect.stringMatching(/^\d+px$/) });
    expect(parseInt(vars[name]!, 10)).toBeGreaterThanOrEqual(28);
  }
  expect(vars["--fs-chip"]).toBe("28px");
});

test("the page frame sits inside the safe area and the content box is below the title", () => {
  const s = SAFE_AREA["16:9"];
  for (const b of Object.values(FRAME)) {
    expect(b.x).toBeGreaterThanOrEqual(s.left);
    expect(b.y).toBeGreaterThanOrEqual(s.top);
    expect(b.x + b.w).toBeLessThanOrEqual(1920 - s.right);
    expect(b.y + b.h).toBeLessThanOrEqual(1080 - s.bottom);
  }
  expect(FRAME.content.y).toBeGreaterThanOrEqual(FRAME.title.y + FRAME.title.h);
  expect(FRAME.footer.y).toBeGreaterThanOrEqual(FRAME.content.y + FRAME.content.h);
  expect(FRAME.footer.y).toBeGreaterThanOrEqual(FRAME.footnote.y + FRAME.footnote.h);
  expect(MOTION).toEqual({ enter: 0.45, rise: 24, stagger: 0.08, swapOut: 0.25 });
});
