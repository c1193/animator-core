// steps(): a timeline written as "what happens on this press". Each step is built on its own empty paused
// timeline whose time 0 is the start of the step; done() lays the steps end to end, prerolls the result and
// reports where each step ends (a hold: the player rests there until the next press). Not tied to the deck.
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
