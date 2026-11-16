// sfx_rank, the pure part: hard gates, a documented weighted score, ranking and the markdown report.
// Evidence is gathered by tools.ts (measure + listen + optional in-context); nothing here does I/O.
import { basename } from "node:path";
import type { ContextLevels } from "./context.ts";
import type { LicenseClass } from "./freesound.ts";
import type { EarSummary } from "./listen.ts";
import type { Measurement } from "./measure.ts";

export interface Role {
  name: string;
  brief: string;
  negatives: string[];
  /** longest acceptable audible length (onset to the -40 dB tail end), s */
  maxDuration: number;
  /** wanted level of the effect relative to the speech around it (dB, e.g. -10); used with in-context evidence */
  targetLevelDb: number;
}

export interface Evidence {
  path: string;
  /** readable name for the report (default: the file name) */
  label?: string;
  measure: Measurement;
  /** isolated proxy-ear summary (sfx_listen) */
  ear: EarSummary;
  /** sfx_in_context, when a background mix was given */
  context?: { levels: ContextLevels; ear: EarSummary };
  license: { class: LicenseClass | "generated"; label: string; source: string };
}

// ---- gates (frozen before the first real-data run, 2026-11-16)
/** |pitch glide| above this while pitched: reject (a pitched glide reads as a gulp falling, a "piew" rising) */
export const GLIDE_GATE_ST = 3;
/** mean isolated vocalLike at or above this: reject */
export const VOCAL_GATE = 6;

// ---- score
export const WEIGHTS = {
  isolated: { fit: 0.5, calm: 0.2, measure: 0.3 },
  withContext: { fit: 0.35, calm: 0.15, context: 0.3, measure: 0.2 },
} as const;
/** level misses within this (dB) of targetLevelDb are free; past it, 1 point per dB (max 5) */
export const LEVEL_TOLERANCE_DB = 2;
export const NEGATIVE_BOTH = 1.5;
export const NEGATIVE_ONE = 0.75;

export const SCORE_DOC = [
  "fit = isolated ear fit (1-10, mean of 2 runs); calm = 11 - annoyance;",
  "inContext = (contextFit + (11 - masksSpeech) + (11 - sticksOut)) / 3;",
  "measure = 10 - penalties: level miss beyond ±2 dB of targetLevelDb (1/dB, max 5; in context only),",
  "little energy above 300 Hz (6 × (0.5 - share) when share < 0.5, max 3), a pitched glide of 1.5-3 st (2);",
  "negatives: -1.5 for each negative both ear runs hear, -0.75 when only one does.",
  "total (with a background mix) = 0.35·fit + 0.15·calm + 0.30·inContext + 0.20·measure - negatives;",
  "total (isolated)             = 0.5·fit + 0.2·calm + 0.3·measure - negatives.",
].join("\n");

const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : String(v));
const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : String(v));

export function gates(role: Role, e: Evidence): string[] {
  const out: string[] = [];
  if (e.license.class === "nc" || e.license.class === "other") out.push(`license not cleared for commercial use (${e.license.label})`);
  const p = e.measure.pitch;
  if (p.pitched && p.glideSemitones !== undefined && Math.abs(p.glideSemitones) > GLIDE_GATE_ST) {
    out.push(`pitched and gliding ${p.glideSemitones > 0 ? "+" : ""}${f1(p.glideSemitones)} st (${Math.round(p.f0Start!)} -> ${Math.round(p.f0End!)} Hz), over ${GLIDE_GATE_ST} st`);
  }
  const vocal = e.ear.mean.vocalLike ?? 0;
  if (vocal >= VOCAL_GATE) out.push(`sounds vocal (vocalLike ${f1(vocal)} >= ${VOCAL_GATE})`);
  if (e.measure.audible > role.maxDuration) out.push(`audible ${f2(e.measure.audible)} s > ${role.maxDuration} s`);
  return out;
}

export interface Score {
  fit: number;
  calm: number;
  context?: number;
  measure: number;
  penalties: string[];
  negatives: number;
  total: number;
}

export function scoreEvidence(role: Role, e: Evidence): Score {
  const fit = e.ear.mean.fit ?? 1, calm = 11 - (e.ear.mean.annoyance ?? 10);
  const penalties: string[] = [];
  let meas = 10;
  if (e.context) {
    const miss = Math.abs(e.context.levels.relativeDb - role.targetLevelDb) - LEVEL_TOLERANCE_DB;
    if (miss > 0) {
      const p = Math.min(5, miss);
      meas -= p;
      penalties.push(`level ${f1(e.context.levels.relativeDb)} dB vs target ${role.targetLevelDb} (-${f1(p)})`);
    }
  }
  const share = e.measure.shareAbove300Hz;
  if (share < 0.5) {
    const p = Math.min(3, 6 * (0.5 - share));
    meas -= p;
    penalties.push(`${Math.round(100 * (1 - share))}% under 300 Hz (-${f1(p)})`);
  }
  const g = e.measure.pitch.glideSemitones;
  if (e.measure.pitch.pitched && g !== undefined && Math.abs(g) > 1.5 && Math.abs(g) <= GLIDE_GATE_ST) {
    meas -= 2;
    penalties.push(`pitched glide ${f1(g)} st (-2)`);
  }
  meas = Math.max(0, meas);
  const both = e.ear.matchesNegative.both.length, one = e.ear.matchesNegative.any.length - both;
  const negatives = NEGATIVE_BOTH * both + NEGATIVE_ONE * one;
  if (e.context) {
    const c = e.context.ear.mean;
    const context = ((c.contextFit ?? 1) + (11 - (c.masksSpeech ?? 10)) + (11 - (c.sticksOut ?? 10))) / 3;
    const w = WEIGHTS.withContext;
    return { fit, calm, context, measure: meas, penalties, negatives,
      total: w.fit * fit + w.calm * calm + w.context * context + w.measure * meas - negatives };
  }
  const w = WEIGHTS.isolated;
  return { fit, calm, measure: meas, penalties, negatives, total: w.fit * fit + w.calm * calm + w.measure * meas - negatives };
}

export interface Ranked {
  rank: number;
  path: string;
  label: string;
  verdict: "pick" | "ok" | "reject";
  score: number;
  gates: string[];
  rationale: string;
  breakdown: Score;
  evidence: Evidence;
}

function rationale(e: Evidence, s: Score, failed: string[]): string {
  const heard = e.ear.runs[0]?.sources?.[0] ?? e.ear.runs[0]?.description ?? "";
  const ear = heard ? `; ear: "${heard.replace(/\s+/g, " ").slice(0, 80)}"` : "";
  const unsure = e.ear.agreement.agree ? "" : ` (ear runs disagree, max Δ ${e.ear.agreement.maxDelta})`;
  if (failed.length) return `REJECT: ${failed.join("; ")}${ear}${unsure}`;
  const parts = [`fit ${f1(s.fit)}`, `calm ${f1(s.calm)}`];
  if (s.context !== undefined) parts.push(`in-context ${f1(s.context)} at ${f1(e.context!.levels.relativeDb)} dB vs speech`);
  parts.push(`measure ${f1(s.measure)}${s.penalties.length ? ` (${s.penalties.join(", ")})` : ""}`);
  if (e.ear.matchesNegative.any.length) parts.push(`sounds like: ${e.ear.matchesNegative.any.join(", ")}`);
  if (e.license.class === "by") parts.push("needs credit (CC BY)");
  return `${f2(Math.round(s.total * 100) / 100)}: ${parts.join(", ")}${ear}${unsure}`;
}

export function rankEvidence(role: Role, evidence: Evidence[]): Ranked[] {
  const rows = evidence.map((e) => {
    const failed = gates(role, e), s = scoreEvidence(role, e);
    return { e, failed, s };
  });
  rows.sort((a, b) => (a.failed.length > 0 ? 1 : 0) - (b.failed.length > 0 ? 1 : 0) || b.s.total - a.s.total);
  return rows.map((r, i) => ({
    rank: i + 1,
    path: r.e.path,
    label: r.e.label ?? basename(r.e.path),
    verdict: r.failed.length ? "reject" : i === 0 ? "pick" : "ok",
    score: Math.round(r.s.total * 100) / 100,
    gates: r.failed,
    rationale: rationale(r.e, r.s, r.failed),
    breakdown: r.s,
    evidence: r.e,
  }));
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function reportMarkdown(role: Role, ranked: Ranked[], opts: { generatedAt?: string; note?: string } = {}): string {
  const L: string[] = [];
  L.push(`# SFX ranking: ${role.name}`, "");
  if (opts.generatedAt) L.push(`Generated ${opts.generatedAt} by tools/sfx-mcp (sfx_rank).`, "");
  if (opts.note) L.push(opts.note, "");
  L.push(`**Brief:** ${role.brief}`, "");
  L.push(`**Negatives:** ${role.negatives.length ? role.negatives.map((n) => `"${n}"`).join(", ") : "(none)"}`, "");
  L.push(`**Limits:** audible length <= ${role.maxDuration} s; target level ${role.targetLevelDb} dB vs speech.`, "");
  L.push("**Hard gates:** pitched glide > 3 st; isolated vocalLike >= 6; license not cleared for commercial use; audible length over the limit.", "");
  L.push("**Score:**", "", "```", SCORE_DOC, "```", "");
  L.push("| # | file | verdict | score | fit | annoy | vocal | tonal | pitched / glide | audible s | >300 Hz | vs speech dB | in-context | rationale |");
  L.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of ranked) {
    const e = r.evidence, m = e.measure, a = e.ear.mean;
    const glide = m.pitch.pitched ? `yes / ${m.pitch.glideSemitones !== undefined ? f1(m.pitch.glideSemitones) : "?"} st` : "no";
    L.push(`| ${r.rank} | \`${cell(r.label)}\` | ${r.verdict.toUpperCase()} | ${f2(r.score)} | ${f1(a.fit!)} | ${f1(a.annoyance!)} | ` +
      `${f1(a.vocalLike!)} | ${f1(a.tonal!)} | ${glide} | ${f2(m.audible)} | ${Math.round(100 * m.shareAbove300Hz)}% | ` +
      `${e.context ? f1(e.context.levels.relativeDb) : "-"} | ${r.breakdown.context !== undefined ? f1(r.breakdown.context) : "-"} | ${cell(r.rationale)} |`);
  }
  L.push("");
  for (const r of ranked) {
    const e = r.evidence, m = e.measure;
    L.push(`## ${r.rank}. ${r.label} (${r.verdict.toUpperCase()}, ${f2(r.score)})`, "");
    L.push(`- path: \`${r.path}\``);
    L.push(`- license: ${e.license.label} (${e.license.class}, from ${e.license.source})`);
    if (r.gates.length) L.push(`- failed gates: ${r.gates.join("; ")}`);
    L.push(`- measured: ${f2(m.duration)} s file, onset ${f2(m.onset)} s, audible ${f2(m.audible)} s, tail ${f2(m.tail)} s; ` +
      `peak ${f1(m.peakDb)} dBFS, crest ${f1(m.crestDb)} dB, M max ${f1(m.momentaryMaxLufs)} LUFS; centroid ${Math.round(m.centroidHz)} Hz, ` +
      `${Math.round(100 * m.shareAbove300Hz)}% above 300 Hz; pitched ${m.pitch.pitched ? `yes (voiced ${Math.round(100 * m.pitch.voicedShare)}%, ` +
      `${Math.round(m.pitch.f0Start!)} -> ${Math.round(m.pitch.f0End!)} Hz, glide ${f1(m.pitch.glideSemitones!)} st)` : `no (voiced ${Math.round(100 * m.pitch.voicedShare)}%)`}`);
    for (const n of m.notes) L.push(`- note: ${n}`);
    const ag = e.ear.agreement;
    L.push(`- ear (${e.ear.model}, ${e.ear.runs.length} runs, ${ag.agree ? "agree" : "DISAGREE"}, max Δ ${ag.maxDelta}): ` +
      Object.entries(e.ear.mean).map(([k, v]) => `${k} ${f1(v)}`).join(", ") +
      (e.ear.matchesNegative.any.length ? `; negatives heard: ${e.ear.matchesNegative.any.join(", ")} (both runs: ${e.ear.matchesNegative.both.join(", ") || "none"})` : ""));
    e.ear.runs.forEach((run, i) => L.push(`  - run ${i + 1}: "${run.description}" Sources: ${run.sources.join("; ")}.`));
    if (e.context) {
      const c = e.context, cm = c.ear.mean;
      L.push(`- in context: effect ${f1(c.levels.candidateLufs)} LUFS vs speech ${f1(c.levels.backgroundLufs)} LUFS = ${f1(c.levels.relativeDb)} dB` +
        ` (target ${role.targetLevelDb}); contextFit ${f1(cm.contextFit!)}, masksSpeech ${f1(cm.masksSpeech!)}, sticksOut ${f1(cm.sticksOut!)}` +
        `${c.levels.clipped ? `; the sum would clip (peak ${f1(c.levels.peakDb)} dBFS): the pair was heard ${f1(-c.levels.pairGainDb)} dB down` : ""}`);
      c.ear.runs.forEach((run, i) => L.push(`  - run ${i + 1}: "${run.description}" (heard: ${run.heard ? "yes" : "no"})`));
    }
    L.push(`- rationale: ${r.rationale}`, "");
  }
  return L.join("\n");
}
