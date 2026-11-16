// sfx_listen: the proxy ear. Gemini hears the sound and answers in strict JSON; two independent runs (temperature 1),
// so their agreement says how much to trust the answer. Each run is cached by file hash + prompt + model + run index.
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { dbToGain, decode, fileHash, sha256, SR, wavBytes } from "./audio.ts";
import { END_DB, envelopeDb, toMono } from "./dsp.ts";
import { DEFAULT_EAR_MODEL, generateJson, type GeminiDeps, type Part } from "./gemini.ts";

/** Bump when the audio presentation or the answer handling changes: it is part of every cache key. */
export const EAR_VERSION = "ear-v1";
export const EAR_TEMPERATURE = 1;
export const EAR_RUNS = 2;
/** A sound is played at this sample peak, as the engine plays it (it peak-normalises SFX to -6 dBFS). */
export const PRESENT_PEAK_DB = -6;
/** Sounds whose audible part is shorter than this are played twice, with silence between. */
export const REPEAT_UNDER_S = 1.5;

export interface EarDeps extends GeminiDeps {
  cacheDir: string;
}

const SCORE = { type: "INTEGER", minimum: 1, maximum: 10 } as const;
const NEG_LIST = (negatives: string[]) => ({
  type: "ARRAY",
  items: negatives.length ? { type: "STRING", enum: negatives } : { type: "STRING" },
  description: "negatives (copied exactly from the list) this sound resembles; empty if none",
});

export const SCORE_KEYS = ["fit", "annoyance", "vocalLike", "tonal"] as const;
export const CONTEXT_KEYS = ["masksSpeech", "sticksOut", "contextFit"] as const;

export interface EarRun {
  description: string;
  sources: string[];
  fit: number;
  annoyance: number;
  vocalLike: number;
  tonal: number;
  matchesNegative: string[];
  /** in-context runs only */
  heard?: boolean;
  masksSpeech?: number;
  sticksOut?: number;
  contextFit?: number;
}

export interface Agreement {
  /** |run1 - run2| per score */
  deltas: Record<string, number>;
  maxDelta: number;
  /** the runs flagged the same negatives */
  negativesSame: boolean;
  /** every score within 2 points and the same negatives */
  agree: boolean;
}

export interface EarSummary {
  model: string;
  runs: EarRun[];
  /** mean of the runs per score */
  mean: Record<string, number>;
  agreement: Agreement;
  matchesNegative: { both: string[]; any: string[] };
  cached: boolean[];
}

export interface ListenResult extends EarSummary {
  path: string;
  brief: string;
  negatives: string[];
  presentation: { repeats: number; peakDb: number; trimmedTo: [number, number] };
}

// ---------------------------------------------------------------- audio presentation

/** A mono 48 kHz copy trimmed to its audible part (+/- margins), at a -6 dBFS peak, repeated when short. */
export async function presentSound(path: string): Promise<{ wav: Uint8Array; repeats: number; trimmedTo: [number, number] }> {
  const mono = toMono(await decode(path));
  const env = envelopeDb([mono]);
  let pk = -Infinity;
  env.forEach((v) => { pk = Math.max(pk, v); });
  if (!Number.isFinite(pk)) throw new Error(`sfx_listen: ${path} is silent`);
  let first = 0, last = env.length - 1;
  while (env[first]! < pk - END_DB) first++;
  while (env[last]! < pk - END_DB) last--;
  const a = Math.max(0, Math.round((first * 0.005 - 0.01) * SR)), b = Math.min(mono.length, Math.round(((last + 1) * 0.005 + 0.1) * SR));
  const seg = mono.slice(a, b);
  let peak = 0;
  for (const v of seg) peak = Math.max(peak, Math.abs(v));
  const g = dbToGain(PRESENT_PEAK_DB) / peak;
  for (let i = 0; i < seg.length; i++) seg[i] = seg[i]! * g;
  const repeats = (b - a) / SR < REPEAT_UNDER_S ? 2 : 1;
  const lead = Math.round(0.3 * SR), gap = Math.round(0.8 * SR);
  const out = new Float32Array(lead + repeats * seg.length + (repeats - 1) * gap + lead);
  for (let r = 0; r < repeats; r++) out.set(seg, lead + r * (seg.length + gap));
  return { wav: wavBytes([out]), repeats, trimmedTo: [a / SR, b / SR] };
}

export const audioPart = (wav: Uint8Array): Part => ({ inlineData: { mimeType: "audio/wav", data: Buffer.from(wav).toString("base64") } });

// ---------------------------------------------------------------- prompts and schemas

const negLines = (negatives: string[]) => (negatives.length ? negatives.map((n) => `- "${n}"`).join("\n") : "- (none given)");

const SCORE_RULES = [
  "- fit: how well it serves the brief (10 = exactly what the brief asks for).",
  "- annoyance: how irritating or fatiguing it would be if heard 10 times in a short video under a voice (10 = very).",
  "- vocalLike: how much it resembles a human or animal vocal or mouth sound: gulp, swallow, voice, hum, grunt, lip smack, mouth click (1 = not at all).",
  "- tonal: how much it has a clear musical pitch or tone: sine, beep, whistle, note, hum (1 = pure noise texture with no pitch).",
  "- matchesNegative: the negatives, copied exactly, that this sound resembles (empty if none).",
].join("\n");

export function isolatedPrompt(brief: string, negatives: string[], repeats: number): string {
  return [
    "You are the ears of a sound designer who cannot hear. Listen to the attached audio.",
    repeats > 1
      ? `It plays the same short sound effect ${repeats} times, separated by silence. Judge the sound itself, not the repetition or the silence.`
      : "It holds one sound effect, with a little silence around it.",
    "",
    "Step 1, blind: before reading the brief, describe literally what you hear (attack, texture, pitch and any pitch movement, length, timbre) and list the 2-4 closest everyday real-world sources.",
    "",
    "Step 2, judge it against the brief.",
    `BRIEF: ${brief}`,
    "SOUNDS TO AVOID (negatives):",
    negLines(negatives),
    "",
    "Scores are integers from 1 to 10:",
    SCORE_RULES,
    "",
    "Be strict and literal. Score what you hear, not what the brief hopes for.",
  ].join("\n");
}

export function isolatedSchema(negatives: string[]): object {
  return {
    type: "OBJECT",
    properties: {
      description: { type: "STRING", description: "literal description of what it sounds like" },
      sources: { type: "ARRAY", items: { type: "STRING" }, description: "closest everyday real-world sources" },
      fit: SCORE, annoyance: SCORE, vocalLike: SCORE, tonal: SCORE,
      matchesNegative: NEG_LIST(negatives),
    },
    required: ["description", "sources", "fit", "annoyance", "vocalLike", "tonal", "matchesNegative"],
    propertyOrdering: ["description", "sources", "fit", "annoyance", "vocalLike", "tonal", "matchesNegative"],
  };
}

// ---------------------------------------------------------------- runs, cache, agreement

const clampScore = (v: unknown) => Math.max(1, Math.min(10, Math.round(Number(v)) || 1));

/** Validates one answer: scores clamped to 1-10, negatives kept only when they are on the list. */
export function normalizeRun(raw: unknown, negatives: string[], context: boolean): EarRun {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (typeof o.description !== "string") throw new Error("answer has no description");
  const lower = new Map(negatives.map((n) => [n.toLowerCase().trim(), n]));
  const matches = (Array.isArray(o.matchesNegative) ? o.matchesNegative : [])
    .map((m) => lower.get(String(m).toLowerCase().trim())).filter((m): m is string => !!m);
  const run: EarRun = {
    description: o.description,
    sources: Array.isArray(o.sources) ? o.sources.map(String) : [],
    fit: clampScore(o.fit ?? o.contextFit), annoyance: clampScore(o.annoyance), vocalLike: clampScore(o.vocalLike), tonal: clampScore(o.tonal),
    matchesNegative: [...new Set(matches)],
  };
  if (context) {
    run.heard = o.heard === true;
    run.masksSpeech = clampScore(o.masksSpeech);
    run.sticksOut = clampScore(o.sticksOut);
    run.contextFit = clampScore(o.contextFit);
  }
  return run;
}

export function summarize(runs: EarRun[], keys: readonly string[]): Pick<EarSummary, "mean" | "agreement" | "matchesNegative"> {
  const mean: Record<string, number> = {}, deltas: Record<string, number> = {};
  for (const k of keys) {
    const v = runs.map((r) => (r as unknown as Record<string, number>)[k]!);
    mean[k] = Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100;
    deltas[k] = Math.max(...v) - Math.min(...v);
  }
  const sets = runs.map((r) => new Set(r.matchesNegative));
  const any = [...new Set(runs.flatMap((r) => r.matchesNegative))];
  const both = any.filter((n) => sets.every((s) => s.has(n)));
  const maxDelta = Math.max(0, ...Object.values(deltas));
  const negativesSame = both.length === any.length;
  return { mean, agreement: { deltas, maxDelta, negativesSame, agree: maxDelta <= 2 && negativesSame }, matchesNegative: { both, any } };
}

/** `runs` independent answers to the same request; each cached under a key of everything that shapes it. */
export async function earRuns(deps: EarDeps, req: {
  model: string; parts: Part[]; schema: object; keyParts: string[]; negatives: string[]; context: boolean; runs?: number;
}): Promise<{ runs: EarRun[]; cached: boolean[] }> {
  const n = req.runs ?? EAR_RUNS;
  const dir = join(deps.cacheDir, "listen");
  const base = sha256(JSON.stringify([EAR_VERSION, req.model, EAR_TEMPERATURE, JSON.stringify(req.schema), ...req.keyParts]));
  const out = await Promise.all(Array.from({ length: n }, async (_, i) => {
    const p = join(dir, `${sha256(`${base}:${i}`)}.json`);
    if (existsSync(p)) return { run: normalizeRun(JSON.parse(readFileSync(p, "utf8")), req.negatives, req.context), cached: true };
    let run: EarRun | undefined;
    for (let attempt = 0; !run; attempt++) {
      const raw = await generateJson(deps, req.model, req.parts, req.schema, EAR_TEMPERATURE);
      try {
        run = normalizeRun(raw, req.negatives, req.context);
      } catch (e) {
        if (attempt >= 2) throw new Error(`sfx_listen: ${req.model} gave no usable answer: ${(e as Error).message}`);
      }
    }
    await mkdir(dir, { recursive: true });
    await Bun.write(p, JSON.stringify(run, null, 2));
    return { run, cached: false };
  }));
  return { runs: out.map((o) => o.run), cached: out.map((o) => o.cached) };
}

export interface ListenArgs { path: string; brief: string; negatives?: string[]; model?: string }

export async function listen(a: ListenArgs, deps: EarDeps): Promise<ListenResult> {
  if (!existsSync(a.path)) throw new Error(`sfx_listen: file not found: ${a.path}`);
  const negatives = a.negatives ?? [];
  const model = a.model ?? DEFAULT_EAR_MODEL;
  const pres = await presentSound(a.path);
  const prompt = isolatedPrompt(a.brief, negatives, pres.repeats);
  const schema = isolatedSchema(negatives);
  const { runs, cached } = await earRuns(deps, {
    model, schema, negatives, context: false,
    parts: [{ text: prompt }, audioPart(pres.wav)],
    keyParts: [fileHash(a.path), prompt],
  });
  return {
    path: a.path, brief: a.brief, negatives, model,
    presentation: { repeats: pres.repeats, peakDb: PRESENT_PEAK_DB, trimmedTo: [round3(pres.trimmedTo[0]), round3(pres.trimmedTo[1])] },
    runs, cached, ...summarize(runs, SCORE_KEYS),
  };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
