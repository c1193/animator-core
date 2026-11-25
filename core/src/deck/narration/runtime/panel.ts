// The control room: what the narration adds to the presenter popup, in the slot DeckHandle.presenterPanel hands it.
// From the top it lists which mode is on (MANUAL, NARRATE, AUTO, each with its key); a message line for anything the
// presenter should act on (no clip for a hold, blocked sound, the reason AUTO stopped); a warning while the clips of
// the current hold were voiced from other words than the build's script and are skipped; a volume slider; the clip
// now playing, one sentence per row with the spoken one highlighted, so the presenter can pick up mid-way (after x,
// the interrupted row carries a marker); and a key reference.
// Core redraws the slot only when the popup opens or reconnects, so nothing here is rebuilt between those times: the
// listeners on the modes, the volume and the deck update the elements that exist. The rows are replaced only when
// another clip starts, and the slider is left alone while it is dragged. The most recent clip is remembered by
// mountPanel itself, so a fresh drawing can show it again.
// When the popup is narrow, core stacks it into a single scrolling column; the mode, the message line and the stale
// warning are then fixed along the bottom edge so they never scroll away, and everything else scrolls as before.
// All elements come from ctx.doc, the popup's own document. Elements created with the deck window's document would
// belong to the wrong window.
import type { DeckHandle } from "../../runtime/player.ts";
import type { DeckData } from "../../runtime/types.ts";
import { isStaleNote, type Mode, type Modes, type Said, type Status } from "./modes.ts";
import type { Master } from "./player.ts";

export type PanelDeck = Pick<DeckHandle, "presenterPanel" | "state" | "on">;
/** The parts of the narration the panel uses; index.ts's Presenter provides them. */
export interface PanelPresenter { modes: Pick<Modes, "status" | "on">; master: Master }
/** The deck data the panel needs: the deck's language, its extra notes languages, and the script's language. */
export type PanelData = Pick<DeckData, "lang" | "notesLangs" | "narration">;

/** The mark on the sentence a takeover cut. */
export const CUT_MARK = "cut here";
/** The panel's style element in the popup. */
export const STYLE_ID = "deck-narration-style";
const CHIPS: [Mode, string][] = [["MANUAL", "x"], ["NARRATE", "n"], ["AUTO", "a"]];
/** Geometry of the row list, matching the CSS below: a text line (22 px type, line height 1.6), row padding, fade sizes in px. */
const TEXT_LINE = 22 * 1.6;
const LINE_PAD = 3;
const FADE_TOP = 24;
const FADE_BOTTOM = 36;
/** Maximum height of the narrow dock in vh; the column is padded by as much so its end can scroll above the dock. */
const DOCK_VH = 30;

/** The key reference: the narration's keys first, then deck keys that are useful during narration. */
function legendKeys(data: PanelData): [string, string][] {
  return [
    ["n", "narrate mode"], ["a", "auto mode"], ["x / Esc", "stop and take over"], ["r", "resume where cut"],
    ...(data.notesLangs?.length ? [["l", "switch notes language"] as [string, string]] : []),
    ["k", "pause or play the clip"],
  ];
}

/**
 * Adds the control room to deck `h`'s presenter popup. The rows carry the script's language (data.narration.lang,
 * falling back to the deck's), and use the typeface core gives second-language notes when that language differs from
 * the deck's. Returns a function that removes it.
 */
export function mountPanel(h: PanelDeck, p: PanelPresenter, data: PanelData): () => void {
  const { modes, master } = p;
  const speech = data.narration?.lang ?? data.lang;
  /** the most recent clip: between holds in NARRATE or AUTO it stays up with every row marked done, rather than vanishing */
  let last: Said | null = null;

  return h.presenterPanel((slot, { doc }) => {
    const offs: (() => void)[] = [];
    const listen = (t: EventTarget, type: string, fn: (e: Event) => void) => {
      t.addEventListener(type, fn);
      offs.push(() => t.removeEventListener(type, fn));
    };
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] => {
      const e = doc.createElement(tag);
      e.className = cls;
      if (text !== undefined) e.textContent = text;
      parent?.append(e);
      return e;
    };
    const keycap = (parent: HTMLElement, k: string) => el("kbd", "pp-key", parent, k);
    // each drawing brings its own style element and removes it when torn down
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.append(style);
    slot.classList.add("pp");

    const dock = el("div", "pp-dock", slot);
    const chips = new Map<Mode, HTMLElement>();
    const row = el("div", "pp-modes", dock);
    for (const [m, k] of CHIPS) {
      const chip = el("div", "pp-chip", row);
      chip.dataset.mode = m;
      el("span", "pp-chip-name", chip, m);
      chip.append(doc.createTextNode(" "));
      keycap(chip, k);
      chips.set(m, chip);
    }
    const noteBox = el("div", "pp-note", dock);
    let noteShown: string | null = null;
    const staleBox = el("div", "pp-stale", dock);
    let staleShown: string | null = null;

    const vol = el("label", "pp-vol", slot);
    el("span", "pp-vol-k", vol, "Volume");
    const range = el("input", "pp-vol-range", vol);
    range.type = "range";
    range.min = "0";
    range.max = "100";
    range.step = "1";
    const volNum = el("span", "pp-vol-num", vol);
    const pct = (v: number) => Math.round(v * 100);
    // set the slider only when it disagrees with the volume: setting it mid-drag would pull the thumb from the pointer
    const showVol = (v: number) => {
      if (Number(range.value) !== pct(v)) range.value = String(pct(v));
      volNum.textContent = String(pct(v));
    };
    listen(range, "input", () => {
      volNum.textContent = range.value;
      master.set(Number(range.value) / 100);
    });
    showVol(master.value());
    offs.push(master.on(showVol));

    const saidBox = el("div", "pp-said", slot);
    const saidHead = el("div", "p-label", saidBox);
    const list = el("ol", speech === data.lang ? "pp-lines" : "pp-lines is-alt", saidBox);
    list.lang = speech;
    const cutMark = el("span", "pp-cut", undefined, CUT_MARK);
    let listKey: string | null = null;
    let lines: HTMLElement[] = [];
    let lineAt = -1;
    let kindAt: string | null = null;

    const legend = el("div", "pp-legend", slot);
    for (const [k, what] of legendKeys(data)) {
      const item = el("span", "pp-leg", legend);
      keycap(item, k);
      item.append(doc.createTextNode(` ${what}`));
    }
    // the longest item, and the only one allowed to wrap: on one line it can be wider than a narrow side panel
    const again = el("span", "pp-leg is-long", legend);
    keycap(again, "n / a");
    again.append(doc.createTextNode(" pressed again: this hold from its start"));

    /**
     * Puts a gradient mask on each edge of the list that has rows beyond it; without one, a row sliced by the edge
     * reads as broken letters. The highlighted row is never masked: while any of it is visible, each mask is narrowed
     * to the gap between that row and its edge (which matters for a row nearly as tall as the list).
     */
    const edges = () => {
      const y = list.scrollTop;
      const box = list.clientHeight;
      list.classList.toggle("is-above", y > 1);
      list.classList.toggle("is-below", y + box < list.scrollHeight - 1);
      const cur = kindAt === "now" || kindAt === "cut" ? lines[lineAt] : undefined;
      const top = cur?.offsetTop ?? 0;
      const bottom = top + (cur?.offsetHeight ?? 0);
      const seen = !!cur && bottom > y && top < y + box;
      const room = (px: number, full: number) => `${seen ? Math.max(0, Math.min(full, Math.floor(px))) : full}px`;
      list.style.setProperty("--pp-fade-top", room(top - y, FADE_TOP));
      list.style.setProperty("--pp-fade-bottom", room(y + box - bottom, FADE_BOTTOM));
    };
    listen(list, "scroll", edges);
    /**
     * Makes row `at` readable by scrolling the list element alone (scrollIntoView would drag the side panel and the
     * popup along). Readable means outside the bottom mask when rows follow it and outside the top mask when rows
     * precede it. Otherwise the list's top edge is moved onto a text-line boundary of the previous row, never into the
     * middle of a line where Thai marks above the letters would be sliced, keeping as much of the previous row in view
     * as the target allows. A row that cannot fit between the masks is still shown in full (edges() then narrows the
     * masks), starting on a line boundary of the previous row when it fits that way and at its own top otherwise. A
     * row taller than the whole list shows its beginning.
     */
    function inView(at: number): void {
      const li = lines[at];
      if (!li) return;
      const top = li.offsetTop;
      const bottom = top + li.offsetHeight;
      const box = list.clientHeight;
      const max = Math.max(0, list.scrollHeight - box);
      const clear = (y: number) => top >= y + (y > 1 ? FADE_TOP : 0) && bottom <= y + box - (y < max - 1 ? FADE_BOTTOM : 0);
      if (clear(list.scrollTop)) return;
      const prev = lines[at - 1];
      const starts = prev ? [] : [Math.min(max, top)];
      // Chrome keeps integer scroll offsets; flooring lands at or just above a line boundary, which slices nothing
      if (prev) for (let k = 0, y = prev.offsetTop; y + FADE_TOP <= top; y = prev.offsetTop + LINE_PAD + ++k * TEXT_LINE) starts.push(Math.floor(Math.min(max, y)));
      const lastStart = starts.at(-1);
      list.scrollTop = starts.find(clear) ?? (lastStart !== undefined && bottom <= lastStart + box ? lastStart : Math.min(max, top));
    }

    /** A cut is shown only on the hold where it happened: elsewhere the marker would point at the wrong text. */
    const onItsHold = (key: string) => {
      const st = h.state();
      const hold = `${st.id}/${st.hold + 1}`;
      return key === hold || key.startsWith(`${hold}/`);
    };

    function drawSaid(s: Status): void {
      if (s.speaking) last = s.speaking;
      else if (s.mode === "MANUAL") last = null;
      const cut = s.cutAt && onItsHold(s.cutAt.key) ? s.cutAt : null;
      const kind = s.speaking ? "now" : cut ? "cut" : last ? "said" : null;
      const c = s.speaking ?? cut ?? last;
      const wasShown = !saidBox.hidden;
      saidBox.hidden = !c || c.sentences.length === 0;
      if (!c || !kind || saidBox.hidden) return;
      let built = false;
      if (c.key !== listKey) {
        listKey = c.key;
        lines = c.sentences.map((text) => {
          const li = el("li", "pp-line");
          el("span", "pp-text", li, text);
          return li;
        });
        list.replaceChildren(...lines);
        list.scrollTop = 0;
        built = true;
      }
      const at = kind === "said" ? lines.length : Math.min(c.sentence, lines.length - 1);
      lines.forEach((li, k) => {
        li.classList.toggle("is-past", k < at);
        li.classList.toggle("is-now", k === at);
        li.classList.toggle("is-next", k > at);
      });
      if (kind === "cut") lines[at]!.prepend(cutMark);
      else cutMark.remove();
      // the popup's header names the hold already, and a block key ("booking/2/1") in this label would make it wrap
      const of = `${at + 1}/${lines.length}`;
      saidHead.textContent = kind === "now" ? `Speaking · ${of}` : kind === "cut" ? `Cut at ${of}` : "Spoken";
      // scroll again on a rebuild, a different row, the marker coming or going (it changes the row's height), and
      // the list reappearing (Chrome resets the scroll offset of an element while it is hidden)
      if (built || !wasShown || at !== lineAt || kind !== kindAt) inView(at);
      lineAt = at;
      kindAt = kind;
      edges();
    }

    function draw(s: Status = modes.status()): void {
      for (const [m, chip] of chips) chip.classList.toggle("is-on", s.mode === m);
      if (s.note !== noteShown) {
        noteShown = s.note;
        noteBox.textContent = s.note;
      }
      noteBox.hidden = s.note === "";
      // the note that repeats the stale warning: the narrow dock shows only the warning (see the CSS)
      noteBox.classList.toggle("is-stale", s.stale.length > 0 && isStaleNote(s.note));
      const stale = s.stale.join(", ");
      if (stale !== staleShown) {
        staleShown = stale;
        staleBox.replaceChildren(el("span", "pp-stale-k", undefined, "Stale"), doc.createTextNode(` ${stale}: voiced from other words than this build's script, not played`));
      }
      staleBox.hidden = s.stale.length === 0;
      drawSaid(s);
    }

    offs.push(modes.on((s) => draw(s)));
    // in MANUAL the modes report nothing when the deck moves, so the deck's own events decide where the marker shows
    offs.push(h.on(() => drawSaid(modes.status())));
    draw();

    return () => {
      for (const off of offs.splice(0)) off();
      style.remove();
    };
  });
}

/**
 * Styles for the panel. They reuse the colour variables and the system UI font of core's presenter.ts; rows in a
 * second language take the deck's typeface through core's .is-alt class, at line height 1.6, which leaves room for
 * Thai vowel and tone marks. Sizes assume the popup is read from a distance: 14 px is the smallest text, rows are
 * 22 px. In a wide popup the dock wrapper uses display: contents and its children are placed with `order`; the rules
 * for a narrow popup come last. Text selection is turned off, as everything here is a control.
 */
const CSS = `
#deck-presenter section.p-slot.pp { flex: none; display: flex; flex-direction: column; gap: 12px; padding: 14px 18px 16px; -webkit-user-select: none; user-select: none; }
#deck-presenter .pp .p-label { margin-bottom: 6px; }
#deck-presenter .pp-dock { display: contents; }
#deck-presenter .pp-modes { order: 1; }
#deck-presenter .pp-note { order: 2; }
#deck-presenter .pp-stale { order: 3; }
#deck-presenter .pp-vol { order: 4; }
#deck-presenter .pp-said { order: 5; }
#deck-presenter .pp-legend { order: 6; }
#deck-presenter .pp-modes { display: flex; flex-wrap: wrap; gap: 8px; }
#deck-presenter .pp-chip { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 10px 5px 14px; border: 2px solid var(--rule); border-radius: 10px; color: var(--soft); font-size: 20px; font-weight: 700; letter-spacing: 0.04em; line-height: 1.35; }
#deck-presenter .pp-chip.is-on { background: var(--accent); border-color: var(--accent); color: #10141b; }
#deck-presenter .pp-key { flex: none; min-width: 1.75em; padding: 0 6px; border: 2px solid currentColor; border-radius: 6px; font: 700 16px/1.45 Consolas, "SF Mono", ui-monospace, monospace; letter-spacing: 0; text-align: center; }
#deck-presenter .pp-note { padding: 8px 12px; border-left: 5px solid var(--accent); border-radius: 6px; background: #232a36; font-size: 21px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
#deck-presenter .pp-stale { padding: 6px 12px; border: 2px solid var(--bad); border-radius: 6px; color: var(--ink); font-size: 18px; line-height: 1.4; overflow-wrap: anywhere; }
#deck-presenter .pp-stale-k { font-size: 15px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--bad); }
#deck-presenter .pp-vol { display: flex; align-items: center; gap: 12px; }
#deck-presenter .pp-vol-k { flex: none; font-size: 17px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--soft); }
#deck-presenter .pp-vol-range { flex: 1 1 auto; min-width: 0; height: 28px; margin: 0; accent-color: var(--accent); cursor: pointer; }
#deck-presenter .pp-vol-num { flex: none; min-width: 2em; text-align: right; font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
#deck-presenter .pp-lines { position: relative; max-height: 260px; overflow-y: auto; margin: 0; padding: 0; list-style: none; font-size: 22px; line-height: 1.6; }
#deck-presenter .pp-lines.is-below { -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - var(--pp-fade-bottom, ${FADE_BOTTOM}px)), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - var(--pp-fade-bottom, ${FADE_BOTTOM}px)), transparent); }
#deck-presenter .pp-lines.is-above { -webkit-mask-image: linear-gradient(to top, #000 calc(100% - var(--pp-fade-top, ${FADE_TOP}px)), transparent); mask-image: linear-gradient(to top, #000 calc(100% - var(--pp-fade-top, ${FADE_TOP}px)), transparent); }
#deck-presenter .pp-lines.is-above.is-below { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 var(--pp-fade-top, ${FADE_TOP}px), #000 calc(100% - var(--pp-fade-bottom, ${FADE_BOTTOM}px)), transparent); mask-image: linear-gradient(to bottom, transparent, #000 var(--pp-fade-top, ${FADE_TOP}px), #000 calc(100% - var(--pp-fade-bottom, ${FADE_BOTTOM}px)), transparent); }
#deck-presenter .pp-line { padding: ${LINE_PAD}px 0 ${LINE_PAD}px 12px; border-left: 4px solid transparent; color: var(--soft); overflow-wrap: anywhere; }
#deck-presenter .pp-line.is-past { color: #747e90; }
#deck-presenter .pp-line.is-now { color: var(--ink); border-left-color: var(--accent); }
#deck-presenter .pp-cut { display: block; font-family: "Segoe UI", system-ui, -apple-system, "Helvetica Neue", sans-serif; font-size: 15px; font-weight: 800; letter-spacing: 0.08em; line-height: 1.5; text-transform: uppercase; color: var(--accent); }
#deck-presenter .pp-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; padding-top: 10px; border-top: 2px solid var(--rule); font-size: 16px; line-height: 1.4; color: var(--soft); }
#deck-presenter .pp-leg { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
#deck-presenter .pp-leg.is-long { min-width: 0; align-items: flex-start; white-space: normal; }
#deck-presenter .pp-leg .pp-key { min-width: 1.6em; padding: 0 4px; font-size: 14px; color: var(--ink); }
/* Narrow popup: core makes the presenter one scrolling column that returns to the top on each hold, so this panel
   would sit well below the notes. Its dock is fixed to the bottom edge instead (core does the same for the typed slide
   number): the active mode chip, the message line next to it, the stale warning underneath. A message line that only
   repeats the stale warning is left out there, as the dock's room is short. The column is padded at its end so its
   last content can scroll clear of the dock, and the typed number is layered above the dock. */
@media (max-width: 900px) {
  #deck-presenter .pp-dock { position: fixed; left: 0; right: 0; bottom: 0; z-index: 2; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px 12px; max-height: ${DOCK_VH}vh; overflow-y: auto; padding: 10px 24px 12px; background: var(--panel); border-top: 2px solid var(--rule); box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.6); }
  #deck-presenter .pp-dock .pp-modes { grid-area: 1 / 1; flex-wrap: nowrap; }
  #deck-presenter .pp-dock .pp-chip:not(.is-on) { display: none; }
  #deck-presenter .pp-dock .pp-note { grid-area: 1 / 2; }
  #deck-presenter .pp-dock .pp-note.is-stale { display: none; }
  #deck-presenter .pp-dock .pp-stale { grid-area: 2 / 1 / 3 / 3; }
  #deck-presenter .p-body:has(.pp-dock) { padding-bottom: calc(${DOCK_VH}vh + 20px); }
  #deck-presenter .p-side .p-goto { z-index: 3; }
}
`;
