// The one entry point for deck scenes: the whole Explainer Kit, the slide contract types and the deck's shared
// motion and page geometry. Scenes import it by relative path and take gsap from ctx.gsap or the kit. A deck's own
// browser module (meta.runtime) takes its types from here too.
export * from "../kit/index.ts";
export type { SlideCtx, SlideModule, SlideResult, Driver, ImageRef, DeckData, DeckEvent } from "./runtime/types.ts";
export type { DeckHandle, DeckTalk } from "./runtime/player.ts";
export type { PresenterPanel } from "./runtime/presenter.ts";
export type { Pos } from "./runtime/nav.ts";
export { MOTION, FRAME } from "./runtime/motion.ts";
