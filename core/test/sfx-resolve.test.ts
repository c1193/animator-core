// SFX placements -> absolute event times in the built selection (audio-first timing).
import { test, expect } from "bun:test";
import { resolve } from "node:path";
import { loadVideoSpec } from "../src/spec/load.ts";
import { buildTiming, type TimingPlan } from "../src/timing/build.ts";
import type { CachedAudio } from "../src/tts/types.ts";
import { resolveSfxEvents, type SfxSequenceLike } from "../src/sfx/resolve.ts";

const FIXTURE = resolve(import.meta.dir, "fixtures/sfx/video.yaml");

/** Two sequences that both have a cue named "open", at different times. */
const TIMING: TimingPlan = {
  duration: 8,
  sentences: [],
  beats: [
    { id: "b01", sequenceId: "s01", start: 0.5, end: 2.0 },
    { id: "b02", sequenceId: "s01", start: 2.5, end: 3.4 },
    { id: "b03", sequenceId: "s02", start: 5.5, end: 7.0 },
  ],
  sequences: [
    { id: "s01", start: 0, end: 4, cues: { open: 1.2, mid: 3.0 } },
    { id: "s02", start: 4, end: 8, cues: { open: 1.8 } },
  ],
};
const seqs = (b01: unknown[], b02: unknown[] = [], b03: unknown[] = []): SfxSequenceLike[] => [
  { id: "s01", beats: [{ id: "b01", sfx: b01 as never }, { id: "b02", sfx: b02 as never }] },
  { id: "s02", beats: [{ id: "b03", sfx: b03 as never }] },
];

test("cue + offset: the cue's absolute time (sequence start + cue) plus the offset", () => {
  const ev = resolveSfxEvents(TIMING, seqs([{ sound: "whoosh", at: "open", offset: 0.1 }]), -8);
  expect(ev).toEqual([{ id: "b01.sfx[0]", sound: "whoosh", t: 1.3, gainDb: -8 }]);
});

test("a cue name used in two sequences resolves through the beat's own sequence", () => {
  const ev = resolveSfxEvents(TIMING, seqs([{ sound: "a", at: "open" }], [], [{ sound: "b", at: "open" }]), -8);
  expect(ev.map((e) => [e.id, e.t])).toEqual([["b01.sfx[0]", 1.2], ["b03.sfx[0]", 5.8]]);
});

test("no `at`: the beat start; gainDb is bus + placement; defaults offset 0, gainDb 0; spec order", () => {
  const ev = resolveSfxEvents(TIMING, seqs([{ sound: "a" }, { sound: "b", offset: 0.25, gainDb: 3 }], [{ sound: "c", at: "mid" }]), -8);
  expect(ev).toEqual([
    { id: "b01.sfx[0]", sound: "a", t: 0.5, gainDb: -8 },
    { id: "b01.sfx[1]", sound: "b", t: 0.75, gainDb: -5 },
    { id: "b02.sfx[0]", sound: "c", t: 3, gainDb: -8 },
  ]);
});

test("clamped to [0, duration - 0.05]: a negative offset past the start stops at 0, a late one at the end", () => {
  const ev = resolveSfxEvents(TIMING, seqs([{ sound: "a", offset: -3 }], [], [{ sound: "b", offset: 100 }]), 0);
  expect(ev.map((e) => e.t)).toEqual([0, 7.95]);
});

test("beats without sfx and beats outside the timing produce nothing", () => {
  const onlyS02: TimingPlan = { ...TIMING, beats: TIMING.beats.filter((b) => b.sequenceId === "s02"), sequences: [TIMING.sequences[1]!] };
  expect(resolveSfxEvents(TIMING, [{ id: "s01", beats: [{ id: "b01" }, { id: "b02", sfx: [] }] }], -8)).toEqual([]);
  expect(resolveSfxEvents(onlyS02, seqs([{ sound: "a" }], [], [{ sound: "b" }]), -8).map((e) => e.id)).toEqual(["b03.sfx[0]"]);
});

test("an `at` cue missing from the timing is an error, not a silent beat start", () => {
  expect(() => resolveSfxEvents(TIMING, seqs([{ sound: "a", at: "nope" }]), -8)).toThrow(/b01\.sfx\[0\].*cue "nope"/);
});

/** Fake audio, 1.1 s per sentence: enough for buildTiming (it only reads duration, charTimes, ttsText, wavPath). */
async function timed(sequences?: string[]) {
  const loaded = await loadVideoSpec(FIXTURE, { sequences });
  const audio = new Map<string, CachedAudio>(loaded.sentences.map((ls) =>
    [ls.sentence.id, { wavPath: "x.wav", duration: 1.1, ttsText: ls.sentence.display }]));
  return { loaded, timing: buildTiming(loaded, audio) };
}

test("--sequence: events come from the selection's own timing (rebased to 0); other sequences' events are gone", async () => {
  const full = await timed();
  const sub = await timed(["s02"]);
  const evFull = resolveSfxEvents(full.timing, full.loaded.spec.sequences as SfxSequenceLike[], -6);
  const evSub = resolveSfxEvents(sub.timing, sub.loaded.spec.sequences as SfxSequenceLike[], -6);
  expect(evFull.map((e) => e.id)).toEqual(["b01.sfx[0]", "b01.sfx[1]", "b03.sfx[0]"]);
  expect(evSub.map((e) => e.id)).toEqual(["b03.sfx[0]"]);

  const s02 = full.timing.sequences.find((s) => s.id === "s02")!;
  const b03Full = evFull.find((e) => e.id === "b03.sfx[0]")!;
  expect(b03Full.t).toBeCloseTo(s02.start + s02.cues.status! + 0.25, 6);
  expect(evSub[0]!.t).toBeCloseTo(b03Full.t - s02.start, 6);
  expect(evSub[0]!.t).toBeCloseTo(sub.timing.sequences[0]!.cues.status! + 0.25, 6);
});
