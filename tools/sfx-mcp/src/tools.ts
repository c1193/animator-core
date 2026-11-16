// The one tool table: every tool's name, description, argument schema (zod) and handler. server.ts (MCP over stdio)
// and cli.ts both read it, so they cannot drift. Handlers never write to stdout (the MCP transport owns it).
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { readCredential } from "../../../core/src/credentials.ts";
import { getSfxProvider } from "../../../core/src/sfx/elevenlabs.ts";
import type { SfxProvider } from "../../../core/src/sfx/types.ts";
import { mapLimit } from "../../../core/src/util/map-limit.ts";
import { inContext } from "./context.ts";
import { classifyLicense, fetchFreesound, licenseLabel, searchFreesound } from "./freesound.ts";
import { generate } from "./generate.ts";
import { listen, type EarDeps } from "./listen.ts";
import { measureFile } from "./measure.ts";
import { rankEvidence, reportMarkdown, type Evidence } from "./rank.ts";

export interface Deps {
  fetch?: typeof fetch;
  geminiKey: () => string;
  freesoundKey: () => string;
  sfxProvider: () => SfxProvider;
  /** listen answers and in-context snippets */
  cacheDir: string;
  now: () => Date;
}

export const DEFAULT_CACHE = resolve(import.meta.dir, "..", "cache");

export function defaultDeps(): Deps {
  return {
    geminiKey: () => readCredential("gemini").apiKey,
    freesoundKey: () => readCredential("freesound").apiKey,
    sfxProvider: () => getSfxProvider(),
    cacheDir: process.env.SFX_MCP_CACHE ? resolve(process.env.SFX_MCP_CACHE) : DEFAULT_CACHE,
    now: () => new Date(),
  };
}

const earDeps = (d: Deps): EarDeps => ({ fetch: d.fetch, apiKey: d.geminiKey, cacheDir: d.cacheDir });

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  shape: z.ZodRawShape;
  run: (args: any, deps: Deps) => Promise<unknown>;
}

const path = (what: string) => z.string().min(1).describe(`${what} (absolute, or relative to the server's working directory)`);
const model = z.string().optional().describe("Gemini model for the ear (default gemini-3.1-pro-preview)");
const negatives = z.array(z.string()).optional().describe("sounds to avoid, e.g. \"a gulp or swallowing sound\"");

/** License evidence for a local file: the <file>.json sidecar written by sfx_fetch_freesound / sfx_generate. */
export function licenseOf(file: string): Evidence["license"] {
  const side = `${file}.json`;
  if (existsSync(side)) {
    try {
      const j = JSON.parse(readFileSync(side, "utf8")) as Record<string, string>;
      if (j.source === "elevenlabs" || j.licenseClass === "generated") return { class: "generated", label: "ElevenLabs generated", source: side };
      if (j.license || j.licenseClass) {
        return { class: (j.licenseClass as Evidence["license"]["class"]) ?? classifyLicense(j.license), label: j.licenseLabel ?? licenseLabel(j.license ?? ""), source: side };
      }
    } catch { /* not ours: fall through */ }
  }
  return { class: "unknown", label: "unknown (no sidecar: a local or engine-cache file)", source: "none" };
}

const role = z.object({
  name: z.string().min(1).describe("role id, e.g. chart_draw"),
  brief: z.string().min(1).describe("what the sound is for and how it should feel"),
  negatives: z.array(z.string()).default([]),
  maxDuration: z.number().positive().describe("longest acceptable audible length, s"),
  targetLevelDb: z.number().describe("wanted level vs the speech around it, dB (e.g. -10)"),
});

export const TOOLS: ToolDef[] = [
  {
    name: "sfx_search_freesound",
    title: "Search Freesound",
    description: "Text search on Freesound (CC0 or commercial-safe licenses, short sounds). Returns per sound: id, name, tags, " +
      "description, license (+ class, attribution line), duration, rating, downloads, author, URL, HQ mp3 preview URL and the " +
      "Freesound audio descriptors it has (brightness, hardness, depth, roughness, warmth, sharpness, boominess, loudness, " +
      "single_event, pitch, pitch_salience, pitch_min/max, spectral_centroid, ...). Needs credential/.freesound.",
    shape: {
      query: z.string().min(1),
      maxDuration: z.number().positive().optional().describe("seconds, default 1.5"),
      license: z.enum(["cc0", "commercial", "any"]).optional().describe("default commercial (CC0 or CC BY); any = no filter, results still flagged"),
      sort: z.enum(["score", "rating_desc", "downloads_desc"]).optional(),
      pageSize: z.number().int().min(1).max(150).optional().describe("default 15"),
    },
    run: (a, d) => searchFreesound(a, { fetch: d.fetch, apiKey: d.freesoundKey }),
  },
  {
    name: "sfx_fetch_freesound",
    title: "Fetch a Freesound preview",
    description: "Downloads a Freesound sound's HQ mp3 preview (~128 kbps; originals need OAuth) into dir as " +
      "freesound-<id>-<name>.mp3, plus <file>.json with license, author, URL and the attribution line. sfx_rank reads that sidecar.",
    shape: { id: z.number().int().positive(), dir: path("download folder") },
    run: (a, d) => fetchFreesound({ id: a.id, dir: resolve(a.dir) }, { fetch: d.fetch, apiKey: d.freesoundKey, now: d.now }),
  },
  {
    name: "sfx_generate",
    title: "Generate a sound (ElevenLabs)",
    description: "ElevenLabs sound generation through core's SFX generator and cache: <dir>/<sha256 of the request>.wav " +
      "(48 kHz stereo), a repeat request is free. Writes <file>.json provenance. PAID on a cache miss.",
    shape: {
      prompt: z.string().min(1),
      duration: z.number().min(0.5).max(30).describe("seconds, 0.5-30"),
      influence: z.number().min(0).max(1).optional().describe("prompt influence 0-1, default 0.4"),
      dir: path("cache/output folder"),
    },
    run: (a, d) => generate({ ...a, dir: resolve(a.dir) }, d.sfxProvider(), d.now),
  },
  {
    name: "sfx_measure",
    title: "Measure a sound",
    description: "Objective numbers: duration, onset, tail (to -40 dB under the peak), audible length, peak, crest factor, " +
      "integrated and max momentary loudness, spectral centroid, energy share above 300 Hz (phone speaker), pitchedness " +
      "(YIN) and, when pitched, the pitch glide in semitones (f0 start -> end). Plus plain-language notes.",
    shape: { path: path("sound file") },
    run: (a) => measureFile(resolve(a.path)),
  },
  {
    name: "sfx_listen",
    title: "Proxy ear",
    description: "Gemini listens (2 independent runs, cached) and answers in strict JSON: literal description, closest " +
      "everyday sources, fit 1-10 vs the brief, annoyance, vocalLike (gulp/voice/mouth), tonal, matchesNegative; " +
      "plus means and run agreement. Short sounds are played twice at a -6 dBFS peak.",
    shape: { path: path("sound file"), brief: z.string().min(1), negatives, model },
    run: (a, d) => listen({ ...a, path: resolve(a.path) }, earDeps(d)),
  },
  {
    name: "sfx_in_context",
    title: "Hear it in the mix",
    description: "Mixes the candidate into a background (narration + music, or narration) at `at` s, renders a ~6 s " +
      "snippet with and without it, measures the effect against the speech level (dB), and asks the ear (with/without " +
      "pair): does it mask the speech, stick out, fit. Give gainDb (fixed, after optional normalizePeakDb) or " +
      "matchRelativeDb (place it at that many dB vs the speech).",
    shape: {
      mixWav: path("background audio"),
      at: z.number().min(0).describe("effect start in the background, s"),
      candidate: path("sound file"),
      gainDb: z.number().optional().describe("dB on the candidate (after normalizePeakDb)"),
      matchRelativeDb: z.number().optional().describe("instead of gainDb: level vs speech to place it at, dB"),
      normalizePeakDb: z.number().optional().describe("first set the candidate's peak to this (the core engine uses -6)"),
      brief: z.string().min(1),
      negatives,
      windowS: z.number().min(2).max(20).optional().describe("snippet length, default 6"),
      outDir: z.string().optional().describe("where the snippets go (default: the tool cache)"),
      model,
    },
    run: (a, d) => inContext({ ...a, mixWav: resolve(a.mixWav), candidate: resolve(a.candidate) }, earDeps(d)),
  },
  {
    name: "sfx_rank",
    title: "Rank candidates for a role",
    description: "Measures, listens to and (with `context`) hears every candidate in the mix, applies hard gates (pitched " +
      "glide > 3 st, vocalLike >= 6, non-commercial license, audible length > maxDuration) and a documented weighted score " +
      "(fit, calm, in-context fit, measurement penalties, negatives). Returns a ranked list with a one-line rationale " +
      "each and writes a markdown report to reportPath. With context but no gainDb, each candidate is level-matched to " +
      "role.targetLevelDb so the ear compares sounds, not gains.",
    shape: {
      role,
      candidates: z.array(z.union([z.string().min(1), z.object({ path: z.string().min(1), label: z.string().min(1) })])).min(1)
        .describe("sound files: paths, or { path, label } for a readable report"),
      reportPath: path("markdown report to write"),
      context: z.object({
        mixWav: z.string().min(1),
        at: z.number().min(0),
        gainDb: z.number().optional().describe("fixed gain for every candidate (after normalizePeakDb); omitted: level-matched"),
        normalizePeakDb: z.number().optional(),
      }).optional(),
      model,
    },
    run: async (a, d) => {
      const r = a.role as z.infer<typeof role>;
      const ed = earDeps(d);
      const cands = (a.candidates as (string | { path: string; label: string })[]).map((c) => (typeof c === "string" ? { path: c } : c));
      const evidence = await mapLimit(cands, 2, async (c: { path: string; label?: string }): Promise<Evidence> => {
        const p = resolve(c.path);
        const [measure, ear] = await Promise.all([measureFile(p), listen({ path: p, brief: r.brief, negatives: r.negatives, model: a.model }, ed)]);
        const ctx = a.context ? await inContext({
          mixWav: resolve(a.context.mixWav), at: a.context.at, candidate: p, brief: r.brief, negatives: r.negatives, model: a.model,
          ...(a.context.gainDb !== undefined
            ? { gainDb: a.context.gainDb, normalizePeakDb: a.context.normalizePeakDb }
            : { matchRelativeDb: r.targetLevelDb }),
        }, ed) : undefined;
        return { path: p, ...(c.label ? { label: c.label } : {}), measure, ear, license: licenseOf(p),
          ...(ctx ? { context: { levels: ctx.levels, ear: ctx.ear } } : {}) };
      });
      const ranked = rankEvidence(r, evidence);
      const reportPath = resolve(a.reportPath);
      await mkdir(dirname(reportPath), { recursive: true });
      await Bun.write(reportPath, reportMarkdown(r, ranked, { generatedAt: d.now().toISOString() }));
      return {
        role: r.name, reportPath,
        ranked: ranked.map((x) => ({ rank: x.rank, label: x.label, path: x.path, verdict: x.verdict, score: x.score, gates: x.gates, rationale: x.rationale })),
      };
    },
  },
];

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name || t.name === `sfx_${name}`);
}

/** Validates args against the tool's schema, then runs it. */
export async function callTool(name: string, args: unknown, deps: Deps = defaultDeps()): Promise<unknown> {
  const t = findTool(name);
  if (!t) throw new Error(`unknown tool "${name}"; tools: ${TOOLS.map((x) => x.name).join(", ")}`);
  const parsed = z.object(t.shape).strict().safeParse(args ?? {});
  if (!parsed.success) throw new Error(`${t.name}: bad arguments: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(args)"}: ${i.message}`).join("; ")}`);
  return t.run(parsed.data, deps);
}
