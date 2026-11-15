import type { TimingPlan } from "../timing/build.ts";
import type { SfxEvent, SfxPlacement } from "./types.ts";

/** The spec's (already --sequence filtered) sequences, as far as SFX placement goes. */
export interface SfxSequenceLike { id: string; beats: { id: string; sfx?: SfxPlacement[] | null }[] }

/** Events end at least this long before the video does. */
const END_GUARD = 0.05;
const r6 = (t: number) => Math.round(t * 1e6) / 1e6;

/**
 * Absolute event times from the timing of the built selection: (cue time in the beat's own sequence, or the beat
 * start) + offset, clamped to [0, duration - END_GUARD]. Beats the timing does not contain (unselected sequences) are
 * skipped, so `--sequence` needs nothing special. Event id: `<beat id>.sfx[<index in the beat's list>]`. Spec order.
 */
export function resolveSfxEvents(timing: TimingPlan, sequences: SfxSequenceLike[], busGainDb: number): SfxEvent[] {
  const seqs = new Map(timing.sequences.map((s) => [s.id, s]));
  const beats = new Map(timing.beats.map((b) => [b.id, b]));
  const last = Math.max(0, timing.duration - END_GUARD);
  const events: SfxEvent[] = [];
  for (const seq of sequences) {
    const ts = seqs.get(seq.id);
    if (!ts) continue;
    for (const beat of seq.beats) {
      const tb = beats.get(beat.id);
      if (!tb) continue;
      (beat.sfx ?? []).forEach((p, i) => {
        const id = `${beat.id}.sfx[${i}]`;
        let base = tb.start;
        if (p.at !== undefined) {
          const cue = ts.cues[p.at];
          if (cue === undefined) throw new Error(`sfx ${id}: cue "${p.at}" not in the timing of sequence ${seq.id}`);
          base = ts.start + cue;
        }
        const t = Math.min(last, Math.max(0, base + (p.offset ?? 0)));
        events.push({ id, sound: p.sound, t: r6(t), gainDb: busGainDb + (p.gainDb ?? 0) });
      });
    }
  }
  return events;
}
