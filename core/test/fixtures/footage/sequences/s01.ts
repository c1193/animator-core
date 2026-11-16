// Footage e2e fixture (test/media-e2e.test.ts): the `clip` media full-frame in screen space, from the first beat's
// param `atFrame` (in 30 fps frames, sequence time) on.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";
import { footage, place } from "../../../../src/kit/index.ts";

export const texts: string[] = [];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  const at = Number(ctx.beats[0]!.params.atFrame) / 30;
  const clip = footage(ctx, "clip", { at, w: ctx.size.w, h: ctx.size.h });
  root.parentElement!.append(clip.el);
  place(tl, clip, 0);
  return tl;
}
