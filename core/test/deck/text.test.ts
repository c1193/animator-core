import { test, expect, spyOn } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeck } from "../../src/deck/spec.ts";
import { collectStrings, segmentDeck, splitPlain } from "../../src/deck/text.ts";
import { createDeckText } from "../../src/deck/runtime/text.ts";

const BASIC = new URL("../fixtures/deck/basic/", import.meta.url).pathname;
const PIC = join(BASIC, "assets/pic.png");
const SLOW = 120_000;

/** A temp folder with the given files; `fn` gets its path; removed afterwards. */
async function inTemp(files: Record<string, string>, fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "deck-text-"));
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

test("splitPlain keeps whitespace as segments and rejoins exactly", () => {
  for (const s of ["One place for permits", "a  b", " lead", "trail ", "118 F / 21 P", "x", "\uFEFFa b"]) expect(splitPlain(s).join("")).toBe(s);
  expect(splitPlain("a b")).toEqual(["a", " ", "b"]);
  expect(splitPlain("")).toEqual([]);
});

test("collectStrings finds titles, tags, nested params and scene texts, without notes", async () => {
  const strings = await collectStrings(await loadDeck(join(BASIC, "deck.yaml")));
  for (const s of [
    "A deck for tests", "Five slides and one in the appendix", // title + layout field
    "2.1", "Before and after", "How to measure it", "Zero missed dates", // tag, column, table cell
    "Thirty days ahead", "The first spot", "A plain blue picture", // nested bullet sub, spot label, caption
    "Pulse one", "Pulse two", // scene texts
  ]) expect(strings).toContain(s);
  expect(strings.some((s) => s.includes("Speaker notes"))).toBe(false);
  expect(new Set(strings).size).toBe(strings.length);
  expect(strings.indexOf("A deck for tests")).toBeLessThan(strings.indexOf("Pulse one"));
});

test("collectStrings skips file paths: layout file fields and the brand logo", async () => {
  const strings = await collectStrings(await loadDeck(join(BASIC, "deck.yaml")));
  expect(strings).not.toContain(PIC);
  await inTemp({
    "deck.yaml": [
      'meta: { title: T, aspect: "16:9", lang: en, brand: { logo: logo.png, footer: Fixture footer } }',
      "slides:",
      "  - { id: cols, layout: columns, items: [{ heading: One, icon: logo.png }, { heading: Two }] }",
    ].join("\n"),
    "logo.png": `copy:${PIC}`,
  }, async (dir) => {
    const got = await collectStrings(await loadDeck(join(dir, "deck.yaml")));
    expect(got).toEqual(["Fixture footer", "One", "Two"]);
  });
});

test("collectStrings calls a function-valued texts with the slide's params", async () => {
  await inTemp({
    "deck.yaml": [
      'meta: { title: T, aspect: "16:9", lang: en }',
      "slides:",
      "  - { id: s, scene: scene.ts, params: { who: Ada, n: 3 } }",
    ].join("\n"),
    "scene.ts": 'export const texts = (p: Record<string, unknown>) => [`Hello ${p.who}`, `${p.n} items`];\nexport function mount() {}\n',
  }, async (dir) => {
    const got = await collectStrings(await loadDeck(join(dir, "deck.yaml")));
    expect(got).toEqual(["Ada", "Hello Ada", "3 items"]);
  });
});

test("collectStrings rejects a scene texts export that is not a string list", async () => {
  await inTemp({
    "deck.yaml": 'meta: { title: T, aspect: "16:9", lang: en }\nslides:\n  - { id: bad-texts, scene: scene.ts }\n',
    "scene.ts": "export const texts = [1, 2];\nexport function mount() {}\n",
  }, async (dir) => {
    const deck = await loadDeck(join(dir, "deck.yaml"));
    await expect(collectStrings(deck)).rejects.toThrow(/slide "bad-texts".*texts.*string/);
  });
});

test("segmentDeck never calls the Thai segmenter for an English deck", async () => {
  const strings = await collectStrings(await loadDeck(join(BASIC, "deck.yaml")));
  const spy = spyOn(Bun, "spawn");
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    const map = await segmentDeck([...strings, ""]);
    expect(spy).toHaveBeenCalledTimes(0);
    expect(Object.keys(map).sort()).toEqual([...strings, ""].sort());
    for (const [s, segs] of Object.entries(map)) expect(segs.join("")).toBe(s);
    expect(map["Zero missed dates"]).toEqual(["Zero", " ", "missed", " ", "dates"]);
    expect(map[""]).toEqual([]);
  } finally {
    process.env.PATH = path;
    spy.mockRestore();
  }
});

test("segmentDeck sends Thai strings to the segmenter", async () => {
  const spy = spyOn(Bun, "spawn");
  try {
    const thai = "ใบอนุญาต 28 ใบ";
    const map = await segmentDeck([thai, "a b", thai, "ดูแดชบอร์ด"]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(map[thai].join("")).toBe(thai);
    expect(map[thai].length).toBeGreaterThan(1);
    expect(map["a b"]).toEqual(["a", " ", "b"]);
    // The core dict is the default: without it newmm gives "ดู", "แด", "ช", "บอร์ด".
    expect(map["ดูแดชบอร์ด"]).toEqual(["ดู", "แดชบอร์ด"]);
  } finally {
    spy.mockRestore();
  }
}, SLOW);

test("createDeckText renders an unknown English string with its spaces", () => {
  const el = document.createElement("div");
  createDeckText({}).th(el, "3 / 19");
  expect(el.textContent).toBe("3 / 19");
  // "3 / 19".split(/(\s+)/) is "3", " ", "/", " ", "19": three words, two whitespace text nodes.
  expect([...el.querySelectorAll("span.tw")].map((s) => s.textContent)).toEqual(["3", "/", "19"]);
  expect(el.childNodes.length).toBe(5);
});

test("createDeckText uses the segment map for a known string", () => {
  const el = document.createElement("div");
  createDeckText({ "one place": ["one place"] }).th(el, "one place");
  expect([...el.querySelectorAll("span.tw")].map((s) => s.textContent)).toEqual(["one place"]);
});

test("createDeckText throws for an unknown Thai string", () => {
  const el = document.createElement("div");
  expect(() => createDeckText({ "a b": ["a", " ", "b"] }).th(el, "ใบอนุญาต")).toThrow(/not pre-segmented/);
});
