// The kit's pieces, one namespace per family (paper.note, paper.pill, …), so their short names never meet the kit's
// own exports, which the deck entry re-exports flat.
export * as paper from "./paper.ts";
export * as diagram from "./diagram.ts";
export * as prints from "./prints.ts";
export * as cast from "./cast.ts";
export * as props from "./props.ts";
export * as vignette from "./vignette.ts";
