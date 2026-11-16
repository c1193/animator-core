// Browser runtime entry: the scene contract for sequence modules.
export type {
  Pose, Camera, TextHelper, Beat, MediaHandle, MediaAsset, SequenceCtx, SequenceModule,
  CompositionSequence, CompositionData, ComposedHandle,
} from "./types.ts";
export { createCamera } from "./camera.ts";
export { SAFE_AREA, CAPTION_FONT_PX, type SafeArea } from "./safe-area.ts";
export { renderSegments, createTextHelper } from "./thai-spans.ts";
export { createCaptionsLayer, defaultMinFontPx, lineWidth, type CaptionsLayer } from "./captions-layer.ts";
export { startComposition } from "./compose.ts";
export { audit, type Issue, type IssueKind } from "./audit.ts";
