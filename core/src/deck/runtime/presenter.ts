// Presenter window (P): the speaker's own view in a popup, never in the shared deck window. The deck window writes it
// straight into the popup's document (window.open + DOM, no second HTML file, no postMessage), so it works from
// file:// and over http alike. It shows the notes of the hold on screen large, the next hold's below, the paragraphs
// about the whole slide beside them, the next slide's title, the wall clock, the time since the first next press, the
// time on this slide against its budget and the whole talk against the summed budgets, a typed slide number, and a red
// banner whenever neither window has the keyboard. Every key typed in it goes to the deck's own key handler. A deck
// with notes in a second language (meta.notes) gets a chip for the language shown, which L switches. In such a deck,
// and in a narrated one (meta.narration), the notes are a narration script and their [tags] are never shown. A deck's
// own code (meta.runtime), and the narration's control room, may add panels at the top of the side panel
// (DeckHandle.presenterPanel).
// Browser code: it may use timers and the wall clock.
import { noteMarks, splitNotes, withoutTags, type SlideNotes } from "./notes.ts";
import type { DeckHandle } from "./player.ts";
import type { DeckData } from "./types.ts";

/**
 * A deck's own panel in the presenter (DeckHandle.presenterPanel). It draws into `slot`, a section of its own, with the
 * popup's document and window (`ctx`: an element made with the deck window's `document` belongs to the wrong window).
 * It runs once per render of the popup (P opens it, or reconnects it after a reload of the deck window) and when it is
 * added while the popup is open; never on a key or a settle, so what it drew, a field with its focus and text included,
 * stays until it redraws it itself. What it returns runs when that render ends (the popup closes, the deck window goes
 * away) or the panel is removed, before any next render.
 */
export type PresenterPanel = (slot: HTMLElement, ctx: { doc: Document; win: Window }) => void | (() => void);

export interface PresenterView {
  /** Re-reads the deck's position and times (the player calls it after every key and every settle). */
  update(): void;
  /** Drops every listener and timer it holds, then closes the popup. */
  close(): void;
  /** The popup is gone (closed by hand or by close()). */
  closed(): boolean;
  /** Brings the popup to the front. */
  focus(): void;
  /** Drops every listener and timer and leaves `message` in the popup (the deck window is going away). */
  detach(message: string): void;
  /** The notes in the deck's next language (L): its own, then each of meta.notes. Nothing in a deck with one. */
  cycleLang(): void;
  /**
   * Draws `fn` into a slot of its own, after the typed number and the earlier panels; returns its removal (its
   * disposer, then the slot). One that throws is reported and the rest of the popup is unaffected. Nothing once stopped.
   */
  panel(fn: PresenterPanel): () => void;
}

/** The popup's window name: after a reload of the deck window, P finds the same popup through it. */
export const PRESENTER_NAME = "deck-presenter";
/** A popup window, not a tab of the shared window. */
const FEATURES = "popup,width=1280,height=820";
/** Clocks, the typed number's expiry and the closed check. */
const TICK_MS = 250;
/** The focus banner waits this long: focus moving from one window to the other blurs the first a moment before. */
const FOCUS_GRACE_MS = 150;
const ROOT_ID = "deck-presenter";
const STYLE_ID = "deck-presenter-style";
/** A whole-slide paragraph shown in red ("ห้ามพูด" is Thai for "do not say"; no \b after a Thai word). */
const DONT = /^(?:(?:do not|don['’]t) say\b|ห้ามพูด)/i;
/** The deck's Kanit faces (core/fonts), for notes in a second language. */
const KANIT = [[400, "Kanit-Regular.ttf"], [500, "Kanit-Medium.ttf"], [600, "Kanit-SemiBold.ttf"], [700, "Kanit-Bold.ttf"]] as const;

/** mm:ss (minutes keep counting past 59). */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** The next slide → leads to from slide `i` (main slides stop at the last main one; the appendix runs on), or -1. */
export function nextSlideIndex(data: DeckData, i: number): number {
  const s = data.slides;
  if (i + 1 >= s.length) return -1;
  return !s[i]!.appendix && s[i + 1]!.appendix ? -1 : i + 1;
}

/**
 * The talk against the plan of the main slides' budgets (minutes): reaching slide `i` before its planned start is
 * ahead (negative ms), past its planned end is behind (positive), in between is on plan (0). null when no main
 * slide has a budget, for an appendix slide, or before the first next press.
 */
export function planDelta(data: DeckData, i: number, elapsed: number | null): number | null {
  const main = data.slides.filter((s) => !s.appendix);
  if (elapsed === null || data.slides[i]?.appendix || !main.some((s) => s.budget)) return null;
  const start = main.slice(0, i).reduce((a, s) => a + (s.budget ?? 0), 0) * 60_000;
  const end = start + (main[i]?.budget ?? 0) * 60_000;
  return elapsed < start ? elapsed - start : elapsed > end ? elapsed - end : 0;
}

/**
 * Renders the presenter UI into `win.document` (its own root and style; an earlier render there is replaced) and
 * forwards its key events to `onKey`. `clock` is the wall clock for HH:MM (default Date.now); the elapsed times are on
 * the deck's own clock (h.now()), the one its key presses are stamped with. `deck` is the deck window (focus tracking).
 */
export function renderPresenter(win: Window, data: DeckData, h: DeckHandle, onKey: (e: KeyboardEvent) => void,
  clock: () => number = () => Date.now(), deck: Window = window): PresenterView {
  const doc = win.document;
  const html = doc.documentElement;
  const main = data.slides.filter((s) => !s.appendix).length;
  const langs = [data.lang, ...(data.notesLangs ?? [])];
  /** The deck has notes in a second language: L switches them, with a chip saying which is shown. */
  const multi = langs.length > 1;
  /**
   * The notes are a script (noteMarks), so a [tag] is never shown: in a deck with notes in a second language (every
   * language's notes), and in a narrated deck (meta.narration), whose script may be the slides' own notes.
   */
  const script = multi || data.narration !== undefined;
  /** Each language's notes, split, by slide: null where a slide has no entry in a second language. */
  const split = new Map(langs.map((l, k) => [l, data.slides.map((s) =>
    k === 0 ? splitNotes(s.notes) : s.notesAlt?.[l] === undefined ? null : splitNotes(s.notesAlt[l]))]));
  // the choice is kept on the popup's document: a render after a reconnect shows the same language, if the deck has it
  let lang = multi && langs.includes(html.dataset.notesLang ?? "") ? html.dataset.notesLang! : data.lang;
  /** Slide `i`'s notes in the chosen language, or its own (the first language's) when it has none in that one. */
  const notesOf = (i: number): { n: SlideNotes; lang: string } => {
    const n = split.get(lang)![i];
    return n ? { n, lang } : { n: split.get(data.lang)![i]!, lang: data.lang };
  };

  // a render of an earlier deck window (before a reload) is replaced, and its listeners, if any are left, go quiet
  doc.getElementById(ROOT_ID)?.remove();
  doc.getElementById(STYLE_ID)?.remove();
  const token = `${clock().toString(36)}-${Math.random().toString(36).slice(2)}`;
  doc.documentElement.dataset.deckPresenter = token;
  doc.documentElement.classList.add("deck-presenter-doc");
  doc.title = `Presenter (do not share): ${data.title}`;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = multi ? CSS + kanit(deck) : CSS;
  doc.head.append(style);

  const el = (tag: string, cls: string, text?: string) => {
    const e = doc.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const root = el("div", "p-root");
  root.id = ROOT_ID;
  const focusBanner = root.appendChild(el("div", "p-banner p-focus", "Keys are not reaching the deck: click this window"));
  const goneBanner = root.appendChild(el("div", "p-banner p-gone"));
  focusBanner.hidden = true;
  goneBanner.hidden = true;

  const top = root.appendChild(el("header", "p-top"));
  const where = top.appendChild(el("div", "p-where"));
  const num = where.appendChild(el("div", "p-num"));
  const title = where.appendChild(el("div", "p-title"));
  const flags = top.appendChild(el("div", "p-flags"));
  const blankFlag = flags.appendChild(el("div", "p-flag is-blank", "Screen blank (B)"));
  const ovFlag = flags.appendChild(el("div", "p-flag is-overview", "Overview open (O)"));
  const langFlag = multi ? flags.appendChild(el("div", "p-flag is-lang")) : null;
  const showLang = () => {
    if (langFlag) langFlag.textContent = `${langName(lang)} notes (L)`;
  };
  showLang();
  const times = top.appendChild(el("div", "p-times"));
  const timeBox = (label: string, cls: string) => {
    const b = times.appendChild(el("div", `p-time ${cls}`));
    const v = b.appendChild(el("div", "p-time-v"));
    b.append(el("div", "p-time-k", label));
    return { b, v };
  };
  const wall = timeBox("clock", "is-clock");
  const elapsedBox = timeBox("elapsed", "is-elapsed");
  const slideBox = timeBox("this slide", "is-slide");
  const planBox = timeBox("plan", "is-plan");

  const holdRow = root.appendChild(el("div", "p-holds"));
  const holdText = holdRow.appendChild(el("div", "p-hold-text"));
  const pips = holdRow.appendChild(el("div", "p-pips"));
  // the next slide's title, always in view
  const nextSlide = holdRow.appendChild(el("div", "p-nextslide"));
  nextSlide.append(el("span", "p-nextslide-k", "Next slide"));
  const nextSlideText = nextSlide.appendChild(el("span", "p-nextslide-text"));

  const body = root.appendChild(el("div", "p-body"));
  const col = body.appendChild(el("main", "p-notes"));
  const nowBox = col.appendChild(el("section", "p-now"));
  const nowLabel = nowBox.appendChild(el("div", "p-label"));
  const nowText = nowBox.appendChild(el("div", "p-text"));
  const nextBox = col.appendChild(el("section", "p-next"));
  const nextLabel = nextBox.appendChild(el("div", "p-label"));
  const nextText = nextBox.appendChild(el("div", "p-text"));

  const side = body.appendChild(el("aside", "p-side"));
  const goto = side.appendChild(el("section", "p-goto"));
  goto.hidden = true;
  const gotoNum = goto.appendChild(el("div", "p-goto-num"));
  const gotoWhat = goto.appendChild(el("div", "p-goto-what"));
  const general = side.appendChild(el("section", "p-general"));
  if (data.slides.length > main) {
    const index = side.appendChild(el("section", "p-index"));
    index.append(el("div", "p-label", "Appendix: type the number, then Enter"));
    const list = index.appendChild(el("ol", "p-index-list"));
    for (let i = main; i < data.slides.length; i++) {
      const li = list.appendChild(el("li", "p-index-row"));
      li.dataset.i = String(i);
      li.append(el("span", "p-index-num", String(i + 1)), el("span", "p-index-name", data.slides[i]!.title ?? data.slides[i]!.id));
    }
  }
  doc.body.append(root);

  const name = (i: number) => data.slides[i]!.title ?? data.slides[i]!.id;
  const label = (i: number) => (data.slides[i]!.appendix ? `Appendix ${i + 1}` : `${i + 1} / ${main}`);
  /** A stage or cue line as noteMarks reads it (the line as written, tags and all): its mark, else null. */
  const asideOf = (line: string) => {
    const m = noteMarks(line);
    return m.length === 1 && (m[0]!.kind === "stage" || m[0]!.kind === "cue") ? m[0]! : null;
  };
  /**
   * A paragraph's words. When the notes are a script (`script`), a tag is left out with the spaces after it, wherever
   * it stands (withoutTags), and in a second language (`alt`) a stage or cue line is a dimmed line of its own. A
   * paragraph with none of that is its text as it is.
   */
  const words = (text: string, alt: boolean): (Node | string)[] => {
    if (!script || (withoutTags(text) === text && !(alt && noteMarks(text).some((m) => m.kind !== "say")))) return [text];
    const out: (Node | string)[] = [];
    let run: string[] = [];
    const flush = () => {
      const said = withoutTags(run.join("\n"));
      if (said) out.push(said);
      run = [];
    };
    for (const line of text.split("\n")) {
      const aside = alt ? asideOf(line) : null;
      if (aside) {
        flush();
        out.push(el("span", `p-mark is-${aside.kind}`, withoutTags(line).trim()));
        continue;
      }
      run.push(line);
    }
    flush();
    return out;
  };
  /**
   * Fills a notes box with paragraphs. With `leads`, a short opening phrase before a colon ("If asked …:") is bold,
   * and a paragraph that opens with "Do not say", "Don't say" or "ห้ามพูด" stands out. `alt`: in a second language.
   */
  const paragraphs = (box: HTMLElement, list: string[], leads = false, alt = false) => {
    box.replaceChildren(...list.map((written) => {
      // In a script, a paragraph with leads (about the whole slide) loses its tags before it is read, so a tag never
      // hides "ห้ามพูด" or a lead, nor shows inside one; a hold's paragraph keeps them for words, which reads each line
      // as written. In a second language a stage or cue line is dimmed whole: a colon in it makes no lead.
      const p = script && leads ? withoutTags(written) : written;
      const e = el("p", leads && DONT.test(p) ? "p-para is-dont" : "p-para");
      const lead = leads && !(alt && asideOf(p.split("\n", 1)[0]!)) ? /^([^:\n]{1,48}):\s/.exec(p) : null;
      if (lead) e.append(el("strong", "p-lead", `${lead[1]}:`), ...words(p.slice(lead[1]!.length + 1), alt));
      else e.append(...words(p, alt));
      return e;
    }));
  };
  /** Marks `box` as holding notes in second language `l` (its face and line height), or in the first (null). */
  const tongue = (box: HTMLElement, l: string | null) => {
    box.classList.toggle("is-alt", l !== null);
    if (l !== null) box.lang = l;
    else box.removeAttribute("lang");
  };
  /** After `label`: the first language's name, when slide `i` shows its own notes for want of the chosen language's. */
  const marked = (label: HTMLElement, i: number) => {
    if (notesOf(i).lang !== lang) label.append(el("span", "p-fallback", ` (${langName(data.lang)})`));
  };
  /** Hold `hold` (0-based) of slide `i`: "Hold N · label" and its paragraph ("" when it has none). */
  const holdWords = (i: number, hold: number): { head: string; text: string } => {
    const mark = notesOf(i).n.holds.get(hold + 1);
    return { head: `Hold ${hold + 1}${mark?.label ? ` · ${mark.label}` : ""}`, text: mark?.text ?? "" };
  };
  /** The words to show for hold `hold` of slide `i`: its paragraph, or all of the notes when they are not split by hold. */
  const fill = (box: HTMLElement, i: number, hold: number) => {
    const { n, lang: l } = notesOf(i);
    const alt = l !== data.lang;
    const text = n.holds.size === 0 ? n.general : [holdWords(i, hold).text].filter(Boolean);
    paragraphs(box, text.length ? text : [n.holds.size === 0 ? "(no notes)" : "(no note for this hold)"], n.holds.size === 0, alt);
    box.classList.toggle("is-empty", text.length === 0);
    if (script) tongue(box, alt ? l : null);
  };

  let shown = { slide: -1, hold: -1 };
  function position(slide: number, hold: number): void {
    const newSlide = slide !== shown.slide;
    shown = { slide, hold };
    const n = notesOf(slide).n;
    const holds = h.slides[slide]?.holds ?? 1;
    num.textContent = label(slide);
    title.textContent = name(slide);
    holdText.textContent = `Hold ${hold + 1} of ${holds}`;
    pips.replaceChildren(...Array.from({ length: holds }, (_, k) => el("span", k < hold ? "p-pip is-done" : k === hold ? "p-pip is-now" : "p-pip")));

    // now: this hold's paragraph; notes that are not split by hold are all "now", at every hold
    nowLabel.textContent = `Now · ${holdWords(slide, hold).head}`;
    marked(nowLabel, slide);
    fill(nowText, slide, hold);
    nowBox.scrollTop = 0;

    // next: the next hold of this slide, or the first hold of the next slide
    const ns = nextSlideIndex(data, slide);
    if (hold + 1 < holds) {
      nextLabel.textContent = `Next · ${holdWords(slide, hold + 1).head}`;
      marked(nextLabel, slide);
      if (n.holds.size === 0) {
        paragraphs(nextText, ["(the same notes)"]);
        nextText.classList.add("is-empty");
        if (script) tongue(nextText, null);
      } else {
        fill(nextText, slide, hold + 1);
      }
    } else if (ns >= 0) {
      nextLabel.textContent = `Next · slide ${label(ns)} · ${holdWords(ns, 0).head}`;
      marked(nextLabel, ns);
      fill(nextText, ns, 0);
    } else {
      nextLabel.textContent = "Next";
      paragraphs(nextText, ["End of deck"]);
      nextText.classList.add("is-empty");
      if (script) tongue(nextText, null);
    }
    nextBox.scrollTop = 0;
    // in a narrow window the column scrolls as a whole: back to the top, where the notes of the hold are
    body.scrollTop = 0;

    // the whole slide: the paragraphs that are not a hold's (when the notes are split by hold), at every hold
    general.replaceChildren();
    if (n.holds.size > 0 && n.general.length) {
      marked(general.appendChild(el("div", "p-label", "Whole slide")), slide);
      const box = general.appendChild(el("div", "p-general-text"));
      const l = notesOf(slide).lang;
      paragraphs(box, n.general, true, l !== data.lang);
      if (l !== data.lang) tongue(box, l);
    }
    general.hidden = general.childElementCount === 0;
    // in a wide window the side panel scrolls on its own: a new slide starts at its top (that slide's "Whole slide"
    // box). A hold of the same slide leaves it where the presenter scrolled it, since nothing in it changes by hold.
    if (newSlide) side.scrollTop = 0;

    nextSlideText.textContent = ns >= 0 ? `${label(ns)} · ${name(ns)}` : "End of deck";
    for (const li of side.querySelectorAll<HTMLElement>(".p-index-row")) li.classList.toggle("is-current", Number(li.dataset.i) === slide);
  }

  function tick(): void {
    if (stopped) return;
    if (win.closed) {
      stop();
      return;
    }
    const s = h.state();
    const t = h.talk();
    const at = h.now();
    if (s.slide !== shown.slide || s.hold !== shown.hold) position(s.slide, s.hold);
    blankFlag.hidden = !t.blank;
    ovFlag.hidden = !t.overview;

    const d = new Date(clock());
    wall.v.textContent = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const elapsed = t.started === null ? null : at - t.started;
    elapsedBox.v.textContent = clockText(elapsed ?? 0);
    elapsedBox.b.classList.toggle("is-waiting", elapsed === null);
    elapsedBox.b.title = elapsed === null ? "starts at the first next press" : "";
    const budget = data.slides[s.slide]!.budget;
    const since = t.started === null ? null : Math.max(t.started, t.slideSince ?? -Infinity);
    const onSlide = since === null ? 0 : at - since;
    slideBox.v.textContent = clockText(onSlide) + (budget ? ` / ${clockText(budget * 60_000)}` : "");
    slideBox.b.classList.toggle("is-over", !!budget && onSlide > budget * 60_000);
    const delta = planDelta(data, s.slide, elapsed);
    planBox.b.hidden = delta === null;
    if (delta !== null) {
      planBox.v.textContent = delta === 0 ? "on plan" : `${clockText(Math.abs(delta))} ${delta > 0 ? "behind" : "ahead"}`;
      planBox.b.classList.toggle("is-over", delta > 0);
    }

    goto.hidden = t.typed === "";
    if (t.typed) {
      const n = Number(t.typed);
      gotoNum.textContent = `Go to ${t.typed}, then Enter`;
      gotoWhat.textContent = n >= 1 && n <= data.slides.length ? `${label(n - 1)} · ${name(n - 1)}` : `no slide ${t.typed}`;
      goto.classList.toggle("is-bad", !(n >= 1 && n <= data.slides.length));
    }
  }

  // focus: the banner shows when neither the deck window nor this one has the keyboard
  const hasFocus = (d: Document) => {
    try {
      return typeof d.hasFocus === "function" ? d.hasFocus() : true;
    } catch {
      return true;
    }
  };
  let deckFocus = hasFocus(deck.document);
  let ownFocus = hasFocus(doc);
  let grace: ReturnType<typeof setTimeout> | undefined;
  const lost = () => !deckFocus && !ownFocus;
  const focusCheck = () => {
    clearTimeout(grace);
    if (!lost()) {
      focusBanner.hidden = true;
      return;
    }
    grace = setTimeout(() => {
      if (!stopped) focusBanner.hidden = !lost();
    }, FOCUS_GRACE_MS);
  };
  const live = () => !stopped && doc.documentElement.dataset.deckPresenter === token;
  const on = (target: EventTarget, type: string, fn: (e: Event) => void) => {
    const wrapped = (e: Event) => {
      if (live()) fn(e);
    };
    target.addEventListener(type, wrapped);
    offs.push(() => target.removeEventListener(type, wrapped));
  };
  const offs: (() => void)[] = [];
  let stopped = false;
  on(deck, "focus", () => { deckFocus = true; focusCheck(); });
  on(deck, "blur", () => { deckFocus = false; focusCheck(); });
  on(win, "focus", () => { ownFocus = true; focusCheck(); });
  on(win, "blur", () => { ownFocus = false; focusCheck(); });
  // a key or a click in a window means it has the keyboard, even if its focus event came before these listeners
  on(deck, "keydown", () => { deckFocus = true; focusCheck(); });
  on(deck, "mousedown", () => { deckFocus = true; focusCheck(); });
  on(doc, "mousedown", () => { ownFocus = true; focusCheck(); });
  on(doc, "keydown", (e) => {
    ownFocus = true;
    focusCheck();
    onKey(e as KeyboardEvent);
  });
  let failed = false;
  const timer = setInterval(() => {
    try {
      tick();
    } catch (e) {
      // reported once, not four times a second
      if (!failed) console.error("deck: presenter:", e);
      failed = true;
    }
  }, TICK_MS);
  /** The deck's own panels: each one's slot and what its function returned. */
  const panels = new Set<{ slot: HTMLElement; off?: () => void }>();
  const panelError = (e: unknown) => console.error("deck: presenter panel:", e);
  /** Runs a panel's disposer (one that throws is reported) and takes its slot away; once. */
  const unpanel = (p: { slot: HTMLElement; off?: () => void }) => {
    if (!panels.delete(p)) return;
    try {
      p.off?.();
    } catch (e) {
      panelError(e);
    }
    p.slot.remove();
  };
  function stop(): void {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    clearTimeout(grace);
    for (const off of offs.splice(0)) off();
    for (const p of [...panels]) unpanel(p);
  }

  tick();
  focusCheck();

  return {
    update() {
      if (!stopped && !win.closed) tick();
    },
    close() {
      stop();
      try {
        win.close();
      } catch {
        // already gone
      }
    },
    // a popup closed by hand stops here, not at its next tick: its panels are disposed before P draws the next popup's
    closed() {
      if (!stopped && win.closed) stop();
      return stopped;
    },
    focus() {
      try {
        win.focus();
      } catch {
        // a closed window
      }
    },
    detach(message) {
      stop();
      focusBanner.hidden = true;
      goneBanner.textContent = message;
      goneBanner.hidden = false;
    },
    cycleLang() {
      if (!multi || stopped) return;
      lang = langs[(langs.indexOf(lang) + 1) % langs.length]!;
      html.dataset.notesLang = lang;
      showLang();
      position(shown.slide, shown.hold);
    },
    panel(fn) {
      if (stopped) return () => {};
      // after the typed number, which must stay first: it is sticky to the panel's top, and only while it is shown
      const p: { slot: HTMLElement; off?: () => void } = { slot: el("section", "p-slot") };
      general.before(p.slot);
      panels.add(p);
      try {
        const off = fn(p.slot, { doc, win });
        if (typeof off === "function") p.off = off;
      } catch (e) {
        panelError(e);
      }
      return () => unpanel(p);
    },
  };
}

/** A language's name in English ("Thai" for th), or its code when the browser has none for it. */
function langName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The deck's own face, Kanit (Thai and Latin), for notes in a second language: the popup loads none of the deck's
 * stylesheets, so its faces are declared here from the files beside the deck's fonts.css. "" when the deck window
 * links no fonts.css (that notes text then keeps the system face).
 */
function kanit(deck: Window): string {
  const css = deck.document.querySelector<HTMLLinkElement>('link[rel~="stylesheet"][href$="fonts.css"]');
  if (!css) return "";
  return KANIT.map(([weight, file]) =>
    `@font-face { font-family: "Kanit"; font-weight: ${weight}; font-display: swap; src: url("${new URL(file, css.href).href}") format("truetype"); }\n`).join("");
}

/** The popup's document can be scripted from here (on file://, a popup of an earlier load of the deck cannot). */
function reachable(w: Window): boolean {
  try {
    return !!w.document.body;
  } catch {
    return false;
  }
}

/**
 * Opens (or re-uses) the popup named "deck-presenter" and renders the presenter into it. Returns null when the popup
 * is blocked. After a reload of the deck window the same popup is found by its name: over http its document is
 * re-used; from file:// it belongs to the deck's earlier load (another origin), so it is closed and a fresh one opened
 * in the same key press.
 */
export function openPresenter(data: DeckData, h: DeckHandle, onKey: (e: KeyboardEvent) => void): PresenterView | null {
  let win = window.open("", PRESENTER_NAME, FEATURES);
  if (!win) return null;
  if (!reachable(win)) {
    try {
      win.close();
    } catch {
      // nothing to close
    }
    win = window.open("", PRESENTER_NAME, FEATURES);
    if (!win || !reachable(win)) return null;
  }
  // never into the shared window (it would carry the name only if something opened the deck under it)
  if (win === window) return null;
  const view = renderPresenter(win, data, h, onKey);
  view.focus();
  return view;
}

/**
 * The popup's own look: a dark sheet, so the words are the brightest thing on a laptop screen next to the call.
 * The system's UI face (Segoe UI on Windows), not the deck face: it is read at a glance, never shared.
 * Notes are 24 px or more, the notes of the hold on screen 34 px.
 */
const CSS = `
html.deck-presenter-doc, html.deck-presenter-doc body { margin: 0; height: 100%; background: #10141b; }
#deck-presenter {
  --ink: #eef1f6; --soft: #a9b3c2; --rule: #2a3140; --panel: #171c25; --accent: #f2b53a; --bad: #ff7a70;
  box-sizing: border-box; height: 100%; display: flex; flex-direction: column; overflow: hidden;
  font-family: "Segoe UI", system-ui, -apple-system, "Helvetica Neue", "Leelawadee UI", "Noto Sans Thai", sans-serif;
  color: var(--ink); background: #10141b; font-size: 24px; line-height: 1.45;
}
#deck-presenter *, #deck-presenter *::before { box-sizing: border-box; }
#deck-presenter [hidden] { display: none !important; }
#deck-presenter .p-banner { flex: none; padding: 12px 24px; font-size: 26px; font-weight: 700; text-align: center; }
#deck-presenter .p-focus { background: #c62828; color: #fff; }
#deck-presenter .p-gone { background: var(--accent); color: #10141b; }
#deck-presenter .p-top { flex: none; display: flex; align-items: center; gap: 24px; padding: 16px 24px 10px; border-bottom: 2px solid var(--rule); }
#deck-presenter .p-where { flex: 1 1 auto; min-width: 0; display: flex; align-items: baseline; gap: 18px; }
#deck-presenter .p-num { flex: none; font-size: 34px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--accent); }
#deck-presenter .p-title { min-width: 0; font-size: 28px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#deck-presenter .p-flags { flex: none; display: flex; gap: 10px; }
#deck-presenter .p-flag { padding: 4px 14px; border-radius: 8px; font-size: 22px; font-weight: 700; }
#deck-presenter .p-flag.is-blank { background: #c62828; color: #fff; }
#deck-presenter .p-flag.is-overview { background: var(--accent); color: #10141b; }
#deck-presenter .p-times { flex: none; display: flex; gap: 22px; }
#deck-presenter .p-time { text-align: right; }
#deck-presenter .p-time-v { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
#deck-presenter .p-time-k { font-size: 16px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--soft); }
#deck-presenter .p-time.is-waiting .p-time-v { color: var(--soft); }
#deck-presenter .p-time.is-over .p-time-v { color: var(--bad); }
#deck-presenter .p-holds { flex: none; display: flex; align-items: center; gap: 16px; padding: 10px 24px; }
#deck-presenter .p-hold-text { font-size: 22px; font-weight: 600; color: var(--soft); white-space: nowrap; }
#deck-presenter .p-pips { flex: none; display: flex; flex-wrap: wrap; gap: 8px; max-width: 50%; }
#deck-presenter .p-pip { width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--soft); }
#deck-presenter .p-pip.is-done { background: var(--soft); }
#deck-presenter .p-pip.is-now { background: var(--accent); border-color: var(--accent); }
#deck-presenter .p-body { flex: 1 1 auto; min-height: 0; display: flex; gap: 20px; padding: 0 24px 20px; }
#deck-presenter .p-notes { flex: 2 1 0; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
#deck-presenter .p-side { flex: 1 1 0; min-width: 280px; max-width: 460px; display: flex; flex-direction: column; gap: 16px; overflow: auto; }
#deck-presenter section { border-radius: 12px; background: var(--panel); padding: 14px 20px 16px; }
#deck-presenter .p-now { flex: 3 1 0; min-height: 0; overflow: auto; border-left: 6px solid var(--accent); }
#deck-presenter .p-next { flex: 2 1 0; min-height: 0; overflow: auto; }
#deck-presenter .p-label { margin-bottom: 6px; font-size: 17px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--soft); }
#deck-presenter .p-now > .p-label { color: var(--accent); }
#deck-presenter .p-para { margin: 0 0 0.6em; white-space: pre-wrap; overflow-wrap: anywhere; }
#deck-presenter .p-para:last-child { margin-bottom: 0; }
#deck-presenter .p-now .p-text { font-size: 34px; line-height: 1.4; font-weight: 500; }
#deck-presenter .p-next .p-text { font-size: 24px; color: var(--soft); }
#deck-presenter .p-text.is-empty { color: var(--soft); font-style: italic; }
#deck-presenter .p-general-text { font-size: 24px; }
#deck-presenter .p-para.is-dont { padding-left: 12px; border-left: 4px solid var(--bad); }
#deck-presenter .p-para.is-dont .p-lead { color: var(--bad); }
/* notes in a second language: the deck's Kanit, in lines tall enough for the Thai marks above and below a letter
   (its glyph box is 1.495 em); stage and cue lines dimmed and smaller, each a line of its own */
#deck-presenter .is-alt { font-family: "Kanit", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", "Leelawadee UI", "Noto Sans Thai", sans-serif; }
#deck-presenter .p-notes .p-text.is-alt, #deck-presenter .p-general-text.is-alt { line-height: 1.6; }
#deck-presenter .p-mark { display: block; margin: 0.2em 0; font-size: 0.7em; font-weight: 400; color: var(--soft); }
#deck-presenter .p-flag.is-lang { padding: 2px 12px; border: 2px solid var(--soft); color: var(--ink); }
#deck-presenter .p-fallback { color: var(--ink); }
#deck-presenter .p-nextslide { flex: 1 1 auto; min-width: 0; display: flex; justify-content: flex-end; align-items: baseline; gap: 12px; white-space: nowrap; }
#deck-presenter .p-nextslide-k { flex: none; font-size: 17px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--soft); }
#deck-presenter .p-nextslide-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 24px; font-weight: 600; }
/* the typed number: pinned to the side panel's top, which scrolls on its own (a long appendix index) */
#deck-presenter .p-goto { position: sticky; top: 0; z-index: 1; background: var(--accent); color: #10141b; }
#deck-presenter .p-goto.is-bad { background: var(--bad); }
#deck-presenter .p-goto-num { font-size: 30px; font-weight: 800; }
#deck-presenter .p-goto-what { font-size: 24px; font-weight: 600; }
#deck-presenter .p-index-list { margin: 0; padding: 0; list-style: none; font-size: 20px; }
#deck-presenter .p-index-row { display: flex; gap: 12px; padding: 2px 0; }
#deck-presenter .p-index-row.is-current { color: var(--accent); font-weight: 700; }
#deck-presenter .p-index-num { flex: none; min-width: 2.2em; text-align: right; font-variant-numeric: tabular-nums; color: var(--soft); }
#deck-presenter .p-index-row.is-current .p-index-num { color: var(--accent); }
#deck-presenter .p-index-name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* Narrow (a laptop screen shared with the deck window): one column that scrolls as a whole. The notes keep their
   full height (they never shrink to make room for the side panel), and the typed number sits on the window's bottom
   edge, since the side panel may be scrolled out of view. */
@media (max-width: 900px) {
  #deck-presenter .p-body { flex-direction: column; overflow: auto; }
  #deck-presenter .p-notes, #deck-presenter .p-now, #deck-presenter .p-next { flex: none; }
  #deck-presenter .p-side { max-width: none; min-width: 0; overflow: visible; }
  #deck-presenter .p-top { flex-wrap: wrap; }
  #deck-presenter .p-goto { position: fixed; top: auto; left: 24px; right: 24px; bottom: 20px; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.6); }
}
`;
