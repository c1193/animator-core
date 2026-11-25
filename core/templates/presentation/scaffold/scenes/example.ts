// The starter scene: one step per key press, everything laid out from ctx.content. Copy it for each scene slide
// under the slide's id, give the copy its own dev deck (as dev-example.yaml does for this one), and read the scene
// rules in DECK.md (Scenes) and the look in core/kit/STYLE.md before designing it. A scene imports only ./core.ts.
// Check it alone, into its own folder:
//   bun core/src/cli/anim.ts deck check project/{{name}}/dev-example.yaml --out project/{{name}}/out/check-example
import { arrow, label, place, steps, svgLayer, type SlideCtx } from "./core.ts";

const T = { now: "Where things stand today", next: "Where one change takes them" };
export const texts = Object.values(T); // every string the scene draws (a Thai one that is missing stops the deck)

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const B = ctx.content;
  const y = B.y + B.h / 2;
  const a = { x: B.x + B.w * 0.22, y };
  const b = { x: B.x + B.w * 0.78, y };
  const paths = svgLayer(root, ctx.size, "k-layer example-paths");
  const now = label(ctx, T.now, { ...a, variant: "pill", tone: "paper", enter: { at: 0.1 } });
  const next = label(ctx, T.next, { ...b, variant: "pill", tone: "system", enter: { at: 0.6 } });
  const link = arrow({ x: a.x + 300, y }, { x: b.x - 320, y }, { color: "--ink", bend: 0 });
  paths.append(link.el);
  root.append(now.el, next.el);

  // one step per hold: the slide's notes have a Hold 1 and a Hold 2 paragraph
  const s = steps();
  s.step("now", (tl) => place(tl, now, 0));
  s.step("next", (tl) => {
    link.draw(tl, 0, 0.6); // solid ink: a step people take (dashed amber would be the system acting by itself)
    place(tl, next, 0);
  });
  return s.done(); // { tl, holds }: a hold at the end of each step
}
