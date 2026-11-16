// Synthetic test signals (48 kHz mono Float32Array), deterministic.
export const SR = 48000;

/** Raised-cosine fade in/out of `fadeS` seconds, in place. */
function fade(x: Float32Array, fadeS: number): Float32Array {
  const n = Math.round(fadeS * SR);
  for (let i = 0; i < n && i < x.length; i++) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
    x[i]! *= g;
    x[x.length - 1 - i]! *= g;
  }
  return x;
}

/** Sine whose frequency glides exponentially (linear in semitones) from f0 to f1 over `dur`. */
export function sineGlide(f0: number, f1: number, dur: number, amp = 0.5, fadeS = 0.005): Float32Array {
  const n = Math.round(dur * SR);
  const x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f = f0 * (f1 / f0) ** (i / n);
    x[i] = amp * Math.sin(phase);
    phase += (2 * Math.PI * f) / SR;
  }
  return fade(x, fadeS);
}

export function sine(f: number, dur: number, amp = 0.5, fadeS = 0): Float32Array {
  const x = new Float32Array(Math.round(dur * SR));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * f * i) / SR);
  return fadeS > 0 ? fade(x, fadeS) : x;
}

/** Seeded uniform PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pink noise (Paul Kellet's filter on seeded white noise), peak-normalised to `amp`. */
export function pinkNoise(dur: number, seed = 1, amp = 0.5, fadeS = 0.005): Float32Array {
  const r = rng(seed);
  const x = new Float32Array(Math.round(dur * SR));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, peak = 0;
  for (let i = 0; i < x.length; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    const v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    x[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < x.length; i++) x[i] = (x[i]! / peak) * amp;
  return fade(x, fadeS);
}

/** A noise burst: pink noise with a 3 ms attack and an exponential decay (-40 dB over `dur`). */
export function noiseBurst(dur: number, seed = 7, amp = 0.5): Float32Array {
  const x = pinkNoise(dur, seed, amp, 0);
  const a = Math.round(0.003 * SR);
  for (let i = 0; i < x.length; i++) {
    const env = (i < a ? i / a : 1) * 10 ** ((-40 / 20) * (i / x.length));
    x[i]! *= env;
  }
  return x;
}

/** `x` placed at `at` seconds inside `total` seconds of silence. */
export function placed(x: Float32Array, at: number, total: number): Float32Array {
  const out = new Float32Array(Math.round(total * SR));
  out.set(x.subarray(0, Math.max(0, Math.min(x.length, out.length - Math.round(at * SR)))), Math.round(at * SR));
  return out;
}

/** A 1 kHz click: 4 cycles (4 ms) under a Hann window. */
export function click(): Float32Array {
  const n = Math.round(0.004 * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.8 * Math.sin((2 * Math.PI * 1000 * i) / SR) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  return x;
}
