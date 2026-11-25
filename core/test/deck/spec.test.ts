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
  const marksFile = '[{ "t": 0.516667, "hold": true, "spot": { "x": 1, "y": 2, "w": 3, "h": 4 } }, { "t": 0.55, "spot": null }]';
  await inTemp({ "deck.yaml": yaml, "clip.mp4": "stand-in bytes\n", "clip.marks.json": marksFile, "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>\n' }, async (tmp) => {
    const { spec } = await loadDeck(join(tmp, "deck.yaml"));
    expect(spec.slides.map((s) => s.layout)).toEqual([...LAYOUT_NAMES, "video"]);
    const [title, , , , , , , , , , video, videoList] = spec.slides;
    expect([title.chrome, title.transition, title.budget]).toEqual([true, "cut", 1.5]);
    // a marks file is read by the loader: the loaded deck holds the list, spot: null kept
    expect(video.params).toEqual({
      src: join(tmp, "clip.mp4"), marks: [{ t: 0.516667, hold: true, spot: { x: 1, y: 2, w: 3, h: 4 } }, { t: 0.55, spot: null }],
      from: 1.5, to: 9, frame: "browser", url: "https://example.com/app",
    });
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

test("a footnote on a slide without the page frame is a loader error", async () => {
  await inTemp({
    "title.yaml": `${META}slides:\n  - { id: a, layout: title, title: Hi, footnote: A note }\n`,
    "off.yaml": `${META}slides:\n  - { id: a, layout: statement, text: Hi, chrome: false, footnote: A note }\n`,
    "on.yaml": `${META}slides:\n  - { id: a, layout: title, title: Hi, chrome: true, footnote: A note }\n`,
  }, async (tmp) => {
    await expect(loadDeck(join(tmp, "title.yaml"))).rejects.toThrow(/slide "a": footnote needs the page frame, and this slide has none \(chrome: false, the default for layout title\)/);
    await expect(loadDeck(join(tmp, "off.yaml"))).rejects.toThrow(/slide "a": footnote needs the page frame, and this slide has none \(chrome: false\): remove the footnote or set chrome: true/);
    expect((await loadDeck(join(tmp, "on.yaml"))).spec.slides[0].footnote).toBe("A note");
  });
});

test("a video with frame: bleed has no page frame, whatever chrome says; a footnote on it is a loader error", async () => {
  const video = (extra: string) => `${META}slides:\n  - { id: a, layout: video, title: Demo, src: clip.mp4, marks: [], ${extra} }\n`;
  await inTemp({
    "bleed.yaml": video("frame: bleed"),
    "forced.yaml": video("frame: bleed, chrome: true"),
    "browser.yaml": video("frame: browser"),
    "noted.yaml": video("frame: bleed, footnote: A note"),
    "clip.mp4": "stand-in bytes\n",
  }, async (tmp) => {
    const chrome = async (f: string) => (await loadDeck(join(tmp, f))).spec.slides[0].chrome;
    expect([await chrome("bleed.yaml"), await chrome("forced.yaml"), await chrome("browser.yaml")]).toEqual([false, false, true]);
    await expect(loadDeck(join(tmp, "noted.yaml"))).rejects.toThrow(/slide "a": footnote needs the page frame, and a video with frame: bleed has none/);
  });
});

test("captionAt: bottom or top, on a video with frame: bleed only", async () => {
  const video = (extra: string) => `${META}slides:\n  - { id: a, layout: video, src: clip.mp4, marks: [{ t: 1, caption: Hi }], ${extra} }\n`;
  await inTemp({
    "top.yaml": video("frame: bleed, captionAt: top"),
    "bottom.yaml": video("frame: bleed, captionAt: bottom"),
    "none.yaml": video("frame: bleed"),
    "side.yaml": video("frame: bleed, captionAt: left"),
    "plain.yaml": video("captionAt: top"),
    "browser.yaml": video("frame: browser, captionAt: bottom"),
    "clip.mp4": "stand-in bytes\n",
  }, async (tmp) => {
    const at = async (f: string) => (await loadDeck(join(tmp, f))).spec.slides[0].params.captionAt;
    expect([await at("top.yaml"), await at("bottom.yaml"), await at("none.yaml")]).toEqual(["top", "bottom", undefined]);
    await expect(loadDeck(join(tmp, "side.yaml"))).rejects.toThrow(/slide "a": captionAt must be bottom \| top, got "left"/);
    // under a plain or browser clip the caption has its own room: captionAt has nothing to move
    await expect(loadDeck(join(tmp, "plain.yaml"))).rejects.toThrow(/slide "a": captionAt is for frame: bleed, .*on frame: plain .*remove captionAt/);
    await expect(loadDeck(join(tmp, "browser.yaml"))).rejects.toThrow(/slide "a": captionAt is for frame: bleed, .*on frame: browser /);
  });
});

test("intro: a card with title (and kicker, sub, icon) that needs a hold on the clip's first frame", async () => {
  const video = (intro: string, marks = "[{ t: 0, hold: true }, { t: 2, hold: true }]", frame = "bleed") =>
    `${META}slides:\n  - { id: a, layout: video, src: clip.mp4, frame: ${frame}, marks: ${marks}, intro: ${intro} }\n`;
  const full = "{ kicker: Demo 3 of 11 · Blocked, title: Renew a permit, sub: An officer · Permit register, icon: icons/case.svg }";
  await inTemp({
    "full.yaml": video(full),
    "plain.yaml": video("{ title: Renew a permit }", "[{ t: 0, hold: true }]", "plain"),
    // the recorder's first-frame hold is at the frame's centre; the marks file holds it too
    "recorder.yaml": video("{ title: Renew a permit }", "clip.marks.json", "browser"),
    "unknown.yaml": video("{ title: Renew a permit, colour: red }"),
    "untitled.yaml": video("{ kicker: Demo 3 }"),
    "scalar.yaml": video("Renew a permit"),
    "nohold.yaml": video("{ title: Renew a permit }", "[{ t: 0 }, { t: 2, hold: true }]"),
    "late.yaml": video("{ title: Renew a permit }", "[{ t: 0.034, hold: true }]"),
    "nomarks.yaml": video("{ title: Renew a permit }", "[]"),
    "noicon.yaml": video("{ title: Renew a permit, icon: icons/none.svg }"),
    "txticon.yaml": video("{ title: Renew a permit, icon: clip.marks.json }"),
    "clip.mp4": "stand-in bytes\n",
    "clip.marks.json": '[{ "t": 0.016667, "hold": true }, { "t": 0.116667, "spot": { "x": 1, "y": 2, "w": 3, "h": 4 } }]',
    "icons/case.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n',
  }, async (tmp) => {
    const deck = await loadDeck(join(tmp, "full.yaml"));
    // the icon is a file field: absolute after loading, never collected as text
    expect(deck.spec.slides[0].params.intro).toEqual({ kicker: "Demo 3 of 11 · Blocked", title: "Renew a permit", sub: "An officer · Permit register", icon: join(tmp, "icons/case.svg") });
    expect(await collectStrings(deck)).toEqual(expect.arrayContaining(["Demo 3 of 11 · Blocked", "Renew a permit", "An officer · Permit register"]));
    expect((await collectStrings(deck)).some((s) => s.includes("case.svg"))).toBe(false);
    expect((await loadDeck(join(tmp, "plain.yaml"))).spec.slides[0].params.intro).toEqual({ title: "Renew a permit" });
    expect((await loadDeck(join(tmp, "recorder.yaml"))).spec.slides[0].params.intro).toEqual({ title: "Renew a permit" });
    await expect(loadDeck(join(tmp, "unknown.yaml"))).rejects.toThrow(/slide "a": intro: unknown field "colour" \(allowed: title, kicker, sub, icon\)/);
    await expect(loadDeck(join(tmp, "untitled.yaml"))).rejects.toThrow(/slide "a": intro\.title is required/);
    await expect(loadDeck(join(tmp, "scalar.yaml"))).rejects.toThrow(/slide "a": intro must be a mapping with title, got "Renew a permit"/);
    for (const f of ["nohold.yaml", "late.yaml", "nomarks.yaml"]) {
      await expect(loadDeck(join(tmp, f))).rejects.toThrow(/slide "a": intro needs a hold on the clip's first frame \(a mark \{ t: 0, hold: true \}\)/);
    }
    await expect(loadDeck(join(tmp, "noicon.yaml"))).rejects.toThrow(/slide "a": intro\.icon: file not found: .*icons\/none\.svg/);
    await expect(loadDeck(join(tmp, "txticon.yaml"))).rejects.toThrow(/slide "a": intro\.icon: must be a picture/);
  });
});

test("a mark that is not in the text is a loader error", async () => {
  await inTemp({
    "ok.yaml": `${META}slides:
  - { id: a, layout: statement, text: Every job has one owner, mark: one owner }
  - { id: b, layout: bullets, items: [Plain, { text: Reminders before each deadline, mark: before each deadline }] }
`,
    "statement.yaml": `${META}slides:\n  - { id: a, layout: statement, text: Every job has one owner, mark: two owners }\n`,
    "bullet.yaml": `${META}slides:\n  - { id: b, layout: bullets, items: [Plain, { text: Reminders before each deadline, mark: Before each deadline }] }\n`,
    "table.yaml": `${META}slides:\n  - { id: c, layout: table, columns: [A, B], rows: [[x, y]], mark: x }\n`,
  }, async (tmp) => {
    const deck = await loadDeck(join(tmp, "ok.yaml"));
    expect(deck.spec.slides[0].params.mark).toBe("one owner");
    expect((deck.spec.slides[1].params.items as unknown[])[1]).toEqual({ text: "Reminders before each deadline", mark: "before each deadline" });
    // a mark is a phrase of a text that is already collected: it is not text of its own
    expect(await collectStrings(deck)).toEqual(["Every job has one owner", "Plain", "Reminders before each deadline"]);
    await expect(loadDeck(join(tmp, "statement.yaml"))).rejects.toThrow(/slide "a": mark: the phrase "two owners" is not in the text it marks \("Every job has one owner"\)/);
    // character for character: the case counts
    await expect(loadDeck(join(tmp, "bullet.yaml"))).rejects.toThrow(/slide "b": items\[1\]\.mark: the phrase "Before each deadline" is not in the text it marks/);
    await expect(loadDeck(join(tmp, "table.yaml"))).rejects.toThrow(/slide "c": unknown field "mark"/);
  });
});

test("art: src or scene, side and size with defaults, on the layouts with one text column only", async () => {
  const slide = (extra: string) => `${META}slides:\n  - { id: a, layout: statement, text: Hi, ${extra} }\n`;
  await inTemp({
    "pic.svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 4 4'/>",
    "art.ts": "export function mount() {}\n",
    "notes.txt": "not a picture",
    "src.yaml": slide("art: { src: pic.svg }"),
    "scene.yaml": slide("art: { scene: art.ts, side: left, size: 0.5 }"),
    "both.yaml": slide("art: { src: pic.svg, scene: art.ts }"),
    "none.yaml": slide("art: { side: left }"),
    "big.yaml": slide("art: { src: pic.svg, size: 0.6 }"),
    "side.yaml": slide("art: { src: pic.svg, side: top }"),
    "missing.yaml": slide("art: { src: nope.svg }"),
    "txt.yaml": slide("art: { src: notes.txt }"),
    "table.yaml": `${META}slides:\n  - { id: a, layout: table, columns: [A, B], rows: [[x, y]], art: { src: pic.svg } }\n`,
    "sceneslide.yaml": `${META}slides:\n  - { id: a, scene: art.ts, art: { src: pic.svg } }\n`,
  }, async (tmp) => {
    expect((await loadDeck(join(tmp, "src.yaml"))).spec.slides[0].art).toEqual({ src: join(tmp, "pic.svg"), side: "right", size: 0.36 });
    expect((await loadDeck(join(tmp, "scene.yaml"))).spec.slides[0].art).toEqual({ scene: join(tmp, "art.ts"), side: "left", size: 0.5 });
    // art is a common field of those layouts: it never lands in params
    expect((await loadDeck(join(tmp, "src.yaml"))).spec.slides[0].params).toEqual({ text: "Hi" });
    await expect(loadDeck(join(tmp, "both.yaml"))).rejects.toThrow(/slide "a": art: give either src \(a picture\) or scene/);
    await expect(loadDeck(join(tmp, "none.yaml"))).rejects.toThrow(/slide "a": art: give either src \(a picture\) or scene/);
    await expect(loadDeck(join(tmp, "big.yaml"))).rejects.toThrow(/slide "a": art\.size must be a share of the content width from 0\.25 to 0\.5, got 0\.6/);
    await expect(loadDeck(join(tmp, "side.yaml"))).rejects.toThrow(/slide "a": art\.side must be right \| left, got "top"/);
    await expect(loadDeck(join(tmp, "missing.yaml"))).rejects.toThrow(/slide "a": art\.src: file not found: .*nope\.svg/);
    await expect(loadDeck(join(tmp, "txt.yaml"))).rejects.toThrow(/slide "a": art\.src: must be a picture/);
    await expect(loadDeck(join(tmp, "table.yaml"))).rejects.toThrow(/slide "a": unknown field "art" \(art is for the layouts with one text column: title, statement, bullets, stats, agenda, end\)/);
    await expect(loadDeck(join(tmp, "sceneslide.yaml"))).rejects.toThrow(/slide "a": unknown field "art"/);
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

test("meta.notes: a file per second language of notes by slide id; a slide without an entry has none", async () => {
  const xx = join(F, "notes.xx.yaml");
  const deck = (notes: string) => `meta: { title: T, aspect: "16:9", lang: en, notes: ${notes} }
slides:
  - { id: tiny, layout: statement, text: One, notes: "Hold 1: One." }
  - { id: thin, layout: statement, text: Two }
  - { id: other, layout: statement, text: Three }
`;
  await inTemp({
    "deck.yaml": deck(`{ xx: ${xx} }`),
    "rel.yaml": deck("{ xx: notes/xx.yaml, yy: notes/yy.yaml }"),
    "notes/xx.yaml": `copy:${xx}`,
    "notes/yy.yaml": "# only comments: no notes in it\n",
    "unknown.yaml": deck("{ xx: stray.yaml }"),
    "stray.yaml": "tiny: Words.\nnope: Words for no slide.\n",
    "missing.yaml": deck("{ xx: none.yaml }"),
    "own.yaml": deck("{ en: notes/xx.yaml }"),
    "code.yaml": deck("{ Thai: notes/xx.yaml }"),
    "list.yaml": deck("[notes/xx.yaml]"),
    "empty.yaml": deck("{}"),
    "flat.yaml": deck("{ xx: flat-notes.yaml }"),
    "flat-notes.yaml": "- tiny\n- thin\n",
    "num.yaml": deck("{ xx: num-notes.yaml }"),
    "num-notes.yaml": "tiny: 42\n",
    "nulls.yaml": deck("{ xx: nulls-notes.yaml }"),
    "nulls-notes.yaml": "tiny: Words.\nthin:\n",
    "broken.yaml": deck("{ xx: broken-notes.yaml }"),
    "broken-notes.yaml": "tiny: [unclosed\n",
  }, async (tmp) => {
    const loaded = await loadDeck(join(tmp, "deck.yaml"));
    expect(loaded.spec.meta.notes).toEqual({ xx });
    const by = Object.fromEntries(loaded.spec.slides.map((s) => [s.id, s]));
    expect(by.tiny.notesAlt).toEqual({ xx: expect.stringMatching(/^\[calm\] .*\n\(.*\)\n\nห้ามพูด: /) });
    expect(by.thin.notesAlt).toEqual({ xx: expect.stringMatching(/^Hold 2 \(lines\): \[plain\] .*\n\(▸ A rule of one pixel\)\n/) });
    expect(by.other.notesAlt).toBeUndefined();
    expect(by.tiny.notes).toBe("Hold 1: One.");
    // on to the slide data, as every common field
    const { slides } = await resolveAssets(loaded);
    expect(slides.map((s) => Object.keys(s.notesAlt ?? {}))).toEqual([["xx"], ["xx"], []]);
    // relative to the deck folder; a file with no entries is allowed
    const rel = await loadDeck(join(tmp, "rel.yaml"));
    expect(rel.spec.meta.notes).toEqual({ xx: join(tmp, "notes/xx.yaml"), yy: join(tmp, "notes/yy.yaml") });
    expect(rel.spec.slides.map((s) => Object.keys(s.notesAlt ?? {}))).toEqual([["xx"], ["xx"], []]);
    // an empty entry counts as none
    expect((await loadDeck(join(tmp, "nulls.yaml"))).spec.slides.map((s) => s.notesAlt)).toEqual([{ xx: "Words." }, undefined, undefined]);
    const bad: [string, RegExp][] = [
      ["unknown.yaml", /meta\.notes\.xx: "nope" in .*stray\.yaml is not a slide id/],
      ["missing.yaml", /meta\.notes\.xx: file not found: .*none\.yaml/],
      ["own.yaml", /meta\.notes\.en: en is meta\.lang, whose notes are the slides' own `notes`/],
      ["code.yaml", /meta\.notes: "Thai" is not a language code/],
      ["list.yaml", /meta\.notes must be a mapping of language to notes file/],
      ["empty.yaml", /meta\.notes must be a mapping of language to notes file/],
      ["flat.yaml", /meta\.notes\.xx: .*flat-notes\.yaml must be a mapping of slide id to notes text, got a list/],
      ["broken.yaml", /meta\.notes\.xx: .*broken-notes\.yaml is not valid YAML/],
      ["num.yaml", /meta\.notes\.xx: "tiny" in .*num-notes\.yaml must be text, got 42: quote it/],
    ];
    for (const [file, re] of bad) {
      const err = await loadDeck(join(tmp, file)).then(() => "loaded", (e: unknown) => e);
      expect(err).toBeInstanceOf(DeckSpecError);
      expect([file, (err as Error).message]).toEqual([file, expect.stringMatching(new RegExp(`^deck\\.yaml: ${re.source}`))]);
    }
  });
});

test("meta.narration: lang is meta.lang or a language of meta.notes; files resolve against the deck folder, audio even when absent", async () => {
  const deck = (narration: string, notes = "") => `meta: { title: T, aspect: "16:9", lang: en${notes}, narration: ${narration} }
slides:
  - { id: a, layout: statement, text: Hi, notes: "Hold 1: [calm] Hi." }
`;
  await inTemp({
    "own.yaml": deck("{ lang: en }"),
    "full.yaml": deck(
      "{ lang: th, voice: voice/v.yaml, lexicon: lex.yaml, rules: rules.yaml, audio: sound/th, processing: { lufs: -18, head: 0.1 }, charsPerSec: 11.5, port: 5000 }",
      ", notes: { th: notes.th.yaml }",
    ),
    "inline.yaml": deck("{ lang: en, voice: { provider: fake, model: fake-tone, voice: tone }, audio: /abs/audio }"),
    "nulls.yaml": deck("{ lang: en, voice: null, port: null }"),
    "notes.th.yaml": "a: \"Hold 1: [calm] สวัสดี\"\n",
    "voice/v.yaml": "provider: fake\nmodel: fake-tone\nvoice: tone\n",
    "lex.yaml": "# none yet\n",
    "rules.yaml": "# none yet\n",
  }, async (tmp) => {
    expect((await loadDeck(join(tmp, "own.yaml"))).spec.meta.narration).toEqual({ lang: "en" });
    expect((await loadDeck(join(tmp, "full.yaml"))).spec.meta.narration).toEqual({
      lang: "th", voice: join(tmp, "voice/v.yaml"), lexicon: join(tmp, "lex.yaml"), rules: join(tmp, "rules.yaml"),
      audio: join(tmp, "sound/th"), processing: { lufs: -18, head: 0.1 }, charsPerSec: 11.5, port: 5000,
    });
    // an inline voice is kept for the narration config to check; an absolute audio path stays
    expect((await loadDeck(join(tmp, "inline.yaml"))).spec.meta.narration).toEqual({
      lang: "en", voice: { provider: "fake", model: "fake-tone", voice: "tone" }, audio: "/abs/audio",
    });
    // an empty optional field counts as absent
    expect((await loadDeck(join(tmp, "nulls.yaml"))).spec.meta.narration).toEqual({ lang: "en" });
    // a deck without it has none
    expect((await loadDeck(join(F, "basic/deck.yaml"))).spec.meta).not.toHaveProperty("narration");
  });
});

test("meta.narration errors are located DeckSpecErrors", async () => {
  const deck = (narration: string, notes = "") => `meta: { title: T, aspect: "16:9", lang: en${notes}, narration: ${narration} }
slides:
  - { id: a, layout: statement, text: Hi }
`;
  const th = ", notes: { th: notes.th.yaml }";
  const cases: [string, string, RegExp][] = [
    ["scalar", deck("th"), /meta\.narration must be a mapping with lang \(and voice, lexicon, rules, audio, processing, charsPerSec, port\), got "th"/],
    ["nolang", deck("{ voice: v.yaml }"), /meta\.narration\.lang is required/],
    ["code", deck("{ lang: Thai }"), /meta\.narration\.lang: "Thai" is not a language code/],
    ["nonotes", deck("{ lang: th }"), /meta\.narration\.lang: "th" is neither meta\.lang \(en\) nor a language of meta\.notes \(none\)/],
    ["other", deck("{ lang: fr }", th), /meta\.narration\.lang: "fr" is neither meta\.lang \(en\) nor a language of meta\.notes \(th\)/],
    ["unknown", deck("{ lang: en, speed: 2 }"), /meta\.narration: unknown field "speed" \(allowed: lang, voice, lexicon, rules, audio, processing, charsPerSec, port\)/],
    ["voicefile", deck("{ lang: en, voice: none.yaml }"), /meta\.narration\.voice: file not found: .*none\.yaml/],
    ["voicenum", deck("{ lang: en, voice: 3 }"), /meta\.narration\.voice must be a voice file \(voice\.yaml\) or a mapping \{ provider, model, voice \}, got 3/],
    ["lexicon", deck("{ lang: en, lexicon: none.yaml }"), /meta\.narration\.lexicon: file not found: .*none\.yaml/],
    ["rules", deck("{ lang: en, rules: none.yaml }"), /meta\.narration\.rules: file not found: .*none\.yaml/],
    ["audio", deck("{ lang: en, audio: 5 }"), /meta\.narration\.audio must be text, got 5/],
    ["procscalar", deck("{ lang: en, processing: loud }"), /meta\.narration\.processing must be a mapping with lufs, peak and\/or head, got "loud"/],
    ["lufs", deck("{ lang: en, processing: { lufs: 3 } }"), /meta\.narration\.processing\.lufs must be a loudness in LUFS below 0, got 3/],
    ["peak", deck("{ lang: en, processing: { peak: 1 } }"), /meta\.narration\.processing\.peak must be a peak in dBFS at most 0, got 1/],
    ["head", deck("{ lang: en, processing: { head: -0.1 } }"), /meta\.narration\.processing\.head must be seconds of silence from 0 to 2, got -0\.1/],
    ["gain", deck("{ lang: en, processing: { gain: 1 } }"), /meta\.narration\.processing: unknown field "gain"/],
    ["cps", deck("{ lang: en, charsPerSec: 0 }"), /meta\.narration\.charsPerSec must be a number > 0, got 0/],
    ["port", deck("{ lang: en, port: 70000 }"), /meta\.narration\.port must be a port number from 0 to 65535, got 70000/],
  ];
  await inTemp({ ...Object.fromEntries(cases.map(([name, yaml]) => [`${name}.yaml`, yaml])), "notes.th.yaml": "a: \"Hold 1: [calm] สวัสดี\"\n" }, async (tmp) => {
    for (const [name, , re] of cases) {
      const err = await loadDeck(join(tmp, `${name}.yaml`)).then(() => "loaded", (e: unknown) => e);
      expect(err).toBeInstanceOf(DeckSpecError);
      expect([name, (err as Error).message]).toEqual([name, expect.stringMatching(new RegExp(`^deck\\.yaml: ${re.source}`))]);
    }
  });
});

test("meta.runtime: the deck's own browser module, relative to the deck folder; it must exist", async () => {
  const deck = (runtime: string) => `meta: { title: T, aspect: "16:9", lang: en, runtime: ${runtime} }
slides:
  - { id: a, layout: statement, text: Hi }
`;
  await inTemp({
    "deck.yaml": deck("presenter/index.ts"),
    "presenter/index.ts": "export function attach() {}\n",
    "missing.yaml": deck("presenter/none.ts"),
    "empty.yaml": deck('""'),
  }, async (tmp) => {
    const { spec } = await loadDeck(join(tmp, "deck.yaml"));
    expect(spec.meta.runtime).toBe(join(tmp, "presenter/index.ts"));
    // a deck without one has none
    expect((await loadDeck(join(F, "basic/deck.yaml"))).spec.meta.runtime).toBeUndefined();
    for (const [file, re] of [["missing.yaml", /meta\.runtime: file not found: .*presenter\/none\.ts/], ["empty.yaml", /meta\.runtime/]] as const) {
      const err = await loadDeck(join(tmp, file)).then(() => "loaded", (e: unknown) => e);
      expect(err).toBeInstanceOf(DeckSpecError);
      expect([file, (err as Error).message]).toEqual([file, expect.stringMatching(re)]);
    }
  });
});
