// Colour tokens outside the browser. The kit writes var(--token) and color-mix(in oklab, …) and lets the browser
// resolve them; a file baked ahead of time (a recoloured icon) needs the same answers as plain hex. readPalette()
// collects the custom properties that CSS files declare for the stage selector, a later file overriding an earlier
// one as the cascade would; resolveColor() turns a reference (a token, a hex, or a mix of two references) into
// #rrggbb; nearestColor() finds the closest token by distance in OKLab.
// Only literal hex values are colours here: a token whose value is var(), color-mix() or anything else is an error
// when a reference reaches it, never a guess. Node side, no DOM.

/** The one selector deck tokens are declared under (tokens.css, deck.css and a deck theme alike). */
export const STAGE_SELECTOR = ':root[data-aspect="16:9"]';

export interface PaletteEntry {
  /** The custom property, with its two dashes. */
  name: string;
  /** Its declared value, trimmed. */
  value: string;
  /** The file it was read from (its last declaration wins). */
  file: string;
  /** Index of that file in the list given to readPalette: a higher layer was declared later. */
  layer: number;
  /** Position of the declaration in that file, counted over every custom property of the stage selector. */
  order: number;
}

export interface Palette {
  entries: Map<string, PaletteEntry>;
  /** The files read, in order (for messages). */
  files: string[];
}

/** A colour reference as icons.yaml writes it: "--token", "#rgb" / "#rrggbb", or { mix: [a, b, t] }. */
export type ColorRef = string | { mix: [ColorRef, ColorRef, number] };

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const normSelector = (s: string) => s.replace(/'/g, '"').replace(/\s+/g, " ").trim();

/**
 * The custom properties of the stage selector in `sources`, read in order: a property declared again (later in the
 * same file, or in a later file) takes the new value. Rules under other selectors are not read. A selector list
 * that includes the stage selector counts (tokens.css shares one block between the two aspects).
 */
export function readPalette(sources: { file: string; css: string }[]): Palette {
  const entries = new Map<string, PaletteEntry>();
  sources.forEach(({ file, css }, layer) => {
    let order = 0;
    for (const m of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!m[1]!.split(",").map(normSelector).includes(STAGE_SELECTOR)) continue;
      for (const part of m[2]!.split(";")) {
        const i = part.indexOf(":");
        const name = part.slice(0, i).trim();
        if (i < 0 || !name.startsWith("--")) continue;
        entries.set(name, { name, value: part.slice(i + 1).trim(), file, layer, order: order++ });
      }
    }
  });
  return { entries, files: sources.map((s) => s.file) };
}

/** "#abc" or "#AABBCC" as "#aabbcc"; null for anything that is not a 3- or 6-digit hex colour. */
export function normHex(s: string): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return `#${h.length === 3 ? [...h].map((c) => c + c).join("") : h}`;
}

const show = (v: unknown) => JSON.stringify(v) ?? String(v);

/**
 * `ref` as #rrggbb. `where` starts every message (the caller names the file, the icon and the key). A token must be
 * declared in the palette with a literal hex value; a mix is { mix: [a, b, t] } with a and b references themselves
 * and t from 0 to 1, the share of b (as kit mixVar(a, b, t) writes color-mix), mixed in OKLab.
 */
export function resolveColor(p: Palette, ref: unknown, where: string): string {
  return oklabToHex(lab(p, ref, where));
}

function lab(p: Palette, ref: unknown, where: string): [number, number, number] {
  if (ref === null || ref === undefined) {
    throw new Error(`${where}: no colour given (a hex written without quotes is a yaml comment: write "#2e6db4")`);
  }
  if (typeof ref === "string" && ref.startsWith("--")) {
    const e = p.entries.get(ref);
    if (!e) throw new Error(`${where}: unknown token ${ref} (not declared under ${STAGE_SELECTOR} in ${p.files.join(", ")})`);
    const hex = normHex(e.value);
    if (!hex) throw new Error(`${where}: ${ref} is ${show(e.value)} in ${e.file}, not a literal colour (#rgb or #rrggbb)`);
    return hexToOklab(hex);
  }
  if (typeof ref === "string" && ref.trim().startsWith("#")) {
    const hex = normHex(ref);
    if (!hex) throw new Error(`${where}: ${show(ref)} is not a hex colour (#rgb or #rrggbb)`);
    return hexToOklab(hex);
  }
  if (ref && typeof ref === "object" && !Array.isArray(ref) && "mix" in ref) {
    const extra = Object.keys(ref).filter((k) => k !== "mix");
    const m = (ref as { mix: unknown }).mix;
    if (extra.length || !Array.isArray(m) || m.length !== 3) {
      throw new Error(`${where}: a mix is { mix: [a, b, t] }: two colours and the share of the second, got ${show(ref)}`);
    }
    const t = m[2];
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t > 1) {
      throw new Error(`${where}: mix t must be a number from 0 to 1 (the share of the second colour), got ${show(t)}`);
    }
    return mixLab(lab(p, m[0], `${where}: mix[0]`), lab(p, m[1], `${where}: mix[1]`), t);
  }
  throw new Error(`${where}: ${show(ref)} is not a colour: give a token (--name), a hex ("#rrggbb") or { mix: [a, b, t] }`);
}

/**
 * The closest palette colour to `hex` in OKLab. Several tokens often hold one value; a tie goes to the one declared
 * last (a later file, then a later line), so a deck token (deck.css, the theme) is named before the kit's.
 */
export function nearestColor(p: Palette, hex: string): { name: string; hex: string; distance: number } {
  const [L, A, B] = hexToOklab(hex);
  let best: { e: PaletteEntry; hex: string; d: number } | undefined;
  for (const e of p.entries.values()) {
    const h = normHex(e.value);
    if (!h) continue;
    const [l, a, b] = hexToOklab(h);
    const d = Math.hypot(l - L, a - A, b - B);
    const closer = !best || d < best.d - 1e-12;
    const tie = !!best && Math.abs(d - best.d) <= 1e-12 && (e.layer > best.e.layer || (e.layer === best.e.layer && e.order > best.e.order));
    if (closer || tie) best = { e, hex: h, d };
  }
  if (!best) throw new Error(`the palette (${p.files.join(", ")}) has no literal colour to choose from`);
  return { name: best.e.name, hex: best.hex, distance: best.d };
}

/** A reference written back as yaml flow text: tokens bare, hex quoted, a mix as { mix: [a, b, t] }. */
export function refText(ref: ColorRef): string {
  if (typeof ref === "string") return ref.startsWith("--") ? ref : JSON.stringify(ref);
  return `{ mix: [${refText(ref.mix[0])}, ${refText(ref.mix[1])}, ${ref.mix[2]}] }`;
}

// ---- OKLab (Björn Ottosson's sRGB matrices) ----------------------------------------------------------------------

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** #rrggbb (or #rgb) to OKLab [L, a, b], L from 0 to 1. */
export function hexToOklab(hex: string): [number, number, number] {
  const h = normHex(hex);
  if (!h) throw new Error(`hexToOklab: ${show(hex)} is not a hex colour`);
  const n = Number.parseInt(h.slice(1), 16);
  const r = toLinear(((n >> 16) & 255) / 255);
  const g = toLinear(((n >> 8) & 255) / 255);
  const b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab back to #rrggbb; channels outside sRGB are clipped, then rounded to 8 bits. */
export function oklabToHex([L, A, B]: [number, number, number]): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, c))))) * 255).toString(16).padStart(2, "0")).join("")}`;
}

const mixLab = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Two hex colours mixed in OKLab, `t` the share of the second (0: a, 1: b), as #rrggbb. */
export function mixOklab(a: string, b: string, t: number): string {
  return oklabToHex(mixLab(hexToOklab(a), hexToOklab(b), t));
}
