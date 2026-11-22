// The page frame the runtime draws on every slide with chrome: tag chip, title, footnote, footer text, page number
// and brand logo, each in its FRAME slot so they never move between slides. Static: it fades with its slide.
// Browser code. Every string goes through the text helper; text elements are blocks, never flex containers.
import { logo } from "../../kit/logo.ts";
import { htmlEl, n3, type Box } from "../../kit/util.ts";
import type { TextHelper } from "../../runtime/types.ts";
import { FRAME } from "./motion.ts";
import { hasThai } from "./text.ts";
import type { DeckData, SlideData } from "./types.ts";

/** Space between the page number and the logo, px. */
const LOGO_GAP = 24;

const slot = (b: Box, cls: string): HTMLDivElement =>
  htmlEl("div", `left:${n3(b.x)}px;top:${n3(b.y)}px;width:${n3(b.w)}px;height:${n3(b.h)}px`, cls);

/** Static page frame for one slide: title, tag chip, footnote, footer text and brand logo. Returns the element (class "deck-chrome"). */
export function renderChrome(slide: SlideData, brand: DeckData["brand"], text: TextHelper, index: { n: number; of: number } | null): HTMLElement {
  const el = htmlEl("div", "", "deck-chrome");
  if (slide.tag) {
    const tag = slot(FRAME.tag, "deck-tag");
    const chip = htmlEl("span", "", "deck-chip");
    text.th(chip, slide.tag);
    tag.append(chip);
    el.append(tag);
  }
  if (slide.title) {
    const title = slot(FRAME.title, "deck-title");
    text.th(title, slide.title);
    // a title with no Thai is set tighter (styles.css): its first line stays where it is, a second line sits closer
    if (!hasThai(slide.title)) title.classList.add("is-latin");
    el.append(title);
  }
  if (slide.footnote) {
    const note = slot(FRAME.footnote, "deck-footnote");
    text.th(note, slide.footnote);
    el.append(note);
  }

  const f = FRAME.footer;
  const mark = brand?.logo;
  const logoW = mark ? f.h * (mark.w / mark.h) : 0;
  if (brand?.footer || index || mark) {
    const footer = slot(f, "deck-footer");
    if (brand?.footer) {
      const t = htmlEl("div", "", "deck-footer-text");
      text.th(t, brand.footer);
      footer.append(t);
    }
    if (index) {
      const page = htmlEl("div", `right:${n3(mark ? logoW + LOGO_GAP : 0)}px`, "deck-page");
      text.th(page, `${index.n} / ${index.of}`);
      footer.append(page);
    }
    el.append(footer);
  }
  if (mark) {
    const part = logo({ href: mark.url, w: mark.w, h: mark.h }, { x: f.x + f.w - logoW, y: f.y, h: f.h });
    part.tl.progress(1).kill();           // the frame is static: the mark at its end state
    el.append(part.el);
  }
  return el;
}
