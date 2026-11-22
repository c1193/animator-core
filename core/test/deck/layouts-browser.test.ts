// The classic layouts measured in a real browser (Chrome, the bundled faces loaded): the gallery deck must check
// clean, too much content must be stepped down or reported, and the look's rules (28 px text, 2 px rules, one title
// position, an art column beside the text) are read back from the page itself, not from the audit's verdict.
// One `anim deck check` of the gallery and of the overflow fixture, then one open page per deck for the measuring.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import type { Browser, Page } from "puppeteer-core";
import { buildDeck } from "../../src/deck/build.ts";
import { checkDeck, type DeckCheck } from "../../src/deck/check.ts";
import { artSplit, ART } from "../../src/deck/runtime/art.ts";
import { FRAME, GEOMETRY, REST } from "../../src/deck/runtime/motion.ts";
import { LAYOUT_NAMES, loadDeck, type SlideSpec } from "../../src/deck/spec.ts";
import { launchBrowser, openDeck, type OpenDeck } from "./e2e.ts";

const CORE = resolve(import.meta.dir, "../..");
const FIX = join(CORE, "test/fixtures/deck");
const GALLERY = join(FIX, "gallery/deck.yaml");
const OVERFLOW = join(FIX, "overflow/deck.yaml");
const BASIC = join(FIX, "basic/deck.yaml");
const VIGNETTE = join(FIX, "gallery/scenes/vignette.ts");
const SCREEN = join(FIX, "gallery/assets/screen.svg");
/** One check of a deck of a dozen slides on a loaded machine: a build, a browser, a still per hold. */
const T = 240_000;
/** Rounding of a laid-out box, px. */
const EPS = 0.5;

interface Rect { left: number; top: number; right: number; bottom: number }
interface TextBox { cls: string; text: string; px: number; rect: Rect; inLayout: boolean; clipped: string | null }
interface Line { what: string; px: number }
interface Frame {
  id: string;
  /** the classic layout's box (the slide's content box), when the slide has one */
  layout: Rect | null;
  layoutClass: string;
  /** every visible text holder of the slide (page frame included) outside art scenes and pictures */
  texts: TextBox[];
  /** every visible border, drawn pseudo-element and SVG stroke of the layout and the page frame, by its thickness */
  lines: Line[];
  title: { slot: Rect; first: Rect; lines: Rect } | null;
  art: { box: Rect; drawn: Rect[]; html: string } | null;
}
type DeckWindow = { __deck: { slides: { id: string; holds: number; appendix: boolean }[]; goto(slide: number | string, hold: number): Promise<void> } };

/** Goes to `slide` at `hold` and reads the frame back from the page: boxes in stage px (the page is 1920 × 1080). */
async function frame(page: Page, slide: string, hold: number): Promise<Frame> {
  await page.evaluate((s: string, h: number) => (window as unknown as DeckWindow).__deck.goto(s, h), slide, hold);
  return page.evaluate((id: string) => {
    const seq = [...document.querySelectorAll<HTMLElement>("#stage > .seq")].find((s) => s.dataset.seq === id)!;
    const box = (r: { left: number; top: number; right: number; bottom: number }) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const union = (rs: { left: number; top: number; right: number; bottom: number }[]) => ({
      left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)),
      right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)),
    });
    const visible = (el: Element) => {
      if (getComputedStyle(el).visibility !== "visible" || el.getClientRects().length === 0) return false;
      for (let e: Element | null = el; e && e !== seq.parentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === "none" || Number(cs.opacity) === 0) return false;
      }
      return true;
    };
    /** the glyph boxes of the element's own words and text */
    const glyphs = (el: Element) => {
      const out: DOMRect[] = [];
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && (n.textContent ?? "").trim() !== "") {
          const range = document.createRange();
          range.selectNodeContents(n);
          out.push(...range.getClientRects());
        } else if (n.nodeType === 1 && (n as Element).classList.contains("tw")) out.push(...(n as Element).getClientRects());
      }
      return out.filter((r) => r.width > 0 && r.height > 0);
    };
    const layoutEl = seq.querySelector<HTMLElement>(".deck-layout");
    const own = [...seq.querySelectorAll<HTMLElement>(".deck-layout, .deck-layout *, .deck-chrome *")];

    const texts = [];
    for (const el of own) {
      if (el.classList.contains("tw") || el.closest('[data-audit~="small-ok"]') || !visible(el)) continue;
      const rects = glyphs(el);
      if (!rects.length) continue;
      // an ancestor inside the layout that would cut the text off instead of letting it show (the counter's digit
      // windows aside: they are clip windows on purpose)
      let clipped: string | null = null;
      for (let e: HTMLElement | null = el; e && e !== seq; e = e.parentElement) {
        if (e.closest('[data-audit~="clip-ok"]')) break;
        if (getComputedStyle(e).overflow !== "visible") clipped = e.className;
      }
      texts.push({
        cls: el.className, text: (el.textContent ?? "").slice(0, 40), px: parseFloat(getComputedStyle(el).fontSize),
        rect: union(rects.map(box)), inLayout: !!layoutEl?.contains(el), clipped,
      });
    }

    const lines = [];
    const clear = (c: string) => c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
    for (const el of own) {
      if (el.closest('[data-audit~="small-ok"]') || !visible(el)) continue;
      const cs = getComputedStyle(el);
      const name = `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").split(/\s+/).join(".")}`;
      if (el instanceof SVGElement) {
        if (["path", "line", "polyline", "polygon", "rect", "circle", "ellipse"].includes(el.localName) && cs.stroke !== "none" && cs.fill !== cs.stroke && !el.closest("defs, clipPath, mask")) {
          lines.push({ what: `${name} stroke`, px: parseFloat(cs.strokeWidth) });
        }
        continue;
      }
      for (const side of ["top", "right", "bottom", "left"]) {
        const w = parseFloat(cs.getPropertyValue(`border-${side}-width`));
        if (w > 0 && cs.getPropertyValue(`border-${side}-style`) !== "none" && !clear(cs.getPropertyValue(`border-${side}-color`))) lines.push({ what: `${name} border-${side}`, px: w });
      }
      // a drawn pseudo-element (a dash, a dot, a pole, the accent bar): its thinner side
      for (const pseudo of ["::before", "::after"]) {
        const ps = getComputedStyle(el, pseudo);
        if (ps.content === "none" || ps.display === "none" || clear(ps.backgroundColor)) continue;
        const w = parseFloat(ps.width), h = parseFloat(ps.height);
        if (Number.isFinite(w) && Number.isFinite(h)) lines.push({ what: `${name}${pseudo}`, px: Math.min(w, h) });
      }
    }

    const titleEl = seq.querySelector<HTMLElement>(".deck-chrome .deck-title");
    const words = titleEl ? [...titleEl.querySelectorAll(".tw")].map((w) => box(w.getBoundingClientRect())) : [];
    const artEl = seq.querySelector<HTMLElement>(".deck-art");
    const artBox = artEl ? { left: Number(artEl.dataset.x), top: Number(artEl.dataset.y), right: Number(artEl.dataset.x) + Number(artEl.dataset.w), bottom: Number(artEl.dataset.y) + Number(artEl.dataset.h) } : null;
    return {
      id,
      layout: layoutEl ? box(layoutEl.getBoundingClientRect()) : null,
      layoutClass: layoutEl?.className ?? "",
      texts, lines,
      title: titleEl ? { slot: box(titleEl.getBoundingClientRect()), first: words[0]!, lines: union(words) } : null,
      art: artEl && artBox ? {
        box: artBox,
        // what the art draws: its picture, or the scene's labels and its characters
        drawn: [...artEl.querySelectorAll(".d-art-pic, .k-label-body, .k-char .k-art")].filter(visible).map((e) => box(e.getBoundingClientRect())),
        html: artEl.outerHTML,
      } : null,
    };
  }, slide);
}

const inside = (r: Rect, b: Rect, tol = 2) => r.left >= b.left - tol && r.top >= b.top - tol && r.right <= b.right + tol && r.bottom <= b.bottom + tol;
const STAGE: Rect = { left: 0, top: 0, right: 1920, bottom: 1080 };
const rectOf = (b: { x: number; y: number; w: number; h: number }): Rect => ({ left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h });

let work: string;
let browser: Browser;
let gallery: DeckCheck;
let overflow: DeckCheck;
let g: OpenDeck;
let o: OpenDeck;
let gSlides: SlideSpec[];
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-layouts-"));
  gallery = await checkDeck(GALLERY, join(work, "gallery-check"));
  overflow = await checkDeck(OVERFLOW, join(work, "overflow-check"));
  browser = await launchBrowser();
  g = await openDeck(await buildDeck(GALLERY, join(work, "gallery")), "http", { browser, suffix: "#title/1" });
  o = await openDeck(await buildDeck(OVERFLOW, join(work, "overflow")), "http", { browser, suffix: "#long-table/1" });
  gSlides = (await loadDeck(GALLERY)).spec.slides;
}, T);
afterAll(async () => {
  await g?.close();
  await o?.close();
  await browser?.close().catch(() => undefined);
  rmSync(work, { recursive: true, force: true });
});

/** A one-colour PNG of w × h px, made here: the pictures of a test deck that the fixtures do not have. */
function flatPng(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);   // 8 bits a channel, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const rows = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const meets = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const holdsOf = (d: OpenDeck) => d.page.evaluate(() => (window as unknown as DeckWindow).__deck.slides);

test("the gallery deck checks clean", () => {
  expect(gallery.issues).toEqual([]);
  // and it shows what it is there to show: every classic layout but video, every build mode, icons on at least
  // three layouts, an art picture, an art scene, a mark, a footnote, Thai beside English, a two-slide appendix
  const by = (f: (s: SlideSpec) => boolean) => gSlides.filter(f).map((s) => s.id);
  expect([...new Set(gSlides.map((s) => s.layout))].sort()).toEqual(LAYOUT_NAMES.filter((n) => n !== "video").sort());
  expect([...new Set(gSlides.map((s) => s.params.build).filter((b) => b !== undefined))].sort()).toEqual(["each", "rows"]);
  expect(by((s) => s.params.build === undefined).length).toBeGreaterThan(0);          // `all`, the default
  const withIcons = new Set(gSlides.filter((s) => JSON.stringify(s.params).includes("/assets/icons/")).map((s) => s.layout));
  expect(withIcons.size).toBeGreaterThanOrEqual(3);
  expect(by((s) => s.art?.src !== undefined).length).toBeGreaterThanOrEqual(1);
  expect(by((s) => s.art?.scene !== undefined)).toEqual(["title"]);
  expect(by((s) => JSON.stringify(s.params).includes('"mark"')).length).toBeGreaterThanOrEqual(1);
  expect(by((s) => s.footnote !== undefined)).toHaveLength(1);
  expect(by((s) => /[฀-๿]/.test(s.title ?? "")).length).toBeGreaterThanOrEqual(1);
  expect(by((s) => s.appendix)).toHaveLength(2);
});

test("long content is reported, not clipped", async () => {
  const slides = await holdsOf(o);
  const REPORT = new Set(["text-overflow", "overflow-stage", "overlap"]);
  const seen: Record<string, { fits: boolean; reported: boolean; steps: string }> = {};
  for (const s of slides) {
    const f = await frame(o.page, s.id, s.holds - 1);
    // measured here, not taken from the audit: every line of the layout inside the slide's content box, the title
    // inside its slot, and everything on the stage
    const content = rectOf(FRAME.content);
    expect([f.layout!.left, f.layout!.right]).toEqual([content.left, content.right]);
    const out = f.texts.filter((t) => (t.inLayout && !inside(t.rect, content)) || !inside(t.rect, STAGE, 0));
    const titleFits = !f.title || inside(f.title.lines, rectOf(FRAME.title));
    const fits = out.length === 0 && titleFits;
    const reported = overflow.issues.some((i) => i.slide === s.id && REPORT.has(i.kind));
    seen[s.id] = { fits, reported, steps: f.layoutClass.split(" ").filter((c) => c.startsWith("is-")).join(" ") };
    // either it fits, or the check says so
    expect({ slide: s.id, ok: fits || reported }).toEqual({ slide: s.id, ok: true });
    // and what does not fit is still on the page to be seen: no box inside the layout cuts text off
    expect({ slide: s.id, clipped: f.texts.filter((t) => t.clipped).map((t) => `${t.cls} in ${t.clipped}`) }).toEqual({ slide: s.id, clipped: [] });
  }
  // what each layout does with too much: the statement and the agenda step down until they fit; the table (at its
  // 28 px floor), the three-line title and the 40-row list cannot, and are reported
  expect(seen).toEqual({
    "long-table": { fits: false, reported: true, steps: "" },
    "long-title": { fits: false, reported: true, steps: "" },
    "long-statement": { fits: true, reported: false, steps: "is-compact is-tight" },
    "long-bullets": { fits: false, reported: true, steps: "is-compact is-tight" },
    "long-agenda": { fits: true, reported: false, steps: "is-split is-tight" },
  });
  // the table stepped its font down to the floor before it gave up
  await frame(o.page, "long-table", 0);
  const table = await o.page.evaluate(() => getComputedStyle(document.querySelector('.seq[data-seq="long-table"] .l-table')!).fontSize);
  expect(table).toBe("28px");
}, T);

test("no layout shows text below 28 px or a rule below 2 px", async () => {
  const small: string[] = [];
  const thin: string[] = [];
  let texts = 0;
  let lines = 0;
  // every hold of the gallery, and the overflow fixture at its last holds (the smallest steps of every layout)
  for (const [d, all] of [[g, true], [o, false]] as const) {
    for (const s of await holdsOf(d)) {
      for (let h = all ? 0 : s.holds - 1; h < s.holds; h++) {
        const f = await frame(d.page, s.id, h);
        texts += f.texts.length;
        lines += f.lines.length;
        for (const t of f.texts) if (t.px < 28 - 0.01) small.push(`${s.id} h${h + 1} ${t.cls} "${t.text}": ${t.px} px`);
        for (const l of f.lines) if (l.px < 2 - 0.01) thin.push(`${s.id} h${h + 1} ${l.what}: ${l.px} px`);
      }
    }
  }
  expect(small).toEqual([]);
  expect(thin).toEqual([]);
  // the page was really read
  expect(texts).toBeGreaterThan(300);
  expect(lines).toBeGreaterThan(300);
}, T);

test("the title sits at the same position on every slide with chrome", async () => {
  const titles: { id: string; slot: Rect; first: Rect; lines: Rect }[] = [];
  for (const s of await holdsOf(g)) {
    const f = await frame(g.page, s.id, 0);
    if (f.title) titles.push({ id: s.id, ...f.title });
  }
  // every slide but title and end, a Thai title and a two-line title among them
  expect(titles.map((t) => t.id)).toEqual(gSlides.filter((s) => s.chrome).map((s) => s.id));
  const thai = gSlides.filter((s) => s.chrome && /[฀-๿]/.test(s.title ?? "")).map((s) => s.id);
  expect(thai.length).toBeGreaterThan(0);
  const ref = titles[0]!;
  expect(ref.slot).toEqual(rectOf(FRAME.title));
  for (const t of titles) {
    expect({ id: t.id, slot: t.slot }).toEqual({ id: t.id, slot: ref.slot });
    // the first word's glyph box: the same left edge and the same top, whatever the script and the number of lines
    expect(Math.abs(t.first.left - ref.first.left)).toBeLessThanOrEqual(EPS);
    expect(Math.abs(t.first.top - ref.first.top)).toBeLessThanOrEqual(EPS);
    // and the whole title stays in its slot, above the content box
    expect({ id: t.id, inSlot: inside(t.lines, ref.slot, EPS) }).toEqual({ id: t.id, inSlot: true });
  }
  const twoLines = titles.filter((t) => t.lines.bottom - t.lines.top > 1.6 * (t.first.bottom - t.first.top)).map((t) => t.id);
  expect(twoLines).toEqual(["how"]);
}, T);

test("a layout shorter than its content box rests a little above the middle; one that fills it stays at the top", async () => {
  const seen: Record<string, number> = {};
  for (const [d, specs] of [[g, gSlides], [o, (await loadDeck(OVERFLOW)).spec.slides]] as const) {
    for (const s of specs) {
      if (!s.layout || s.layout === "title" || s.layout === "end") continue;
      await frame(d.page, s.id, 0);
      // the layout's box and the laid-out bottom of what it holds (entrance offsets are transforms: not counted)
      const m = await d.page.evaluate((id: string) => {
        const box = document.querySelector<HTMLElement>(`.seq[data-seq="${id}"] .deck-layout`)!;
        const used = Math.max(...[...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement).map((c) => c.offsetTop + c.offsetHeight));
        return { top: parseFloat(box.style.top), h: box.clientHeight, used };
      }, s.id);
      const content = s.footnote ? FRAME.contentNoted : FRAME.content;
      expect(m.h).toBe(content.h);
      const rests = (REST.layouts as readonly string[]).includes(s.layout);
      const want = rests ? Math.max(0, Math.round((content.h - m.used) * REST.share)) : 0;
      expect({ id: s.id, dy: m.top - content.y }).toEqual({ id: s.id, dy: want });
      seen[s.id] = m.top - content.y;
    }
  }
  // both cases were met: short lists and charts moved down, the over-full ones did not
  expect(seen.how).toBeGreaterThan(60);
  expect(seen["alert-path"]).toBeGreaterThan(100);
  expect([seen["long-table"], seen["long-bullets"], seen.problem, seen.pilot]).toEqual([0, 0, 0, 0]);
}, T);

test("a rolled number is set like text: each digit column as wide as its digit, none cut off at the sides", async () => {
  await frame(g.page, "pilot", 0);
  const cols = await g.page.evaluate(() => {
    const value = document.querySelector<HTMLElement>('.seq[data-seq="pilot"] .l-stat-value')!;
    const size = parseFloat(getComputedStyle(value).fontSize);
    // the advance of a digit in the number's face, measured here
    const advance = (d: string) => {
      const s = document.createElement("span");
      s.style.cssText = `position:absolute;visibility:hidden;font:700 1000px ${getComputedStyle(value).fontFamily}`;
      s.textContent = d;
      document.body.append(s);
      const w = s.offsetWidth / 1000;
      s.remove();
      return w;
    };
    return [...document.querySelectorAll<HTMLElement>('.seq[data-seq="pilot"] .k-digit')].map((col) => {
      // the digit the column rests on: the strip cell that lies in the window
      const win = col.getBoundingClientRect();
      const cell = [...col.querySelectorAll<HTMLElement>(".k-strip > div")].find((c) => Math.abs(c.getBoundingClientRect().top - win.top) < 1)!;
      const range = document.createRange();
      range.selectNodeContents(cell);
      const glyph = range.getBoundingClientRect();
      const cs = getComputedStyle(col);
      return {
        digit: cell.textContent!, em: parseFloat(col.style.width) / size, advance: advance(cell.textContent!),
        centred: Math.abs((glyph.left + glyph.right) / 2 - (win.left + win.right) / 2), overflow: cs.overflow, clip: cs.clipPath,
      };
    });
  });
  // 21, 0 and 38: digits of different widths in the deck face (the "1" far narrower than the "0")
  expect(cols.map((c) => c.digit).join("")).toBe("21038");
  for (const c of cols) {
    expect(Math.abs(c.em - c.advance)).toBeLessThan(0.002);
    expect(c.centred).toBeLessThan(0.6);
    // the window cuts above and below only
    expect(c.overflow).toBe("visible");
    expect(c.clip).toMatch(/^inset\(0(px)? -/);
  }
  const by = Object.fromEntries(cols.map((c) => [c.digit, c.em]));
  expect(by["1"]!).toBeLessThan(by["0"]! - 0.2);
}, T);

test("an art column narrows the text column and never overlaps it", async () => {
  const withArt = gSlides.filter((s) => s.art);
  expect(withArt.map((s) => s.id)).toEqual(["title", "problem", "end"]);
  for (const s of withArt) {
    const f = await frame(g.page, s.id, 0);
    const content = s.chrome ? FRAME.content : { x: 96, y: 54, w: 1728, h: 972 };
    const split = artSplit(content, s.art!);
    // the layout box is the text column, the art box the rest, ART.gap apart
    expect({ id: s.id, layout: f.layout, art: f.art!.box }).toEqual({ id: s.id, layout: rectOf(split.text), art: rectOf(split.art) });
    expect(split.text.w).toBe(content.w - Math.round(content.w * s.art!.size) - ART.gap);
    expect(f.layout!.right + ART.gap).toBe(f.art!.box.left);
    expect(f.layoutClass).toContain("has-art");
    // drawn: every line of the layout's text inside the text column, everything the art draws inside the art box
    const texts = f.texts.filter((t) => t.inLayout);
    expect(texts.length).toBeGreaterThan(0);
    expect({ id: s.id, out: texts.filter((t) => !inside(t.rect, f.layout!)).map((t) => t.cls) }).toEqual({ id: s.id, out: [] });
    expect(f.art!.drawn.length).toBeGreaterThan(0);
    expect({ id: s.id, out: f.art!.drawn.filter((r) => !inside(r, f.art!.box)) }).toEqual({ id: s.id, out: [] });
    for (const t of texts) for (const r of f.art!.drawn) expect(t.rect.right <= r.left || r.right <= t.rect.left || t.rect.bottom <= r.top || r.bottom <= t.rect.top).toBe(true);
  }
}, T);

test("an art scene's timeline has finished by the first hold", async () => {
  // a list that builds over three presses, with the gallery's vignette beside it: the art plays in the first step
  const dir = join(work, "art-first");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "deck.yaml"), `meta: { title: Art in the first step, aspect: "16:9", lang: en }
slides:
  - id: list
    layout: bullets
    title: Three presses
    build: each
    items: [The first point, The second point, The third point]
    art: { scene: ${VIGNETTE}, size: 0.4 }
`);
  const d = await openDeck(await buildDeck(join(dir, "deck.yaml"), join(dir, "out")), "http", { browser, suffix: "#list/1" });
  try {
    // the art adds no hold: one per item
    expect(await holdsOf(d)).toEqual([{ id: "list", holds: 3, appendix: false }]);
    const first = await frame(d.page, "list", 0);
    const last = await frame(d.page, "list", 2);
    // at the first hold the scene's last entrance is over (the name that pops last is fully there) …
    const told = await d.page.evaluate(() => {
      const body = [...document.querySelectorAll<HTMLElement>(".deck-art .k-label")].find((l) => l.textContent === "Caretaker knows")!.querySelector<HTMLElement>(".k-label-body")!;
      const cs = getComputedStyle(body);
      return { opacity: cs.opacity, visibility: cs.visibility, transform: cs.transform };
    });
    expect(told).toEqual({ opacity: "1", visibility: "visible", transform: "matrix(1, 0, 0, 1, 0, 0)" });
    // … and nothing in the art moves after it: the same markup at the last hold
    expect(first.art!.html.length).toBeGreaterThan(1000);
    expect(last.art!.html).toBe(first.art!.html);
    expect(d.errors).toEqual([]);
  } finally {
    await d.close();
  }
}, T);

test("an icon wider than it is tall keeps clear of the text beside it and stays on its sheet or card", async () => {
  // the gallery's icons are all square: here a 4:1 mark, once drawn (an svg sticker) and once a raster (a paper
  // tile), in front of list items, on stat cards and on the blocks of a timeline
  const dir = join(work, "wide-icons");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "wide.png"), flatPng(400, 100, [214, 84, 74]));
  writeFileSync(join(dir, "wide.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" width="400" height="100"><rect width="400" height="100" rx="20" fill="#3a7bd5"/></svg>');
  writeFileSync(join(dir, "deck.yaml"), `meta: { title: Wide icons, aspect: "16:9", lang: en }
slides:
  - id: marks
    layout: bullets
    title: Wide marks in front of list items
    items:
      - { text: A wide raster mark in front of this item, icon: wide.png }
      - { text: A wide drawn mark in front of this item, icon: wide.svg }
      - An item without a picture keeps the column
  - id: cards
    layout: stats
    title: Wide marks on stat cards
    items:
      - { value: 21038, label: Readings a day, icon: wide.png }
      - { value: Every 10 minutes, label: Each pump reports, icon: wide.svg }
      - { value: 99.5, suffix: "%", label: Uptime, icon: wide.png }
      - { value: 14, label: Breakdowns last year, icon: wide.svg }
  - id: blocks
    layout: timeline
    title: Wide marks on the blocks of a plan
    phases:
      - { label: Fit, note: Sensors, icon: wide.png }
      - { label: Watch, note: Two weeks, icon: wide.svg }
      - { label: Tune, note: Limits, icon: wide.png }
      - { label: Train, note: Caretakers, icon: wide.svg }
      - { label: Run, note: All sites, icon: wide.png }
      - { label: Review, note: Quarterly, icon: wide.svg }
`);
  const check = await checkDeck(join(dir, "deck.yaml"), join(dir, "check"));
  expect(check.issues).toEqual([]);
  const d = await openDeck(await buildDeck(join(dir, "deck.yaml"), join(dir, "out")), "http", { browser, suffix: "#marks/1" });
  try {
    /** Per `holder` of the slide: its box, what each icon in it paints, and the glyph boxes of the text in it. */
    const read = async (slide: string, holder: string) => {
      await d.page.evaluate((s: string) => (window as unknown as DeckWindow).__deck.goto(s, 0), slide);
      return d.page.evaluate((id: string, sel: string) => {
        const box = (r: { left: number; top: number; right: number; bottom: number }) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        const seq = [...document.querySelectorAll<HTMLElement>("#stage > .seq")].find((s) => s.dataset.seq === id)!;
        return [...seq.querySelectorAll<HTMLElement>(sel)].map((h) => ({
          box: box(h.getBoundingClientRect()),
          // a sticker's outline and shadow are drawn outside its element: the painted box is what the svg draws
          icons: [...h.querySelectorAll<HTMLElement>(".l-icon")].map((icon) => {
            const rs = [icon, ...icon.querySelectorAll("svg *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
            return {
              left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)),
              right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)),
              w: icon.offsetWidth, h: icon.offsetHeight,
            };
          }),
          // the ink of the words and of a rolled number's digits (its windows). A word's box is the face's glyph box
          // (1.495 em) and a digit's window a 1.2 em cell with the glyph centred in it: the top fifth of either holds
          // no ink of a Latin letter or a digit, and an icon that stands on a stat card's top edge reaches into it
          texts: [...h.querySelectorAll(".tw, .k-digit, .l-roll-digit")].map((e) => {
            const r = box(e.getBoundingClientRect());
            return { ...r, top: r.top + 0.2 * (r.bottom - r.top) };
          }).filter((r) => r.right > r.left && r.bottom > r.top),
          pin: [...h.querySelectorAll<HTMLElement>(".l-pin")].map((e) => box(e.getBoundingClientRect()))[0] ?? null,
        }));
      }, slide, holder);
    };
    const clear = (slide: string, hs: Awaited<ReturnType<typeof read>>, icons: number) => {
      expect(hs.flatMap((h) => h.icons)).toHaveLength(icons);
      for (const h of hs) {
        expect(h.texts.length).toBeGreaterThan(0);
        for (const icon of h.icons) {
          expect({ slide, over: h.texts.filter((t) => meets(icon, t)) }).toEqual({ slide, over: [] });
          expect({ slide, left: icon.left >= h.box.left, right: icon.right <= h.box.right }).toEqual({ slide, left: true, right: true });
          // still a wide mark, not squeezed into a square
          expect(icon.w).toBeGreaterThan(1.5 * icon.h);
        }
      }
    };

    // bullets: each icon in its pin column, the columns all one width, the sheet's accent bar and the text clear of it
    const items = await read("marks", ".l-item");
    clear("marks", items, 2);
    const bar = await d.page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".layout-bullets .l-sheet")!, "::before").width));
    expect(bar).toBeGreaterThan(0);
    const sheet = (await read("marks", ".l-sheet"))[0]!.box;
    expect(new Set(items.map((it) => Math.round(it.pin!.right - it.pin!.left))).size).toBe(1);
    for (const it of items) {
      for (const icon of it.icons) {
        expect(icon.left).toBeGreaterThanOrEqual(sheet.left + bar);
        expect(icon.w).toBeLessThanOrEqual(it.pin!.right - it.pin!.left);
      }
      expect(Math.min(...it.texts.map((t) => t.left))).toBeGreaterThanOrEqual(it.pin!.right);
    }
    // stats: on its own card, clear of the number, the label and the card beside it, and no bigger than the square
    // a square icon takes on the card's top edge
    const cards = await read("cards", ".l-stat");
    clear("cards", cards, 4);
    for (const icon of cards.flatMap((c) => c.icons)) expect(icon.w).toBeLessThanOrEqual(GEOMETRY.icon.stat);
    // timeline blocks: on its own block, clear of the number badge and the phase's name
    clear("blocks", await read("blocks", ".l-block"), 6);
    expect(d.errors).toEqual([]);
  } finally {
    await d.close();
  }
}, T);

test("a stat card's icon ends above the ink of the value under it, and still stands on the card", async () => {
  // square icons (the gallery's) on cards whose value runs under them: four and five digits on four cards, a prefix,
  // a string value, Thai values with marks above the line, a 4:1 mark, and one large card. The ink is measured in
  // the page (the canvas' glyph metrics in the element's own font), not taken from the layout's own numbers.
  const dir = join(work, "stat-icons");
  mkdirSync(dir, { recursive: true });
  const icon = (name: string) => join(FIX, "gallery/assets/icons", `${name}.svg`);
  writeFileSync(join(dir, "wide.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" width="400" height="100"><rect width="400" height="100" rx="20" fill="#3a7bd5"/></svg>');
  writeFileSync(join(dir, "tile.png"), flatPng(120, 120, [214, 84, 74]));
  writeFileSync(join(dir, "deck.yaml"), `meta: { title: Stat icons, aspect: "16:9", lang: en }
slides:
  - id: four
    layout: stats
    title: Four cards, ordinary numbers
    items:
      - { value: 7000, label: Tenants, icon: ${icon("bell")} }
      - { value: 12500, label: Readings a day, icon: ${icon("alarm-clock")} }
      - { value: 4800, prefix: "$", label: Saved per year, icon: ${icon("money-bag")} }
      - { value: "1,200+", label: Pumps, icon: tile.png }
  - id: three
    layout: stats
    title: Three cards with prefixes
    items:
      - { value: 7000, prefix: "~", label: Tenants, note: About seven thousand, icon: ${icon("bell")} }
      - { value: 250000, prefix: "฿", label: Saved per year, icon: ${icon("money-bag")} }
      - { value: 16, prefix: "<", suffix: " weeks", label: To all six buildings, icon: ${icon("calendar")} }
  - id: thai
    layout: stats
    title: Values with marks above the line
    items:
      - { value: ทุก 10 นาที, label: ปั๊มรายงานตัวเอง, icon: ${icon("alarm-clock")} }
      - { value: ที่ 1 ในพื้นที่นี้, label: ผู้ที่อยู่เวรรู้ก่อน, icon: ${icon("bell")} }
      - { value: 21, suffix: " วัน", label: เตือนก่อนปั๊มเสีย, icon: wide.svg }
      - { value: 1200, label: ปั๊มที่เฝ้าดู }
  - id: large
    layout: stats
    title: Two large cards
    items:
      - { value: น้ำไม่หยุดไหลทั้งปี, label: ตลอดปีที่ผ่านมา, icon: ${icon("droplet")} }
      - { value: 365, label: Days on watch, icon: ${icon("calendar")} }
`);
  const check = await checkDeck(join(dir, "deck.yaml"), join(dir, "check"));
  expect(check.issues).toEqual([]);
  const d = await openDeck(await buildDeck(join(dir, "deck.yaml"), join(dir, "out")), "http", { browser, suffix: "#four/1" });
  try {
    const read = async (slide: string) => {
      await d.page.evaluate((s: string) => (window as unknown as DeckWindow).__deck.goto(s, 0), slide);
      return d.page.evaluate((id: string, outline: number, tileShadow: number) => {
        const box = (r: { left: number; top: number; right: number; bottom: number }) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        const seq = [...document.querySelectorAll<HTMLElement>("#stage > .seq")].find((s) => s.dataset.seq === id)!;
        const pen = document.createElement("canvas").getContext("2d")!;
        /**
         * What `text` inks in `e`, a holder of one line: the face's glyph box (its ascent and descent) is centred on
         * the holder's height (a word's own box is that glyph box, a digit's window a lower cell), which gives the
         * baseline; the glyphs' own ascent and descent are measured from it.
         */
        const ink = (e: Element, text: string) => {
          const cs = getComputedStyle(e);
          pen.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const m = pen.measureText(text);
          const r = e.getBoundingClientRect();
          const base = r.top + (r.height - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
          return { left: r.left, right: r.right, top: base - m.actualBoundingBoxAscent, bottom: base + m.actualBoundingBoxDescent, value: e.closest(".l-stat-value") !== null };
        };
        return [...seq.querySelectorAll<HTMLElement>(".l-stat")].map((card) => ({
          box: box(card.getBoundingClientRect()),
          label: card.querySelector(".l-stat-label")!.getBoundingClientRect().top,
          // what the icon paints. A sticker: its shapes and their shadow (a shape's box leaves its stroke out, and the
          // outline is a stroke: `outline` px more on every side); a tile: its box and the flat shadow under it
          icons: [...card.querySelectorAll<HTMLElement>(".l-icon")].map((el) => {
            const rs = [el, ...el.querySelectorAll("svg *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
            const [more, shadow] = el.classList.contains("d-pic-tile") ? [0, tileShadow] : [outline, 0];
            return {
              left: Math.min(...rs.map((r) => r.left)) - more, top: Math.min(...rs.map((r) => r.top)) - more,
              right: Math.max(...rs.map((r) => r.right)) + more + shadow, bottom: Math.max(...rs.map((r) => r.bottom)) + more + shadow,
              el: box(el.getBoundingClientRect()), square: Math.abs(el.offsetWidth - el.offsetHeight) < 1,
            };
          }),
          inks: [
            ...[...card.querySelectorAll(".tw")].filter((e) => e.getClientRects().length === 1).map((e) => ink(e, e.textContent ?? "")),
            ...[...card.querySelectorAll(".k-digit, .l-roll-digit")].map((e) => ink(e, "0123456789")),
          ],
        }));
      }, slide, ART.iconOutline, ART.tileShadow);
    };
    const under: Record<string, number> = {};
    for (const slide of ["four", "three", "thai", "large"]) {
      const cards = await read(slide);
      const icons = cards.flatMap((c) => c.icons);
      expect({ slide, icons: icons.length }).toEqual({ slide, icons: slide === "thai" ? 3 : cards.length });
      under[slide] = 0;
      for (const c of cards) {
        expect(c.inks.filter((t) => t.value).length).toBeGreaterThan(0);
        for (const i of c.icons) {
          // nothing the icon paints lies on ink, and the ink of the value below it starts a few px under it
          expect({ slide, over: c.inks.filter((t) => meets(i, t)) }).toEqual({ slide, over: [] });
          const below = c.inks.filter((t) => t.left < i.right && i.left < t.right && t.bottom > i.bottom);
          under[slide]! += below.filter((t) => t.value).length;
          for (const t of below) expect({ slide, gap: t.top - i.bottom >= 4, ink: t, icon: i }).toMatchObject({ slide, gap: true });
          // on its own card: inside its sides, and its picture reaches into the card (a square one from above the
          // top edge; a picture drawn less tall sits in the middle of that square, on the edge)
          expect({ slide, left: i.left >= c.box.left, right: i.right <= c.box.right }).toEqual({ slide, left: true, right: true });
          expect({ slide, above: !i.square || i.el.top < c.box.top, into: i.el.bottom - c.box.top >= 12 }).toEqual({ slide, above: true, into: true });
        }
      }
      // the square icons of a slide stand on one line, and so do the cards' labels
      expect({ slide, tops: new Set(icons.filter((i) => i.square).map((i) => Math.round(i.el.top))).size }).toEqual({ slide, tops: 1 });
      expect({ slide, labels: new Set(cards.map((c) => Math.round(c.label))).size }).toEqual({ slide, labels: 1 });
    }
    // the test can fail: on the number slides a value does run under its icon
    expect(under.four).toBeGreaterThanOrEqual(3);
    expect(under.three).toBeGreaterThanOrEqual(1);
    expect(d.errors).toEqual([]);
  } finally {
    await d.close();
  }
}, T);

test("the highlighted row of a split agenda keeps its badge and its minutes in line with the other rows", async () => {
  // 8 items or more are set on two sheets (is-split), long labels a step tighter (is-tight): the band of the
  // `current` row reaches past the row on both sides, and what is in the row stays where the other rows have it
  const dir = join(work, "agenda-current");
  mkdirSync(dir, { recursive: true });
  const long = ["Where every record lives today and who is allowed to change it", "What the reminders look like and who receives each one of them",
    "A walk through one renewal from the first notice to the signed form", "How the quarterly reports are made and who has to check them",
    "What changes for each team and what stays the same as it is now", "The questions that came up in the first workshop and the answers",
    "The parts of the plan that depend on other teams being ready", "What the pilot showed in the two buildings over the six months",
    "How the prices are built up and what is included in each plan", "The twelve weeks from the first sensor to all six buildings",
    "Who does what during the hand over and in the weeks after it", "Open questions and the next three steps for both sides"];
  const short = ["What goes wrong today", "How it listens", "The pilot", "Plans and prices", "Twelve weeks", "The team", "Support", "Training", "Security", "Hand over", "Next steps", "Your questions"];
  const items = (labels: string[]) => labels.map((l, i) => `      - { label: "${l}", minutes: ${3 + (i % 4)} }`).join("\n");
  writeFileSync(join(dir, "deck.yaml"), `meta: { title: Agenda, aspect: "16:9", lang: en }
slides:
  - id: split
    layout: agenda
    title: Twelve items, the third is on
    current: 3
    items:
${items(short)}
  - id: tight
    layout: agenda
    title: Twelve long items, the ninth is on
    current: 9
    items:
${items(long)}
`);
  const check = await checkDeck(join(dir, "deck.yaml"), join(dir, "check"));
  expect(check.issues).toEqual([]);
  const d = await openDeck(await buildDeck(join(dir, "deck.yaml"), join(dir, "out")), "http", { browser, suffix: "#split/1" });
  try {
    for (const [slide, steps, current] of [["split", "is-split", 3], ["tight", "is-split is-tight", 9]] as const) {
      await d.page.evaluate((s: string) => (window as unknown as DeckWindow).__deck.goto(s, 0), slide);
      const m = await d.page.evaluate((id: string) => {
        const seq = [...document.querySelectorAll<HTMLElement>("#stage > .seq")].find((s) => s.dataset.seq === id)!;
        return {
          steps: [...seq.querySelector(".deck-layout")!.classList].filter((c) => c.startsWith("is-")).join(" "),
          sheets: [...seq.querySelectorAll<HTMLElement>(".l-sheet")].map((sheet) => [...sheet.querySelectorAll<HTMLElement>(".l-row")].map((row) => ({
            n: Number(row.querySelector(".d-badge")!.textContent),
            current: row.dataset.current === "true",
            left: row.getBoundingClientRect().left, right: row.getBoundingClientRect().right,
            badge: row.querySelector(".d-badge")!.getBoundingClientRect().left,
            minutes: row.querySelector(".l-minutes")!.getBoundingClientRect().right,
          }))),
        };
      }, slide);
      expect({ slide, steps: m.steps }).toEqual({ slide, steps });
      expect(m.sheets.map((s) => s.length)).toEqual([6, 6]);
      expect(m.sheets.flat().filter((r) => r.current).map((r) => r.n)).toEqual([current]);
      for (const rows of m.sheets) {
        // one left edge for every badge of the sheet, one right edge for every minutes cell
        expect({ slide, badges: [...new Set(rows.map((r) => Math.round(r.badge)))].length, minutes: [...new Set(rows.map((r) => Math.round(r.minutes)))].length }).toEqual({ slide, badges: 1, minutes: 1 });
        for (const r of rows) {
          // a row starts at its badge and ends at its minutes; the current row's band passes both
          const past = { left: Math.round(r.badge - r.left), right: Math.round(r.right - r.minutes) };
          expect({ slide, n: r.n, past }).toEqual({ slide, n: r.n, past: r.current ? { left: 20, right: 20 } : { left: 0, right: 0 } });
        }
      }
    }
    expect(d.errors).toEqual([]);
  } finally {
    await d.close();
  }
}, T);

test("a figure's spot label ends above the caption, however long it is and wherever its spot lies", async () => {
  // a tall spot in the upper half with no room beside it (its label goes under it), and a spot in the upper half
  // with a long label beside it: both labels are longer than the picture has room for below their spot
  const dir = join(work, "spot-labels");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "deck.yaml"), `meta: { title: Spot labels, aspect: "16:9", lang: en }
slides:
  - id: tall-spot
    layout: figure
    title: Long labels on spots in the upper half
    src: ${SCREEN}
    caption: The caption under the figure, which no label may cover
    spots:
      - { x: 20, y: 20, w: 1560, h: 560, label: A label under a tall spot that covers most of the picture and wraps onto more than one line of text }
      - { x: 700, y: 380, w: 440, h: 60, label: A long label beside a spot that lies just above the middle of the picture and keeps going for line after line until it has said a good deal more than a label should ever have to say about one row of a list and then goes on for two lines more about the row under it }
`);
  const check = await checkDeck(join(dir, "deck.yaml"), join(dir, "check"));
  expect(check.issues).toEqual([]);
  const d = await openDeck(await buildDeck(join(dir, "deck.yaml"), join(dir, "out")), "http", { browser, suffix: "#tall-spot/1" });
  try {
    expect(await holdsOf(d)).toEqual([{ id: "tall-spot", holds: 3, appendix: false }]);
    for (const hold of [1, 2]) {
      await d.page.evaluate((h: number) => (window as unknown as DeckWindow).__deck.goto("tall-spot", h), hold);
      const m = await d.page.evaluate(() => {
        const box = (r: { left: number; top: number; right: number; bottom: number }) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        const shown = [...document.querySelectorAll<HTMLElement>(".l-spot-label")].filter((l) => getComputedStyle(l).visibility === "visible" && Number(getComputedStyle(l).opacity) === 1);
        return {
          labels: shown.map((l) => ({ ...box(l.getBoundingClientRect()), lines: Math.round(l.clientHeight / parseFloat(getComputedStyle(l).lineHeight)) })),
          caption: box(document.querySelector(".l-figcap")!.getBoundingClientRect()),
          shot: box(document.querySelector(".l-shot")!.getBoundingClientRect()),
          layout: box(document.querySelector(".deck-layout")!.getBoundingClientRect()),
        };
      });
      expect(m.labels).toHaveLength(1);
      const label = m.labels[0]!;
      // long enough to matter, and still whole: above the caption, no lower than the picture, inside the content box
      expect(label.lines).toBeGreaterThanOrEqual(hold === 1 ? 3 : 9);
      expect({ hold, clear: label.bottom <= m.caption.top }).toEqual({ hold, clear: true });
      expect(label.bottom).toBeLessThanOrEqual(m.shot.bottom + EPS);
      expect(inside(label, m.layout)).toBe(true);
    }
    expect(d.errors).toEqual([]);
  } finally {
    await d.close();
  }
}, T);

test("every deck fixture that loaded before still loads with the same hold counts", async () => {
  // the fields this task added are all optional: the fixtures written before it load unchanged
  for (const name of ["basic", "opening", "audit", "toolong"]) {
    expect((await loadDeck(join(FIX, name, "deck.yaml"))).spec.slides.length).toBeGreaterThan(0);
  }
  const d = await openDeck(await buildDeck(BASIC, join(work, "basic")), "http", { browser, suffix: "#title/1" });
  try {
    // title 1, points 3 (build: each), compare 2 (rows), pulse 2 (the scene's steps), end 1, fig 3 (two spots)
    expect((await holdsOf(d)).map((s) => [s.id, s.holds])).toEqual([["title", 1], ["points", 3], ["compare", 2], ["pulse", 2], ["end", 1], ["fig", 3]]);
    expect(d.errors).toEqual([]);
  } finally {
    await d.close();
  }
}, T);
