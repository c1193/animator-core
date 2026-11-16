// Soundbite fixture (test/soundbite.test.ts): every soundbite beat shows its clip full-frame, from the beat start,
// so picture and sound come from the same media window.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";
import { footage, place } from "../../../../src/kit/index.ts";

export const texts: string[] = [];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  for (const beat of ctx.beats) {
    if (!beat.soundbite) continue;
    const clip = footage(ctx, beat.soundbite.media, { at: beat.start, w: ctx.size.w, h: ctx.size.h });
    root.append(clip.el);
    place(tl, clip, 0);
  }
  return tl;
}
