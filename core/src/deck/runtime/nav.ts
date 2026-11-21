// Live deck navigation as a pure function: (state, event) -> (next state, one action for the player).
// No DOM and no clock: events carry their time `at` (ms). Rules: spec §8.1.
// `pos` is always where the deck is going: during a `play` it already holds the target, and `playing.from` the start.

export interface NavDeck { slides: { holds: number; appendix: boolean }[] }   // holds = number of holds (>= 1)
export interface Pos { slide: number; hold: number }
export interface NavState {
  pos: Pos;
  playing: null | { from: Pos };
  lastNextAt: number;            // ms of the last accepted "next" press, -Infinity at start
  digits: string; digitsAt: number;
  origin: Pos | null;            // where a jump came from (Backspace returns there)
  blank: boolean; overview: boolean;
}
export type NavEvent =
  | { type: "next" | "prev" | "nextSlide" | "prevSlide" | "home" | "end" | "enter" | "back" | "blank" | "overview" | "pause"; at: number; repeat?: boolean }
  | { type: "digit"; d: string; at: number }
  | { type: "goto"; pos: Pos; at: number }
  | { type: "settled" };
export type NavAction =
  | { type: "play"; to: Pos }       // animate to `to` (a slide change when to.slide differs)
  | { type: "finish"; to: Pos }     // complete the step in flight at once
  | { type: "jump"; to: Pos }       // no animation
  | { type: "pause" } | { type: "blank"; on: boolean } | { type: "overview"; on: boolean }
  | { type: "none" };

/** Presses closer than this move hold by hold without animation and never cross a slide. */
export const RAPID_MS = 400;
/** A typed slide number is forgotten this long after its last digit. */
export const DIGITS_MS = 2000;

type Result = { state: NavState; action: NavAction };
const NONE: NavAction = { type: "none" };

export function initialState(pos: Pos = { slide: 0, hold: 0 }): NavState {
  return {
    pos, playing: null, lastNextAt: -Infinity, digits: "", digitsAt: -Infinity, origin: null, blank: false, overview: false,
  };
}

/** Nearest valid position: whole numbers inside the deck; NaN and negatives become 0, too large becomes the last. */
export function clampPos(deck: NavDeck, pos: Pos): Pos {
  const slide = clampIndex(pos.slide, deck.slides.length - 1);
  return { slide, hold: clampIndex(pos.hold, (deck.slides[slide]?.holds ?? 1) - 1) };
}

function clampIndex(v: number, max: number): number {
  return Number.isNaN(v) ? 0 : Math.max(0, Math.min(max, Math.floor(v)));
}

const lastHold = (deck: NavDeck, slide: number): number => Math.max(0, deck.slides[slide].holds - 1);

/** Index of the last main (non-appendix) slide. */
function mainLast(deck: NavDeck): number {
  for (let i = deck.slides.length - 1; i >= 0; i--) if (!deck.slides[i].appendix) return i;
  return 0;
}

export function reduce(state: NavState, event: NavEvent, deck: NavDeck): Result {
  const same: Result = { state, action: NONE };
  // `settled` is the player reporting that a play ended, not a key: it gets through blank and overview
  if (event.type === "settled") return state.playing ? { state: { ...state, playing: null }, action: NONE } : same;
  if ("repeat" in event && event.repeat) return same;
  // any key but a digit or Enter drops a half-typed slide number, even when the blank or overview gate then swallows the key
  const drop = state.digits !== "" && event.type !== "digit" && event.type !== "enter";
  return keyPress(drop ? { ...state, digits: "" } : state, event, deck);
}

/** A key press, after `settled`, repeats and the digit buffer are dealt with. */
function keyPress(state: NavState, event: Exclude<NavEvent, { type: "settled" }>, deck: NavDeck): Result {
  const same: Result = { state, action: NONE };
  if (state.blank) {
    return event.type === "blank" ? { state: { ...state, blank: false }, action: { type: "blank", on: false } } : same;
  }
  if (state.overview && event.type !== "overview" && event.type !== "goto" && event.type !== "blank") return same;

  const { pos } = state;
  const jump = (to: Pos, s: NavState = state): Result => ({ state: { ...s, pos: to, playing: null }, action: { type: "jump", to } });

  switch (event.type) {
    case "next":
      return next(state, event.at, deck);
    case "enter": {
      const s = { ...state, digits: "" };
      if (!state.digits || event.at - state.digitsAt > DIGITS_MS) return next(s, event.at, deck);
      // a typed number counts slides from 1, main slides first, then the appendix (spec §8.1 rule 5)
      const n = Number(state.digits);
      const pressed = { ...s, lastNextAt: event.at };
      if (!(n >= 1 && n <= deck.slides.length)) return { state: pressed, action: NONE };
      return jump({ slide: n - 1, hold: 0 }, { ...pressed, origin: pos });
    }
    case "digit": {
      if (!/^[0-9]$/.test(event.d)) return same;
      const kept = event.at - state.digitsAt <= DIGITS_MS ? state.digits : "";
      return { state: { ...state, digits: kept + event.d, digitsAt: event.at }, action: NONE };
    }
    case "prev":
      if (state.playing) return jump(state.playing.from);
      if (pos.hold > 0) return jump({ slide: pos.slide, hold: pos.hold - 1 });
      if (pos.slide > 0) return jump({ slide: pos.slide - 1, hold: lastHold(deck, pos.slide - 1) });
      return same;
    case "nextSlide":
      return pos.slide !== mainLast(deck) && pos.slide + 1 < deck.slides.length ? jump({ slide: pos.slide + 1, hold: 0 }) : same;
    case "prevSlide":
      return pos.slide > 0 ? jump({ slide: pos.slide - 1, hold: lastHold(deck, pos.slide - 1) }) : same;
    case "home":
      return jump({ slide: 0, hold: 0 });
    case "end": {
      const last = mainLast(deck);
      return jump({ slide: last, hold: lastHold(deck, last) });
    }
    case "goto":
      return jump(clampPos(deck, event.pos), { ...state, origin: pos, overview: false });
    case "back":
      return state.origin ? jump(state.origin, { ...state, origin: null }) : same;
    case "blank":
      return { state: { ...state, blank: true }, action: { type: "blank", on: true } };
    case "overview": {
      const on = !state.overview;
      return { state: { ...state, overview: on }, action: { type: "overview", on } };
    }
    case "pause":
      // K pauses / resumes a step in flight (a video slide); `playing` stays set so the next K resumes it
      return state.playing ? { state, action: { type: "pause" } } : same;
  }
}

/** A plain "next" press (→, Space, PgDn, or Enter without a pending number). */
function next(state: NavState, at: number, deck: NavDeck): Result {
  const { pos } = state;
  // every press counts for the rapid window, whatever it does
  const s: NavState = { ...state, lastNextAt: at };
  if (state.playing) return { state: { ...s, playing: null }, action: { type: "finish", to: pos } };

  const inSlide: Pos | null = pos.hold < lastHold(deck, pos.slide) ? { slide: pos.slide, hold: pos.hold + 1 } : null;
  if (at - state.lastNextAt < RAPID_MS) {
    return inSlide ? { state: { ...s, pos: inSlide }, action: { type: "jump", to: inSlide } } : { state: s, action: NONE };
  }
  const to = inSlide ?? (pos.slide !== mainLast(deck) && pos.slide + 1 < deck.slides.length ? { slide: pos.slide + 1, hold: 0 } : null);
  if (!to) return { state: s, action: NONE };
  return { state: { ...s, pos: to, playing: { from: pos } }, action: { type: "play", to } };
}
