// Freesound APIv2 (https://freesound.org/docs/api/): text search with audio descriptors, and HQ preview download.
// Checked against the docs on 2026-11-16: search is GET /apiv2/search/; descriptors are flat sound fields requested
// through `fields` (brightness, hardness, ... — no "ac_analysis" object any more); license is a name ("Attribution",
// "Attribution NonCommercial", "Creative Commons 0"); token auth is the header "Authorization: Token <key>".
// Original-file download needs OAuth2, so we fetch the HQ mp3 preview (~128 kbps), fine for short SFX.
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const API = "https://freesound.org/apiv2";

/** Sound fields we ask for (`fields` replaces the defaults, so every one is listed). */
export const FREESOUND_FIELDS = ["id", "name", "tags", "description", "license", "duration", "avg_rating", "num_ratings",
  "num_downloads", "username", "url", "previews"] as const;

/** Audio descriptors (Essentia / AudioCommons timbral models). Timbral ones are 0-100; null when not analysed. */
export const FREESOUND_DESCRIPTORS = ["brightness", "hardness", "depth", "roughness", "warmth", "sharpness", "boominess",
  "loudness", "single_event", "reverbness", "pitch", "pitch_salience", "pitch_confidence", "pitch_min", "pitch_max",
  "spectral_centroid", "spectral_flatness", "log_attack_time", "duration_effective", "tonality", "tonality_confidence"] as const;

export type LicenseClass = "cc0" | "by" | "nc" | "other" | "unknown";

/** A Freesound license (name or Creative Commons URL) -> class. Only cc0 and by are safe for monetised use. */
export function classifyLicense(license: string | undefined | null): LicenseClass {
  if (!license) return "unknown";
  const l = license.toLowerCase();
  if (l.includes("noncommercial") || l.includes("non-commercial") || /\/by-nc/.test(l)) return "nc";
  if (l === "creative commons 0" || l.includes("publicdomain/zero") || l === "cc0") return "cc0";
  if (l === "attribution" || /^attribution( \d|$)/.test(l) || /\/licenses\/by\//.test(l)) return "by";
  return "other";
}

export const commercialOk = (c: LicenseClass) => c === "cc0" || c === "by";

/**
 * A readable license: the live API returns Creative Commons URLs (e.g. http://creativecommons.org/licenses/by/4.0/),
 * the docs list names ("Attribution"); both become "CC BY 4.0"-style labels.
 */
export function licenseLabel(license: string): string {
  const m = /creativecommons\.org\/(?:licenses|publicdomain)\/([a-z+-]+)\/([\d.]+)/i.exec(license);
  if (m) return m[1]!.toLowerCase() === "zero" ? `CC0 ${m[2]}` : m[1]!.toLowerCase() === "sampling+" ? `Sampling+ ${m[2]}` : `CC ${m[1]!.toUpperCase()} ${m[2]}`;
  return ({ "creative commons 0": "CC0", attribution: "CC BY", "attribution noncommercial": "CC BY-NC" } as Record<string, string>)[license.toLowerCase()] ?? license;
}

export interface FreesoundDeps {
  fetch?: typeof fetch;
  /** returns the API key or throws (readCredential("freesound")) */
  apiKey: () => string;
  now?: () => Date;
}

/** How to get a key: shown whenever there is none. */
export function missingKeyMessage(where = "credential/.freesound"): string {
  return [
    "freesound: no API key.",
    "To get one: 1) register (free) at https://freesound.org/home/register/ ;",
    "2) apply for an API credential at https://freesound.org/apiv2/apply (any app name/description) and copy the",
    "'Client secret/Api key' value;",
    `3) save it as a line API_KEY=<key> in ${where} (core readCredential("freesound"); ANIMTOOL_CREDENTIAL_DIR`,
    "overrides the folder). The key is only ever sent in the Authorization header, never printed.",
  ].join(" ");
}

function key(deps: FreesoundDeps): string {
  try {
    return deps.apiKey();
  } catch (e) {
    const where = /file not found: (.+)$/.exec(String((e as Error).message ?? e))?.[1]
      ?? /in (\S+\.freesound)/.exec(String((e as Error).message ?? e))?.[1];
    throw new Error(missingKeyMessage(where));
  }
}

async function api(deps: FreesoundDeps, path: string, params: URLSearchParams): Promise<unknown> {
  const apiKey = key(deps);
  const url = `${API}${path}?${params}`;
  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(url, { headers: { authorization: `Token ${apiKey}`, accept: "application/json" } });
  } catch (e) {
    throw new Error(`freesound: network error: ${(e instanceof Error ? e.message : String(e)).split(apiKey).join("***")}`);
  }
  if (!res.ok) {
    const body = (await res.text()).split(apiKey).join("***").slice(0, 300);
    const hint = res.status === 401 ? " (key rejected: check credential/.freesound)" : res.status === 429 ? " (rate limited)" : "";
    throw new Error(`freesound: HTTP ${res.status}${hint}: ${body}`);
  }
  return res.json();
}

export interface SearchArgs {
  query: string;
  /** max duration (s), default 1.5 */
  maxDuration?: number;
  /** cc0: only CC0; commercial (default): CC0 or Attribution; any: no license filter (results still flagged) */
  license?: "cc0" | "commercial" | "any";
  sort?: "score" | "rating_desc" | "downloads_desc";
  /** default 15, max 150 */
  pageSize?: number;
}

export function buildSearchParams(a: SearchArgs): URLSearchParams {
  const license = a.license ?? "commercial";
  const filter = [`duration:[0 TO ${a.maxDuration ?? 1.5}]`];
  // allow-list rather than a negation: the OR form is the documented filter syntax
  if (license === "cc0") filter.push('license:"Creative Commons 0"');
  else if (license === "commercial") filter.push('license:("Creative Commons 0" OR "Attribution")');
  return new URLSearchParams({
    query: a.query,
    filter: filter.join(" "),
    sort: a.sort ?? "score",
    page_size: String(Math.max(1, Math.min(150, a.pageSize ?? 15))),
    fields: [...FREESOUND_FIELDS, ...FREESOUND_DESCRIPTORS].join(","),
  });
}

export interface FoundSound {
  id: number;
  name: string;
  tags: string[];
  description: string;
  license: string;
  /** e.g. "CC0 1.0", "CC BY 4.0" */
  licenseLabel: string;
  licenseClass: LicenseClass;
  commercialOk: boolean;
  duration: number;
  avg_rating: number;
  num_ratings: number;
  num_downloads: number;
  username: string;
  url: string;
  previewHqMp3?: string;
  /** the descriptors Freesound has for this sound (missing ones left out) */
  descriptors: Record<string, number | boolean | string>;
  /** credit line for CC-BY use */
  attribution: string;
}

type Raw = Record<string, unknown>;
const truncate = (s: string, n = 240) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

export function attributionLine(name: string, username: string, url: string, license: string): string {
  return `"${name}" by ${username} (${url}), ${licenseLabel(license)}, via Freesound`;
}

function parseSound(r: Raw): FoundSound {
  const license = String(r.license ?? "");
  const cls = classifyLicense(license);
  const descriptors: FoundSound["descriptors"] = {};
  for (const d of FREESOUND_DESCRIPTORS) {
    const v = r[d];
    if (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v !== "")) descriptors[d] = v;
  }
  const previews = (r.previews ?? {}) as Record<string, string>;
  const name = String(r.name ?? ""), username = String(r.username ?? ""), url = String(r.url ?? "");
  return {
    id: Number(r.id),
    name,
    tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
    description: truncate(String(r.description ?? "").replace(/\s+/g, " ").trim()),
    license,
    licenseLabel: licenseLabel(license),
    licenseClass: cls,
    commercialOk: commercialOk(cls),
    duration: Number(r.duration ?? 0),
    avg_rating: Number(r.avg_rating ?? 0),
    num_ratings: Number(r.num_ratings ?? 0),
    num_downloads: Number(r.num_downloads ?? 0),
    username,
    url,
    previewHqMp3: previews["preview-hq-mp3"],
    descriptors,
    attribution: attributionLine(name, username, url, license),
  };
}

export async function searchFreesound(a: SearchArgs, deps: FreesoundDeps): Promise<{ count: number; results: FoundSound[] }> {
  const j = (await api(deps, "/search/", buildSearchParams(a))) as { count?: number; results?: Raw[] };
  return { count: Number(j.count ?? 0), results: (j.results ?? []).map(parseSound) };
}

export interface FetchArgs { id: number; dir: string }

export interface FetchedSound {
  path: string;
  sidecar: string;
  sound: FoundSound;
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "sound";

/** Downloads the HQ mp3 preview into dir and writes <file>.json (license, author, URL, attribution). */
export async function fetchFreesound(a: FetchArgs, deps: FreesoundDeps): Promise<FetchedSound> {
  if (!Number.isInteger(a.id) || a.id <= 0) throw new Error(`freesound: id must be a positive integer, got ${a.id}`);
  const raw = (await api(deps, `/sounds/${a.id}/`, new URLSearchParams({
    fields: [...FREESOUND_FIELDS, ...FREESOUND_DESCRIPTORS].join(","),
  }))) as Raw;
  const sound = parseSound(raw);
  if (!sound.previewHqMp3) throw new Error(`freesound: sound ${a.id} has no preview-hq-mp3`);
  // previews are public CDN files: no Authorization header goes there
  const res = await (deps.fetch ?? fetch)(sound.previewHqMp3);
  if (!res.ok) throw new Error(`freesound: preview download HTTP ${res.status} for sound ${a.id}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0) throw new Error(`freesound: empty preview for sound ${a.id}`);

  await mkdir(a.dir, { recursive: true });
  const path = join(a.dir, `freesound-${a.id}-${slug(sound.name)}.mp3`);
  const tmp = `${path}.tmp-${randomUUID()}`;
  try {
    await Bun.write(tmp, bytes);
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
  const sidecar = `${path}.json`;
  await Bun.write(sidecar, JSON.stringify({
    source: "freesound",
    id: sound.id,
    name: sound.name,
    username: sound.username,
    url: sound.url,
    license: sound.license,
    licenseLabel: sound.licenseLabel,
    licenseClass: sound.licenseClass,
    commercialOk: sound.commercialOk,
    attribution: sound.attribution,
    preview: true,
    previewUrl: sound.previewHqMp3,
    duration: sound.duration,
    tags: sound.tags,
    descriptors: sound.descriptors,
    fetchedAt: (deps.now ?? (() => new Date()))().toISOString(),
  }, null, 2));
  return { path, sidecar, sound };
}
