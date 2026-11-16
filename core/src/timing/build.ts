import type { LoadedSpec } from "../spec/load.ts";
import type { Sentence } from "../spec/cues.ts";
import { alignedCharTimes } from "../tts/spoken.ts";
import type { CachedAudio, CharTime } from "../tts/types.ts";

export interface TimingOpts { leadIn: number; sentenceGap: number; beatGap: number; sequenceTail: number } // defaults 0.5, 0.25, 0.5, 0.6
export interface TimedSentence { id: string; sequenceId: string; beatId: string; start: number; end: number; wavPath: string; display: string }
export interface TimedBeat { id: string; sequenceId: string; start: number; end: number } // first sentence start → last sentence end (absolute)
export interface TimedSequence { id: string; start: number; end: number; cues: Record<string, number> } // cues relative to sequence start
export interface TimingPlan { duration: number; sentences: TimedSentence[]; beats: TimedBeat[]; sequences: TimedSequence[] }

const DEFAULT_TIMING: TimingOpts = { leadIn: 0.5, sentenceGap: 0.25, beatGap: 0.5, sequenceTail: 0.6 };

function resolveOpts(loaded: LoadedSpec, opts?: Partial<TimingOpts>): TimingOpts {
  const meta = loaded.spec.meta.timing;
  const pick = (k: keyof TimingOpts) => opts?.[k] ?? meta?.[k] ?? DEFAULT_TIMING[k];
  return { leadIn: pick("leadIn"), sentenceGap: pick("sentenceGap"), beatGap: pick("beatGap"), sequenceTail: pick("sequenceTail") };
}

/**
 * Seconds from sentence start to `offset` (JS string index into display). `ct`: the vendor char times re-indexed
 * onto the display (tts/spoken.ts alignedCharTimes: tags dropped, a lexicon hit spread over its spoken chars),
 * else proportional.
 */
function cueOffset(sentence: Sentence, duration: number, ct: CharTime[] | undefined, offset: number): number {
  const { display } = sentence;
  if (offset >= display.length) return duration;
  if (ct) return ct[offset]!.start;
  return (duration * offset) / display.length;
}

export function buildTiming(loaded: LoadedSpec, audio: Map<string, CachedAudio>, opts?: Partial<TimingOpts>): TimingPlan {
  const o = resolveOpts(loaded, opts);
  const sentences: TimedSentence[] = [];
  const beats: TimedBeat[] = [];
  const sequences: TimedSequence[] = [];

  const tails = new Map(loaded.spec.sequences.map((sq) => [sq.id, sq.tail ?? o.sequenceTail]));
  const tailOf = (id: string) => tails.get(id) ?? o.sequenceTail;
  let t = 0;
  let seq: TimedSequence | undefined;
  let beat: TimedBeat | undefined;
  for (const ls of loaded.sentences) {
    const a = audio.get(ls.sentence.id);
    if (!a) throw new Error(`timing: no audio for sentence ${ls.sentence.id}`);

    if (!seq || seq.id !== ls.sequenceId) {
      if (seq) t = seq.end = t + tailOf(seq.id);
      seq = { id: ls.sequenceId, start: t, end: t, cues: {} };
      sequences.push(seq);
      beat = undefined;
      t += o.leadIn;
    } else if (beat && beat.id !== ls.beatId) {
      t += o.beatGap;
    } else {
      t += o.sentenceGap;
    }

    const start = t;
    const end = start + a.duration;
    t = end;
    sentences.push({
      id: ls.sentence.id,
      sequenceId: ls.sequenceId,
      beatId: ls.beatId,
      start,
      end,
      wavPath: a.wavPath,
      display: ls.sentence.display,
    });

    if (!beat || beat.id !== ls.beatId) {
      beat = { id: ls.beatId, sequenceId: ls.sequenceId, start, end };
      beats.push(beat);
    } else {
      beat.end = end;
    }

    const ct = ls.sentence.cues.length ? alignedCharTimes(a, ls.sentence, loaded.lexicon) : undefined;
    for (const c of ls.sentence.cues) seq.cues[c.name] = start + cueOffset(ls.sentence, a.duration, ct, c.charOffset) - seq.start;
  }
  if (seq) t = seq.end = t + tailOf(seq.id);

  return { duration: t, sentences, beats, sequences };
}
