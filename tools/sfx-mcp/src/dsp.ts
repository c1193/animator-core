// Small DSP on 48 kHz float samples: FFT, level envelope, BS.1770 loudness, spectrum summary, YIN pitch track.
import { SR } from "./audio.ts";

const log10 = Math.log10;
const db = (p: number) => (p > 0 ? 10 * log10(p) : -Infinity);

/** In-place iterative radix-2 complex FFT (length a power of two). Inverse divides by n. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]!; re[i] = re[j]!; re[j] = t;
      t = im[i]!; im[i] = im[j]!; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const br = re[b]! * cr - im[b]! * ci, bi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - br; im[b] = im[a]! - bi;
        re[a] = re[a]! + br; im[a] = im[a]! + bi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] = re[i]! / n; im[i] = im[i]! / n; }
}

export const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/** Mean of the channels. */
export function toMono(chs: Float32Array[]): Float32Array {
  if (chs.length === 1) return chs[0]!;
  const n = chs[0]!.length, out = new Float32Array(n);
  for (const c of chs) for (let i = 0; i < n; i++) out[i] = out[i]! + c[i]! / chs.length;
  return out;
}

// ---------------------------------------------------------------- level envelope

/** Power (mean square over channels) per block of `blockS` seconds, in dB. */
export function envelopeDb(chs: Float32Array[], blockS = 0.005): Float64Array {
  const b = Math.round(blockS * SR), n = chs[0]!.length, nb = Math.ceil(n / b);
  const out = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    let s = 0;
    const end = Math.min(n, (k + 1) * b);
    for (const c of chs) for (let i = k * b; i < end; i++) s += c[i]! * c[i]!;
    out[k] = db(s / (b * chs.length));
  }
  return out;
}

export interface EnvelopeTimes {
  /** first 5 ms block within 20 dB of the loudest block: where the sound is clearly heard (s) */
  onset: number;
  /** centre of the loudest 5 ms block (s) */
  peakTime: number;
  /** end of the last 5 ms block within 40 dB of the loudest block (s) */
  end: number;
  /** end - peakTime: how long it rings out after its loudest point (s) */
  tail: number;
  /** end - onset (s) */
  audible: number;
}

export const ONSET_DB = 20;
export const END_DB = 40;

export function envelopeTimes(env: Float64Array, blockS = 0.005): EnvelopeTimes | undefined {
  let pk = -1, pkDb = -Infinity;
  env.forEach((v, i) => { if (v > pkDb) { pkDb = v; pk = i; } });
  if (pk < 0 || !Number.isFinite(pkDb)) return undefined;
  let on = pk, last = pk;
  for (let i = 0; i <= pk; i++) if (env[i]! >= pkDb - ONSET_DB) { on = i; break; }
  for (let i = env.length - 1; i >= pk; i--) if (env[i]! >= pkDb - END_DB) { last = i; break; }
  const onset = on * blockS, peakTime = (pk + 0.5) * blockS, end = (last + 1) * blockS;
  return { onset, peakTime, end, tail: end - peakTime, audible: end - onset };
}

// ---------------------------------------------------------------- loudness (ITU-R BS.1770 / EBU R128)

/** K-weighting biquads at 48 kHz: [b0, b1, b2, a1, a2] (pre-filter shelf, then RLB high-pass). */
const K48 = [
  [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
  [1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621],
] as const;

function kWeighted(x: Float32Array): Float64Array {
  let y = Float64Array.from(x);
  for (const [b0, b1, b2, a1, a2] of K48) {
    const o = new Float64Array(y.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = b0 * y[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = y[i]!; y2 = y1; y1 = v; o[i] = v;
    }
    y = o;
  }
  return y;
}

export interface Loudness {
  /** gated integrated loudness (LUFS) */
  integratedLufs: number;
  /** max momentary loudness (400 ms window, 10 ms hop) (LUFS) */
  momentaryMaxLufs: number;
}

/**
 * Loudness of 48 kHz channels. Windows slide over the sound padded with silence on both sides, so a sound shorter
 * than 400 ms still fills one window (its momentary max is then its level spread over 400 ms, as a meter shows it).
 */
export function loudness(chs: Float32Array[]): Loudness {
  const n = chs[0]!.length;
  const cs = new Float64Array(n + 1);
  const ks = chs.map(kWeighted);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const k of ks) s += k[i]! * k[i]!;
    cs[i + 1] = cs[i]! + s;
  }
  const w = Math.round(0.4 * SR);
  const block = (s: number) => (cs[Math.min(n, Math.max(0, s + w))]! - cs[Math.min(n, Math.max(0, s))]!) / w;
  const lufs = (p: number) => (p > 0 ? -0.691 + 10 * log10(p) : -Infinity);

  let mMax = -Infinity;
  for (let s = -w + 480; s < n; s += 480) mMax = Math.max(mMax, lufs(block(s)));

  // integrated: 400 ms blocks inside the sound (one zero-padded block if it is shorter), 75 % overlap,
  // absolute gate -70 LUFS, relative gate -10 LU
  const blocks: number[] = [];
  for (let s = 0; s === 0 || s + w <= n; s += 4800) blocks.push(block(s));
  const abs = blocks.filter((p) => lufs(p) > -70);
  let integratedLufs = -Infinity;
  if (abs.length) {
    const rel = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
    const g = abs.filter((p) => lufs(p) > rel);
    integratedLufs = lufs(g.reduce((a, b) => a + b, 0) / g.length);
  }
  return { integratedLufs, momentaryMaxLufs: mMax };
}

// ---------------------------------------------------------------- spectrum

export interface SpectrumSummary {
  /** power-weighted mean frequency (Hz) */
  centroidHz: number;
  /** share of the power above 300 Hz (0-1): roughly what a phone speaker can play */
  shareAbove300Hz: number;
}

/** Average power spectrum (2048-point Hann frames, 75 % overlap) of x[from, to). */
export function spectrumSummary(x: Float32Array, from = 0, to = x.length): SpectrumSummary {
  const N = 2048, hop = 512, win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const P = new Float64Array(N / 2 + 1);
  const re = new Float64Array(N), im = new Float64Array(N);
  const last = Math.max(from, to - N);
  for (let s = from; s <= last; s += hop) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < N && s + i < to; i++) re[i] = x[s + i]! * win[i]!;
    fft(re, im);
    for (let k = 0; k <= N / 2; k++) P[k] = P[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
  }
  let tot = 0, wsum = 0, hi = 0;
  for (let k = 1; k <= N / 2; k++) {
    const f = (k * SR) / N;
    tot += P[k]!;
    wsum += f * P[k]!;
    if (f >= 300) hi += P[k]!;
  }
  return tot > 0 ? { centroidHz: wsum / tot, shareAbove300Hz: hi / tot } : { centroidHz: 0, shareAbove300Hz: 0 };
}

// ---------------------------------------------------------------- pitch (YIN)

export interface PitchFrame {
  /** analysis window start (s) */
  t: number;
  /** f0 estimate (Hz) */
  f0: number;
  /** YIN aperiodicity at the chosen lag (cumulative-mean-normalised difference): ~0 for a pure tone, ~1 for noise */
  ap: number;
  /** level of the window (dB, mean square) */
  levelDb: number;
}

export interface YinOpts { fmin?: number; fmax?: number; winS?: number; hopS?: number; threshold?: number }

export const YIN_DEFAULTS = { fmin: 60, fmax: 6000, winS: 0.0213, hopS: 0.005, threshold: 0.15 } as const;

/**
 * YIN (de Cheveigné & Kawahara 2002) with the difference function computed through an FFT cross-correlation:
 * d(τ) = Σ x_j² + Σ x_{j+τ}² − 2 Σ x_j x_{j+τ} over a W-sample window, normalised by its cumulative mean; the first
 * dip under `threshold` (else the global minimum) gives the period, refined by parabolic interpolation.
 */
export function yinTrack(input: Float32Array, opts: YinOpts = {}): PitchFrame[] {
  const o = { ...YIN_DEFAULTS, ...opts };
  const W = Math.round(o.winS * SR), maxLag = Math.ceil(SR / o.fmin), minLag = Math.max(2, Math.floor(SR / o.fmax));
  const span = W + maxLag + 1, hop = Math.round(o.hopS * SR), M = nextPow2(W + span);
  // zero-padded at the end so frames run until the window itself ends with the sound: a frame whose lagged copy
  // reaches into the padding compares the sound with silence there, so it reads as aperiodic (never falsely voiced)
  const x = new Float32Array(input.length + span);
  x.set(input);
  const n = input.length;
  const ar = new Float64Array(M), ai = new Float64Array(M), br = new Float64Array(M), bi = new Float64Array(M);
  const cum = new Float64Array(span + 1), d = new Float64Array(maxLag + 2), dn = new Float64Array(maxLag + 2);
  const frames: PitchFrame[] = [];
  for (let t = 0; t + W <= n; t += hop) {
    ar.fill(0); ai.fill(0); br.fill(0); bi.fill(0);
    for (let i = 0; i < W; i++) ar[i] = x[t + i]!;
    for (let i = 0; i < span; i++) { br[i] = x[t + i]!; cum[i + 1] = cum[i]! + br[i]! * br[i]!; }
    const e0 = cum[W]!;
    const levelDb = db(e0 / W);
    if (!(e0 > 0)) { frames.push({ t: t / SR, f0: 0, ap: 1, levelDb }); continue; }
    fft(ar, ai); fft(br, bi);
    for (let k = 0; k < M; k++) { // conj(A) * B
      const r = ar[k]! * br[k]! + ai[k]! * bi[k]!, i = ar[k]! * bi[k]! - ai[k]! * br[k]!;
      br[k] = r; bi[k] = i;
    }
    fft(br, bi, true);
    let run = 0;
    dn[0] = 1;
    for (let tau = 1; tau <= maxLag + 1; tau++) {
      d[tau] = Math.max(0, e0 + (cum[tau + W]! - cum[tau]!) - 2 * br[tau]!);
      run += d[tau]!;
      dn[tau] = run > 0 ? (d[tau]! * tau) / run : 1;
    }
    let best = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (dn[tau]! < o.threshold) {
        while (tau + 1 <= maxLag && dn[tau + 1]! < dn[tau]!) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      best = minLag;
      for (let tau = minLag; tau <= maxLag; tau++) if (dn[tau]! < dn[best]!) best = tau;
    }
    const y0 = dn[best - 1]!, y1 = dn[best]!, y2 = dn[best + 1]!;
    const den = y0 - 2 * y1 + y2;
    const shift = den > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
    // not a measurement: a period whose lagged copy runs past the sound (compared with padding), or a pick at the
    // longest lag searched (no dip inside the range: the minimum is just where the search stopped)
    const valid = t + W + best + 1 <= n && best < maxLag - 1;
    frames.push({ t: t / SR, f0: SR / (best + shift), ap: valid ? Math.max(0, y1) : 1, levelDb });
  }
  return frames;
}

export interface PitchSummary {
  /**
   * a pitch is heard: a clean tone (voicedTime >= 50 ms and voicedShare >= 0.25) or a noisy tone (a continuous f0
   * contour of >= 80 ms, see contourTime)
   */
  pitched: boolean;
  /** share of the loud frames (within 30 dB of the loudest) whose aperiodicity is <= 0.25 */
  voicedShare: number;
  /** seconds of voiced frames */
  voicedTime: number;
  /** median of (1 - aperiodicity) over the loud frames, 0-1 */
  confidence: number;
  /**
   * longest continuous f0 contour (s): loud frames with aperiodicity <= 0.5 (periodic part about as strong as the
   * noise, or stronger) whose 3-median-smoothed f0 moves <= 1.5 semitones per 5 ms frame, gaps of up to 2 frames
   * bridged. Noise makes f0 jump at random, so it does not form one; a tone under noise (a pitched thump inside a
   * swipe) does.
   */
  contourTime: number;
  /** pitched only: f0 where the voiced part starts / ends (Hz), from a line fitted to its first / last frames */
  f0Start?: number;
  f0End?: number;
  /** pitched only: 12·log2(f0End / f0Start); negative = falling */
  glideSemitones?: number;
  f0Min?: number;
  f0Max?: number;
}

export const VOICED_AP = 0.25;
export const LOUD_FRAME_DB = 30;
export const MIN_VOICED_S = 0.05;
export const MIN_VOICED_SHARE = 0.25;
export const CONTOUR_AP = 0.5;
export const CONTOUR_STEP_ST = 1.5;
export const MIN_CONTOUR_S = 0.08;

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) >> 1]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN;
};
const st = (f: number) => 12 * Math.log2(f / 440);
const hz = (s: number) => 440 * 2 ** (s / 12);

/** Least-squares line through (t, y); returns y at `at` (the mean when all t are equal). */
function lineAt(ts: number[], ys: number[], at: number): number {
  const n = ts.length, mt = ts.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (ts[i]! - mt) * (ys[i]! - my); den += (ts[i]! - mt) ** 2; }
  return den > 0 ? my + (num / den) * (at - mt) : my;
}

/**
 * Pitch verdict from a YIN track. The glide is measured on the longest f0 contour (contourTime; for a clean tone that
 * is its voiced run), on a 3-frame median of the track in semitones: a line through its first (last) 5 frames,
 * evaluated where the contour starts (ends), clamped to the audible [onset, end]. So a glide over the whole sound is
 * not shortened by the half-window at each edge.
 */
export function summarizePitch(frames: PitchFrame[], times: { onset: number; end: number }, opts: YinOpts = {}): PitchSummary {
  const o = { ...YIN_DEFAULTS, ...opts };
  const loudest = Math.max(...frames.map((f) => f.levelDb));
  const loud = frames.map((f, i) => ({ ...f, i })).filter((f) => Number.isFinite(loudest) && f.levelDb >= loudest - LOUD_FRAME_DB);
  if (!loud.length) return { pitched: false, voicedShare: 0, voicedTime: 0, confidence: 0, contourTime: 0 };
  const voiced = loud.filter((f) => f.ap <= VOICED_AP);
  const voicedShare = voiced.length / loud.length, voicedTime = voiced.length * o.hopS;
  const confidence = median(loud.map((f) => 1 - Math.min(1, f.ap)));

  // the longest continuous contour among the weakly periodic loud frames
  const cand = loud.filter((f) => f.ap <= CONTOUR_AP);
  const cs = cand.map((f) => st(f.f0));
  const csm = cs.map((_, j) => median(cs.slice(Math.max(0, j - 1), j + 2)));
  let run: number[] = [], cur: number[] = [];
  cand.forEach((f, j) => {
    const prev = cur.length ? cur[cur.length - 1]! : -1;
    const gap = prev >= 0 ? f.i - cand[prev]!.i : 0;
    if (prev >= 0 && (gap > 3 || Math.abs(csm[j]! - csm[prev]!) > CONTOUR_STEP_ST * gap)) cur = [];
    cur.push(j);
    if (cur.length > run.length) run = [...cur];
  });
  const contourTime = run.length ? (cand[run[run.length - 1]!]!.i - cand[run[0]!]!.i + 1) * o.hopS : 0;
  const pitched = (voicedTime >= MIN_VOICED_S && voicedShare >= MIN_VOICED_SHARE) || contourTime >= MIN_CONTOUR_S;
  const base = { pitched, voicedShare, voicedTime, confidence, contourTime };
  if (!pitched || run.length < 2) return base;

  const fr = run.map((j) => cand[j]!), sm = run.map((j) => csm[j]!);
  const W = o.winS;
  const centre = (k: number) => fr[k]!.t + (W + 1 / hz(sm[k]!)) / 2;
  const k = Math.min(5, fr.length);
  const head = Array.from({ length: k }, (_, i) => i), tail = head.map((i) => fr.length - k + i);
  const tStart = Math.max(times.onset, fr[0]!.t);
  const tEnd = Math.min(times.end, fr[fr.length - 1]!.t + W + 1 / hz(sm[sm.length - 1]!));
  const sStart = lineAt(head.map(centre), head.map((i) => sm[i]!), tStart);
  const sEnd = lineAt(tail.map(centre), tail.map((i) => sm[i]!), tEnd);
  return {
    ...base,
    f0Start: hz(sStart),
    f0End: hz(sEnd),
    glideSemitones: sEnd - sStart,
    f0Min: hz(Math.min(...sm)),
    f0Max: hz(Math.max(...sm)),
  };
}
