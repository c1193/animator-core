// Still e2e fixture (test/media-still-e2e.test.ts): the `photo` still full-frame (cover) in screen space.
import type { SequenceCtx } from "../../../../src/runtime/index.ts";
import { footage, place } from "../../../../src/kit/index.ts";

export const texts: string[] = [];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  const photo = footage(ctx, "photo", { at: 0, w: ctx.size.w, h: ctx.size.h });
  root.parentElement!.append(photo.el);
  place(tl, photo, 0);
  return tl;
}
