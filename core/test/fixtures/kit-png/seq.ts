// Fixture: a sequence importing a raster (file loader) and the kit (which imports its grain PNG).
import type { SequenceCtx } from "../../../src/runtime/index.ts";
import { background } from "../../../src/kit/index.ts";
import dot from "./dot.png";

export const texts: string[] = [];

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  background(root, ctx.size);
  const img = root.ownerDocument.createElement("img");
  img.src = dot;
  root.append(img);
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0);
  return tl;
}
