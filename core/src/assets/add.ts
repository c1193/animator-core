// addAssets(projectDir, ids): fetch icons/emoji into <project>/assets with provenance.
//   "<prefix>:<name>"   any Iconify set (https://api.iconify.design/<prefix>/<name>.svg); the set's
//                       license/author come from /collections?prefixes=<prefix>
//   "fluent-3d:<name>"  Fluent Emoji 3D PNG from github.com/microsoft/fluentui-emoji (raw paths);
//                       the repo LICENSE is fetched and verified (MIT) before the first download
// Writes <project>/assets.lock.json (source URL, license, author, fetched date, sha256) and appends
// one row per new asset to <project>/LICENSES-assets.md. Node side (not browser code).
// The cached GET, the Iconify set lookup and the svg fetch are exported on their own: `anim deck icons`
// (core/src/deck/icons.ts) fetches through them and keeps its recoloured files in the same lock and register.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";

export const ICONIFY_API = "https://api.iconify.design";
export const FLUENT_REPO_RAW = "https://raw.githubusercontent.com/microsoft/fluentui-emoji/main";
export const FLUENT_LICENSE_URL = `${FLUENT_REPO_RAW}/LICENSE`;
export const LOCK_FILE = "assets.lock.json";
export const LICENSES_FILE = "LICENSES-assets.md";

/** Licenses an asset may carry without an explicit opt-in (spec §6.6: commercial use allowed). */
export const DEFAULT_ALLOWED = ["MIT", "ISC", "Apache-2.0", "CC0-1.0", "CC-BY-4.0", "CC-BY-3.0", "OFL-1.1", "BSD-2-Clause", "BSD-3-Clause"];

export interface LockEntry {
  id: string;
  /** Relative to the project dir. */
  file: string;
  source: string;
  set: string;
  license: string;
  licenseUrl: string;
  author: string;
  authorUrl?: string;
  fetched: string;
  sha256: string;
  note?: string;
  /** A modified copy (a recoloured icon): the sha256 of the source before the change (trimmed, one final newline). */
  sourceSha256?: string;
  /** A recoloured icon: each colour of the fetched file and the colour written in its place (#rrggbb). */
  colors?: Record<string, string>;
}

export interface LicenseCheck { url: string; spdx: string; holder: string; checked: string; sha256: string }

export interface AssetsLock {
  version: 1;
  assets: Record<string, LockEntry>;
  licenseChecks: Record<string, LicenseCheck>;
}

export interface AddAssetsOpts {
  /** Injected for tests; defaults to global fetch. */
  fetch?: typeof fetch;
  /** YYYY-MM-DD recorded as the fetched/checked date (default: today, local time). */
  today?: string;
  /** HTTP body cache shared across projects (default <project>/cache/assets, git-ignored). */
  cacheDir?: string;
  /** Extra SPDX ids to accept on top of DEFAULT_ALLOWED. */
  allowLicenses?: string[];
}

export interface AddAssetsResult { added: LockEntry[]; skipped: string[]; lock: AssetsLock }

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Parses "<prefix>:<name>"; Iconify prefixes/names are lowercase kebab, fluent-3d names may hold spaces. */
export function parseAssetId(id: string): { prefix: string; name: string } {
  const i = id.indexOf(":");
  const prefix = id.slice(0, i).trim();
  const name = id.slice(i + 1).trim();
  if (i <= 0 || !name) throw new Error(`addAssets: bad id ${JSON.stringify(id)} (want prefix:name)`);
  if (prefix === "fluent-3d") {
    if (!/^[A-Za-z0-9][A-Za-z0-9 _'.&-]*$/.test(name)) throw new Error(`addAssets: bad fluent-3d name ${JSON.stringify(name)}`);
  } else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(prefix) || !/^[a-z0-9]+([-_][a-z0-9]+)*$/.test(name)) {
    throw new Error(`addAssets: bad Iconify id ${JSON.stringify(id)}`);
  }
  return { prefix, name };
}

/** Fluent 3D folder + file candidates: "office-building" → "Office building/3D/office_building_3d.png". */
export function fluent3dCandidates(name: string): string[] {
  const words = name.includes(" ") ? name.split(/\s+/) : name.split("-");
  const folder = name.includes(" ") ? name : [words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1), ...words.slice(1)].join(" ");
  const snake = words.map((w) => w.toLowerCase()).join("_");
  const enc = encodeURIComponent(folder);
  return [
    `${FLUENT_REPO_RAW}/assets/${enc}/3D/${snake}_3d.png`,
    // skin-tone emoji keep their default tone one level down
    `${FLUENT_REPO_RAW}/assets/${enc}/Default/3D/${snake}_3d_default.png`,
  ];
}

export async function readLock(path: string): Promise<AssetsLock> {
  if (!existsSync(path)) return { version: 1, assets: {}, licenseChecks: {} };
  const j = JSON.parse(await readFile(path, "utf8")) as AssetsLock;
  return { version: 1, assets: j.assets ?? {}, licenseChecks: j.licenseChecks ?? {} };
}

/** The lock file's text: entries sorted by key, two-space JSON, a final newline. */
export function lockText(lock: AssetsLock): string {
  const sorted: AssetsLock = {
    version: 1,
    assets: Object.fromEntries(Object.entries(lock.assets).sort(([a], [b]) => a.localeCompare(b))),
    licenseChecks: lock.licenseChecks,
  };
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export function licensesHeader(projectDir: string): string {
  return `# Asset license register (${basename(resolve(projectDir))})

Written by \`addAssets()\` (core/src/assets) and \`anim deck icons\`. One row per asset fetched into \`assets/\`; provenance and hashes are in \`${LOCK_FILE}\`.
Spec §6.6: every asset used in the clip is listed with its source, license and check date. Brand logos are trademarks: a file license is not a trademark grant.

| id | file | source | license | author | fetched |
|---|---|---|---|---|---|
`;
}

export const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** One register row: the licence cell carries the licence URL and the entry's note (a modification, a check). */
export function licenseRow(projectDir: string, e: LockEntry): string {
  const dir = resolve(projectDir);
  const lic = `${e.license}${e.licenseUrl ? ` (${e.licenseUrl})` : ""}${e.note ? `; ${e.note}` : ""}`;
  return `| ${mdCell(e.id)} | ${mdCell(relative(dir, join(dir, e.file)))} | ${mdCell(e.source)} | ${mdCell(lic)} | ${mdCell(e.author)} | ${e.fetched} |`;
}

/** Where a GET of `url` is kept in an HTTP body cache: the sha256 of the URL, as a file name. */
export const cachePath = (cacheDir: string, url: string) => join(cacheDir, sha256(url));

export type CachedGet = { ok: true; body: Uint8Array } | { ok: false; status: number };

/** GET with a body cache keyed by URL. Non-2xx responses are never cached. */
export async function cachedGet(url: string, o: { fetch: typeof fetch; cacheDir: string }): Promise<CachedGet> {
  const cpath = cachePath(o.cacheDir, url);
  if (existsSync(cpath)) return { ok: true, body: new Uint8Array(await readFile(cpath)) };
  const res = await o.fetch(url);
  if (!res.ok) return { ok: false, status: res.status };
  const body = new Uint8Array(await res.arrayBuffer());
  await mkdir(o.cacheDir, { recursive: true });
  await writeFile(cpath, body);
  return { ok: true, body };
}

export interface IconifySetInfo { name: string; license: string; licenseUrl: string; author: string; authorUrl?: string }

/** An Iconify set's name, SPDX licence and author, from the API's collections endpoint (through the cache). */
export async function iconifySet(prefix: string, o: { fetch: typeof fetch; cacheDir: string }): Promise<IconifySetInfo> {
  const url = `${ICONIFY_API}/collections?prefixes=${encodeURIComponent(prefix)}`;
  const r = await cachedGet(url, o);
  if (!r.ok) throw new Error(`addAssets: ${url} -> HTTP ${r.status}`);
  const info = (JSON.parse(new TextDecoder().decode(r.body)) as Record<string, {
    name?: string; author?: { name?: string; url?: string }; license?: { title?: string; spdx?: string; url?: string };
  }>)[prefix];
  if (!info) throw new Error(`addAssets: Iconify has no icon set "${prefix}"`);
  const meta: IconifySetInfo = {
    name: info.name ?? prefix,
    license: info.license?.spdx ?? "",
    licenseUrl: info.license?.url ?? "",
    author: info.author?.name ?? "",
    authorUrl: info.author?.url,
  };
  if (!meta.license) throw new Error(`addAssets: icon set "${prefix}" has no SPDX license in Iconify metadata (${info.license?.title ?? "none"})`);
  return meta;
}

/** The URL Iconify serves `<prefix>:<name>` at as an svg. */
export const iconifySvgUrl = (prefix: string, name: string) => `${ICONIFY_API}/${prefix}/${name}.svg`;

/**
 * One icon's svg markup, trimmed, through the cache. `missing` is true when the API answers 404 (the set has no
 * such icon); any other failure, or a body that is not a plain <svg> (a script, foreignObject or an on* handler),
 * throws.
 */
export async function iconifySvg(prefix: string, name: string, o: { fetch: typeof fetch; cacheDir: string }):
  Promise<{ url: string; svg: string; missing: false } | { url: string; missing: true }> {
  const url = iconifySvgUrl(prefix, name);
  const r = await cachedGet(url, o);
  if (!r.ok) {
    if (r.status === 404) return { url, missing: true };
    throw new Error(`addAssets: ${url} -> HTTP ${r.status}`);
  }
  const svg = new TextDecoder().decode(r.body).trim();
  if (!svg.startsWith("<svg") || /<script|<foreignObject|\son[a-z]+=/i.test(svg)) throw new Error(`addAssets: ${url} did not return a clean <svg>`);
  return { url, svg, missing: false };
}

export async function addAssets(projectDir: string, ids: string[], opts: AddAssetsOpts = {}): Promise<AddAssetsResult> {
  const dir = resolve(projectDir);
  if (!existsSync(dir)) throw new Error(`addAssets: project dir not found: ${dir}`);
  const doFetch = opts.fetch ?? fetch;
  const today = opts.today ?? todayLocal();
  const cacheDir = resolve(opts.cacheDir ?? join(dir, "cache/assets"));
  const allowed = new Set([...DEFAULT_ALLOWED, ...(opts.allowLicenses ?? [])]);
  const lockPath = join(dir, LOCK_FILE);
  const lock = await readLock(lockPath);
  const net = { fetch: doFetch, cacheDir };
  const get = (url: string) => cachedGet(url, net);
  const collections = new Map<string, IconifySetInfo>();
  const setOf = async (prefix: string) => {
    const hit = collections.get(prefix) ?? await iconifySet(prefix, net);
    collections.set(prefix, hit);
    return hit;
  };

  async function fluentLicense(): Promise<LicenseCheck> {
    const known = lock.licenseChecks["fluent-3d"];
    if (known) return known;
    const r = await get(FLUENT_LICENSE_URL);
    if (!r.ok) throw new Error(`addAssets: cannot verify Fluent Emoji license: ${FLUENT_LICENSE_URL} -> HTTP ${r.status}`);
    const text = new TextDecoder().decode(r.body);
    const mit = /MIT License/.test(text) && /Permission is hereby granted, free of charge/.test(text);
    const holder = text.match(/Copyright \(c\)\s*([^\n]+?)\.?\s*$/m)?.[1]?.trim() ?? "";
    if (!mit || !holder) throw new Error(`addAssets: ${FLUENT_LICENSE_URL} is not the expected MIT license text; refusing Fluent 3D assets`);
    const check: LicenseCheck = { url: FLUENT_LICENSE_URL, spdx: "MIT", holder, checked: today, sha256: sha256(r.body) };
    lock.licenseChecks["fluent-3d"] = check;
    return check;
  }

  const added: LockEntry[] = [];
  const skipped: string[] = [];
  for (const raw of ids) {
    const { prefix, name } = parseAssetId(raw);
    const id = `${prefix}:${name}`;
    const prev = lock.assets[id];
    if (prev && existsSync(join(dir, prev.file))) {
      skipped.push(id);
      continue;
    }
    let entry: LockEntry;
    if (prefix === "fluent-3d") {
      const lic = await fluentLicense();
      let found: { url: string; body: Uint8Array } | undefined;
      const tried: string[] = [];
      for (const url of fluent3dCandidates(name)) {
        tried.push(url);
        const r = await get(url);
        if (r.ok) { found = { url, body: r.body }; break; }
        if (r.status !== 404) throw new Error(`addAssets: ${url} -> HTTP ${r.status}`);
      }
      if (!found) throw new Error(`addAssets: no Fluent 3D PNG for "${name}"; tried:\n  ${tried.join("\n  ")}`);
      const b = found.body;
      if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) throw new Error(`addAssets: ${found.url} is not a PNG`);
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const file = join("assets", "fluent-3d", `${slug}.png`);
      await mkdir(dirname(join(dir, file)), { recursive: true });
      await writeFile(join(dir, file), b);
      entry = {
        id, file, source: found.url, set: "Fluent Emoji 3D", license: lic.spdx,
        licenseUrl: "https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE",
        author: lic.holder, authorUrl: "https://github.com/microsoft/fluentui-emoji",
        fetched: today, sha256: sha256(b), note: `repo LICENSE verified ${lic.checked} (sha256 ${lic.sha256.slice(0, 12)})`,
      };
    } else {
      const set = await setOf(prefix);
      if (!allowed.has(set.license)) {
        throw new Error(`addAssets: ${id} is licensed ${set.license}, not in the allowed list (${[...allowed].join(", ")}); pass allowLicenses to opt in`);
      }
      const r = await iconifySvg(prefix, name, net);
      if (r.missing) throw new Error(`addAssets: ${r.url} -> HTTP 404 (no such icon)`);
      const { url, svg } = r;
      const file = join("assets", "icons", prefix, `${name}.svg`);
      await mkdir(dirname(join(dir, file)), { recursive: true });
      await writeFile(join(dir, file), `${svg}\n`);
      entry = {
        id, file, source: url, set: set.name, license: set.license, licenseUrl: set.licenseUrl,
        author: set.author, ...(set.authorUrl ? { authorUrl: set.authorUrl } : {}), fetched: today, sha256: sha256(`${svg}\n`),
      };
    }
    lock.assets[id] = entry;
    added.push(entry);
  }

  const text = lockText(lock);
  await writeFile(lockPath, text);

  if (added.length) {
    const mdPath = join(dir, LICENSES_FILE);
    let md = existsSync(mdPath) ? await readFile(mdPath, "utf8") : licensesHeader(dir);
    if (!md.endsWith("\n")) md += "\n";
    for (const e of added) {
      // a row is this asset's when it names the same id and the same file (a recoloured copy has a row of its own)
      if (md.includes(`| ${mdCell(e.id)} | ${mdCell(relative(dir, join(dir, e.file)))} |`)) continue;
      md += `${licenseRow(dir, e)}\n`;
    }
    await writeFile(mdPath, md);
  }
  return { added, skipped, lock: JSON.parse(text) as AssetsLock };
}
