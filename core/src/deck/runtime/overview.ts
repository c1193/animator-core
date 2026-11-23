// Overview (O): every slide in one list on the stage, main slides numbered from 1, then the appendix under its own
// heading, numbered on from the main count (the numbers a presenter types, then Enter). Browser code, shown in the
// deck window (the audience sees it). Its keys come through the player's key handler (deck window and presenter alike):
// Up/Down (and PgUp/PgDn) move by a row, Left/Right by a column, Home/End to the ends, Enter goes, Escape closes
// (O closes too, through the navigation reducer). A click on a row goes there.
import type { DeckHandle } from "./player.ts";
import type { DeckData } from "./types.ts";

export interface Overview {
  toggle(on: boolean): void;
  /** A key while the overview is open (the player's key name). True when the overview used it. */
  key(key: string): boolean;
}

/** List geometry on the 1920×1080 stage (px). Rows hold one line at --fs-deck-small (28 px, line-height 1.5). */
export const OVERVIEW = { pad: 80, top: 56, head: 76, gap: 20, bottom: 56, row: 52, colGap: 36, minCol: 360 } as const;

/** Where each row goes: a column-major grid with the appendix starting a column of its own under its heading. */
export function overviewGrid(main: number, appendix: number, rows: number): { cells: { col: number; row: number }[]; heading: { col: number; row: number } | null; cols: number } {
  const per = Math.max(1, rows);
  const cells: { col: number; row: number }[] = [];
  for (let i = 0; i < main; i++) cells.push({ col: Math.floor(i / per), row: i % per });
  const mainCols = Math.ceil(main / per);
  if (appendix === 0) return { cells, heading: null, cols: mainCols };
  // the heading takes the first row of the appendix's first column
  for (let k = 0; k < appendix; k++) cells.push({ col: mainCols + Math.floor((k + 1) / per), row: (k + 1) % per });
  return { cells, heading: { col: mainCols, row: 0 }, cols: mainCols + Math.ceil((appendix + 1) / per) };
}

export function createOverview(stageHost: HTMLElement, data: DeckData, h: DeckHandle): Overview {
  const doc = stageHost.ownerDocument;
  const el = (tag: string, cls: string, text?: string) => {
    const e = doc.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const box = el("div", "deck-overview");
  box.style.display = "none";
  const head = box.appendChild(el("div", "deck-ov-head"));
  head.append(el("div", "deck-ov-title", "All slides"), el("div", "deck-ov-hint", "Up / Down choose · Enter go · O or Esc close"));
  const list = box.appendChild(el("div", "deck-ov-list"));

  const S = OVERVIEW;
  const width = data.size.w - 2 * S.pad;
  const rows = Math.max(1, Math.floor((data.size.h - S.top - S.head - S.gap - S.bottom) / S.row));
  const main = data.slides.filter((s) => !s.appendix).length;
  const grid = overviewGrid(main, data.slides.length - main, rows);
  const colW = Math.max(S.minCol, Math.floor((width - (grid.cols - 1) * S.colGap) / Math.max(1, grid.cols)));
  list.style.cssText = `left:${S.pad}px;top:${S.top + S.head + S.gap}px;width:${width}px;height:${rows * S.row}px;` +
    `grid-template-rows:repeat(${rows},${S.row}px);grid-auto-columns:${colW}px;column-gap:${S.colGap}px`;
  const place = (e: HTMLElement, c: { col: number; row: number }) => {
    e.style.gridColumn = String(c.col + 1);
    e.style.gridRow = String(c.row + 1);
  };

  const rowEls = data.slides.map((s, i) => {
    const r = el("div", "deck-ov-row");
    r.dataset.i = String(i);
    r.dataset.slide = s.id;
    r.append(el("span", "deck-ov-num", String(i + 1)), el("span", "deck-ov-name", s.title ?? s.id));
    if (s.tag) r.append(el("span", "deck-ov-tag", s.tag));
    place(r, grid.cells[i]!);
    r.addEventListener("click", (e) => {
      // not also a ?click=1 press on the window behind it
      e.stopPropagation();
      if (open) choose(i);
    });
    return r;
  });
  const close = () => h.dispatch({ type: "overview", at: h.now() });
  /**
   * Goes to slide `i` at its first hold; the current slide's own row just closes the list (the hold stays). A press,
   * so through dispatch: the deck's listeners see a key, not code.
   */
  const choose = (i: number) => {
    if (i === h.state().slide) close();
    else h.dispatch({ type: "goto", pos: { slide: i, hold: 0 }, at: h.now() });
  };
  if (grid.heading) {
    const heading = el("div", "deck-ov-section d-banner", "Appendix");
    place(heading, grid.heading);
    list.append(...rowEls.slice(0, main), heading, ...rowEls.slice(main));
  } else {
    list.append(...rowEls);
  }
  stageHost.append(box);

  let open = false;
  let sel = 0;
  const mark = () => {
    const cur = h.state().slide;
    for (const [i, r] of rowEls.entries()) {
      r.classList.toggle("is-current", i === cur);
      r.classList.toggle("is-selected", i === sel);
    }
    rowEls[sel]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  const move = (to: number) => {
    sel = Math.max(0, Math.min(rowEls.length - 1, to));
    mark();
  };

  return {
    toggle(on) {
      open = on;
      if (on) sel = h.state().slide;
      box.style.display = on ? "block" : "none";
      if (on) mark();
    },
    key(key) {
      if (!open) return false;
      const col = grid.cells[sel]!;
      switch (key) {
        case "ArrowDown": case "PageDown": move(sel + 1); return true;
        case "ArrowUp": case "PageUp": move(sel - 1); return true;
        case "ArrowRight": case "ArrowLeft": {
          // the nearest row of the next (previous) column
          const want = col.col + (key === "ArrowRight" ? 1 : -1);
          const inCol = grid.cells.map((c, i) => ({ c, i })).filter((x) => x.c.col === want);
          if (inCol.length) move(inCol.reduce((a, b) => (Math.abs(b.c.row - col.row) < Math.abs(a.c.row - col.row) ? b : a)).i);
          return true;
        }
        case "Home": move(0); return true;
        case "End": move(rowEls.length - 1); return true;
        case "Enter": choose(sel); return true;
        case "Escape": close(); return true;
        default: return false;
      }
    },
  };
}
