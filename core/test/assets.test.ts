import { test, expect } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const CORE = new URL("../", import.meta.url).pathname;
const FONTS_DIR = join(CORE, "fonts");
const FONTS_CSS = join(FONTS_DIR, "fonts.css");
const TOKENS_CSS = join(CORE, "tokens/tokens.css");
const LICENSES = join(CORE, "LICENSES.md");

const read = (p: string) => readFileSync(p, "utf8");
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Flat rule list: selector text + declaration body. Enough for token/font files (no nesting, no @media). */
function rules(css: string): { selectors: string[]; body: string }[] {
  const out: { selectors: string[]; body: string }[] = [];
  for (const m of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selectors: m[1]!.split(",").map((s) => s.trim()), body: m[2]! });
  }
  return out;
}

function declarations(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of body.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    map.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return map;
}

function ttfFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.toLowerCase().endsWith(".ttf"))
    .map((f) => basename(f));
}

/** PEP 508 requirement string -> distribution name. */
const pyName = (req: string) => req.trim().match(/^[A-Za-z0-9][A-Za-z0-9._-]*/)![0];

test("every url() in fonts.css exists on disk", () => {
  const css = stripComments(read(FONTS_CSS));
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+?)["']?\s*\)/g)].map((m) => m[1]!);
  expect(urls.length).toBeGreaterThan(0);
  for (const u of urls) {
    expect(u.startsWith("./")).toBe(true);
    expect({ url: u, exists: existsSync(resolve(FONTS_DIR, u)) }).toEqual({ url: u, exists: true });
  }
});

test("fonts.css declares the three families with font-display: block", () => {
  const faces = rules(read(FONTS_CSS)).filter((r) => r.selectors.includes("@font-face"));
  const families = new Set(faces.map((f) => declarations(f.body).get("font-family")?.replace(/["']/g, "")));
  // Task 13 audit checks document.fonts.check('16px "Anuphan"'): the family name must match exactly.
  for (const fam of ["Anuphan", "IBM Plex Sans Thai", "Noto Sans Thai"]) expect(families.has(fam)).toBe(true);
  for (const f of faces) expect(declarations(f.body).get("font-display")).toBe("block");
});

const REQUIRED_VARS = [
  "--bg", "--ink", "--accent-1", "--accent-2", "--accent-3",
  "--font-display", "--font-body",
  "--fs-title", "--fs-label", "--fs-caption", "--lh-th",
  "--safe-x", "--safe-y", "--caption-max-w",
  "--caption-plate", "--caption-ink", "--caption-pad-x", "--caption-pad-y", "--caption-radius",
];

for (const aspect of ["16:9", "9:16"]) {
  test(`tokens.css :root[data-aspect="${aspect}"] defines every token`, () => {
    const sel = `:root[data-aspect="${aspect}"]`;
    const vars = new Map<string, string>();
    for (const r of rules(read(TOKENS_CSS))) {
      if (!r.selectors.includes(sel)) continue;
      for (const [k, v] of declarations(r.body)) if (k.startsWith("--")) vars.set(k, v);
    }
    const missing = REQUIRED_VARS.filter((v) => !vars.get(v));
    expect(missing).toEqual([]);
    expect(Number.parseFloat(vars.get("--lh-th")!)).toBeGreaterThanOrEqual(1.6);
  });
}

test("LICENSES.md lists every npm/Python dependency and every bundled .ttf", () => {
  const md = read(LICENSES);
  const pkg = JSON.parse(read(join(CORE, "package.json")));
  const py = Bun.TOML.parse(read(join(CORE, "python/pyproject.toml"))) as {
    project: { dependencies?: string[] };
    "dependency-groups"?: Record<string, string[]>;
  };
  const npm = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
  const pyDeps = [...(py.project.dependencies ?? []), ...(py["dependency-groups"]?.dev ?? [])].map(pyName);
  const fonts = ttfFiles(FONTS_DIR);
  expect(fonts.length).toBeGreaterThan(0);
  const fixtures = ttfFiles(join(CORE, "test/fixtures"));
  const names = [...npm, ...pyDeps, ...fonts, ...fixtures];
  expect(names.filter((n) => !md.includes(n))).toEqual([]);
});
