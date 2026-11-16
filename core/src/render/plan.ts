// Composition plan: everything the page needs (CompositionData) plus where the sequence modules live.
// Renderer-agnostic: nothing here knows about HyperFrames.
import type { CaptionCue } from "../captions/chunk.ts";
import type { CompositionData, MediaAsset } from "../runtime/types.ts";
import type { LoadedSpec } from "../spec/load.ts";
import type { Aspect, CaptionLayout } from "../spec/types.ts";
import type { TimingPlan } from "../timing/build.ts";

export interface CompositionPlan extends CompositionData {
  /** Absolute paths, same order as `sequences`. */
  sequenceModules: string[];
  title: string;
}

const SIZES: Record<Aspect, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
};

const LAYOUT_KEYS = ["align", "fontPx", "bottomPx", "maxWidthPx", "fit", "minFontPx"] as const;

/** The plate layout keys of meta.captions (validated by the loader; fit included), or undefined when none is set. */
function captionLayoutOf(captions: CaptionLayout | undefined): CaptionLayout | undefined {
  const set = LAYOUT_KEYS.filter((k) => captions?.[k] !== undefined);
  return set.length ? Object.fromEntries(set.map((k) => [k, captions![k]])) as CaptionLayout : undefined;
}

/** Drops float noise from summed gaps (0.8 + 0.4 + 0.8 = 2.0000000000000004) so data-duration is exact. */
const t6 = (s: number) => Math.round(s * 1e6) / 1e6;

export function buildCompositionPlan(
  loaded: LoadedSpec,
  timing: TimingPlan,
  captions: CaptionCue[],
  segments: Record<string, string[]>,
  /** sequence id -> its extracted media (core/src/media/extract.ts), for the sequences that declare any */
  media: Record<string, Record<string, MediaAsset>> = {},
): CompositionPlan {
  const { meta, sequences: specSeqs } = loaded.spec;
  const size = SIZES[meta.aspect];
  if (!size) throw new Error(`composition plan: unknown aspect ${String(meta.aspect)}`);

  const sequences = specSeqs.map((ss) => {
    const ts = timing.sequences.find((t) => t.id === ss.id);
    if (!ts) throw new Error(`composition plan: sequence ${ss.id} has no timing`);
    const beats = ss.beats.map((b) => {
      const tb = timing.beats.find((x) => x.id === b.id && x.sequenceId === ss.id);
      if (!tb) throw new Error(`composition plan: beat ${b.id} of sequence ${ss.id} has no timing`);
      return {
        id: b.id, start: t6(tb.start - ts.start), end: t6(tb.end - ts.start), params: b.params ?? {},
        ...(b.soundbite ? { soundbite: { media: b.soundbite.media } } : {}),
      };
    });
    const cues = Object.fromEntries(Object.entries(ts.cues).map(([k, v]) => [k, t6(v)]));
    return {
      id: ss.id,
      start: t6(ts.start),
      duration: t6(ts.end - ts.start),
      transitionOut: ss.transitionOut ?? "cut",
      cues,
      beats,
      ...(media[ss.id] ? { media: media[ss.id] } : {}),
    };
  });

  const captionLayout = captionLayoutOf(meta.captions);
  return {
    title: meta.title,
    fps: meta.fps,
    size: { ...size },
    aspect: meta.aspect,
    duration: t6(timing.duration),
    sequences,
    sequenceModules: specSeqs.map((s) => s.world),
    captions,
    ...(captionLayout ? { captionLayout } : {}),
    segments,
  };
}
