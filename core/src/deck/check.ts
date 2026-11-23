// anim deck check: builds the deck into a temporary folder, opens it over http in the HyperFrames-managed Chrome and,
// for every slide and hold, awaits __deck.goto(), lets the slide's images decode (and, at a video slide's first hold,
// its clip's frame reach the screen: VIDEO_ENTRY_MS), runs the deck audit (__deck.audit) and writes a still. Then
// contact.png (the last-hold still of each slide, 5 per row, numbered) and deck.pdf (one 1920×1080 page per slide,
// its last-hold still), both laid out by the same Chrome. Node code; prints nothing (the CLI
// prints the issues). The out folder holds the last run only: its earlier stills are removed first. With o.slide only
// that slide is checked: its earlier stills are replaced, and the other stills, contact.png and deck.pdf are left as
// an earlier full run wrote them.
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Browser, Page } from "puppeteer-core";
import { launchBrowser, openDeck } from "./browser.ts";
import { buildDeck } from "./build.ts";
import type { DeckIssue } from "./runtime/audit.ts";
import { slideNotesWarnings } from "./runtime/notes.ts";
import { loadDeck } from "./spec.ts";

/**
 * contact and pdf: their paths in the out folder (with o.slide, an earlier full run's, not written by this one).
 * warnings: the build's (a large clip, a hold on a moving picture), then notes that do not follow the holds (a
 * "Hold N" paragraph past the slide's last hold, a hold without one), in every language of meta.notes too; the CLI
 * prints them, they are not issues.
 */
export interface DeckCheck { issues: DeckIssue[]; stills: string[]; contact: string; pdf: string; warnings: string[] }

/** A still's name: <NN>-<slide id>-h<k>.png (NN the slide's number, k its hold, both from 1). */
const STILL = /^\d{2,}-[a-z0-9][a-z0-9-]*-h\d+\.png$/;
/** The stills of slide `id`, whatever its number and holds were when they were written. */
const stillOf = (id: string) => new RegExp(`^\\d{2,}-${id}-h\\d+\\.png$`);
/** Contact sheet: thumbnails at a fifth of the stage, 5 per row. */
const SHEET = { perRow: 5, w: 384, h: 216, gap: 24, pad: 32, caption: 44 };
/**
 * ms the still of a video slide's first hold waits after the hold has settled. The HyperFrames headless shell
 * sometimes keeps a clip's first frame on screen after a jump onto a hold of a clip that loaded while its slide was
 * hidden (the slide before preloads it) and has not been shown yet, although the frame callback reports the hold's
 * frame presented. Measured on an 8 s 1080p clip: 6 to 18 jumps in 80, and 1 check in 8 wrote frame 0 for the first
 * hold; every time the hold's frame was on screen 0.6 to 0.85 s later, and a new seek did not clear it sooner.
 * Desktop Chrome showed the right frame in 110 of 110. The later holds of the slide come from a clip already shown.
 */
const VIDEO_ENTRY_MS = 1500;
/** Nothing that blinks or moves on its own clock in a still (the stage has neither; a scene might). */
const STILL_CSS = "*, *::before, *::after { caret-color: transparent !important; cursor: none !important; }";

type DeckWindow = {
  __deck: { slides: { id: string; holds: number }[]; goto(slide: number, hold: number): Promise<void>; audit(): DeckIssue[] };
};

/** Every image on the stage loaded and decoded and the fonts settled, then two frames painted. */
function settleMedia(page: Page): Promise<void> {
  return page.evaluate(async () => {
    const decode = (src: string) => {
      const img = new Image();
      img.src = src;
      return img.decode().catch(() => undefined);
    };
    const stage = document.getElementById("stage")!;
    await Promise.all([
      ...[...stage.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined)),
      ...[...stage.querySelectorAll("image")].map((i) => decode((i as SVGImageElement).href.baseVal)),
    ]);
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

/** Opens `url` in a new page of `browser` with a viewport of `size` and runs `fn` once every image of it has loaded. */
async function withSheet(browser: Browser, url: string, size: { w: number; h: number }, fn: (p: Page) => Promise<unknown>): Promise<void> {
  const p = await browser.newPage();
  try {
    await p.setViewport({ width: size.w, height: size.h, deviceScaleFactor: 1 });
    await p.goto(url, { waitUntil: "load" });
    const broken = await p.evaluate(async () => {
      await document.fonts.ready;
      return [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src);
    });
    if (broken.length) throw new Error(`images did not load: ${broken.join(", ")}`);
    await fn(p);
  } finally {
    await p.close().catch(() => undefined);
  }
}

const sheetHtml = (body: string, css: string) => `<!doctype html>
<html><head><meta charset="utf-8"><link rel="stylesheet" href="../fonts.css"><style>${css}</style></head>
<body>${body}</body></html>
`;

export async function checkDeck(deckPath: string, outDir?: string, o: { slide?: string } = {}): Promise<DeckCheck> {
  const deckFile = resolve(deckPath);
  const out = resolve(outDir ?? join(dirname(deckFile), "out", "check"));
  const work = await mkdtemp(join(tmpdir(), "deck-check-"));
  let browser: Browser | undefined;
  try {
    const build = await buildDeck(deckFile, join(work, "deck"));
    if (o.slide !== undefined && !build.slides.some((s) => s.id === o.slide)) {
      throw new Error(`no slide "${o.slide}" in ${deckFile}`);
    }
    browser = await launchBrowser();
    const d = await openDeck(build, "http", { browser });
    try {
      await d.page.addStyleTag({ content: STILL_CSS });
      const slides = await d.page.evaluate(() => (window as unknown as DeckWindow).__deck.slides);

      const stillsDir = join(out, "stills");
      await mkdir(stillsDir, { recursive: true });
      const earlier = o.slide === undefined ? STILL : stillOf(o.slide);
      for (const f of await readdir(stillsDir)) if (earlier.test(f)) await rm(join(stillsDir, f));

      const issues: DeckIssue[] = [];
      const stills: string[] = [];
      const last: { label: string; file: string }[] = [];
      for (const [i, s] of slides.entries()) {
        if (o.slide !== undefined && s.id !== o.slide) continue;
        const nn = String(i + 1).padStart(2, "0");
        for (let h = 0; h < s.holds; h++) {
          await d.page.evaluate((i: number, h: number) => (window as unknown as DeckWindow).__deck.goto(i, h), i, h);
          await settleMedia(d.page);
          const video = h === 0 && await d.page.evaluate((id: string) =>
            !!document.querySelector(`.seq[data-seq="${CSS.escape(id)}"] .deck-video`), s.id);
          if (video) await new Promise((r) => setTimeout(r, VIDEO_ENTRY_MS));
          issues.push(...(await d.page.evaluate(() => (window as unknown as DeckWindow).__deck.audit())));
          const file = join(stillsDir, `${nn}-${s.id}-h${h + 1}.png`);
          await d.page.screenshot({ path: file as `${string}.png`, type: "png" });
          stills.push(file);
        }
        last.push({ label: `${nn} ${s.id}`, file: stills[stills.length - 1]! });
      }
      if (d.errors.length) throw new Error(`the deck reported errors while it was checked:\n${d.errors.join("\n")}`);
      const contact = join(out, "contact.png");
      const pdf = join(out, "deck.pdf");
      const spec = new Map((await loadDeck(deckFile)).spec.slides.map((s) => [s.id, s]));
      const warnings = [...build.warnings, ...slides.flatMap((s) =>
        o.slide !== undefined && s.id !== o.slide ? [] : slideNotesWarnings(s.id, spec.get(s.id)?.notes, spec.get(s.id)?.notesAlt, s.holds))];
      if (o.slide !== undefined) return { issues, stills, contact, pdf, warnings };

      // the sheets are pages of the built folder (its fonts.css), with copies of the last-hold stills
      const sheets = join(build.dir, "check");
      await mkdir(sheets);
      const names = await Promise.all(last.map(async (l, k) => {
        const name = `${k}.png`;
        await copyFile(l.file, join(sheets, name));
        return name;
      }));

      const S = SHEET;
      const cols = Math.min(S.perRow, last.length);
      const rows = Math.ceil(last.length / S.perRow);
      const sheet = { w: 2 * S.pad + cols * S.w + (cols - 1) * S.gap, h: 2 * S.pad + rows * (S.h + S.caption) + (rows - 1) * S.gap };
      await writeFile(join(sheets, "contact.html"), sheetHtml(
        last.map((l, k) => `<figure><img src="${names[k]}" alt=""><figcaption>${l.label}</figcaption></figure>`).join("\n"),
        `html, body { margin: 0; background: #e9e6e0; }
body { display: grid; grid-template-columns: repeat(${cols}, ${S.w}px); gap: ${S.gap}px; padding: ${S.pad}px; width: max-content;
  font: 600 24px/1.3 "Anuphan", sans-serif; color: #1b2130; }
figure { margin: 0; }
img { display: block; width: ${S.w}px; height: ${S.h}px; outline: 2px solid #8b93a3; }
figcaption { height: ${S.caption}px; padding-top: 10px; box-sizing: border-box; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`,
      ));
      await writeFile(join(sheets, "pdf.html"), sheetHtml(
        names.map((n) => `<img src="${n}" alt="">`).join("\n"),
        `@page { size: 1920px 1080px; margin: 0; }
html, body { margin: 0; }
img { display: block; width: 1920px; height: 1080px; break-after: page; }
img:last-child { break-after: auto; }`,
      ));

      await withSheet(browser, `${d.base}check/contact.html`, sheet, (p) => p.screenshot({ path: contact as `${string}.png`, type: "png" }));
      await withSheet(browser, `${d.base}check/pdf.html`, { w: 1920, h: 1080 }, (p) =>
        p.pdf({ path: pdf, width: "1920px", height: "1080px", printBackground: true, preferCSSPageSize: true }));
      return { issues, stills, contact, pdf, warnings };
    } finally {
      await d.close();
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
}
