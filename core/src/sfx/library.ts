import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";
import { parseNarration } from "../spec/cues.ts";
import type { SfxConfig, SfxPlacement, SfxSound } from "./types.ts";

/** The parts of a raw (just parsed) video spec the SFX layer reads. */
export interface SfxSpecLike {
  meta: { sfx?: unknown };
  sequences: { id: string; beats: { id: string; narration?: string; sfx?: unknown }[] }[];
}

const DEFAULT_LIBRARY = "sfx.yaml";
const DEFAULT_BUS_DB = -8;
const DEFAULT_INFLUENCE = 0.4;
const DURATION_RANGE = [0.5, 30] as const;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const show = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : String(v));

function unknownKey(o: Record<string, unknown>, allowed: readonly string[]): string | undefined {
  return Object.keys(o).find((k) => !allowed.includes(k));
}

/** Library YAML: id -> { prompt, duration?, influence?, normalize? } | { path, normalize? } (path relative to the library file). */
export function loadSfxLibrary(path: string): Record<string, SfxSound> {
  const fail = (msg: string): never => { throw new Error(`sfx library ${path}: ${msg}`); };
  const raw: unknown = parse(readFileSync(path, "utf8")) ?? {};
  if (!isObj(raw)) fail("must map sound ids to entries ({ prompt, duration?, influence? } or { path })");
  const lib: Record<string, SfxSound> = {};
  for (const [id, e] of Object.entries(raw as Record<string, unknown>)) {
    const bad = (msg: string): never => fail(`"${id}" ${msg}`);
    if (!isObj(e)) bad("must be a mapping: { prompt, duration?, influence? } or { path }");
    const entry = e as Record<string, unknown>;
    const extra = unknownKey(entry, ["prompt", "duration", "influence", "path", "normalize"]);
    if (extra) bad(`unknown key "${extra}" (allowed: prompt, duration, influence, path, normalize)`);
    if (("prompt" in entry) === ("path" in entry)) bad("needs exactly one of prompt or path");
    if (entry.normalize !== undefined && typeof entry.normalize !== "boolean") bad(`normalize must be true or false, got ${show(entry.normalize)}`);
    const optOut = entry.normalize === false ? { normalize: false as const } : {};
    if ("path" in entry) {
      if ("duration" in entry || "influence" in entry) bad("duration and influence only apply to prompt sounds");
      if (typeof entry.path !== "string" || entry.path === "") bad("path must be a non-empty string");
      const abs = resolve(dirname(path), entry.path as string);
      if (!existsSync(abs)) bad(`file not found: ${abs}`);
      lib[id] = { path: abs, ...optOut };
      continue;
    }
    if (typeof entry.prompt !== "string" || entry.prompt.trim() === "") bad("prompt must be a non-empty string");
    const { duration, influence = DEFAULT_INFLUENCE } = entry;
    if (duration !== undefined && !(isNum(duration) && duration >= DURATION_RANGE[0] && duration <= DURATION_RANGE[1])) {
      bad(`duration must be a number from ${DURATION_RANGE[0]} to ${DURATION_RANGE[1]} s, got ${show(duration)}`);
    }
    if (!(isNum(influence) && influence >= 0 && influence <= 1)) bad(`influence must be a number from 0 to 1, got ${show(influence)}`);
    lib[id] = duration === undefined
      ? { prompt: entry.prompt as string, influence: influence as number, ...optOut }
      : { prompt: entry.prompt as string, duration: duration as number, influence: influence as number, ...optOut };
  }
  return lib;
}

/**
 * Validates meta.sfx, the library and every beat's `sfx:` placements (all sequences, selected or not), filling
 * placement defaults in place (offset 0, gainDb 0). Undefined when nothing uses SFX and there is no library, so
 * such a spec behaves exactly as before. `at` must be a cue of that same beat.
 */
export function loadSfxConfig(spec: SfxSpecLike, dir: string): SfxConfig | undefined {
  const fail = (msg: string): never => { throw new Error(`video spec: ${msg}`); };
  const meta = spec.meta.sfx ?? {};
  if (!isObj(meta)) fail("meta.sfx must be a mapping: { library?, gainDb? }");
  const m = meta as Record<string, unknown>;
  const extra = unknownKey(m, ["library", "gainDb"]);
  if (extra) fail(`meta.sfx: unknown key "${extra}" (allowed: library, gainDb)`);
  if (m.library !== undefined && (typeof m.library !== "string" || m.library === "")) fail("meta.sfx.library must be a path");
  if (m.gainDb !== undefined && !isNum(m.gainDb)) fail(`meta.sfx.gainDb must be a number, got ${show(m.gainDb)}`);

  const libraryPath = resolve(dir, (m.library as string | undefined) ?? DEFAULT_LIBRARY);
  const hasLibrary = existsSync(libraryPath);
  if (m.library !== undefined && !hasLibrary) fail(`meta.sfx.library not found: ${libraryPath}`);

  const placed = spec.sequences.flatMap((seq) => seq.beats.filter((b) => b.sfx !== undefined && b.sfx !== null));
  if (!hasLibrary) {
    const user = placed.find((b) => !Array.isArray(b.sfx) || b.sfx.length > 0);
    if (user) fail(`beat ${user.id} uses sfx but there is no sfx library at ${libraryPath}`);
    return undefined;
  }

  const library = loadSfxLibrary(libraryPath);
  const ids = Object.keys(library);
  for (const beat of placed) {
    if (!Array.isArray(beat.sfx)) fail(`beat ${beat.id} sfx must be a list of { sound, at?, offset?, gainDb? }`);
    const cues = parseNarration(beat.id, beat.narration ?? "").flatMap((s) => s.cues.map((c) => c.name));
    (beat.sfx as unknown[]).forEach((p, i) => {
      const where = `beat ${beat.id} sfx[${i}]`;
      if (!isObj(p)) fail(`${where} must be a mapping: { sound, at?, offset?, gainDb? }`);
      const pl = p as Record<string, unknown>;
      const k = unknownKey(pl, ["sound", "at", "offset", "gainDb"]);
      if (k) fail(`${where}: unknown key "${k}" (allowed: sound, at, offset, gainDb)`);
      if (typeof pl.sound !== "string" || pl.sound === "") fail(`${where}: sound must be a library id`);
      if (!Object.hasOwn(library, pl.sound as string)) {
        fail(`${where}: unknown sound "${pl.sound}"; ${libraryPath} has: ${ids.join(", ") || "(nothing)"}`);
      }
      if (pl.at !== undefined && !cues.includes(pl.at as string)) {
        fail(`${where}: at "${pl.at}" is not a cue of beat ${beat.id} ` +
          `(${cues.length ? `its cues: ${cues.join(", ")}` : "it has no cues"})`);
      }
      if (pl.offset !== undefined && !isNum(pl.offset)) fail(`${where}: offset must be a number (seconds), got ${show(pl.offset)}`);
      if (pl.gainDb !== undefined && !isNum(pl.gainDb)) fail(`${where}: gainDb must be a number, got ${show(pl.gainDb)}`);
      const placement = pl as unknown as SfxPlacement;
      placement.offset ??= 0;
      placement.gainDb ??= 0;
    });
  }
  return { libraryPath, library, busGainDb: (m.gainDb as number | undefined) ?? DEFAULT_BUS_DB };
}
