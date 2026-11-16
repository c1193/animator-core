import { test, expect } from "bun:test";
import { buildTiming } from "../src/timing/build.ts";
import type { LoadedSpec, LoadedSentence } from "../src/spec/load.ts";
import type { Cue } from "../src/spec/cues.ts";
import type { TimingOverrides, VideoSpec } from "../src/spec/types.ts";
import type { CachedAudio, CharTime } from "../src/tts/types.ts";

interface SentDef { dur: number; display?: string; cues?: Cue[]; ttsText?: string; charTimes?: CharTime[] }
interface SeqDef { id: string; tail?: number; beats: { id: string; sentences: SentDef[] }[] }

/** Builds a LoadedSpec + audio map in memory. Sentence ids follow the loader: `${beatId}#${i}`. */
function fixture(seqs: SeqDef[], timing?: TimingOverrides): { loaded: LoadedSpec; audio: Map<string, CachedAudio> } {
  const sentences: LoadedSentence[] = [];
  const audio = new Map<string, CachedAudio>();
  for (const seq of seqs) {
    for (const beat of seq.beats) {
      beat.sentences.forEach((d, i) => {
        const id = `${beat.id}#${i}`;
        const display = d.display ?? `ประโยค ${id}`;
        sentences.push({ sequenceId: seq.id, beatId: beat.id, sentence: { id, display, cues: d.cues ?? [], tags: [] } });
        audio.set(id, { wavPath: `/cache/${id}.wav`, duration: d.dur, ttsText: d.ttsText ?? display, charTimes: d.charTimes });
      });
    }
  }
  const spec: VideoSpec = {
    meta: {
      title: "timing fixture",
      aspect: "16:9",
      fps: 30,
      lang: "th",
      voice: { provider: "fake", model: "fake", voice: "fake" },
      timing,
    },
    sequences: seqs.map((s) => ({
      id: s.id,
      world: "/dev/null",
      transitionOut: "cut",
      ...(s.tail === undefined ? {} : { tail: s.tail }),
      beats: s.beats.map((b) => ({ id: b.id, narration: "", source: "fixture" })),
    })),
  };
  return { loaded: { spec, dir: "/fixture", sentences, lexicon: {}, dictPaths: [] }, audio };
}

const S01: SeqDef = {
  id: "s01",
  beats: [
    { id: "b1", sentences: [{ dur: 2.0 }, { dur: 1.5 }] },
    { id: "b2", sentences: [{ dur: 3.0 }] },
  ],
};

const TEN = "0123456789"; // display length 10
// Non-linear clip-relative char times: index 5 starts at 1.3 s (linear would be 1.0 s).
const CHAR_TIMES: CharTime[] = [0, 0.1, 0.2, 0.3, 0.4, 1.3, 1.4, 1.5, 1.6, 1.7].map((start, i) => ({
  char: TEN[i],
  start,
  end: start + 0.1,
}));

function oneSentence(def: SentDef) {
  return fixture([{ id: "s01", beats: [{ id: "b1", sentences: [def] }] }]);
}

test("layout with gaps", () => {
  const { loaded, audio } = fixture([S01]);
  const t = buildTiming(loaded, audio);
  expect(t.sentences.map((x) => [x.start, x.end])).toEqual([[0.5, 2.5], [2.75, 4.25], [4.75, 7.75]]);
  expect(t.sentences.map((x) => [x.id, x.sequenceId, x.beatId, x.wavPath, x.display])).toEqual([
    ["b1#0", "s01", "b1", "/cache/b1#0.wav", "ประโยค b1#0"],
    ["b1#1", "s01", "b1", "/cache/b1#1.wav", "ประโยค b1#1"],
    ["b2#0", "s01", "b2", "/cache/b2#0.wav", "ประโยค b2#0"],
  ]);
  expect(t.beats).toEqual([
    { id: "b1", sequenceId: "s01", start: 0.5, end: 4.25 },
    { id: "b2", sequenceId: "s01", start: 4.75, end: 7.75 },
  ]);
  expect(t.sequences).toHaveLength(1);
  expect(t.sequences[0]).toMatchObject({ id: "s01", start: 0, end: 8.35, cues: {} });
  expect(t.duration).toBeCloseTo(8.35);
});

test("second sequence starts where the first ends; its cues are relative", () => {
  const done = "จบแล้ว";
  const { loaded, audio } = fixture([
    S01,
    { id: "s02", beats: [{ id: "b3", sentences: [{ dur: 1.0, display: done, cues: [{ name: "done", charOffset: done.length }] }] }] },
  ]);
  const t = buildTiming(loaded, audio);
  expect(t.sequences[1].id).toBe("s02");
  expect(t.sequences[1].start).toBeCloseTo(8.35);
  expect(t.sentences[3].start).toBeCloseTo(8.85); // leadIn applies per sequence
  expect(t.sentences[3].end).toBeCloseTo(9.85);
  expect(t.sequences[1].cues.done).toBeCloseTo(0.5 + 1.0);
  expect(t.sequences[1].end).toBeCloseTo(10.45);
  expect(t.duration).toBeCloseTo(10.45);
});

test("proportional cue", () => {
  const { loaded, audio } = oneSentence({ dur: 2.0, display: TEN, cues: [{ name: "mid", charOffset: 5 }] });
  const cue = buildTiming(loaded, audio).sequences[0].cues.mid;
  expect(cue).toBeCloseTo(1.5);
});

test("charTimes cue when lexicon left text unchanged; proportional when it changed", () => {
  const cues = [{ name: "mid", charOffset: 5 }];
  const same = oneSentence({ dur: 2.0, display: TEN, cues, ttsText: TEN, charTimes: CHAR_TIMES });
  expect(buildTiming(same.loaded, same.audio).sequences[0].cues.mid).toBeCloseTo(0.5 + 1.3);

  const changed = oneSentence({ dur: 2.0, display: TEN, cues, ttsText: "zero one 23456789", charTimes: CHAR_TIMES });
  expect(buildTiming(changed.loaded, changed.audio).sequences[0].cues.mid).toBeCloseTo(1.5);
});

test("charTimes whose length does not match display fall back to proportional", () => {
  const { loaded, audio } = oneSentence({
    dur: 2.0,
    display: TEN,
    cues: [{ name: "mid", charOffset: 5 }],
    ttsText: TEN,
    charTimes: CHAR_TIMES.slice(0, 9),
  });
  expect(buildTiming(loaded, audio).sequences[0].cues.mid).toBeCloseTo(1.5);
});

test("charTimes cue at offset == display.length lands on the sentence end", () => {
  const { loaded, audio } = oneSentence({
    dur: 2.0,
    display: TEN,
    cues: [{ name: "end", charOffset: TEN.length }],
    ttsText: TEN,
    charTimes: CHAR_TIMES,
  });
  expect(buildTiming(loaded, audio).sequences[0].cues.end).toBeCloseTo(2.5);
});

test("precedence: explicit opts > meta.timing > defaults", () => {
  const { loaded, audio } = fixture([S01], { leadIn: 1, sequenceTail: 0 });
  // meta.timing beats defaults
  const fromMeta = buildTiming(loaded, audio);
  expect(fromMeta.sentences[0].start).toBeCloseTo(1);
  expect(fromMeta.sequences[0].end).toBeCloseTo(8.25); // 1 + 2 + .25 + 1.5 + .5 + 3 + 0
  // explicit opts beat meta.timing; an explicit undefined does not wipe the lower layers
  const fromOpts = buildTiming(loaded, audio, { leadIn: 2, sentenceGap: undefined });
  expect(fromOpts.sentences[0].start).toBeCloseTo(2);
  expect(fromOpts.sentences[1].start).toBeCloseTo(4.25); // 2 + 2 + default gap .25
  expect(fromOpts.sequences[0].end).toBeCloseTo(9.25);
});

test("missing audio for a sentence throws naming the sentence id", () => {
  const { loaded, audio } = fixture([S01]);
  audio.delete("b1#1");
  expect(() => buildTiming(loaded, audio)).toThrow("b1#1");
});

test("per-sequence tail overrides meta sequenceTail for that sequence only", () => {
  const { loaded, audio } = fixture([
    { ...S01, tail: 2.0 },
    { id: "s02", beats: [{ id: "b3", sentences: [{ dur: 1.0 }] }] },
  ], { sequenceTail: 0.6 });
  const t = buildTiming(loaded, audio);
  // s01: leadIn 0.5 + 2.0 + 0.25 + 1.5 + beatGap 0.5 + 3.0 = 7.75, then its own tail 2.0
  expect(t.sequences[0]!.end).toBeCloseTo(9.75, 6);
  expect(t.sequences[1]!.start).toBeCloseTo(9.75, 6);
  // s02 keeps the meta tail: 9.75 + 0.5 + 1.0 + 0.6
  expect(t.duration).toBeCloseTo(11.85, 6);
});
