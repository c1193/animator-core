// `anim deck icons` and the palette it bakes from. No network: every fetch is injected (or, for the CLI run, the
// global fetch is a stub that fails and the cache is filled first), and the svgs are small shapes written here, not
// the set's art.
import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { addAssets, cachePath, ICONIFY_API, iconifySvgUrl } from "../../src/assets/add.ts";
import { hexToOklab, mixOklab, nearestColor, readPalette, resolveColor } from "../../src/assets/palette.ts";
import { deckMain } from "../../src/deck/cli.ts";
import { deckIcons, FLUENT_LICENSE_TEXT, MODIFIED_NOTE, paintsOf, recolour } from "../../src/deck/icons.ts";
import { loadDeck } from "../../src/deck/spec.ts";

const COLLECTIONS_URL = `${ICONIFY_API}/collections?prefixes=fluent-emoji-flat`;
const COLLECTIONS = {
  "fluent-emoji-flat": {
    name: "Fluent Emoji Flat",
    author: { name: "Microsoft Corporation", url: "https://github.com/microsoft/fluentui-emoji" },
    license: { title: "MIT", spdx: "MIT", url: "https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE" },
  },
};
const HEAD = '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 32 32">';
/** Shapes drawn for these tests: a bell-ish body, a drop, a spanner with a gradient. */
const SVGS: Record<string, string> = {
  bell: `${HEAD}<g fill="none"><path fill="#F5A623" d="M8 22h16l-2-10a6 6 0 0 0-12 0z"/><circle cx="16" cy="25" r="3" fill="#c71"/><path stroke="#5a3d1e" stroke-width="2" d="M16 4v3"/></g></svg>`,
  droplet: `${HEAD}<g fill="none"><path fill="#1e90d6" d="M16 3c5 8 9 13 9 18a9 9 0 0 1-18 0c0-5 4-10 9-18z"/><path fill="#9fd4f5" d="M12 20a3 3 0 0 0 3 4"/></g></svg>`,
  wrench: `${HEAD}<defs><linearGradient id="g"><stop offset="0" stop-color="#8A8F99"/><stop offset="1" style="stop-color:#fff"/></linearGradient></defs><g fill="none"><rect x="14" y="8" width="4" height="20" fill="url(#g)"/><circle cx="16" cy="7" r="5" fill="#8a8f99"/></g></svg>`,
  snowflake: `${HEAD}<path fill="white" d="M16 2v28"/><path fill="#1e90d6" d="M2 16h28"/></svg>`,
};

/** Fake network: the set's metadata and the svgs above, 404 for anything else; every request recorded. */
function fakeFetch() {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === COLLECTIONS_URL) return Response.json(COLLECTIONS);
    const m = url.match(/^https:\/\/api\.iconify\.design\/fluent-emoji-flat\/([a-z0-9_-]+)\.svg$/);
    if (m && SVGS[m[1]!]) return new Response(SVGS[m[1]!]);
    return new Response("404", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}
/** A fetch that must not be called. */
const noFetch = (() => {
  throw new Error("this run should not reach the network");
}) as unknown as typeof fetch;

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const STATEMENT = "  - id: pump\n    layout: statement\n    title: The pump\n    text: It runs hot before it stops.\n";
/** A deck folder in tmp: deck.yaml (with theme.css when given) and icons.yaml. */
function deck(icons: string, o: { theme?: string; slides?: string } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "deck-icons-"));
  dirs.push(dir);
  writeFileSync(join(dir, "deck.yaml"),
    `meta:\n  title: Icons\n  aspect: "16:9"\n  lang: en\n${o.theme ? "  theme: theme.css\n" : ""}slides:\n${o.slides ?? STATEMENT}`);
  if (o.theme) writeFileSync(join(dir, "theme.css"), o.theme);
  writeFileSync(join(dir, "icons.yaml"), icons);
  return dir;
}
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const run = (dir: string, f: typeof fetch, today = "2026-11-20") => deckIcons(join(dir, "deck.yaml"), { fetch: f, today });
/** The message deckIcons rejects with ("" when it resolves). */
async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const BELL = `icons:
  - name: bell
    colors:
      "#f5a623": --deck-marker
      "#cc7711": --deck-ink
      "#5a3d1e": { mix: [--deck-marker, --deck-ink, 0.3] }
`;
const theme = (accent: string) => `:root[data-aspect="16:9"] {\n  --deck-accent: ${accent};\n}\n`;

// ---- palette ---------------------------------------------------------------------------------------------------

test("the palette reads the stage selector in file order: a later declaration wins, other selectors are not read", () => {
  const p = readPalette([
    { file: "a.css", css: ':root[data-aspect="16:9"],\n:root[data-aspect="9:16"] { --x: #111111; --y: #222; }\n.other { --z: #333333; }' },
    { file: "b.css", css: "/* --y: #999999 in a comment */ :root[data-aspect='16:9'] { --y: #AbCdEf; --x: #444444; --x: #555555; }" },
  ]);
  expect([...p.entries.keys()].sort()).toEqual(["--x", "--y"]);
  expect(resolveColor(p, "--x", "t")).toBe("#555555");
  expect(resolveColor(p, "--y", "t")).toBe("#abcdef");
  expect(p.entries.get("--y")!.file).toBe("b.css");
  expect(resolveColor(p, "#FA0", "t")).toBe("#ffaa00");
});

test("OKLab: sRGB primaries match the published OKLab values, and a hex survives the round trip", () => {
  const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - want[i]!) < 5e-5);
  expect(near(hexToOklab("#ff0000"), [0.627955, 0.224863, 0.125846])).toBe(true);
  expect(near(hexToOklab("#00ff00"), [0.86644, -0.233888, 0.179498])).toBe(true);
  expect(near(hexToOklab("#0000ff"), [0.452014, -0.032457, -0.311528])).toBe(true);
  expect(near(hexToOklab("#ffffff"), [1, 0, 0])).toBe(true);
  for (const h of ["#1f2633", "#e3a92b", "#2e6db4", "#fbf7ee", "#000000", "#010203"]) expect(mixOklab(h, h, 0.5)).toBe(h);
});

test("a mix equals what Chrome paints for color-mix(in oklab, a, b t%)", () => {
  // read from a headless Chrome canvas filled with each color-mix(), once, when this was written
  const chrome: [string, string, number, string][] = [
    ["#e3a92b", "#1f2633", 0.3, "#a3803d"],
    ["#2e6db4", "#fbf7ee", 0.32, "#7199c9"],
    ["#ff0000", "#0000ff", 0.5, "#8c53a2"],
    ["#3e9e68", "#1b2838", 0.65, "#284f4a"],
    ["#ffffff", "#000000", 0.5, "#636363"],
    ["#ffff00", "#0000ff", 0.5, "#6cabc7"],
  ];
  for (const [a, b, t, want] of chrome) expect(`${a} ${b} ${t} ${mixOklab(a, b, t)}`).toBe(`${a} ${b} ${t} ${want}`);
  const p = readPalette([{ file: "a.css", css: ':root[data-aspect="16:9"] { --amber: #e3a92b; --ink: #1f2633; }' }]);
  // t is the share of the second colour, as in the kit's mixVar; the ends are the colours themselves
  expect(resolveColor(p, { mix: ["--amber", "--ink", 0.3] }, "t")).toBe("#a3803d");
  expect(resolveColor(p, { mix: ["--amber", "--ink", 0] }, "t")).toBe("#e3a92b");
  expect(resolveColor(p, { mix: ["--amber", "#1F2633", 1] }, "t")).toBe("#1f2633");
  expect(resolveColor(p, { mix: [{ mix: ["--amber", "--ink", 0.3] }, "--amber", 0] }, "t")).toBe("#a3803d");
});

test("each bad reference throws with the place it was given and what is wrong", () => {
  const p = readPalette([
    { file: "core.css", css: ':root[data-aspect="16:9"] { --ink: #1f2633; --plate: #1f2633c7; --size: 28px; }' },
    { file: "theme.css", css: ':root[data-aspect="16:9"] { --a: var(--ink); --b: color-mix(in oklab, var(--ink), white 20%); }' },
  ]);
  const msg = (ref: unknown) => {
    try {
      return resolveColor(p, ref, 'icons.yaml: bell: colors["#f5a623"]');
    } catch (e) {
      return (e as Error).message;
    }
  };
  expect(msg("--inc")).toBe('icons.yaml: bell: colors["#f5a623"]: unknown token --inc (not declared under :root[data-aspect="16:9"] in core.css, theme.css)');
  expect(msg("--a")).toBe('icons.yaml: bell: colors["#f5a623"]: --a is "var(--ink)" in theme.css, not a literal colour (#rgb or #rrggbb)');
  expect(msg("--b")).toContain('--b is "color-mix(in oklab, var(--ink), white 20%)" in theme.css, not a literal colour');
  expect(msg("--plate")).toContain('--plate is "#1f2633c7" in core.css, not a literal colour');
  expect(msg("--size")).toContain('--size is "28px" in core.css, not a literal colour');
  expect(msg("#12345")).toBe('icons.yaml: bell: colors["#f5a623"]: "#12345" is not a hex colour (#rgb or #rrggbb)');
  expect(msg({ mix: ["--ink", "--ink", 1.5] })).toBe('icons.yaml: bell: colors["#f5a623"]: mix t must be a number from 0 to 1 (the share of the second colour), got 1.5');
  expect(msg({ mix: ["--ink", "--ink", -0.1] })).toContain("mix t must be a number from 0 to 1");
  expect(msg({ mix: ["--ink", "--ink"] })).toContain("a mix is { mix: [a, b, t] }");
  expect(msg({ mix: ["--ink", "--nope", 0.5] })).toContain('colors["#f5a623"]: mix[1]: unknown token --nope');
  expect(msg(null)).toContain('no colour given (a hex written without quotes is a yaml comment: write "#2e6db4")');
  expect(msg("ink")).toContain('"ink" is not a colour: give a token (--name), a hex ("#rrggbb") or { mix: [a, b, t] }');
});

test("the nearest colour is measured in OKLab; a tie goes to the token declared last (a later file, then a later line)", () => {
  const p = readPalette([
    { file: "core.css", css: ':root[data-aspect="16:9"] { --first: #2e6db4; --second: #2e6db4; --warm: #e3a92b; --veil: #1f2633c7; }' },
    { file: "deck.css", css: ':root[data-aspect="16:9"] { --deck-a: #e3a92b; --deck-b: #e3a92b; }' },
  ]);
  expect(nearestColor(p, "#2f6eb5").name).toBe("--second");
  expect(nearestColor(p, "#e0a830")).toMatchObject({ name: "--deck-b", hex: "#e3a92b" });
  // a colour nearer in RGB distance is not the one chosen when OKLab says otherwise
  const q = readPalette([{ file: "x.css", css: ':root[data-aspect="16:9"] { --blue: #0000ff; --grey: #6e6e6e; }' }]);
  expect(nearestColor(q, "#3c3cc8").name).toBe("--blue");
});

// ---- the colours of an svg ---------------------------------------------------------------------------------------

test("every paint value is found (attributes, style, <style>, gradient stops, short and long hex in any case); references and keywords are left alone", () => {
  const svg = '<svg><style>.k{fill:#0F0}</style><defs><linearGradient id="abcdef"><stop stop-color="#ABCDEF"/>'
    + '<stop style="stop-color: #123; stop-opacity:.5"/></linearGradient></defs><use href="#abcdef"/>'
    + '<path fill="url(#abcdef)" stroke="#FFF" fill-rule="evenodd" fill-opacity=".5"/><g fill="none" stroke="currentColor">'
    + '<rect style="fill:#a1b2c3;stroke : #ffffff" fill="#A1B2C3"/></g></svg>';
  const p = paintsOf(svg);
  expect(p.colors).toEqual(["#00ff00", "#abcdef", "#112233", "#ffffff", "#a1b2c3"]);
  expect(p.unreadable).toEqual([]);
  const out = recolour(svg, new Map([["#00ff00", "#010101"], ["#abcdef", "#020202"], ["#112233", "#030303"], ["#ffffff", "#040404"], ["#a1b2c3", "#050505"]]));
  expect(out).toBe('<svg><style>.k{fill:#010101}</style><defs><linearGradient id="abcdef"><stop stop-color="#020202"/>'
    + '<stop style="stop-color: #030303; stop-opacity:.5"/></linearGradient></defs><use href="#abcdef"/>'
    + '<path fill="url(#abcdef)" stroke="#040404" fill-rule="evenodd" fill-opacity=".5"/><g fill="none" stroke="currentColor">'
    + '<rect style="fill:#050505;stroke : #040404" fill="#050505"/></g></svg>');
  expect(paintsOf('<svg><path fill="white"/><path stroke="rgb(1,2,3)"/><path fill="#ffff"/><path fill="#abc"/></svg>'))
    .toEqual({ colors: ["#aabbcc"], unreadable: ["white", "rgb(1,2,3)", "#ffff"] });
  // single quotes, and a style attribute that holds the other quote
  const quoted = `<svg><path fill='#ABC'/><text style="font-family:'Kanit';fill:#0a0b0c"/><g style='stroke:#123'/></svg>`;
  expect(paintsOf(quoted)).toEqual({ colors: ["#aabbcc", "#0a0b0c", "#112233"], unreadable: [] });
  expect(recolour(quoted, new Map([["#aabbcc", "#010101"], ["#0a0b0c", "#020202"], ["#112233", "#030303"]])))
    .toBe(`<svg><path fill='#010101'/><text style="font-family:'Kanit';fill:#020202"/><g style='stroke:#030303'/></svg>`);
});

// ---- the command -------------------------------------------------------------------------------------------------

test("a run writes each icon in the palette, the licence once, a lock entry and a register row per file, marked modified", async () => {
  const dir = deck(`${BELL}  - name: question
    from: droplet
    colors: { "#1e90d6": --deck-accent, "#9FD4F5": "#fbf7ee" }
`);
  const { f, calls } = fakeFetch();
  const r = await run(dir, f);
  expect(calls.filter((u) => u === COLLECTIONS_URL).length).toBe(1);
  expect(r.icons.map((i) => `${i.file} ${i.id} ${i.written}`)).toEqual([
    "assets/icons/bell.svg fluent-emoji-flat:bell true",
    "assets/icons/question.svg fluent-emoji-flat:droplet true",
  ]);
  // tokens from core/tokens/deck.css; the mix is Chrome's color-mix(in oklab, #e3a92b, #1f2633 30%)
  expect(read(dir, "assets/icons/bell.svg")).toBe(`${HEAD}<g fill="none"><path fill="#e3a92b" d="M8 22h16l-2-10a6 6 0 0 0-12 0z"/><circle cx="16" cy="25" r="3" fill="#1f2633"/><path stroke="#a3803d" stroke-width="2" d="M16 4v3"/></g></svg>\n`);
  expect(read(dir, "assets/icons/question.svg")).toBe(`${HEAD}<g fill="none"><path fill="#2e6db4" d="M16 3c5 8 9 13 9 18a9 9 0 0 1-18 0c0-5 4-10 9-18z"/><path fill="#fbf7ee" d="M12 20a3 3 0 0 0 3 4"/></g></svg>\n`);
  expect(read(dir, "assets/icons/LICENSE-fluent-emoji.txt")).toBe(readFileSync(FLUENT_LICENSE_TEXT, "utf8"));
  expect([...r.written].sort()).toEqual(["LICENSES-assets.md", "assets.lock.json", "assets/icons/LICENSE-fluent-emoji.txt", "assets/icons/bell.svg", "assets/icons/question.svg"]);

  const lock = JSON.parse(read(dir, "assets.lock.json"));
  expect(Object.keys(lock.assets)).toEqual(["assets/icons/bell.svg", "assets/icons/question.svg"]);
  const q = lock.assets["assets/icons/question.svg"];
  expect(q).toMatchObject({
    id: "fluent-emoji-flat:droplet", file: "assets/icons/question.svg", source: iconifySvgUrl("fluent-emoji-flat", "droplet"),
    set: "Fluent Emoji Flat", license: "MIT", author: "Microsoft Corporation", fetched: "2026-11-20", note: MODIFIED_NOTE,
    colors: { "#1e90d6": "#2e6db4", "#9fd4f5": "#fbf7ee" },
  });
  expect(q.sourceSha256).toBe(sha(`${SVGS.droplet}\n`));
  expect(q.sha256).toBe(sha(read(dir, "assets/icons/question.svg")));

  const rows = read(dir, "LICENSES-assets.md").split("\n").filter((l) => l.startsWith("| fluent-emoji-flat:"));
  expect(rows).toEqual([
    "| fluent-emoji-flat:bell | assets/icons/bell.svg | https://api.iconify.design/fluent-emoji-flat/bell.svg | MIT (https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE); modified: recoloured, each colour replaced as icons.yaml maps it | Microsoft Corporation | 2026-11-20 |",
    "| fluent-emoji-flat:droplet | assets/icons/question.svg | https://api.iconify.design/fluent-emoji-flat/droplet.svg | MIT (https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE); modified: recoloured, each colour replaced as icons.yaml maps it | Microsoft Corporation | 2026-11-20 |",
  ]);
});

test("a second run with nothing changed fetches nothing and rewrites nothing, on a later day too", async () => {
  const dir = deck(BELL);
  await run(dir, fakeFetch().f);
  const files = ["assets/icons/bell.svg", "assets/icons/LICENSE-fluent-emoji.txt", "assets.lock.json", "LICENSES-assets.md"];
  const before = files.map((f) => `${f} ${read(dir, f).length} ${statSync(join(dir, f)).mtimeMs}`);
  const lock = read(dir, "assets.lock.json");
  const md = read(dir, "LICENSES-assets.md");
  const r = await run(dir, noFetch, "2026-11-26");
  expect(r.written).toEqual([]);
  expect(r.icons.map((i) => i.written)).toEqual([false]);
  expect(files.map((f) => `${f} ${read(dir, f).length} ${statSync(join(dir, f)).mtimeMs}`)).toEqual(before);
  expect(read(dir, "assets.lock.json")).toBe(lock);
  expect(read(dir, "LICENSES-assets.md")).toBe(md);
  expect(md.split("\n").filter((l) => l.startsWith("| fluent-emoji-flat:bell |")).length).toBe(1);
});

test("after a theme change a run bakes again from the cache and rewrites only the icons whose colours changed", async () => {
  const icons = `${BELL}  - name: droplet
    colors: { "#1e90d6": --deck-accent, "#9fd4f5": { mix: [--deck-accent, --deck-plate, 0.6] } }
`;
  const dir = deck(icons, { theme: theme("#2e6db4") });
  await run(dir, fakeFetch().f);
  const bell = read(dir, "assets/icons/bell.svg");
  const md = read(dir, "LICENSES-assets.md");
  const before = JSON.parse(read(dir, "assets.lock.json")).assets;
  writeFileSync(join(dir, "theme.css"), theme("#3E9E68"));
  const r = await run(dir, noFetch, "2026-11-26");
  expect(r.written).toEqual(["assets/icons/droplet.svg", "assets.lock.json"]);
  expect(read(dir, "assets/icons/bell.svg")).toBe(bell);
  expect(read(dir, "assets/icons/droplet.svg")).toContain('<path fill="#3e9e68" d="M16 3c5');
  expect(read(dir, "LICENSES-assets.md")).toBe(md);
  const after = JSON.parse(read(dir, "assets.lock.json")).assets;
  expect(after["assets/icons/bell.svg"]).toEqual(before["assets/icons/bell.svg"]);
  expect(after["assets/icons/droplet.svg"].fetched).toBe("2026-11-20"); // the source did not change, so neither did its date
  expect(after["assets/icons/droplet.svg"].colors["#1e90d6"]).toBe("#3e9e68");
  expect(after["assets/icons/droplet.svg"].sha256 === before["assets/icons/droplet.svg"].sha256).toBe(false);
});

test("a colour the yaml does not map is an error naming the icon and every such colour, and nothing is written", async () => {
  const dir = deck(`icons:
  - name: bell
    colors: { "#f5a623": --deck-marker }
  - name: droplet
    colors: { "#1e90d6": --deck-accent }
`);
  const msg = await failure(run(dir, fakeFetch().f));
  expect(msg).toBe([
    'icons.yaml: bell: fluent-emoji-flat:bell paints with "#cc7711", "#5a3d1e", which colors does not map: give each a token, a hex or { mix: [a, b, t] }, or set auto: true to take the nearest palette colour',
    'icons.yaml: droplet: fluent-emoji-flat:droplet paints with "#9fd4f5", which colors does not map: give each a token, a hex or { mix: [a, b, t] }, or set auto: true to take the nearest palette colour',
  ].join("\n"));
  expect(existsSync(join(dir, "assets"))).toBe(false);
  expect(existsSync(join(dir, "assets.lock.json"))).toBe(false);
  expect(existsSync(join(dir, "LICENSES-assets.md"))).toBe(false);
});

test("a mapped colour the icon does not paint with is an error, so a typo in a key does not pass", async () => {
  const dir = deck(`auto: true
icons:
  - name: bell
    colors: { "#f5a62e": --deck-marker }
`);
  const msg = await failure(run(dir, fakeFetch().f));
  expect(msg).toBe('icons.yaml: bell: colors maps "#f5a62e", which fluent-emoji-flat:bell does not paint with (it paints with "#f5a623", "#cc7711", "#5a3d1e")');
});

test("auto takes the nearest palette colour and prints entries that, pasted into icons.yaml, bake the same bytes", async () => {
  const dir = deck(`auto: true
icons:
  - name: bell
    colors: { "#5a3d1e": { mix: [--deck-marker, --deck-ink, 0.3] } }
  - name: drop
    from: droplet
`);
  const r = await run(dir, fakeFetch().f);
  const bell = r.icons.find((i) => i.name === "bell")!;
  // #f5a623 is nearest the amber, which deck.css declares last as --deck-marker; #c71 nearest the red (--accent-3 and --bad)
  expect(bell.auto.map((a) => `${a.from} ${a.token} ${a.hex}`)).toEqual(["#f5a623 --deck-marker #e3a92b", "#cc7711 --bad #d5533f"]);
  expect(read(dir, "assets/icons/bell.svg")).toContain('<path fill="#e3a92b" d="M8 22h16');
  expect(r.pin).toBe([
    "  - name: bell",
    '    colors: { "#5a3d1e": { mix: [--deck-marker, --deck-ink, 0.3] }, "#cc7711": --bad, "#f5a623": --deck-marker }',
    "  - name: drop",
    "    from: droplet",
    '    colors: { "#1e90d6": --deck-accent, "#9fd4f5": --system-soft }',
    "",
  ].join("\n"));
  const baked = ["assets/icons/bell.svg", "assets/icons/drop.svg"].map((f) => read(dir, f));
  // pinned: the printed entries as the whole icon list, auto off
  const pinned = parse(`icons:\n${r.pin}`) as { icons: { name: string; colors: Record<string, unknown> }[] };
  expect(pinned.icons.map((i) => Object.keys(i.colors).length)).toEqual([3, 2]);
  writeFileSync(join(dir, "icons.yaml"), `icons:\n${r.pin}`);
  const again = await run(dir, noFetch);
  expect(again.written).toEqual([]);
  expect(again.pin).toBe("");
  expect(["assets/icons/bell.svg", "assets/icons/drop.svg"].map((f) => read(dir, f))).toEqual(baked);
});

test("icons.yaml mistakes are errors a deck author can act on", async () => {
  const cases: [string, string][] = [
    ["iconz:\n  - name: bell\n", 'icons.yaml: unknown key "iconz" (known: set, out, auto, icons)'],
    ["icons:\n  - name: bell\n    colours: {}\n", 'icons.yaml: bell: unknown key "colours" (known: name, from, colors)'],
    ['icons:\n  - name: bell\n    colors: { "#f5a623": --deck-marker }\n  - name: bell\n', 'icons.yaml: icons[2]: name "bell" is given twice (icons[1] has it too)'],
    ["icons:\n  - name: Bell\n", 'icons.yaml: icons[1]: name must be lowercase letters and digits with single dashes (it becomes <out>/<name>.svg), got "Bell"'],
    ["icons:\n  - name: bell\n    from: Bell Hop\n", 'icons.yaml: bell: from: "Bell Hop" is not an icon name (lowercase letters and digits, joined by - or _)'],
    ["out: ../shared\nicons:\n  - name: bell\n", 'icons.yaml: out: must be a folder inside the deck folder, got "../shared"'],
    ["out: /tmp/icons\nicons:\n  - name: bell\n", 'icons.yaml: out: must be a folder inside the deck folder, got "/tmp/icons"'],
    ["set: fluent-emoji\nicons:\n  - name: bell\n", 'icons.yaml: set: only fluent-emoji-flat is taken (a deck draws its icons from one family), got "fluent-emoji"'],
    ["auto: yes please\nicons:\n  - name: bell\n", 'icons.yaml: auto: must be true or false, got "yes please"'],
    ["icons: []\n", "icons.yaml: icons: must be a list of one or more icons ({ name, from, colors }), got []"],
    ['icons:\n  - name: bell\n    colors: { "f5a623": --deck-marker }\n', 'icons.yaml: bell: colors: key "f5a623" is not a hex colour of the icon (#rgb or #rrggbb, in quotes: "#ffb02e")'],
    ['icons:\n  - name: bell\n    colors: { "#FFF": --deck-plate, "#ffffff": --deck-plate }\n', 'icons.yaml: bell: colors: "#FFF" and "#ffffff" are the same colour'],
    ['icons:\n  - name: bell\n    colors: { "#f5a623": #e3a92b }\n', 'icons.yaml: not valid YAML (a hex colour goes in quotes, "#ffb02e": outside quotes # starts a comment): '],
  ];
  const got: string[] = [];
  for (const [yaml, want] of cases) {
    const msg = await failure(run(deck(yaml), noFetch));
    got.push(msg.startsWith(want) ? "ok" : `${want}\n   got: ${msg}`);
  }
  expect(got).toEqual(cases.map(() => "ok"));
  const none = deck("icons: []\n");
  rmSync(join(none, "icons.yaml"));
  expect(await failure(run(none, noFetch))).toBe(`no icons.yaml in ${none}: list the deck's icons there (see "Icons" in core/skills/animtool/DECK.md)`);
});

test("colour references are checked before any fetch, every icon's problem in one message", async () => {
  const dir = deck(`icons:
  - name: bell
    colors:
      "#f5a623": --deck-markr
      "#cc7711": #1f2633
  - name: droplet
    colors: { "#1e90d6": --deck-accent, "#9fd4f5": { mix: [--deck-accent, --deck-plate, 60] } }
`, { theme: ':root[data-aspect="16:9"] {\n  --deck-accent: var(--system);\n}\n' });
  const msg = await failure(run(dir, noFetch));
  expect(msg.split("\n")).toEqual([
    'icons.yaml: bell: colors["#f5a623"]: unknown token --deck-markr (not declared under :root[data-aspect="16:9"] in core/tokens/tokens.css, core/tokens/deck.css, theme.css)',
    'icons.yaml: bell: colors["#cc7711"]: no colour given (a hex written without quotes is a yaml comment: write "#2e6db4")',
    'icons.yaml: droplet: colors["#1e90d6"]: --deck-accent is "var(--system)" in theme.css, not a literal colour (#rgb or #rrggbb)',
    'icons.yaml: droplet: colors["#9fd4f5"]: mix t must be a number from 0 to 1 (the share of the second colour), got 60',
  ]);
});

test("an icon the set does not have names the Iconify id and URL tried; a paint value that is not hex is refused", async () => {
  const dir = deck(`icons:
  - name: gauge
    from: pressure-gauge
  - name: snowflake
    colors: { "#1e90d6": --deck-accent }
`);
  const msg = await failure(run(dir, fakeFetch().f));
  expect(msg.split("\n")).toEqual([
    'icons.yaml: gauge: the set has no icon "pressure-gauge" (tried fluent-emoji-flat:pressure-gauge: https://api.iconify.design/fluent-emoji-flat/pressure-gauge.svg -> HTTP 404)',
    'icons.yaml: snowflake: fluent-emoji-flat:snowflake paints with "white", which this command cannot map (it maps #rgb and #rrggbb colours)',
  ]);
});

test("a file in the way is never overwritten: one the command did not write, or one changed by hand since", async () => {
  const dir = deck(BELL);
  mkdirSync(join(dir, "assets/icons"), { recursive: true });
  writeFileSync(join(dir, "assets/icons/bell.svg"), "<svg/>\n");
  expect(await failure(run(dir, fakeFetch().f))).toBe("icons.yaml: bell: assets/icons/bell.svg exists and is not in assets.lock.json, so this command did not write it: move it away or choose another name");
  expect(read(dir, "assets/icons/bell.svg")).toBe("<svg/>\n");
  rmSync(join(dir, "assets/icons/bell.svg"));
  await run(dir, fakeFetch().f);
  writeFileSync(join(dir, "assets/icons/bell.svg"), read(dir, "assets/icons/bell.svg").replace("#1f2633", "#000000"));
  expect(await failure(run(dir, noFetch))).toBe("icons.yaml: bell: assets/icons/bell.svg was changed after this command wrote it (its sha256 is not the one in assets.lock.json): move it away to bake it again");
  expect(read(dir, "assets/icons/bell.svg")).toContain('fill="#000000"');
});

test("two icons from one source are two files with their own rows; the source is fetched once", async () => {
  const dir = deck(`${BELL}  - name: bell-quiet
    from: bell
    colors: { "#f5a623": --deck-plate-shade, "#c71": --deck-ink-soft, "#5a3d1e": --deck-ink-soft }
`);
  const { f, calls } = fakeFetch();
  await run(dir, f);
  expect(calls.filter((u) => u.endsWith("/bell.svg")).length).toBe(1);
  expect(Object.keys(JSON.parse(read(dir, "assets.lock.json")).assets)).toEqual(["assets/icons/bell-quiet.svg", "assets/icons/bell.svg"]);
  expect(read(dir, "LICENSES-assets.md").split("\n").filter((l) => l.startsWith("| fluent-emoji-flat:bell |")).map((l) => l.split(" | ")[1]))
    .toEqual(["assets/icons/bell.svg", "assets/icons/bell-quiet.svg"]);
  expect(read(dir, "assets/icons/bell-quiet.svg")).toContain('fill="#ece5d6"');
});

test("addAssets and the icon bake share the lock and the register without taking each other's rows", async () => {
  const dir = deck(BELL);
  const cacheDir = join(dir, "cache/assets");
  await run(dir, fakeFetch().f);
  const r = await addAssets(dir, ["fluent-emoji-flat:bell"], { fetch: noFetch, today: "2026-11-21", cacheDir });
  expect(r.added.map((e) => e.file)).toEqual(["assets/icons/fluent-emoji-flat/bell.svg"]);
  const rows = read(dir, "LICENSES-assets.md").split("\n").filter((l) => l.startsWith("| fluent-emoji-flat:bell |"));
  expect(rows.map((l) => l.split(" | ")[1])).toEqual(["assets/icons/bell.svg", "assets/icons/fluent-emoji-flat/bell.svg"]);
  expect(rows[1]!.includes("modified")).toBe(false);
  expect((await run(dir, noFetch)).written).toEqual([]);
});

test("the slides may name icons that are not baked yet: only meta.theme is read, and the deck loads after the run", async () => {
  const dir = deck(BELL, {
    slides: "  - id: alerts\n    layout: bullets\n    title: Who hears it\n    items:\n      - { text: The caretaker, icon: assets/icons/bell.svg }\n",
  });
  expect(await failure(loadDeck(join(dir, "deck.yaml")))).toContain("file not found");
  await run(dir, fakeFetch().f);
  expect(await failure(loadDeck(join(dir, "deck.yaml")))).toBe("");
});

// ---- the CLI -----------------------------------------------------------------------------------------------------

/** deckMain in this process, with stdout and stderr captured and the global fetch failing on any call. */
async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const write = process.stdout.write;
  const error = console.error;
  const realFetch = globalThis.fetch;
  let calls = 0;
  process.stdout.write = ((s: string | Uint8Array) => {
    out.push(String(s));
    return true;
  }) as typeof process.stdout.write;
  console.error = (...a: unknown[]) => {
    err.push(a.map(String).join(" "));
  };
  globalThis.fetch = (async () => {
    calls++;
    throw new Error("no network in tests");
  }) as unknown as typeof fetch;
  try {
    const code = await deckMain(argv);
    return { code, out: out.join(""), err: err.join("\n"), calls };
  } finally {
    process.stdout.write = write;
    console.error = error;
    globalThis.fetch = realFetch;
  }
}

test("anim deck icons: one line per icon, the auto entries to paste, exit 0; --out refused; errors exit 2", async () => {
  const dir = deck(`auto: true\n${BELL.replace('      "#cc7711": --deck-ink\n', "")}`);
  // the cache filled as a first run would have left it, so the command finds everything there
  const cache = join(dir, "cache/assets");
  mkdirSync(cache, { recursive: true });
  writeFileSync(cachePath(cache, COLLECTIONS_URL), JSON.stringify(COLLECTIONS));
  writeFileSync(cachePath(cache, iconifySvgUrl("fluent-emoji-flat", "bell")), SVGS.bell!);
  const yaml = join(dir, "deck.yaml");

  const first = await cli(["icons", yaml]);
  expect(first.calls).toBe(0);
  expect(first.code).toBe(0);
  expect(first.out).toBe([
    "assets/icons/bell.svg written",
    "# auto gave 1 colour the nearest palette colour; to pin them, put these entries in icons.yaml in place of their own:",
    "  - name: bell",
    '    colors: { "#5a3d1e": { mix: [--deck-marker, --deck-ink, 0.3] }, "#cc7711": --bad, "#f5a623": --deck-marker }',
    "",
  ].join("\n"));
  expect(first.err).toBe(`anim deck icons: 1 icon, 1 written -> ${join(dir, "assets/icons")}`);
  const second = await cli(["icons", yaml]);
  expect(second.out.split("\n")[0]).toBe("assets/icons/bell.svg unchanged");

  const out = await cli(["icons", yaml, "--out", join(dir, "x")]);
  expect(out.code).toBe(2);
  expect(out.err).toContain("anim deck: --out is for build and check (icons writes where icons.yaml's out says)");
  rmSync(join(dir, "icons.yaml"));
  const none = await cli(["icons", yaml]);
  expect(none.code).toBe(2);
  expect(none.err).toBe(`anim deck icons: no icons.yaml in ${dir}: list the deck's icons there (see "Icons" in core/skills/animtool/DECK.md)`);
  const help = await cli(["--help"]);
  expect(help.out).toContain("\n  anim deck icons <deck.yaml>\n");
});
