// Shared helpers for the kit tests (happy-dom preload from bunfig.toml).
import { expect } from "bun:test";
import { createTextHelper } from "../../src/runtime/thai-spans.ts";
import type { TextCtx } from "../../src/kit/label.ts";

type Tl = { totalTime(t: number, suppress?: boolean): unknown; duration(): number };

/** A ctx whose text helper knows exactly `strings` (segmented on spaces, like newmm keeps them). */
export function textCtx(strings: string[]): TextCtx & { calls: string[] } {
  const segs: Record<string, string[]> = {};
  for (const s of strings) segs[s] = s.split(/( )/).filter((x) => x !== "");
  const inner = createTextHelper(segs);
  const calls: string[] = [];
  return {
    calls,
    text: {
      th(el, text, opts) {
        calls.push(text);
        inner.th(el, text, opts);
      },
    },
  };
}

/** Per-instance ids (kx<n>) differ between instances by design; everything else must match. */
export const norm = (html: string) => html.replace(/kx\d+/g, "kx#");

export function host(): HTMLElement {
  document.body.innerHTML = "";
  const h = document.createElement("div");
  document.body.append(h);
  return h;
}

/**
 * Determinism: for every t, a FRESH instance seeked straight to t (events suppressed, like a renderer
 * worker landing mid-clip) must equal an instance that went to the end first and came back to t,
 * and an instance that stepped forward through every earlier time.
 */
export function expectDeterministic(make: () => { el: Element; tl: Tl }, times: number[]): void {
  const snap = (p: { el: Element }) => norm(p.el.outerHTML);
  const stepper = make();
  for (const t of times) {
    const fresh = make();
    fresh.tl.totalTime(t, true);
    const a = snap(fresh);
    const round = make();
    round.tl.totalTime(round.tl.duration(), true);
    round.tl.totalTime(t, true);
    expect({ t, html: snap(round) }).toEqual({ t, html: a });
    stepper.tl.totalTime(t, false);
    expect({ t, html: snap(stepper) }).toEqual({ t, html: a });
  }
}

export const PAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 32 32"><g fill="none"><path fill="#b4acbc" d="M20.343 2.293A1 1 0 0 0 19.636 2H7a2 2 0 0 0-2 2v24a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V9.364a1 1 0 0 0-.293-.707z"/><path fill="#f3eef8" d="M19.682 3H7a1 1 0 0 0-1 1v24a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1V9.453z"/><path fill="#cdc4d6" d="M26 9.453h-4.61a1.707 1.707 0 0 1-1.708-1.707V3z"/></g></svg>`;

export const GRAD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>`;
