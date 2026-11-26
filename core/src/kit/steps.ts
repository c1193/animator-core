// steps(): a timeline written as "what happens on this press". Each step is built on its own empty paused
// timeline whose time 0 is the start of the step; done() lays the steps end to end, prerolls the result and
// reports where each step ends (a hold: the player rests there until the next press). Not tied to the deck.
// schedule(): the same steps, named up front and filled in any order while a scene lays itself out.
import { place, preroll, tl0, type Timeline } from "./util.ts";

export interface Steps {
  /** Adds one step. `build` receives an empty paused timeline whose time 0 is the start of the step. */
  step(id: string, build: (tl: Timeline) => void): Steps;
  /** Steps laid end to end, prerolled. holds[i] = end time of step i; ids[i] = its id. */
  done(): { tl: Timeline; holds: number[]; ids: string[] };
}

/**
 * Note: a step starts exactly at the previous hold, so a zero-duration `tl.set(…, 0)` inside a step already
 * shows while the deck rests on the previous hold. Reveal things with a tween, not a set at step time 0.
 */
export function steps(): Steps {
  const tl = tl0();
  const holds: number[] = [];
  const ids: string[] = [];
  const api: Steps = {
    step(id, build) {
      if (ids.includes(id)) throw new Error(`steps: duplicate step id "${id}"`);
      const sub = tl0();
      build(sub);
      if (!(sub.duration() > 0)) throw new Error(`steps: step "${id}" has no duration (add a tween to its timeline)`);
      place(tl, sub, tl.duration());
      holds.push(tl.duration());
      ids.push(id);
      return api;
    },
    done() {
      preroll(tl);
      return { tl, holds: [...holds], ids: [...ids] };
    },
  };
  return api;
}

/** Seconds of empty time schedule() appends to each step: the player stops a moment after its final tween ends. */
export const TAIL = 0.06;

/**
 * Steps named up front (`ids`, in press order) and filled while the scene is laid out, a part where it is drawn:
 * on(step, build) adds a build to a step (it gets the step's timeline, time 0 = the step's start); put(step, layer,
 * part) appends part.el to `layer` and starts part.tl with the step; done() builds every step from its builds in
 * the order they were added, ends each with TAIL, and returns what steps().done() returns.
 * Throws on an id that is not in `ids` (scenes are bundled without a type check), on a step that nothing gives a
 * duration, and on anything added after done().
 */
export function schedule<K extends string>(ids: readonly K[]): {
  on(step: K, build: (tl: Timeline) => void): void;
  put<P extends { el: Element; tl: Timeline }>(step: K, layer: Element, part: P): P;
  done(): { tl: Timeline; holds: number[]; ids: string[] };
} {
  if (ids.length === 0) throw new Error("schedule: no step ids");
  const builds = new Map<K, ((tl: Timeline) => void)[]>();
  for (const id of ids) {
    if (builds.has(id)) throw new Error(`schedule: duplicate step id "${id}"`);
    builds.set(id, []);
  }
  let built = false;
  const of = (step: K) => {
    const list = builds.get(step);
    if (!list) throw new Error(`schedule: unknown step id "${step}" (the steps are ${ids.map((i) => `"${i}"`).join(", ")})`);
    if (built) throw new Error(`schedule: step "${step}" was given a build after done()`);
    return list;
  };
  return {
    on(step, build) {
      of(step).push(build);
    },
    put(step, layer, part) {
      of(step).push((tl) => place(tl, part, 0));
      layer.append(part.el);
      return part;
    },
    done() {
      if (built) throw new Error("schedule: done() was already called");
      built = true;
      const s = steps();
      for (const id of ids) {
        s.step(id, (tl) => {
          for (const build of builds.get(id)!) build(tl);
          if (!(tl.duration() > 0)) throw new Error(`schedule: step "${id}" has no duration (put a part or a tween on it)`);
          tl.to({}, { duration: TAIL }, tl.duration());
        });
      }
      return s.done();
    },
  };
}
