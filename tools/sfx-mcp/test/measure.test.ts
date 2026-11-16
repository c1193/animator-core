import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeWav } from "../src/audio.ts";
import { fft, loudness, yinTrack } from "../src/dsp.ts";
import { measureFile, type Measurement } from "../src/measure.ts";
import { click, noiseBurst, pinkNoise, placed, rng, SR, sine, sineGlide } from "./helpers/signals.ts";

const tmp = mkdtempSync(join(tmpdir(), "sfx-measure-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

async function measureSignal(name: string, x: Float32Array, stereo = true): Promise<Measurement> {
  const p = join(tmp, `${name}.wav`);
  await writeWav(p, stereo ? [x, x] : [x]);
  return measureFile(p);
}

describe("dsp primitives", () => {
  test("fft of a pure bin puts all energy in that bin", () => {
    const n = 64, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
    fft(re, im);
    expect(Math.hypot(re[5]!, im[5]!)).toBeCloseTo(n / 2, 6);
    expect(Math.hypot(re[7]!, im[7]!)).toBeLessThan(1e-9);
    fft(re, im, true); // inverse restores the input
    expect(re[1]!).toBeCloseTo(Math.cos((2 * Math.PI * 5) / n), 9);
  });

  test("BS.1770: a 1 kHz stereo sine at -20 dBFS reads -20 LUFS (integrated and momentary max)", () => {
    const x = sine(1000, 3, 0.1);
    const l = loudness([x, x]);
    expect(l.integratedLufs).toBeCloseTo(-20, 0);
    expect(Math.abs(l.integratedLufs + 20)).toBeLessThan(0.2);
    expect(Math.abs(l.momentaryMaxLufs + 20)).toBeLessThan(0.2);
  });

  test("yin tracks a steady 220 Hz sine with high confidence", () => {
    const frames = yinTrack(sine(220, 0.5, 0.5));
    const mid = frames[Math.floor(frames.length / 2)]!;
    expect(mid.f0).toBeCloseTo(220, 0);
    expect(mid.ap).toBeLessThan(0.05);
  });
});

describe("measureFile on synthetic signals", () => {
  let glide: Measurement, pink: Measurement, clk: Measurement, burst: Measurement, rise: Measurement;
  beforeAll(async () => {
    glide = await measureSignal("glide", sineGlide(264, 120, 0.3));
    pink = await measureSignal("pink", pinkNoise(0.6, 3));
    clk = await measureSignal("click", placed(click(), 0.1, 0.5));
    burst = await measureSignal("burst", noiseBurst(0.4), false);
    rise = await measureSignal("rise", sineGlide(800, 3200, 0.8));
  });

  test("a 264 -> 120 Hz sine glide is pitched, gliding about -13.7 semitones", () => {
    expect(glide.pitch.pitched).toBe(true);
    expect(glide.pitch.glideSemitones!).toBeLessThan(-12.7);
    expect(glide.pitch.glideSemitones!).toBeGreaterThan(-14.7);
    expect(glide.pitch.f0Start!).toBeGreaterThan(240);
    expect(glide.pitch.f0End!).toBeLessThan(135);
    // all its energy is under 300 Hz: a phone speaker hardly plays it
    expect(glide.shareAbove300Hz).toBeLessThan(0.2);
  });

  test("a rising sweep is pitched with a positive glide (the gate uses the magnitude)", () => {
    expect(rise.pitch.pitched).toBe(true);
    expect(rise.pitch.glideSemitones!).toBeGreaterThan(22);
    expect(rise.pitch.glideSemitones!).toBeLessThan(26);
  });

  // A noisy tone (a pitched thump under a swipe) is caught from ~3 dB SNR, with the glide's magnitude as a lower
  // bound (its contour is shorter than the glide). Known miss: at 0 dB SNR the contour stays under 80 ms.
  test("a 264 -> 120 Hz glide in pink noise at 6 and 3 dB SNR is pitched and trips the 3-semitone gate", async () => {
    const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
    for (const snr of [6, 3]) {
      for (const seed of [5, 6]) {
        const g = sineGlide(264, 120, 0.25), n = pinkNoise(0.25, seed, 0.5);
        const k = (rms(g) / rms(n)) * 10 ** (-snr / 20);
        const m = await measureSignal(`snr${snr}-${seed}`, g.map((v, i) => (v + n[i]! * k) * 0.5));
        expect([snr, seed, m.pitch.pitched]).toEqual([snr, seed, true]);
        expect(m.pitch.glideSemitones!).toBeLessThan(-3);
        expect(m.pitch.glideSemitones!).toBeGreaterThan(-17); // no overshoot (it read -22 st before contours)
      }
    }
  });

  test("low-passed noise (a pitchless thud body) is not pitched", async () => {
    for (const [fc, seed] of [[200, 9], [80, 4], [400, 12]] as const) {
      const r = rng(seed), a = Math.exp((-2 * Math.PI * fc) / SR);
      let y = 0, z = 0;
      const x = Float32Array.from({ length: Math.round(0.5 * SR) }, () => { y = (1 - a) * (r() * 2 - 1) + a * y; z = (1 - a) * y + a * z; return z * 8; });
      const m = await measureSignal(`lp${fc}`, x);
      expect(m.pitch.pitched).toBe(false);
    }
  });

  test("pink noise is not pitched and has no glide", () => {
    expect(pink.pitch.pitched).toBe(false);
    expect(pink.pitch.glideSemitones).toBeUndefined();
    expect(pink.pitch.voicedShare).toBeLessThan(0.1);
  });

  test("a noise burst (mono file) is not pitched; its tail ends before the file does", () => {
    expect(burst.pitch.pitched).toBe(false);
    expect(burst.channels).toBe(1);
    expect(burst.tail).toBeGreaterThan(0.25);
    expect(burst.end).toBeLessThanOrEqual(0.4 + 1e-9);
  });

  test("a 1 kHz click is short, starts where it was placed, and sits above 300 Hz", () => {
    expect(clk.duration).toBeCloseTo(0.5, 3);
    expect(clk.onset).toBeCloseTo(0.1, 2);
    expect(clk.audible).toBeLessThan(0.03);
    expect(clk.tail).toBeLessThan(0.03);
    expect(clk.pitch.pitched).toBe(false); // 4 cycles are too short to count as a pitched sound
    expect(clk.shareAbove300Hz).toBeGreaterThan(0.95);
    expect(clk.centroidHz).toBeGreaterThan(800);
    expect(clk.centroidHz).toBeLessThan(1600);
  });

  test("levels: peak, crest factor and loudness are reported", () => {
    const s = sine(1000, 2, 0.5);
    return measureSignal("sine", s).then((m) => {
      expect(m.peakDb).toBeCloseTo(-6.02, 1);
      expect(m.crestDb).toBeCloseTo(3.01, 1);
      expect(m.integratedLufs).toBeCloseTo(-6.0, 0);
      expect(m.momentaryMaxLufs).toBeCloseTo(-6.0, 0);
      expect(m.pitch.pitched).toBe(true);
      expect(Math.abs(m.pitch.glideSemitones!)).toBeLessThan(0.3);
    });
  });

  test("silence does not crash and is flagged", async () => {
    const m = await measureSignal("silence", new Float32Array(SR / 2));
    expect(m.silent).toBe(true);
    expect(m.pitch.pitched).toBe(false);
  });
});
