import { test, expect } from "bun:test";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveAssets } from "../../src/deck/media.ts";
import { DeckSpecError, LAYOUT_NAMES, loadDeck } from "../../src/deck/spec.ts";
import { collectStrings } from "../../src/deck/text.ts";

const F = new URL("../fixtures/deck/", import.meta.url).pathname;
const BASIC = join(F, "basic");
const BAD = join(F, "bad");
const PIC = join(BASIC, "assets/pic.png");
const PULSE = join(BASIC, "scenes/pulse.ts");
const META = 'meta: { title: T, aspect: "16:9", lang: en }\n';

/** A temp folder with the given files; `fn` gets its path; removed afterwards. */
async function inTemp(files: Record<string, string>, fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "deck-spec-"));
  try {
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(dir, name, ".."), { recursive: true });
      if (body.startsWith("copy:")) copyFileSync(body.slice(5), join(dir, name));
      else writeFileSync(join(dir, name), body);
    }
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("loads the basic fixture: order, defaults and absolute paths", async () => {
  const { spec, path, dir } = await loadDeck(join(BASIC, "deck.yaml"));
  expect(path).toBe(join(BASIC, "deck.yaml"));
  expect(dir).toBe(BASIC);
  expect(spec.meta).toEqual({ title: "Fixture deck", aspect: "16:9", lang: "en" });
  expect(spec.slides.map((s) => [s.id, s.appendix])).toEqual([
    ["title", false], ["points", false], ["compare", false], ["pulse", false], ["end", false], ["fig", true],
  ]);
  const by = Object.fromEntries(spec.slides.map((s) => [s.id, s]));
  expect(spec.slides.map((s) => s.transition)).toEqual(Array(6).fill("swap"));
  expect(spec.slides.map((s) => s.chrome)).toEqual([false, true, true, true, false, true]);
  expect(by.title.layout).toBe("title");
  expect(by.title.notes).toContain("presenter window only");
  expect(by.pulse.scene).toBe(PULSE);
  expect(by.pulse.layout).toBeUndefined();
  expect(by.pulse.params).toEqual({});
  expect(by.fig.params.src).toBe(PIC);
  expect(by.fig.params.spots).toEqual([
    { x: 16, y: 16, w: 128, h: 64, label: "The first spot" },
    { x: 176, y: 100, w: 128, h: 64 },
  ]);
});

test("layout fields land in params and common fields do not", async () => {
  const { spec } = await loadDeck(join(BASIC, "deck.yaml"));
  const by = Object.fromEntries(spec.slides.map((s) => [s.id, s]));
  expect(by.compare.title).toBe("Before and after");
  expect(by.compare.tag).toBe("2.1");
  expect(by.compare.params).toEqual({
    columns: ["Today", "With the tool", "How to measure it"],
    rows: [
      ["Spreadsheets by email", "One shared register", "Zero missed dates"],
      ["Reminders by hand", "Reminders on schedule", "Hours saved per month"],
    ],
    build: "rows",
  });
  for (const s of spec.slides) for (const k of ["id", "layout", "scene", "title", "tag", "notes", "transition", "chrome"]) expect(s.params).not.toHaveProperty(k);
  expect(by.title.title).toBe("A deck for tests");
  expect(by.title.params).toEqual({ subtitle: "Five slides and one in the appendix" });
  expect(by.points.params.build).toBe("each");
  expect(by.points.params.items).toHaveLength(3);
});

test("a slide of every layout, with its optional fields, loads", async () => {
  const yaml = `${META}slides:
  - { id: s-title, layout: title, title: Deck, subtitle: Sub, kicker: Kick, chrome: true, transition: cut, budget: 1.5 }
  - { id: s-statement, layout: statement, text: Big line, sub: Small line }
  - { id: s-bullets, layout: bullets, build: all, items: [One, { text: Two, sub: [Two a, Two b] }] }
  - { id: s-table, layout: table, columns: [A, B, C], rows: [[a, "", c]], build: all, emphasis: 2, widths: [1, 2, 1] }
  - { id: s-columns, layout: columns, build: each, arrows: true, items: [{ heading: A, text: Ta, points: [p1, p2], icon: icon.svg }, { heading: B }] }
  - id: s-stats
    layout: stats
    build: each
    items:
      - { value: 118, label: Records, decimals: 0, note: In one register }
      - { value: "0.9–2.4M", label: Range, prefix: "~", suffix: " units" }
  - { id: s-figure, layout: figure, src: icon.svg, caption: Cap, spots: [{ x: 0, y: 0, w: 10, h: 10, label: Here }] }
  - id: s-timeline
    layout: timeline
    total: 18
    unit: W
    build: each
    phases: [{ label: Plan, from: 0, to: 2, note: Two weeks }, { label: Build, from: 2, to: 18 }]
    milestones: [{ label: Go-live, at: 18 }]
  - { id: s-agenda, layout: agenda, current: 2, items: [{ label: Intro, tag: "1", minutes: 5 }, { label: Demo, minutes: 10 }] }
  - { id: s-end, layout: end, title: Thanks, lines: [Questions are welcome] }
  - { id: s-video, layout: video, src: clip.mp4, marks: clip.marks.json, from: 1.5, to: 9, frame: browser, url: "https://example.com/app" }
appendix:
  - { id: s-video-list, layout: video, src: clip.mp4, marks: [{ t: 0, caption: Start }, { t: 2, hold: true }] }
`;
  await inTemp({ "deck.yaml": yaml, "clip.mp4": "stand-in bytes\n", "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>\n' }, async (tmp) => {
    const { spec } = await loadDeck(join(tmp, "deck.yaml"));
    expect(spec.slides.map((s) => s.layout)).toEqual([...LAYOUT_NAMES, "video"]);
    const [title, , , , , , , , , , video, videoList] = spec.slides;
    expect([title.chrome, title.transition, title.budget]).toEqual([true, "cut", 1.5]);
    expect(video.params).toEqual({ src: join(tmp, "clip.mp4"), marks: "clip.marks.json", from: 1.5, to: 9, frame: "browser", url: "https://example.com/app" });
    expect(videoList.params.marks).toEqual([{ t: 0, caption: "Start" }, { t: 2, hold: true }]);
  });
});

test.each([
  ["no-id.yaml", /slide #2: id is required/],
  ["dup-id.yaml", /slide "a": duplicate id/],
  ["both.yaml", /slide "a": give either layout or scene, not both/],
  ["unknown-layout.yaml", /slide "a": unknown layout "hero"/],
  ["unknown-key.yaml", /slide "a": unknown field "colour"/],
  ["ragged-table.yaml", /slide "a": rows\[1\] has 2 cells, columns has 3/],
  ["aspect.yaml", /meta.aspect must be "16:9"/],
  ["missing-scene.yaml", /slide "a": scene not found/],
  ["missing-file.yaml", /slide "a": src: file not found/],
  ["theme-selector.yaml", /meta.theme: .* must use the selector :root\[data-aspect="16:9"\]/],
  ["timeline-mixed.yaml", /slide "a": phases\[1\] needs from and to/],
])("%s is rejected with a located message", async (file, re) => {
  await expect(loadDeck(join(BAD, file))).rejects.toThrow(re);
});

test("every error is a DeckSpecError starting with 'deck.yaml: '", async () => {
  const extra = {
    "empty.yaml": "",
    "list.yaml": "- a\n- b\n",
    "no-slides.yaml": META,
    "slides-scalar.yaml": `${META}slides: 3\n`,
    "slide-scalar.yaml": `${META}slides: [just text]\n`,
    "row-scalar.yaml": `${META}slides:\n  - { id: a, layout: table, columns: [x, y], rows: [[a, b], oops] }\n`,
    "appendix-scalar.yaml": `${META}slides:\n  - { id: a, layout: statement, text: Hi }\nappendix: 3\n`,
    // a path through an existing file (ENOTDIR, not ENOENT)
    "src-not-dir.yaml": `${META}slides:\n  - { id: a, layout: figure, src: ${PIC}/x.png }\n`,
    "scene-not-dir.yaml": `${META}slides:\n  - { id: a, scene: ${PIC}/x.ts }\n`,
    "theme-not-dir.yaml": `meta: { title: T, aspect: "16:9", lang: en, theme: ${PIC}/x.css }\nslides:\n  - { id: a, layout: statement, text: Hi }\n`,
  };
  await inTemp(extra, async (tmp) => {
    const paths = [
      ...readdirSync(BAD).filter((f) => f.endsWith(".yaml")).map((f) => join(BAD, f)),
      ...Object.keys(extra).map((f) => join(tmp, f)),
      join(tmp, "missing.yaml"),
    ];
    expect(paths.length).toBe(12 + 10 + 1);
    const wrong: string[] = [];
    for (const p of paths) {
      const err = await loadDeck(p).then(() => "loaded", (e: unknown) => e);
      if (!(err instanceof DeckSpecError) || !err.message.startsWith("deck.yaml: ")) wrong.push(`${p}: ${String(err)}`);
    }
    expect(wrong).toEqual([]);
    await expect(loadDeck(join(tmp, "src-not-dir.yaml"))).rejects.toThrow(/slide "a": src: file not found: .*pic\.png\/x\.png/);
    await expect(loadDeck(join(tmp, "scene-not-dir.yaml"))).rejects.toThrow(/slide "a": scene not found: .*pic\.png\/x\.ts/);
    await expect(loadDeck(join(tmp, "theme-not-dir.yaml"))).rejects.toThrow(/meta\.theme: file not found: .*pic\.png\/x\.css/);
  });
});

// root can read a mode-000 file, so there is nothing to test as root
test.skipIf(process.getuid?.() === 0)("an unreadable theme is a located DeckSpecError", async () => {
  await inTemp({
    "deck.yaml": `meta: { title: T, aspect: "16:9", lang: en, theme: theme.css }\nslides:\n  - { id: a, layout: statement, text: Hi }\n`,
    "theme.css": ':root[data-aspect="16:9"] { --deck-accent: #2e6db4; }\n',
  }, async (tmp) => {
    chmodSync(join(tmp, "theme.css"), 0o000);
    const err = await loadDeck(join(tmp, "deck.yaml")).then(() => "loaded", (e: unknown) => e);
    expect(err).toBeInstanceOf(DeckSpecError);
    expect((err as Error).message).toMatch(/^deck\.yaml: meta\.theme: cannot read .*theme\.css: .*EACCES/);
  });
});

test("theme, brand logo and file-valued layout fields resolve against the deck folder; absolute paths stay", async () => {
  const deck = (icon: string) => `meta:
  title: T
  aspect: "16:9"
  lang: en
  theme: theme.css
  brand: { logo: brand/logo.png, footer: "Fixture · Deck" }
slides:
  - id: cols
    layout: columns
    items:
      - { heading: Left, icon: icons/a.svg }
      - { heading: Right, icon: ${icon} }
  - { id: pulse, scene: ${PULSE} }
`;
  await inTemp({
    "deck.yaml": deck(PIC),
    "missing.yaml": deck("icons/none.svg"),
    "theme.css": ':root[data-aspect="16:9"] { --deck-accent: #2e6db4; }\n',
    "brand/logo.png": `copy:${PIC}`,
    "icons/a.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n',
  }, async (tmp) => {
    const { spec } = await loadDeck(join(tmp, "deck.yaml"));
    expect(spec.meta).toEqual({
      title: "T", aspect: "16:9", lang: "en",
      theme: join(tmp, "theme.css"),
      brand: { logo: join(tmp, "brand/logo.png"), footer: "Fixture · Deck" },
    });
    const [cols, pulse] = spec.slides;
    expect(cols.params.items).toEqual([{ heading: "Left", icon: join(tmp, "icons/a.svg") }, { heading: "Right", icon: PIC }]);
    expect(pulse.scene).toBe(PULSE);
    await expect(loadDeck(join(tmp, "missing.yaml"))).rejects.toThrow(/slide "cols": items\[1\]\.icon: file not found/);
  });
});

test("footnote is a common field and lands on SlideData", async () => {
  const note = "Source: an invented survey of 40 teams, 2026";
  const at = (n: number) => `${META}slides:\n  - { id: a, layout: statement, text: Hi, footnote: "${"x".repeat(n)}" }\n`;
  await inTemp({
    "deck.yaml": `${META}slides:\n  - { id: a, layout: statement, text: Hi, footnote: "${note}" }\n  - { id: b, scene: ${PULSE}, footnote: A scene note }\n  - { id: c, layout: statement, text: Bye }\n`,
    "max.yaml": at(140),
    "long.yaml": at(141),
    "num.yaml": `${META}slides:\n  - { id: a, layout: statement, text: Hi, footnote: 7 }\n`,
  }, async (tmp) => {
    const deck = await loadDeck(join(tmp, "deck.yaml"));
    const [a, b, c] = deck.spec.slides;
    expect([a.footnote, b.footnote, c.footnote]).toEqual([note, "A scene note", undefined]);
    expect(a.params).toEqual({ text: "Hi" });
    expect(b.params).toEqual({});
    const { slides } = await resolveAssets(deck);
    expect(slides.map((s) => s.footnote)).toEqual([note, "A scene note", undefined]);
    // on screen text: segmented at build like the title and tag
    expect(await collectStrings(deck)).toEqual(expect.arrayContaining([note, "A scene note"]));
    expect((await loadDeck(join(tmp, "max.yaml"))).spec.slides[0].footnote).toHaveLength(140);
    await expect(loadDeck(join(tmp, "long.yaml"))).rejects.toThrow(/slide "a": footnote must be at most 140 characters, got 141/);
    await expect(loadDeck(join(tmp, "num.yaml"))).rejects.toThrow(/slide "a": footnote must be text, got 7: quote it/);
  });
});

test("a number where text is expected is rejected with a hint to quote it; an empty optional field is dropped", async () => {
  await inTemp({
    "num.yaml": `${META}slides:\n  - { id: a, layout: table, columns: [Item, Count], rows: [[Orders, 118]] }\n`,
    "null.yaml": `${META}slides:\n  - id: a\n    layout: statement\n    text: Hello\n    sub:\n`,
  }, async (tmp) => {
    await expect(loadDeck(join(tmp, "num.yaml"))).rejects.toThrow(/slide "a": rows\[0\]\[1\] must be text, got 118: quote it/);
    const { spec } = await loadDeck(join(tmp, "null.yaml"));
    expect(spec.slides[0].params).toEqual({ text: "Hello" });
  });
});
