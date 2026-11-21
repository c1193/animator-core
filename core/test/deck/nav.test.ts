import { test, expect } from "bun:test";
import {
  clampPos, DIGITS_MS, initialState, RAPID_MS, reduce,
  type NavAction, type NavDeck, type NavEvent, type NavState, type Pos,
} from "../../src/deck/runtime/nav.ts";

// Three main slides (2, 3 and 1 holds), then one appendix slide (2 holds). mainLast = 2.
const D: NavDeck = {
  slides: [
    { holds: 2, appendix: false },
    { holds: 3, appendix: false },
    { holds: 1, appendix: false },
    { holds: 2, appendix: true },
  ],
};

type KeyType = Exclude<NavEvent["type"], "digit" | "goto" | "settled">;
const P = (slide: number, hold: number): Pos => ({ slide, hold });
const key = (type: KeyType, at = 0): NavEvent => ({ type, at });
const digit = (d: string, at = 0): NavEvent => ({ type: "digit", d, at });
const goto = (pos: Pos, at = 0): NavEvent => ({ type: "goto", pos, at });
const settled: NavEvent = { type: "settled" };
const play = (slide: number, hold: number): NavAction => ({ type: "play", to: P(slide, hold) });
const finish = (slide: number, hold: number): NavAction => ({ type: "finish", to: P(slide, hold) });
const jump = (slide: number, hold: number): NavAction => ({ type: "jump", to: P(slide, hold) });
const NONE: NavAction = { type: "none" };

/** Folds `reduce` over `events` from `start`. Returns the action of every event except `settled`, and the final state. */
function run(events: NavEvent[], start: Pos = P(0, 0), deck: NavDeck = D): { actions: NavAction[]; state: NavState } {
  let state = initialState(start);
  const actions: NavAction[] = [];
  for (const e of events) {
    const r = reduce(state, e, deck);
    state = r.state;
    if (e.type !== "settled") actions.push(r.action);
  }
  return { actions, state };
}

test("next plays to the next hold, then to the next slide", () => {
  const { actions, state } = run([key("next", 0), settled, key("next", 1000)]);
  expect(actions).toEqual([play(0, 1), play(1, 0)]);
  expect(state.pos).toEqual(P(1, 0));
  expect(state.playing).toEqual({ from: P(0, 1) });
});

test("next during play finishes the step and goes no further", () => {
  const { actions, state } = run([key("next", 0), key("next", 50)]);
  expect(actions).toEqual([play(0, 1), finish(0, 1)]);
  expect(state.pos).toEqual(P(0, 1));
  expect(state.playing).toBeNull();
});

test("two presses 50 ms apart at a slide's last hold do not cross the slide", () => {
  const { actions, state } = run([key("next", 1000), key("next", 1050), key("next", 1100)], P(0, 1));
  expect(actions).toEqual([play(1, 0), finish(1, 0), jump(1, 1)]);
  expect(state.pos).toEqual(P(1, 1));
});

test("rapid presses jump inside the slide and stop at its last hold", () => {
  const { actions, state } = run(
    [key("next", 0), settled, key("next", 100), key("next", 200), key("next", 300)],
    P(1, 0),
  );
  expect(actions).toEqual([play(1, 1), jump(1, 2), NONE, NONE]);
  expect(state.pos).toEqual(P(1, 2));
  // every press counts, even one that did nothing: crossing needs a press RAPID_MS after the last one
  expect(state.lastNextAt).toBe(300);
  expect(reduce(state, key("next", 300 + RAPID_MS - 1), D).action).toEqual(NONE);
  expect(reduce(state, key("next", 300 + RAPID_MS), D).action).toEqual(play(2, 0));
});

test("a repeated key is ignored", () => {
  const s = initialState(P(0, 1));
  for (const type of ["next", "prev", "enter", "end", "blank"] as const) {
    const r = reduce(s, { type, at: 0, repeat: true }, D);
    expect(r.action).toEqual(NONE);
    expect(r.state).toBe(s);
  }
});

test("prev during play returns to where the step started", () => {
  const inSlide = run([key("next", 0), key("prev", 100)]);
  expect(inSlide.actions).toEqual([play(0, 1), jump(0, 0)]);
  expect(inSlide.state.pos).toEqual(P(0, 0));
  expect(inSlide.state.playing).toBeNull();

  const acrossSlides = run([key("next", 0), key("prev", 100)], P(0, 1));
  expect(acrossSlides.actions).toEqual([play(1, 0), jump(0, 1)]);
  expect(acrossSlides.state.pos).toEqual(P(0, 1));
});

test("prev walks back through holds and slides", () => {
  expect(run([key("prev")], P(1, 0)).actions).toEqual([jump(0, 1)]);
  expect(run([key("prev")], P(1, 2)).actions).toEqual([jump(1, 1)]);
  expect(run([key("prev")], P(3, 0)).actions).toEqual([jump(2, 0)]);
  const atStart = run([key("prev")], P(0, 0));
  expect(atStart.actions).toEqual([NONE]);
  expect(atStart.state.pos).toEqual(P(0, 0));
});

test("next from the last main slide does not enter the appendix", () => {
  const { actions, state } = run([key("next", 0), key("next", 1000)], P(2, 0));
  expect(actions).toEqual([NONE, NONE]);
  expect(state.pos).toEqual(P(2, 0));
});

test("next inside the appendix moves on, and stops at the end", () => {
  const twoAppendix: NavDeck = { slides: [...D.slides, { holds: 1, appendix: true }] };
  const { actions, state } = run(
    [key("next", 0), settled, key("next", 1000), settled, key("next", 2000)],
    P(3, 0),
    twoAppendix,
  );
  expect(actions).toEqual([play(3, 1), play(4, 0), NONE]);
  expect(state.pos).toEqual(P(4, 0));

  expect(run([key("next", 0), settled, key("next", 1000)], P(3, 0)).actions).toEqual([play(3, 1), NONE]);
});

test("end goes to the last main slide; home to the start", () => {
  expect(run([key("end", 0), key("home", 1000)]).actions).toEqual([jump(2, 0), jump(0, 0)]);
  expect(run([key("end")], P(3, 1)).actions).toEqual([jump(2, 0)]);
  // the last main slide's last hold, not its first
  const E: NavDeck = { slides: [{ holds: 1, appendix: false }, { holds: 3, appendix: false }, { holds: 1, appendix: true }] };
  expect(run([key("end")], P(0, 0), E).actions).toEqual([jump(1, 2)]);
});

test("digits then enter jumps and remembers the origin; back returns", () => {
  const { actions, state } = run(
    [digit("2", 0), key("enter", 100), key("back", 1000), key("back", 2000)],
    P(0, 1),
  );
  expect(actions).toEqual([NONE, jump(1, 0), jump(0, 1), NONE]);
  expect(state.pos).toEqual(P(0, 1));
  expect(state.origin).toBeNull();
  expect(state.digits).toBe("");

  const mid = run([digit("2", 0), key("enter", 100)], P(0, 1)).state;
  expect(mid.origin).toEqual(P(0, 1));
  expect(mid.digits).toBe("");
});

test("digits expire after 2 s and then enter is a plain next", () => {
  const expired = run([digit("2", 0), key("enter", DIGITS_MS + 1)]);
  expect(expired.actions).toEqual([NONE, play(0, 1)]);
  expect(expired.state.digits).toBe("");
  expect(expired.state.origin).toBeNull();

  // exactly DIGITS_MS old still counts
  expect(run([digit("2", 0), key("enter", DIGITS_MS)]).actions).toEqual([NONE, jump(1, 0)]);
  // a digit after the buffer expired starts a new number ("2", not "12")
  expect(run([digit("1", 0), digit("2", DIGITS_MS + 500), key("enter", DIGITS_MS + 600)]).actions)
    .toEqual([NONE, NONE, jump(1, 0)]);
  // a digit inside the window extends the number
  expect(run([digit("1", 0), digit("2", 500)]).state.digits).toBe("12");
});

test("an out-of-range slide number does nothing", () => {
  for (const ds of [["9"], ["0"], ["1", "2"]]) {
    const { actions, state } = run([...ds.map((d, i) => digit(d, i * 10)), key("enter", 100)], P(0, 1));
    expect(actions.at(-1)).toEqual(NONE);
    expect(state.pos).toEqual(P(0, 1));
    expect(state.origin).toBeNull();
    expect(state.digits).toBe("");
  }
});

test("digits followed by a non-Enter key are dropped", () => {
  // the reviewer's sequence: "3", then → plays on, so the next Enter is a plain next, not a jump to slide 3
  const arrow = run([digit("3", 0), key("next", 100), settled, key("enter", 100 + RAPID_MS)]);
  expect(arrow.actions).toEqual([NONE, play(0, 1), play(1, 0)]);
  expect(arrow.state.origin).toBeNull();
  expect(arrow.state.digits).toBe("");

  // a key swallowed by the overview or blank gate drops the number too
  for (const gate of ["overview", "blank"] as const) {
    const gated = run([digit("3", 0), key(gate, 100), key(gate, 200), key("enter", 300)]);
    expect(gated.actions).toEqual([NONE, { type: gate, on: true }, { type: gate, on: false }, play(0, 1)]);
    expect(gated.state.origin).toBeNull();
    expect(gated.state.digits).toBe("");
  }

  // every key but a digit or Enter leaves no buffer behind, whatever it does
  const keys = ["next", "prev", "nextSlide", "prevSlide", "home", "end", "back", "blank", "overview", "pause"] as const;
  for (const e of [...keys.map((t) => key(t, 100)), goto(P(1, 1), 100)]) {
    expect(run([digit("2", 0), e], P(1, 1)).state.digits).toBe("");
  }
});

test("settled does not drop a typed number", () => {
  const { actions, state } = run([key("next", 0), digit("2", 100), settled, key("enter", 200)]);
  expect(actions).toEqual([play(0, 1), NONE, jump(1, 0)]);
  expect(state.origin).toEqual(P(0, 1));
});

test("a slide number past the main slides opens the appendix", () => {
  const { actions, state } = run([digit("4", 0), key("enter", 100)], P(1, 2));
  expect(actions).toEqual([NONE, jump(3, 0)]);
  expect(state.origin).toEqual(P(1, 2));
});

test("blank swallows navigation until it is turned off", () => {
  const { actions, state } = run([
    key("blank", 0),
    key("next", 1000), key("prev", 2000), key("end", 2100), key("nextSlide", 2200), digit("2", 2300),
    key("enter", 2400), goto(P(1, 0), 2500), key("overview", 2600), key("back", 2700), key("pause", 2800),
    key("blank", 3000),
    key("next", 4000),
  ]);
  expect(actions).toEqual([
    { type: "blank", on: true },
    NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE,
    { type: "blank", on: false },
    play(0, 1),
  ]);
  expect(state.blank).toBe(false);
  expect(state.overview).toBe(false);
  expect(state.digits).toBe("");
});

test("settled clears a step that was in flight while the stage was blank", () => {
  const { actions, state } = run([key("next", 0), key("blank", 100), settled, key("blank", 200), key("next", 1000)]);
  expect(actions).toEqual([play(0, 1), { type: "blank", on: true }, { type: "blank", on: false }, play(1, 0)]);
  expect(state.pos).toEqual(P(1, 0));
});

test("overview accepts only overview, goto and blank", () => {
  const swallowed = run([
    key("overview", 0),
    key("next", 1000), key("prev", 2000), key("home", 2100), key("end", 2200), key("prevSlide", 2300),
    digit("2", 2400), key("enter", 2500), key("back", 2600),
    key("overview", 3000),
  ], P(1, 1));
  expect(swallowed.actions).toEqual([{ type: "overview", on: true }, ...Array(8).fill(NONE), { type: "overview", on: false }]);
  expect(swallowed.state.pos).toEqual(P(1, 1));

  const blanked = run([key("overview", 0), key("blank", 100)]);
  expect(blanked.actions).toEqual([{ type: "overview", on: true }, { type: "blank", on: true }]);
});

test("goto clamps to a valid position", () => {
  const inSlide = run([goto(P(1, 9))]);
  expect(inSlide.actions).toEqual([jump(1, 2)]);
  expect(inSlide.state.origin).toEqual(P(0, 0));

  expect(run([goto(P(9, 0))]).actions).toEqual([jump(3, 0)]);

  // goto is how the overview jumps: it closes the overview
  const fromOverview = run([key("overview", 0), goto(P(3, 1), 100)], P(1, 2));
  expect(fromOverview.actions).toEqual([{ type: "overview", on: true }, jump(3, 1)]);
  expect(fromOverview.state.overview).toBe(false);
  expect(fromOverview.state.origin).toEqual(P(1, 2));
});

test("clampPos handles negative and NaN values", () => {
  expect(clampPos(D, P(-1, NaN))).toEqual(P(0, 0));
  expect(clampPos(D, P(NaN, -3))).toEqual(P(0, 0));
  expect(clampPos(D, P(1.7, 2.9))).toEqual(P(1, 2));
  expect(clampPos(D, P(Infinity, Infinity))).toEqual(P(3, 1));
});

test("shift-arrows jump a whole slide and stop at the main deck's edge", () => {
  expect(run([key("nextSlide")], P(0, 1)).actions).toEqual([jump(1, 0)]);
  expect(run([key("nextSlide")], P(2, 0)).actions).toEqual([NONE]);       // mainLast: no appendix
  expect(run([key("nextSlide")], P(3, 0)).actions).toEqual([NONE]);       // last slide
  expect(run([key("prevSlide")], P(1, 2)).actions).toEqual([jump(0, 1)]);  // the previous slide's last hold
  expect(run([key("prevSlide")], P(0, 1)).actions).toEqual([NONE]);

  const duringPlay = run([key("next", 0), key("nextSlide", 100)]);
  expect(duringPlay.actions).toEqual([play(0, 1), jump(1, 0)]);
  expect(duringPlay.state.playing).toBeNull();
});

test("pause is passed on only while a step plays", () => {
  expect(run([key("pause", 0)]).actions).toEqual([NONE]);

  const paused = run([key("next", 0), key("pause", 100), key("pause", 200)]);
  expect(paused.actions).toEqual([play(0, 1), { type: "pause" }, { type: "pause" }]);
  expect(paused.state.playing).toEqual({ from: P(0, 0) });

  expect(run([key("next", 0), settled, key("pause", 300)]).actions).toEqual([play(0, 1), NONE]);
});
