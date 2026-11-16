import { describe, expect, test } from "bun:test";
import type { Measurement } from "../src/measure.ts";
import { gates, rankEvidence, reportMarkdown, scoreEvidence, type Evidence, type Role } from "../src/rank.ts";

const ROLE: Role = {
  name: "tap", brief: "a soft paper tap", negatives: ["a gulp or swallowing sound", "a rising sine sweep 'piew'"],
  maxDuration: 0.6, targetLevelDb: -10,
};

function measure(over: Partial<Omit<Measurement, "pitch">> & { pitch?: Partial<Measurement["pitch"]> } = {}): Measurement {
  const { pitch, ...rest } = over;
  return {
    path: "x.wav", channels: 2, duration: 0.6, silent: false, onset: 0.01, peakTime: 0.02, end: 0.3, tail: 0.28, audible: 0.29,
    peakDb: -6, rmsDb: -20, crestDb: 14, integratedLufs: -24, momentaryMaxLufs: -22, centroidHz: 2500, shareAbove300Hz: 0.9,
    above300HzDb: -0.46, notes: [],
    pitch: { pitched: false, voicedShare: 0, voicedTime: 0, confidence: 0.2, contourTime: 0, ...pitch },
    ...rest,
  };
}

function ev(over: { path?: string; m?: Parameters<typeof measure>[0]; ear?: Partial<Record<"fit" | "annoyance" | "vocalLike" | "tonal", number>>;
  negBoth?: string[]; negAny?: string[]; license?: Evidence["license"]; ctx?: { relativeDb: number; contextFit: number; masksSpeech: number; sticksOut: number } } = {}): Evidence {
  const mean = { fit: 8, annoyance: 3, vocalLike: 1, tonal: 2, ...over.ear };
  return {
    path: over.path ?? "a.wav",
    measure: measure(over.m),
    ear: {
      model: "m", cached: [true, true], mean,
      agreement: { deltas: {}, maxDelta: 1, negativesSame: true, agree: true },
      matchesNegative: { both: over.negBoth ?? [], any: over.negAny ?? over.negBoth ?? [] },
      runs: [{ description: "a dry paper tap", sources: ["a fingertip on paper"], ...mean, matchesNegative: [] }],
    },
    license: over.license ?? { class: "cc0", label: "CC0 1.0", source: "freesound" },
    ...(over.ctx ? {
      context: {
        levels: { candidateLufs: -30, backgroundLufs: -20, backgroundAtEventLufs: -21, relativeDb: over.ctx.relativeDb, peakDb: -3, clipped: false, pairGainDb: 0 },
        ear: { model: "m", cached: [true, true], mean: { contextFit: over.ctx.contextFit, masksSpeech: over.ctx.masksSpeech, sticksOut: over.ctx.sticksOut },
          agreement: { deltas: {}, maxDelta: 0, negativesSame: true, agree: true }, matchesNegative: { both: [], any: [] }, runs: [] },
      },
    } : {}),
  };
}

describe("hard gates", () => {
  test("a pitched glide over 3 semitones is rejected, falling or rising", () => {
    expect(gates(ROLE, ev({ m: { pitch: { pitched: true, glideSemitones: -13.7, f0Start: 264, f0End: 120 } } }))[0]).toMatch(/glid/);
    expect(gates(ROLE, ev({ m: { pitch: { pitched: true, glideSemitones: 4.2, f0Start: 800, f0End: 1020 } } }))[0]).toMatch(/glid/);
    expect(gates(ROLE, ev({ m: { pitch: { pitched: true, glideSemitones: -2.9, f0Start: 200, f0End: 170 } } }))).toEqual([]);
    expect(gates(ROLE, ev({ m: { pitch: { pitched: false } } }))).toEqual([]); // noise has no glide to gate
  });

  test("vocalLike >= 6 (mean of the ear runs) is rejected", () => {
    expect(gates(ROLE, ev({ ear: { vocalLike: 6 } }))[0]).toMatch(/vocal/);
    expect(gates(ROLE, ev({ ear: { vocalLike: 5.5 } }))).toEqual([]);
  });

  test("non-commercial or uncleared licenses are rejected; CC-BY, generated and unknown local files pass", () => {
    expect(gates(ROLE, ev({ license: { class: "nc", label: "CC BY-NC 4.0", source: "freesound" } }))[0]).toMatch(/commercial/);
    expect(gates(ROLE, ev({ license: { class: "other", label: "Sampling+ 1.0", source: "freesound" } }))[0]).toMatch(/commercial/);
    for (const c of ["by", "generated", "unknown"] as const) expect(gates(ROLE, ev({ license: { class: c, label: c, source: "x" } }))).toEqual([]);
  });

  test("an audible length over maxDuration is rejected (file length does not count: padding is harmless)", () => {
    expect(gates(ROLE, ev({ m: { audible: 0.75 } }))[0]).toMatch(/audible 0.75 s > 0.6 s/);
    expect(gates(ROLE, ev({ m: { audible: 0.5, duration: 2.0 } }))).toEqual([]);
  });

  test("every failed gate is listed", () => {
    const g = gates(ROLE, ev({ ear: { vocalLike: 8 }, m: { audible: 1, pitch: { pitched: true, glideSemitones: -10, f0Start: 200, f0End: 112 } } }));
    expect(g).toHaveLength(3);
  });
});

describe("score", () => {
  test("isolated: 0.5 fit + 0.2 calm + 0.3 measurement - negatives", () => {
    const s = scoreEvidence(ROLE, ev({ ear: { fit: 8, annoyance: 3 } }));
    expect(s.measure).toBe(10);
    expect(s.total).toBeCloseTo(0.5 * 8 + 0.2 * 8 + 0.3 * 10, 6);
  });

  test("with context: 0.35 fit + 0.15 calm + 0.30 in-context + 0.20 measurement; level misses beyond 2 dB cost 1/dB", () => {
    const s = scoreEvidence(ROLE, ev({ ear: { fit: 8, annoyance: 3 }, ctx: { relativeDb: -5, contextFit: 7, masksSpeech: 2, sticksOut: 3 } }));
    expect(s.context).toBeCloseTo((7 + 9 + 8) / 3, 6);
    expect(s.measure).toBe(7); // |-5 - -10| = 5 dB, 3 dB past the 2 dB tolerance
    expect(s.total).toBeCloseTo(0.35 * 8 + 0.15 * 8 + 0.3 * 8 + 0.2 * 7, 6);
  });

  test("measurement penalties: little energy above 300 Hz, a near-gate glide", () => {
    expect(scoreEvidence(ROLE, ev({ m: { shareAbove300Hz: 0.2 } })).measure).toBeCloseTo(10 - 1.8, 6);
    expect(scoreEvidence(ROLE, ev({ m: { pitch: { pitched: true, glideSemitones: 2.5, f0Start: 500, f0End: 577 } } })).measure).toBe(8);
  });

  test("negatives cost 1.5 when both ear runs hear them, 0.75 when one does", () => {
    const base = scoreEvidence(ROLE, ev()).total;
    expect(scoreEvidence(ROLE, ev({ negBoth: [ROLE.negatives[0]!] })).total).toBeCloseTo(base - 1.5, 6);
    expect(scoreEvidence(ROLE, ev({ negAny: [ROLE.negatives[0]!] })).total).toBeCloseTo(base - 0.75, 6);
  });
});

describe("ranking and report", () => {
  test("passing candidates first by score, rejected ones last; one-line rationale each", () => {
    const ranked = rankEvidence(ROLE, [
      ev({ path: "gulp.wav", ear: { fit: 9, vocalLike: 7 } }), // best fit, but vocal
      ev({ path: "ok.wav", ear: { fit: 6 } }),
      ev({ path: "good.wav", ear: { fit: 8 } }),
    ]);
    expect(ranked.map((r) => r.path)).toEqual(["good.wav", "ok.wav", "gulp.wav"]);
    expect(ranked.map((r) => r.verdict)).toEqual(["pick", "ok", "reject"]);
    expect(ranked[2]!.rationale).toMatch(/^REJECT/);
    for (const r of ranked) expect(r.rationale).not.toContain("\n");
  });

  test("markdown report has the role, the formula, a table row per candidate and the ear's words", () => {
    const ranked = rankEvidence(ROLE, [ev({ path: "/x/good.wav" }), { ...ev({ path: "/x/3f9a.wav", ear: { vocalLike: 9 } }), label: "old tap" }]);
    const md = reportMarkdown(ROLE, ranked, { generatedAt: "2026-11-16T00:00:00Z" });
    expect(md).toContain("# SFX ranking: tap");
    expect(md).toContain("a soft paper tap");
    expect(md).toContain("0.5·fit");
    expect(md).toMatch(/\| 1 \| `good.wav`/);
    expect(md).toContain("a dry paper tap");
    expect(md).toContain("REJECT");
    expect(md).toMatch(/\| 2 \| `old tap`/); // a label replaces an unreadable file name
  });
});
