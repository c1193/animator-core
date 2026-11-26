// `anim deck icons <deck.yaml>`: a deck's icons in its own palette. <deck dir>/icons.yaml lists them; each is the svg
// of one icon of the Fluent Emoji flat set, fetched through the Iconify helpers of core/src/assets/add.ts (cached
// in <deck dir>/cache/assets, so only the first run needs the network), with every colour it paints in replaced by
// the palette colour icons.yaml gives for it. The layouts inline an svg as it is, fills and all, and set no colour
// on it: a recolour has to be done to the file before the build.
//
// The palette is core/tokens/tokens.css, then core/tokens/deck.css, then the deck's meta.theme (palette.ts). Only
// meta.theme is read from deck.yaml, not the whole deck: the slides may name icon files this run is about to write.
//
// icons.yaml:
//   set: fluent-emoji-flat        optional; the only set taken
//   out: assets/icons             optional; a folder inside the deck folder
//   auto: false                   optional; true gives each colour the yaml leaves out its nearest palette colour
//   icons:
//     - name: bell                <out>/bell.svg
//       from: bell                optional; which icon of the set to fetch, when it is not `name`
//       colors: { "#ffb02e": --deck-marker, "#ff822d": { mix: [--deck-marker, --deck-ink, 0.4] } }
//
// Nothing is written unless every icon can be baked; then a file is written only when its bytes change. The lock
// (assets.lock.json) keys each baked file by its path and records the fetched file's hash and the colour map; the
// register (LICENSES-assets.md) has one row per file, marked modified, and LICENSE-fluent-emoji.txt is copied into
// <out> once from core's copy of the upstream licence.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parse } from "yaml";
import {
  DEFAULT_ALLOWED, LICENSES_FILE, LOCK_FILE, iconifySet, iconifySvg, licenseRow, licensesHeader, lockText, parseAssetId,
  readLock, type IconifySetInfo, type LockEntry,
} from "../assets/add.ts";
import {
  STAGE_SELECTOR, nearestColor, normHex, readPalette, refText, resolveColor, type ColorRef, type Palette,
} from "../assets/palette.ts";

const CORE = resolve(import.meta.dir, "../..");
const ROOT = dirname(CORE);
export const ICONS_FILE = "icons.yaml";
/** The one icon family a deck draws from. */
export const ICON_SET = "fluent-emoji-flat";
export const DEFAULT_OUT = "assets/icons";
/** The palette's core layers, before the deck's meta.theme. */
export const PALETTE_FILES = [join(CORE, "tokens/tokens.css"), join(CORE, "tokens/deck.css")];
/** Core's copy of the upstream Fluent Emoji LICENSE, unchanged; copied beside the baked icons. */
export const FLUENT_LICENSE_TEXT = join(CORE, "kit/assets/LICENSE-fluent-emoji.txt");
export const LICENSE_NAME = "LICENSE-fluent-emoji.txt";
/** The note on each baked file's lock entry and register row. */
export const MODIFIED_NOTE = "modified: recoloured, each colour replaced as icons.yaml maps it";

const TOP_KEYS = ["set", "out", "auto", "icons"];
const ICON_KEYS = ["name", "from", "colors"];
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export class IconsError extends Error {
  override name = "IconsError";
}

export interface IconSpec {
  name: string;
  from: string;
  /** Source colour (#rrggbb) to the reference icons.yaml gives, with the key as it was written. */
  colors: Map<string, { key: string; ref: ColorRef }>;
}

export interface IconsSpec {
  set: string;
  /** Absolute folder the svgs go to, and the same relative to the deck folder (with forward slashes). */
  out: string;
  outRel: string;
  auto: boolean;
  icons: IconSpec[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const show = (v: unknown) => JSON.stringify(v) ?? String(v);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const slash = (p: string) => p.split(sep).join("/");
const quoted = (hexes: Iterable<string>) => [...hexes].map((h) => `"${h}"`).join(", ");

function fail(msg: string): never {
  throw new IconsError(`${ICONS_FILE}: ${msg}`);
}

/** Reads and checks <deck dir>/icons.yaml. Structure only: colour references are resolved by the caller. */
export function readIconsSpec(deckDir: string): IconsSpec {
  const file = join(deckDir, ICONS_FILE);
  if (!existsSync(file)) {
    throw new IconsError(`no ${ICONS_FILE} in ${deckDir}: list the deck's icons there (see "Icons" in core/skills/animtool/DECK.md)`);
  }
  let doc: unknown;
  try {
    doc = parse(readFileSync(file, "utf8"));
  } catch (e) {
    fail(`not valid YAML (a hex colour goes in quotes, "#ffb02e": outside quotes # starts a comment): ${(e as Error).message}`);
  }
  if (!isObj(doc)) fail(`must be a mapping with icons (and optionally set, out, auto), got ${show(doc)}`);
  for (const k of Object.keys(doc)) if (!TOP_KEYS.includes(k)) fail(`unknown key "${k}" (known: ${TOP_KEYS.join(", ")})`);

  const set = doc.set ?? ICON_SET;
  if (set !== ICON_SET) fail(`set: only ${ICON_SET} is taken (a deck draws its icons from one family), got ${show(set)}`);
  const outRaw = doc.out ?? DEFAULT_OUT;
  if (typeof outRaw !== "string" || !outRaw.trim()) fail(`out: must be a folder relative to the deck folder, got ${show(outRaw)}`);
  const out = resolve(deckDir, outRaw);
  const outRel = relative(deckDir, out);
  if (outRel === ".." || outRel.startsWith(`..${sep}`) || isAbsolute(outRel)) {
    fail(`out: must be a folder inside the deck folder, got ${show(outRaw)} (that is ${out})`);
  }
  const auto = doc.auto ?? false;
  if (typeof auto !== "boolean") fail(`auto: must be true or false, got ${show(auto)}`);
  if (!Array.isArray(doc.icons) || doc.icons.length === 0) fail(`icons: must be a list of one or more icons ({ name, from, colors }), got ${show(doc.icons)}`);

  const seen = new Map<string, number>();
  const icons = doc.icons.map((raw, i): IconSpec => {
    const at = `icons[${i + 1}]`;
    if (!isObj(raw)) fail(`${at}: must be a mapping with name, from and colors, got ${show(raw)}`);
    const name = raw.name;
    if (typeof name !== "string" || !NAME.test(name)) {
      fail(`${at}: name must be lowercase letters and digits with single dashes (it becomes <out>/<name>.svg), got ${show(name)}`);
    }
    for (const k of Object.keys(raw)) if (!ICON_KEYS.includes(k)) fail(`${name}: unknown key "${k}" (known: ${ICON_KEYS.join(", ")})`);
    const twin = seen.get(name);
    if (twin !== undefined) fail(`${at}: name "${name}" is given twice (icons[${twin}] has it too)`);
    seen.set(name, i + 1);
    const from = raw.from ?? name;
    try {
      if (typeof from !== "string") throw new Error();
      parseAssetId(`${ICON_SET}:${from}`);
    } catch {
      fail(`${name}: from: ${show(from)} is not an icon name (lowercase letters and digits, joined by - or _)`);
    }
    const colors = new Map<string, { key: string; ref: ColorRef }>();
    const given = raw.colors ?? {};
    if (!isObj(given)) fail(`${name}: colors: must be a mapping of source colour to palette colour ("#ffb02e": --deck-marker), got ${show(given)}`);
    for (const [key, ref] of Object.entries(given)) {
      const hex = normHex(key);
      if (!hex) fail(`${name}: colors: key ${show(key)} is not a hex colour of the icon (#rgb or #rrggbb, in quotes: "#ffb02e")`);
      const dup = colors.get(hex);
      if (dup) fail(`${name}: colors: ${show(dup.key)} and ${show(key)} are the same colour`);
      colors.set(hex, { key, ref: ref as ColorRef });
    }
    return { name, from: from as string, colors };
  });
  return { set: ICON_SET, out, outRel: slash(outRel), auto, icons };
}

/** meta.theme of deck.yaml as an absolute path (or undefined), held to the loader's own rules for it. */
export function deckTheme(deckYaml: string): string | undefined {
  const abs = resolve(deckYaml);
  let doc: unknown;
  try {
    doc = parse(readFileSync(abs, "utf8"));
  } catch (e) {
    throw new IconsError(`deck.yaml: cannot read ${abs}: ${(e as Error).message}`);
  }
  const theme = isObj(doc) && isObj(doc.meta) ? doc.meta.theme : undefined;
  if (theme === undefined || theme === null) return undefined;
  if (typeof theme !== "string") throw new IconsError(`deck.yaml: meta.theme must be a path, got ${show(theme)}`);
  const file = resolve(dirname(abs), theme);
  if (!existsSync(file)) throw new IconsError(`deck.yaml: meta.theme: file not found: ${file}`);
  if (!readFileSync(file, "utf8").includes(STAGE_SELECTOR)) {
    throw new IconsError(`deck.yaml: meta.theme: ${file} must use the selector ${STAGE_SELECTOR} (a bare :root loses to the core tokens)`);
  }
  return file;
}

/** Core's two token files, then the deck's theme, read as one palette; files are named from the repo or the deck. */
export function deckPalette(deckYaml: string): Palette {
  const theme = deckTheme(deckYaml);
  const files = [...PALETTE_FILES, ...(theme ? [theme] : [])];
  return readPalette(files.map((f) => ({
    file: slash(f === theme ? relative(dirname(resolve(deckYaml)), f) : relative(ROOT, f)),
    css: readFileSync(f, "utf8"),
  })));
}

// ---- the colours an svg paints with ----------------------------------------------------------------------------

const PAINT = "fill|stroke|stop-color|flood-color|lighting-color|color";
/** Paint values that are not a colour to replace. */
const KEEP = /^(?:none|transparent|currentcolor|inherit|url\(.*\))$/i;
/** An attribute value in double or single quotes (the other quote may appear inside it). */
const QUOTED = `(?:"([^"]*)"|'([^']*)')`;
/** In one pass, so values come in document order: a <style> element, a style attribute, or a paint attribute. */
const PAINTED = new RegExp(
  `(<style\\b[^>]*>)([\\s\\S]*?)(<\\/style>)|(\\sstyle\\s*=\\s*)${QUOTED}|(\\s(?:${PAINT})\\s*=\\s*)${QUOTED}`, "g");
/** A paint declaration inside CSS text (a style attribute or a <style> element). */
const DECL = new RegExp(`((?:^|[;{])\\s*(?:${PAINT})\\s*:\\s*)([^;}]*)`, "g");

/** Calls `fn` on every paint value (attributes, style attributes, <style> elements) and puts back what it returns. */
function eachPaint(svg: string, fn: (value: string) => string): string {
  const one = (raw: string) => {
    const core = raw.trim();
    return core ? raw.replace(core, () => fn(core)) : raw;
  };
  const decls = (css: string) => css.replace(DECL, (_m, head: string, v: string) => head + one(v));
  return svg.replace(PAINTED, (...m: (string | undefined)[]) => {
    if (m[1] !== undefined) return m[1] + decls(m[2]!) + m[3];
    if (m[4] !== undefined) return m[5] !== undefined ? `${m[4]}"${decls(m[5])}"` : `${m[4]}'${decls(m[6]!)}'`;
    return m[8] !== undefined ? `${m[7]}"${one(m[8])}"` : `${m[7]}'${one(m[9]!)}'`;
  });
}

/** The colours `svg` paints with (#rrggbb, in order of first use), and the paint values that are not hex colours. */
export function paintsOf(svg: string): { colors: string[]; unreadable: string[] } {
  const colors = new Set<string>();
  const unreadable = new Set<string>();
  eachPaint(svg, (v) => {
    if (KEEP.test(v)) return v;
    const hex = normHex(v);
    if (hex) colors.add(hex);
    else unreadable.add(v);
    return v;
  });
  return { colors: [...colors], unreadable: [...unreadable] };
}

/** `svg` with each hex paint value replaced as `map` (keyed #rrggbb) says; other values stay as they are. */
export function recolour(svg: string, map: Map<string, string>): string {
  return eachPaint(svg, (v) => {
    const hex = normHex(v);
    return (hex && map.get(hex)) || v;
  });
}

// ---- the command -------------------------------------------------------------------------------------------------

export interface IconsOpts {
  /** Injected for tests; defaults to global fetch. Only add.ts's helpers call it. */
  fetch?: typeof fetch;
  /** YYYY-MM-DD for the fetched date of a new entry (default: today, local time). */
  today?: string;
  /** The HTTP body cache (default <deck dir>/cache/assets). */
  cacheDir?: string;
}

export interface IconOutcome {
  name: string;
  /** The svg, relative to the deck folder. */
  file: string;
  /** fluent-emoji-flat:<from> */
  id: string;
  written: boolean;
  /** Colours icons.yaml left out that auto gave their nearest palette colour. */
  auto: { from: string; token: string; hex: string }[];
}

export interface IconsResult {
  dir: string;
  out: string;
  icons: IconOutcome[];
  /** Every file this run wrote, relative to the deck folder. */
  written: string[];
  /** For an auto run: the icon entries with every colour pinned, as yaml to paste over them; "" otherwise. */
  pin: string;
}

function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Per icon name, each source colour icons.yaml maps and the #rrggbb it resolves to in `palette`. Throws one error
 * that lists every reference that does not resolve.
 */
export function iconColors(spec: IconsSpec, palette: Palette): Map<string, Map<string, string>> {
  const problems: string[] = [];
  const mapped = new Map<string, Map<string, string>>();
  for (const icon of spec.icons) {
    const m = new Map<string, string>();
    for (const [hex, { key, ref }] of icon.colors) {
      try {
        m.set(hex, resolveColor(palette, ref, `${ICONS_FILE}: ${icon.name}: colors[${show(key)}]`));
      } catch (e) {
        problems.push((e as Error).message);
      }
    }
    mapped.set(icon.name, m);
  }
  if (problems.length) throw new IconsError(problems.join("\n"));
  return mapped;
}

/** Helper errors start "addAssets: "; here they belong to an icon. */
const helperMessage = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^addAssets: /, "");

export async function deckIcons(deckYaml: string, opts: IconsOpts = {}): Promise<IconsResult> {
  const yamlPath = resolve(deckYaml);
  const dir = dirname(yamlPath);
  if (!existsSync(yamlPath)) throw new IconsError(`deck.yaml: cannot read ${yamlPath}: no such file`);
  const spec = readIconsSpec(dir);
  const palette = deckPalette(yamlPath);
  // 1. every colour icons.yaml gives, as hex (no network yet)
  const mapped = iconColors(spec, palette);
  const problems: string[] = [];

  // 2. the set's licence, then each icon's svg (through the cache)
  const net = { fetch: opts.fetch ?? fetch, cacheDir: resolve(opts.cacheDir ?? join(dir, "cache/assets")) };
  let set: IconifySetInfo;
  try {
    set = await iconifySet(spec.set, net);
  } catch (e) {
    throw new IconsError(`${ICONS_FILE}: set ${spec.set}: ${helperMessage(e)}`);
  }
  if (!DEFAULT_ALLOWED.includes(set.license)) {
    throw new IconsError(`${ICONS_FILE}: set ${spec.set} is licensed ${set.license}, which is not in core's allowed list (${DEFAULT_ALLOWED.join(", ")})`);
  }
  const baked: { icon: IconSpec; id: string; url: string; source: string; svg: string; colors: Map<string, string>; auto: IconOutcome["auto"] }[] = [];
  for (const icon of spec.icons) {
    const id = `${spec.set}:${icon.from}`;
    let got;
    try {
      got = await iconifySvg(spec.set, icon.from, net);
    } catch (e) {
      throw new IconsError(`${ICONS_FILE}: ${icon.name}: ${helperMessage(e)}`);
    }
    if (got.missing) {
      problems.push(`${ICONS_FILE}: ${icon.name}: the set has no icon "${icon.from}" (tried ${id}: ${got.url} -> HTTP 404)`);
      continue;
    }
    const source = `${got.svg}\n`;
    const { colors: painted, unreadable } = paintsOf(source);
    const given = mapped.get(icon.name)!;
    if (unreadable.length) {
      problems.push(`${ICONS_FILE}: ${icon.name}: ${id} paints with ${quoted(unreadable)}, which this command cannot map (it maps #rgb and #rrggbb colours)`);
    }
    const unmapped = painted.filter((h) => !given.has(h));
    const unused = [...icon.colors].filter(([h]) => !painted.includes(h)).map(([, c]) => c.key);
    if (unmapped.length && !spec.auto) {
      problems.push(`${ICONS_FILE}: ${icon.name}: ${id} paints with ${quoted(unmapped)}, which colors does not map: give each a token, a hex or { mix: [a, b, t] }, or set auto: true to take the nearest palette colour`);
    }
    if (unused.length) {
      problems.push(`${ICONS_FILE}: ${icon.name}: colors maps ${quoted(unused)}, which ${id} does not paint with (it paints with ${quoted(painted)})`);
    }
    const colors = new Map(given);
    const auto: IconOutcome["auto"] = [];
    if (spec.auto) {
      for (const h of unmapped) {
        const near = nearestColor(palette, h);
        colors.set(h, near.hex);
        auto.push({ from: h, token: near.name, hex: near.hex });
      }
    }
    baked.push({ icon, id, url: got.url, source, svg: recolour(source, colors), colors, auto });
  }
  if (problems.length) throw new IconsError(problems.join("\n"));

  // 3. the files: refuse to overwrite one this command did not write as it stands
  const lockPath = join(dir, LOCK_FILE);
  const lock = await readLock(lockPath);
  const today = opts.today ?? todayLocal();
  const plan: { file: string; abs: string; text: string; entry: LockEntry; outcome: IconOutcome }[] = [];
  for (const b of baked) {
    const file = slash(join(spec.outRel, `${b.icon.name}.svg`));
    const abs = join(dir, file);
    const prev = lock.assets[file];
    if (existsSync(abs)) {
      const now = await readFile(abs, "utf8");
      if (now !== b.svg) {
        if (!prev) problems.push(`${ICONS_FILE}: ${b.icon.name}: ${file} exists and is not in ${LOCK_FILE}, so this command did not write it: move it away or choose another name`);
        else if (sha256(now) !== prev.sha256) problems.push(`${ICONS_FILE}: ${b.icon.name}: ${file} was changed after this command wrote it (its sha256 is not the one in ${LOCK_FILE}): move it away to bake it again`);
      }
    }
    const sourceSha256 = sha256(b.source);
    const same = prev && prev.id === b.id && prev.sourceSha256 === sourceSha256;
    const entry: LockEntry = {
      id: b.id, file, source: b.url, set: set.name, license: set.license, licenseUrl: set.licenseUrl, author: set.author,
      ...(set.authorUrl ? { authorUrl: set.authorUrl } : {}),
      fetched: same ? prev.fetched : today, sha256: sha256(b.svg), note: MODIFIED_NOTE, sourceSha256,
      colors: Object.fromEntries([...b.colors].sort(([x], [y]) => x.localeCompare(y))),
    };
    plan.push({ file, abs, text: b.svg, entry, outcome: { name: b.icon.name, file, id: b.id, written: false, auto: b.auto } });
  }
  if (problems.length) throw new IconsError(problems.join("\n"));

  // 4. write what changed
  const written: string[] = [];
  const put = async (abs: string, text: string) => {
    if (existsSync(abs) && (await readFile(abs, "utf8")) === text) return false;
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text);
    written.push(slash(relative(dir, abs)));
    return true;
  };
  for (const p of plan) {
    p.outcome.written = await put(p.abs, p.text);
    lock.assets[p.file] = p.entry;
  }
  const licence = join(spec.out, LICENSE_NAME);
  if (!existsSync(licence)) {
    await mkdir(spec.out, { recursive: true });
    await copyFile(FLUENT_LICENSE_TEXT, licence);
    written.push(slash(relative(dir, licence)));
  }
  await put(lockPath, lockText(lock));
  const mdPath = join(dir, LICENSES_FILE);
  const md = existsSync(mdPath) ? await readFile(mdPath, "utf8") : licensesHeader(dir);
  const lines = (md.endsWith("\n") ? md.slice(0, -1) : md).split("\n");
  for (const p of plan) {
    const row = licenseRow(dir, p.entry);
    // a row is this file's when its second cell is the file
    const at = lines.findIndex((l) => l.startsWith("| ") && l.split(" | ")[1] === p.file);
    if (at < 0) lines.push(row);
    else lines[at] = row;
  }
  await put(mdPath, `${lines.join("\n")}\n`);

  return {
    dir, out: spec.out, icons: plan.map((p) => p.outcome), written,
    pin: pinText(spec, baked.map((b) => ({ icon: b.icon, auto: b.auto }))),
  };
}

/** The entries of icons that auto completed, every colour written out, to paste over those entries. */
function pinText(spec: IconsSpec, done: { icon: IconSpec; auto: IconOutcome["auto"] }[]): string {
  const out: string[] = [];
  for (const { icon, auto } of done) {
    if (!auto.length) continue;
    const pairs: [string, ColorRef][] = [...[...icon.colors].map(([h, c]): [string, ColorRef] => [h, c.ref]), ...auto.map((a): [string, ColorRef] => [a.from, a.token])];
    pairs.sort(([a], [b]) => a.localeCompare(b));
    out.push(`  - name: ${icon.name}`);
    if (icon.from !== icon.name) out.push(`    from: ${icon.from}`);
    out.push(`    colors: { ${pairs.map(([h, r]) => `"${h}": ${refText(r)}`).join(", ")} }`);
  }
  return out.length ? `${out.join("\n")}\n` : "";
}
