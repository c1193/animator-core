// sfx_measure: objective numbers for one sound file (ffmpeg decode + the DSP in dsp.ts).
import { decode, run, SR } from "./audio.ts";
import {
  envelopeDb, envelopeTimes, loudness, spectrumSummary, summarizePitch, toMono, yinTrack, type PitchSummary,
} from "./dsp.ts";

export interface Measurement {
  path: string;
  /** channels in the file (analysis is on its 48 kHz stereo decode, as the engine mixes it) */
  channels: number;
  /** file length (s) */
  duration: number;
  silent: boolean;
  /** clearly heard from (s): first 5 ms block within 20 dB of the loudest */
  onset: number;
  /** loudest 5 ms block (s) */
  peakTime: number;
  /** last 5 ms block within 40 dB of the loudest (s) */
  end: number;
  /** end - peakTime (s): how long it rings after its loudest point */
  tail: number;
  /** end - onset (s): its effective length */
  audible: number;
  /** sample peak (dBFS) */
  peakDb: number;
  /** RMS over [onset, end] (dBFS) */
  rmsDb: number;
  /** peakDb - rmsDb (dB) */
  crestDb: number;
  integratedLufs: number;
  momentaryMaxLufs: number;
  /** power-weighted mean frequency over [onset, end] (Hz) */
  centroidHz: number;
  /** power share above 300 Hz (0-1), what a phone speaker can roughly play */
  shareAbove300Hz: number;
  /** the same in dB (0 = everything above 300 Hz) */
  above300HzDb: number;
  pitch: PitchSummary;
  /** plain-language flags for the chooser */
  notes: string[];
}

const r = (v: number, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);

async function channelCount(path: string): Promise<number> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels",
    "-of", "csv=p=0", path]);
  return Number(new TextDecoder().decode(stdout).trim()) || 0;
}

export async function measureFile(path: string): Promise<Measurement> {
  if (!(await Bun.file(path).exists())) throw new Error(`sfx_measure: file not found: ${path}`);
  const [chs, channels] = await Promise.all([decode(path), channelCount(path)]);
  const n = chs[0]!.length, duration = n / SR;
  const times = envelopeTimes(envelopeDb(chs));
  if (!times) {
    return {
      path, channels, duration: r(duration), silent: true, onset: 0, peakTime: 0, end: 0, tail: 0, audible: 0,
      peakDb: -Infinity, rmsDb: -Infinity, crestDb: 0, integratedLufs: -Infinity, momentaryMaxLufs: -Infinity,
      centroidHz: 0, shareAbove300Hz: 0, above300HzDb: -Infinity,
      pitch: { pitched: false, voicedShare: 0, voicedTime: 0, confidence: 0, contourTime: 0 }, notes: ["silent file"],
    };
  }
  const a = Math.floor(times.onset * SR), b = Math.min(n, Math.ceil(times.end * SR));
  let peak = 0, ss = 0;
  for (const c of chs) {
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]!));
    for (let i = a; i < b; i++) ss += c[i]! * c[i]!;
  }
  const peakDb = 20 * Math.log10(peak), rmsDb = 10 * Math.log10(ss / Math.max(1, (b - a) * chs.length));
  const mono = toMono(chs);
  const spec = spectrumSummary(mono, a, b);
  const pitch = summarizePitch(yinTrack(mono), times);
  const loud = loudness(chs);

  const notes: string[] = [];
  if (pitch.pitched && pitch.glideSemitones !== undefined && Math.abs(pitch.glideSemitones) > 3) {
    notes.push(`pitched and gliding ${r(pitch.glideSemitones, 1)} semitones (${r(pitch.f0Start!, 0)} -> ${r(pitch.f0End!, 0)} Hz): ` +
      (pitch.glideSemitones < 0 ? "a falling pitched glide can read as a gulp or a swallow" : "a rising pitched sweep reads as a 'piew' / whistle"));
  } else if (pitch.pitched) notes.push(`pitched (~${r(pitch.f0Start!, 0)} Hz, confidence ${r(pitch.confidence, 2)}): a tone, not a texture`);
  if (spec.shareAbove300Hz < 0.5) notes.push(`${r(100 * (1 - spec.shareAbove300Hz), 0)}% of its power is under 300 Hz: thin or lost on a phone speaker`);
  if (times.onset > 0.05) notes.push(`starts ${r(times.onset, 2)} s into the file: offset the cue or trim`);
  if (peakDb > -0.3) notes.push("peak at or near 0 dBFS: may be clipped");

  return {
    path, channels, duration: r(duration), silent: false,
    onset: r(times.onset), peakTime: r(times.peakTime), end: r(times.end), tail: r(times.tail), audible: r(times.audible),
    peakDb: r(peakDb, 2), rmsDb: r(rmsDb, 2), crestDb: r(peakDb - rmsDb, 2),
    integratedLufs: r(loud.integratedLufs, 2), momentaryMaxLufs: r(loud.momentaryMaxLufs, 2),
    centroidHz: r(spec.centroidHz, 0), shareAbove300Hz: r(spec.shareAbove300Hz), above300HzDb: r(10 * Math.log10(spec.shareAbove300Hz), 2),
    pitch: {
      ...pitch, voicedShare: r(pitch.voicedShare), voicedTime: r(pitch.voicedTime), confidence: r(pitch.confidence), contourTime: r(pitch.contourTime),
      ...(pitch.f0Start !== undefined ? {
        f0Start: r(pitch.f0Start, 1), f0End: r(pitch.f0End!, 1), glideSemitones: r(pitch.glideSemitones!, 2),
        f0Min: r(pitch.f0Min!, 1), f0Max: r(pitch.f0Max!, 1),
      } : {}),
    },
    notes,
  };
}
