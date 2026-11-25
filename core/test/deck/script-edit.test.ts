// `anim deck script-edit`: the script page and its write-back. Every test works on a copy of the narrated fixture or on
// a small deck written here, never on the fixture in place. Nothing reads a key or reaches the network: the only
// voice is the fake one, narrate gets a fake provider and a fetch that throws, the CLI runs with an empty credential
// folder. The page itself is driven in a headless Chrome only with ANIMTOOL_E2E=1.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { ownerRewrite } from "../../src/deck/narration/check.ts";
import { narrate } from "../../src/deck/narration/narrate.ts";
import { MAX_BODY, PAGE_SCRIPT, localDate, scriptEdit, withOwnerRewrite, type PageData } from "../../src/deck/narration/script-edit.ts";
import { createFakeProvider } from "../../src/tts/fake.ts";
import { launchBrowser } from "./e2e.ts";
import { stageNarrated, type Staged } from "./narration/stage.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const E2E = process.env.ANIMTOOL_E2E === "1";
const TODAY = "2026-05-06";

let staged: Staged; // staged once (its clip takes ffmpeg); each test works on its own copy
let work: string;
let keys: string; // an empty credential folder
beforeAll(async () => {
  staged = await stageNarrated();
  work = mkdtempSync(join(tmpdir(), "deck-script-edit-"));
  keys = join(work, "no-keys");
  mkdirSync(keys);
}, 60_000);
afterAll(() => {
  staged?.dispose();
  rmSync(work, { recursive: true, force: true });
});

let copies = 0;
/** A fresh copy of the staged fixture. */
function copy() {
  const dir = join(work, `copy-${++copies}`);
  cpSync(staged.dir, dir, { recursive: true });
  return { dir, deck: join(dir, "deck.yaml"), notes: join(dir, "notes.th.yaml") };
}

/**
 * Gives clip `key` of a copy a voiced take as the page sees one: a manifest entry naming an mp3 that is in the audio
 * folder. The mp3 is an empty stand-in (nothing here plays it) and the entry's `sent` matches no words.
 */
function voicedClip(dir: string, key: string) {
  const audio = join(dir, "narration", "th");
  mkdirSync(audio, { recursive: true });
  const file = `${key.replace(/\//g, "-")}-00000000.mp3`;
  writeFileSync(join(audio, file), "");
  const path = join(audio, "manifest.json");
  const m = existsSync(path) ? JSON.parse(read(path)) as Record<string, unknown> : {};
  writeFileSync(path, JSON.stringify({ ...m, [key]: { file, sent: "000000000000", duration: 1, sentences: [] } }));
}

/**
 * A one-language narrated deck (its script is the slides' own notes), with a flow mapping and a flow sequence that a
 * YAML printer would lay out differently, and the notes of `welcome` indented by `indent` spaces past their key.
 */
const ownDeck = (indent = 2) => {
  const pad = " ".repeat(4 + indent);
  return `# A one-language narrated deck for the script page: the script is the slides' own notes.
meta:
  title: Script in deck.yaml
  aspect: "16:9"
  lang: en
  narration: { lang: en, voice: { provider: fake, model: fake-tone, voice: tone } }

slides:
  - id: welcome
    layout: statement
    text: One tap for 40 plots
    notes: |-
${pad}Hold 1: [warm] Welcome to the garden.
${pad}[calm] Our 40 plots share one tap.

  - id: thanks
    layout: end
    title: Thank you
    lines: [Questions are welcome]
    notes: |-
      Hold 1: [warm] Thank you for listening.
`;
};
function deckOwn(indent?: number) {
  return deckOf(ownDeck(indent));
}
/** A deck written from `text` into a folder of its own. */
function deckOf(text: string) {
  const dir = join(work, `own-${++copies}`);
  mkdirSync(dir);
  const deck = join(dir, "deck.yaml");
  writeFileSync(deck, text);
  return { dir, deck };
}

/** The meta of a one-language narrated deck, for the small decks below. */
const ONE_LANGUAGE = `meta:
  title: Script in deck.yaml
  aspect: "16:9"
  lang: en
  narration: { lang: en, voice: { provider: fake, model: fake-tone, voice: tone } }
`;

/**
 * A copy of the presentation scaffold with its placeholders filled and narration on in the slides' own language, so
 * its deck.yaml is the script: four `notes: |` blocks, comment lines between the slides, the last notes ending the file.
 */
function deckScaffold() {
  const dir = join(work, `scaffold-${++copies}`);
  cpSync(join(ROOT, "core/templates/presentation/scaffold"), dir, { recursive: true });
  const deck = join(dir, "deck.yaml");
  const values: Record<string, string> = { title: "Starter", name: "starter", lang: "en", speech: "en" };
  const filled = read(deck).replace(/\{\{(\w+)\}\}/g, (all, k: string) => values[k] ?? all);
  const on = filled.replace('\n  lang: "en"\n', '\n  lang: "en"\n  narration: { lang: en, voice: { provider: fake, model: fake-tone, voice: tone } }\n');
  expect(on).not.toBe(filled);
  expect(on).not.toContain("{{");
  writeFileSync(deck, on);
  return { dir, deck };
}

interface Page {
  base: string;
  port: number;
  logs: string[];
  html(): Promise<string>;
  data(): Promise<PageData>;
  post(path: string, body: unknown, headers?: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }>;
}

/** The script page of `deck` on a free port, stopped afterwards even when the test fails. */
async function withPage(deck: string, fn: (p: Page) => Promise<void>, today: () => string = () => TODAY): Promise<void> {
  const logs: string[] = [];
  const s = await scriptEdit(deck, { port: 0, today, log: (l) => logs.push(l) });
  const base = `http://127.0.0.1:${s.port}/`;
  const html = async () => {
    const r = await fetch(base);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    return r.text();
  };
  const p: Page = {
    base, port: s.port, logs, html,
    async data() {
      const m = /<script type="application\/json" id="script-data">([\s\S]*?)<\/script>/.exec(await html());
      expect(m).not.toBeNull();
      return JSON.parse(m![1]!) as PageData;
    },
    async post(path, body, headers = {}) {
      const r = await fetch(base + path, {
        method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
      });
      const text = await r.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      return { status: r.status, body: parsed };
    },
  };
  try {
    await fn(p);
  } finally {
    await s.stop();
  }
}

const read = (f: string) => readFileSync(f, "utf8");
const entries = (f: string) => parse(read(f)) as Record<string, string>;
const deckNotes = (f: string) => {
  const d = parse(read(f)) as { slides: { id: string; notes?: string }[]; appendix?: { id: string; notes?: string }[] };
  return Object.fromEntries([...d.slides, ...(d.appendix ?? [])].map((s) => [s.id, s.notes]));
};

/** Where two texts part, by lines: [from, toA) of `a` is replaced by [from, toB) of `b`; the rest is equal. */
function region(a: string, b: string) {
  const x = a.split("\n");
  const y = b.split("\n");
  let from = 0;
  while (from < x.length && from < y.length && x[from] === y[from]) from++;
  let back = 0;
  while (back < x.length - from && back < y.length - from && x[x.length - 1 - back] === y[y.length - 1 - back]) back++;
  return { from, toA: x.length - back, toB: y.length - back };
}
/** The line indexes [start, end) of the entry that begins with the line `head` and ends before the line `next`. */
function linesOf(text: string, head: string, next: string): [number, number] {
  const lines = text.split("\n");
  const start = lines.indexOf(head);
  const end = lines.indexOf(next, start + 1);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return [start, end];
}

test("the page lists every slide with its whole script and no audio yet: its own notes beside it, no clip to play", async () => {
  const c = copy();
  await withPage(c.deck, async (p) => {
    const html = await p.html();
    expect(html).toStartWith("<!doctype html>\n<html lang=\"en\">");
    expect(html).toContain("<title>Script: Narrated fixture</title>");
    expect(html).toContain(PAGE_SCRIPT);
    const d = await p.data();
    expect(d.lang).toBe("th");
    expect(d.slidesLang).toBe("en");
    expect(d.scriptFile).toBe(c.notes);
    expect(d.rewrite.date).toBe("2026-02-03"); // the fixture's own header line
    expect(d.rewriteRefused).toBeUndefined();
    const th = entries(c.notes);
    const en = deckNotes(c.deck);
    expect(d.rows.map((r) => r.id)).toEqual(["welcome", "rota", "booking", "thanks", "pump"]);
    for (const r of d.rows) {
      expect([r.id, r.text, r.present, r.editable]).toEqual([r.id, th[r.id]!, true, true]);
      expect(r.source).toBe(en[r.id]!); // the facts to carry
      expect(r.findings.filter((f) => f.level === "error")).toEqual([]);
      expect(r.clips.every((cl) => cl.file === undefined)).toBe(true);
    }
    expect(d.rows.find((r) => r.id === "pump")!.appendix).toBe(true);
    // the whole slide, stage lines and the paragraph about the whole slide included; its clips as the script parses
    const rota = d.rows.find((r) => r.id === "rota")!;
    expect(rota.text).toContain("(ชี้ที่ข้อแรก)");
    expect(rota.text).toContain("ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน");
    expect(rota.clips.map((cl) => cl.key)).toEqual(["rota/1", "rota/2", "rota/3"]);
    expect(d.rows.find((r) => r.id === "booking")!.clips.map((cl) => [cl.key, cl.cue ?? null])).toEqual([
      ["booking/1", null], ["booking/2/0", null], ["booking/2/1", "Pick a free slot"], ["booking/2/2", "The board shows it at once"],
    ]);
  });
  expect(existsSync(join(c.dir, "narration"))).toBe(false);
});

test("the page's own script compiles, and takes its text only through textContent", () => {
  expect(() => new Function(PAGE_SCRIPT)).not.toThrow();
  expect(PAGE_SCRIPT).not.toContain("innerHTML");
  expect(PAGE_SCRIPT).toContain("s.ta.lang = DATA.lang");
});

test("a save with no change writes nothing: the notes file stays byte-identical, its comment header included", async () => {
  const c = copy();
  const before = read(c.notes);
  await withPage(c.deck, async (p) => {
    const rota = (await p.data()).rows.find((r) => r.id === "rota")!;
    for (const after of [rota.text, `${rota.text}\n\n`, rota.text.replace(/\n/g, "\r\n")]) {
      const r = await p.post("save", { slide: "rota", before: rota.text, after });
      expect([r.status, r.body.saved]).toEqual([200, false]);
      expect(r.body.stale).toBeUndefined();
      expect(read(c.notes)).toBe(before);
    }
    expect(p.logs).toEqual([]);
  });
});

test("one edit changes only that slide's lines; the reverse edit gives the file back byte for byte", async () => {
  const c = copy();
  const original = read(c.notes);
  await withPage(c.deck, async (p) => {
    const rota = (await p.data()).rows.find((r) => r.id === "rota")!;
    const edited = rota.text.replace("ช่วงเวลาเลื่อนทุกสัปดาห์", "ทุกสัปดาห์ช่วงเวลาขยับไปหนึ่งช่อง");
    const r = await p.post("save", { slide: "rota", before: rota.text, after: edited });
    expect(r.status).toBe(200);
    expect(r.body.saved).toBe(true);
    expect((r.body.row as { text: string }).text).toBe(edited);
    // the words changed, but no clip of the slide was ever voiced: nothing can be stale, and no line says so
    expect(r.body.stale).toBeUndefined();
    expect(p.logs).toEqual([`saved rota into ${c.notes}`]);

    const now = read(c.notes);
    const [start, end] = linesOf(original, "rota: |-", "booking: |-");
    const d = region(original, now);
    expect(d.from).toBeGreaterThan(start);
    expect(d.toA).toBeLessThanOrEqual(end);
    expect(now.split("\n").slice(d.from, d.toB)).toEqual(["  Hold 2 (weekly): [plain] ทุกสัปดาห์ช่วงเวลาขยับไปหนึ่งช่อง"]);
    expect({ ...entries(c.notes), rota: rota.text }).toEqual(parse(original));
    expect(ownerRewrite(c.notes).date).toBe("2026-02-03");

    const back = await p.post("save", { slide: "rota", before: edited, after: rota.text });
    expect([back.status, back.body.saved]).toEqual([200, true]);
    expect(read(c.notes)).toBe(original);
  });
});

test("the stale line comes only for a slide that had a clip voiced before the save, and says how to bring it back", async () => {
  const c = copy();
  voicedClip(c.dir, "rota/2");
  await withPage(c.deck, async (p) => {
    const rows = (await p.data()).rows;
    const rota = rows.find((r) => r.id === "rota")!;
    const r = await p.post("save", { slide: "rota", before: rota.text, after: rota.text.replace("[warm] ไม่มีใคร", "[warm] จะได้ไม่มีใคร") });
    expect([r.status, r.body.saved]).toEqual([200, true]);
    expect(r.body.stale).toContain("The words of rota changed, so its clips are now stale");
    expect(r.body.stale).toContain(`anim deck narrate ${c.deck} --slide rota`);
    expect(r.body.stale).toContain("restart anim deck present");
    // welcome has no voiced clip: its words change with no such line
    const welcome = rows.find((x) => x.id === "welcome")!;
    const w = await p.post("save", { slide: "welcome", before: welcome.text, after: welcome.text.replace("[calm] มาดูว่า", "[calm] เรามาดูว่า") });
    expect([w.status, w.body.saved, w.body.stale]).toEqual([200, true, undefined]);
  });
});

test("only changed words make the stale line: a stage line or a paragraph about the whole slide does not, a tag does", async () => {
  const c = copy();
  voicedClip(c.dir, "rota/1");
  await withPage(c.deck, async (p) => {
    let text = (await p.data()).rows.find((r) => r.id === "rota")!.text;
    const step = async (after: string) => {
      const r = await p.post("save", { slide: "rota", before: text, after });
      expect([r.status, r.body.saved]).toEqual([200, true]);
      text = after;
      return r.body.stale;
    };
    expect(await step(text.replace("(ชี้ที่ข้อแรก)", "(ชี้ที่ข้อแรก แล้วหยุดสั้นๆ)"))).toBeUndefined();
    expect(await step(text.replace("ห้ามพูด: ชื่อคนที่ขอให้เปลี่ยน", "ห้ามพูด: ใครขอให้เปลี่ยน"))).toBeUndefined();
    expect(await step(text.replace("Hold 3 (board): [plain]", "Hold 3 (board): [warm]"))).toContain("its clips are now stale");
  });
});

test("deck.yaml as the script: the slide's notes rewritten in place, its [x] and { x } lines kept as written", async () => {
  const c = deckOwn();
  const original = read(c.deck);
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    expect(d.scriptFile).toBe(c.deck);
    expect(d.rows.map((r) => [r.id, r.editable, r.source])).toEqual([["welcome", true, undefined], ["thanks", true, undefined]]);
    const welcome = d.rows[0]!;
    expect(welcome.text).toBe("Hold 1: [warm] Welcome to the garden.\n[calm] Our 40 plots share one tap.");

    const same = await p.post("save", { slide: "welcome", before: welcome.text, after: welcome.text });
    expect([same.status, same.body.saved]).toEqual([200, false]);
    expect(read(c.deck)).toBe(original);

    const edited = "Hold 1: [warm] Welcome, everyone.\n[calm] Our 40 plots share a single tap.\n(wait for the room)";
    const r = await p.post("save", { slide: "welcome", before: welcome.text, after: edited });
    expect([r.status, r.body.saved]).toEqual([200, true]);
    const now = read(c.deck);
    const [start, end] = linesOf(original, "    notes: |-", "  - id: thanks");
    const g = region(original, now);
    expect(g.from).toBeGreaterThan(start);
    expect(g.toA).toBeLessThanOrEqual(end);
    expect(now).toContain("  narration: { lang: en, voice: { provider: fake, model: fake-tone, voice: tone } }\n");
    expect(now).toContain("    lines: [Questions are welcome]\n");
    expect(deckNotes(c.deck).welcome).toBe(edited);

    const back = await p.post("save", { slide: "welcome", before: edited, after: welcome.text });
    expect(back.status).toBe(200);
    expect(read(c.deck)).toBe(original);
  });
});

test("two writers: a save against older text gets 409 with the file's newer text and writes nothing; another slide still saves", async () => {
  const c = copy();
  await withPage(c.deck, async (p) => {
    const rows = (await p.data()).rows;
    const rota = rows.find((r) => r.id === "rota")!;
    const welcome = rows.find((r) => r.id === "welcome")!;
    // the AI rewrites rota's third hold in the file while the owner is on the page
    writeFileSync(c.notes, read(c.notes).replace("กระดานข้างประตูบอกไว้แล้ว", "ดูช่วงของสัปดาห์นี้ได้ที่กระดานข้างประตู"));
    const theirs = read(c.notes);
    const newer = entries(c.notes).rota!;
    const mine = rota.text.replace("[calm] ทั้ง 40 แปลง", "[calm] ทุกแปลงทั้ง 40 แปลง");
    const r = await p.post("save", { slide: "rota", before: rota.text, after: mine });
    expect(r.status).toBe(409);
    expect(r.body.current).toBe(newer);
    expect(r.body.error).toContain("rota: its script changed in");
    expect(read(c.notes)).toBe(theirs); // nothing overwritten
    expect(p.logs).toEqual([`refused a save of rota: its script changed in ${c.notes} since the page read it`]);

    // the other slide's save lands, and the AI's change to rota stays
    const w = await p.post("save", { slide: "welcome", before: welcome.text, after: welcome.text.replace("[calm] มาดูว่า", "[calm] วันนี้มาดูว่า") });
    expect([w.status, w.body.saved]).toEqual([200, true]);
    expect(entries(c.notes).rota).toBe(newer);
    // and once the owner has seen the newer text, a save made against it goes through
    const again = await p.post("save", { slide: "rota", before: newer, after: mine });
    expect([again.status, again.body.saved]).toEqual([200, true]);
    expect(entries(c.notes).rota).toBe(mine);
  });
});

test("only the page itself may write: a foreign Host, Origin or Sec-Fetch-Site gets 403, a body that is not JSON 415 or 400, an oversized one 413", async () => {
  const c = copy();
  const original = read(c.notes);
  await withPage(c.deck, async (p) => {
    const rota = (await p.data()).rows.find((r) => r.id === "rota")!;
    const edit = { slide: "rota", before: rota.text, after: rota.text.replace("[plain] ช่วงเวลา", "[plain] เวลา") };
    const seen = Object.fromEntries((await p.data()).rows.map((r) => [r.id, r.text]));
    // a page of another site, read through a name pointed at this machine, sees nothing
    expect((await fetch(p.base, { headers: { Host: `evil.example:${p.port}` } })).status).toBe(403);
    const voice = await fetch(`${p.base}voice/x.mp3`, { headers: { Host: `localhost:${p.port + 1}` } });
    expect(voice.status).toBe(403);
    const foreign: Record<string, string>[] = [
      { Origin: "http://evil.example" }, { Origin: "null" }, { Origin: `http://localhost:${p.port + 1}` }, { Origin: `https://localhost:${p.port}` },
      { "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-site" }, { Host: `evil.example:${p.port}` },
    ];
    for (const headers of foreign) {
      const r = await p.post("save", edit, headers);
      expect([headers, r.status]).toEqual([headers, 403]);
      const rw = await p.post("rewrite-done", { seen }, headers);
      expect([headers, rw.status]).toEqual([headers, 403]);
    }
    expect((await p.post("save", edit, { "content-type": "text/plain" })).status).toBe(415);
    expect((await p.post("save", edit, { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await p.post("save", "{ not json", {})).status).toBe(400);
    expect((await p.post("save", { slide: "rota" })).status).toBe(400);
    expect((await p.post("save", { slide: "nope", before: "", after: "Hold 1: [warm] x" })).status).toBe(404);
    expect((await p.post("save", { ...edit, after: "  \n " })).status).toBe(400);
    expect((await p.post("save", `{"slide":"rota","before":"","after":"${"x".repeat(MAX_BODY)}"}`)).status).toBe(413);
    expect((await fetch(`${p.base}save`)).status).toBe(405);
    expect((await fetch(p.base, { method: "PUT", body: "x" })).status).toBe(405);
    expect(read(c.notes)).toBe(original);
    expect(ownerRewrite(c.notes).date).toBe("2026-02-03");
    // the page's own origin, as Chrome sends it, is taken
    const ok = await p.post("save", edit, { Origin: `http://localhost:${p.port}`, "Sec-Fetch-Site": "same-origin" });
    expect([ok.status, ok.body.saved]).toEqual([200, true]);
  });
});

test("Rewrite done is the only way the page writes the owner-rewrite line, and only on the script the page shows", async () => {
  const c = copy();
  const original = read(c.notes);
  const stripped = original.replace(/^# owner-rewrite: \d{4}-\d{2}-\d{2}\n/m, "");
  expect(stripped).not.toBe(original);
  writeFileSync(c.notes, stripped);
  let day = TODAY;
  await withPage(c.deck, async (p) => {
    let d = await p.data();
    expect(d.rewrite.date).toBeUndefined();
    expect(d.rewrite.text).toContain("owner-rewrite: none yet");
    const seenBefore = Object.fromEntries(d.rows.map((r) => [r.id, r.text]));

    // an ordinary save never writes it
    const rota = d.rows.find((r) => r.id === "rota")!;
    const edited = rota.text.replace("[warm] ไม่มีใคร", "[warm] จะได้ไม่มีใคร");
    expect((await p.post("save", { slide: "rota", before: rota.text, after: edited })).status).toBe(200);
    expect(ownerRewrite(c.notes).date).toBeUndefined();
    expect(read(c.notes).split("\n").slice(0, 9)).toEqual(stripped.split("\n").slice(0, 9));

    // the page's script is older than the file's: refused, nothing written
    const stale = await p.post("rewrite-done", { seen: seenBefore });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toContain("changed since the page read it");
    expect(ownerRewrite(c.notes).date).toBeUndefined();

    d = await p.data();
    const seen = Object.fromEntries(d.rows.map((r) => [r.id, r.text]));
    const data = parse(read(c.notes));
    const r = await p.post("rewrite-done", { seen });
    expect(r.status).toBe(200);
    expect(r.body.rewrite).toEqual({ date: TODAY, text: `owner-rewrite: ${TODAY}` });
    expect(ownerRewrite(c.notes).date).toBe(TODAY);
    // right below the header's last comment line, where the fixture had its own; nothing else moved
    expect(read(c.notes)).toBe(original.replace("2026-02-03", TODAY).replace(rota.text.split("\n")[4]!, edited.split("\n")[4]!));
    expect(parse(read(c.notes))).toEqual(data);
    expect(p.logs.at(-1)).toBe(`recorded owner-rewrite ${TODAY} in ${c.notes}`);
    expect((await p.data()).rewrite.date).toBe(TODAY);

    // a later one rewrites the same line
    day = "2026-05-07";
    expect((await p.post("rewrite-done", { seen })).status).toBe(200);
    expect(read(c.notes).match(/owner-rewrite/g)?.length).toBe(original.match(/owner-rewrite/g)?.length);
    expect(ownerRewrite(c.notes).date).toBe("2026-05-07");
  }, () => day);
});

test("Rewrite done is refused while a spoken line still holds a placeholder of the starter script, and nothing is written", async () => {
  const c = copy();
  const stripped = read(c.notes).replace(/^# owner-rewrite: \d{4}-\d{2}-\d{2}\n/m, "");
  writeFileSync(c.notes, stripped.replace("[warm] ขอบคุณที่ฟังครับ", "[warm] <thanks, and the invitation to ask>"));
  const before = read(c.notes);
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    const seen = Object.fromEntries(d.rows.map((r) => [r.id, r.text]));
    const r = await p.post("rewrite-done", { seen });
    expect(r.status).toBe(422);
    expect(r.body.error).toBe("the script still holds a placeholder of the starter script (thanks Hold 1), and nothing was written: write the words to say in its place, save, then record the rewrite");
    expect(read(c.notes)).toBe(before);
    expect(ownerRewrite(c.notes).date).toBeUndefined();
    // the words written in its place: the rewrite is recorded
    const thanks = d.rows.find((x) => x.id === "thanks")!;
    expect((await p.post("save", { slide: "thanks", before: thanks.text, after: thanks.text.replace("<thanks, and the invitation to ask>", "ขอบคุณที่ฟังครับ") })).status).toBe(200);
    const now = Object.fromEntries((await p.data()).rows.map((x) => [x.id, x.text]));
    expect((await p.post("rewrite-done", { seen: now })).status).toBe(200);
    expect(ownerRewrite(c.notes).date).toBe(TODAY);
  });
});

test("Rewrite done on a script in deck.yaml writes deck.yaml's header", async () => {
  const c = deckOwn();
  const original = read(c.deck);
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    const r = await p.post("rewrite-done", { seen: Object.fromEntries(d.rows.map((x) => [x.id, x.text])) });
    expect(r.status).toBe(200);
    expect(ownerRewrite(c.deck).date).toBe(TODAY);
    const lines = original.split("\n");
    lines.splice(1, 0, `# owner-rewrite: ${TODAY}`);
    expect(read(c.deck)).toBe(lines.join("\n"));
  });
});

test("an entry the page would not write back as laid out is read-only; such a file refuses Rewrite done too, with the line to add by hand", async () => {
  const c = deckOwn(4); // welcome's notes four spaces past their key, where a printer puts two
  const original = read(c.deck);
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    const welcome = d.rows.find((r) => r.id === "welcome")!;
    expect(welcome.text).toBe("Hold 1: [warm] Welcome to the garden.\n[calm] Our 40 plots share one tap.");
    expect([welcome.present, welcome.editable]).toEqual([true, false]);
    expect(welcome.why).toContain("edit it in the file by hand");
    expect(d.rows.find((r) => r.id === "thanks")!.editable).toBe(true);
    expect(d.rewriteRefused).toContain('add the line "# owner-rewrite: <YYYY-MM-DD>" to the header of');
    expect(d.rewriteRefused).toContain("by hand");

    const r = await p.post("save", { slide: "welcome", before: welcome.text, after: `${welcome.text}\n[calm] One more line.` });
    expect(r.status).toBe(422);
    expect(r.body.error).toContain("by hand");
    const rw = await p.post("rewrite-done", { seen: Object.fromEntries(d.rows.map((x) => [x.id, x.text])) });
    expect(rw.status).toBe(422);
    expect(rw.body.error).toContain(`add the line "# owner-rewrite: <YYYY-MM-DD>" to the header of ${c.deck} by hand`);
    expect(read(c.deck)).toBe(original);
  });
});

/** Every way the box can hold the file's text unchanged: as it is, without or with extra line breaks at its end, CRLF. */
const unchanged = (text: string) => [text, text.trimEnd(), `${text}\n\n`, text.replace(/\n/g, "\r\n")];

test("the scaffold's deck.yaml as the script (`notes: |`): no change writes nothing; an edit and its reverse give the file back byte for byte, `|` kept", async () => {
  const c = deckScaffold();
  const original = read(c.deck);
  expect(original.match(/^ {4}notes: \|$/gm)).toHaveLength(4);
  expect(original).toEndWith("your questions.\n");
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    expect(d.rows.map((r) => [r.id, r.editable])).toEqual([["title", true], ["agenda", true], ["example", true], ["end", true]]);
    expect(d.rewriteRefused).toBeUndefined();
    for (const r of d.rows) {
      expect(r.text).toEndWith(".\n"); // a `|` block's value keeps its last line break
      for (const after of unchanged(r.text)) {
        const s = await p.post("save", { slide: r.id, before: r.text, after });
        expect([r.id, s.status, s.body.saved]).toEqual([r.id, 200, false]);
        expect(read(c.deck)).toBe(original);
      }
    }
    expect(p.logs).toEqual([]);

    // a slide in the middle with three paragraphs, and the last slide, whose notes end the file
    for (const [id, from, to] of [
      ["example", "where one change takes them", "where a single change takes them"],
      ["end", "I am happy to take", "I will gladly take"],
    ] as const) {
      const row = d.rows.find((r) => r.id === id)!;
      const edited = row.text.replace(from, to);
      expect(edited).not.toBe(row.text);
      const r = await p.post("save", { slide: id, before: row.text, after: edited });
      expect([id, r.status, r.body.saved]).toEqual([id, 200, true]);
      expect((r.body.row as { text: string }).text).toBe(edited);
      const now = read(c.deck);
      const g = region(original, now);
      const line = original.split("\n").slice(g.from, g.toA);
      expect(line).toHaveLength(1); // one line of the entry, its `notes: |` header and the file's end as they were
      expect(now.split("\n").slice(g.from, g.toB)).toEqual([line[0]!.replace(from, to)]);
      expect(deckNotes(c.deck)[id]).toBe(edited);

      const back = await p.post("save", { slide: id, before: edited, after: row.text });
      expect([id, back.status, back.body.saved]).toEqual([id, 200, true]);
      expect(read(c.deck)).toBe(original);
    }

    // Rewrite done adds one header line and touches nothing else
    const rw = await p.post("rewrite-done", { seen: Object.fromEntries(d.rows.map((x) => [x.id, x.text])) });
    expect(rw.status).toBe(200);
    expect(ownerRewrite(c.deck).date).toBe(TODAY);
    const lines = read(c.deck).split("\n");
    expect(lines.filter((l) => l !== `# owner-rewrite: ${TODAY}`)).toEqual(original.split("\n"));
  });
});

test("a notes file with `|` and `|+` blocks: no change writes nothing; an edit and its reverse give the file back byte for byte, each header kept", async () => {
  const c = copy();
  const plain = read(c.notes);
  writeFileSync(c.notes, plain.replace("\nrota: |-\n", "\nrota: |\n").replace("\nbooking: |-\n", "\nbooking: |+\n"));
  const original = read(c.notes);
  expect(original.length).toBe(plain.length - 1);
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    expect(d.rows.every((r) => r.editable)).toBe(true);
    expect(d.rewriteRefused).toBeUndefined();
    const rota = d.rows.find((r) => r.id === "rota")!;
    const booking = d.rows.find((r) => r.id === "booking")!;
    expect(rota.text).toEndWith("ชื่อคนที่ขอให้เปลี่ยน\n");
    expect(booking.text).toEndWith("ราคาของแอป\n\n"); // keep: the blank line before the next entry is the value's
    for (const r of [rota, booking]) {
      for (const after of unchanged(r.text)) {
        const s = await p.post("save", { slide: r.id, before: r.text, after });
        expect([r.id, s.status, s.body.saved]).toEqual([r.id, 200, false]);
        expect(read(c.notes)).toBe(original);
      }
    }
    for (const [row, from, to] of [[rota, "ช่วงเวลาเลื่อนทุกสัปดาห์", "ทุกสัปดาห์ช่วงเวลาขยับไปหนึ่งช่อง"], [booking, "เลือกช่วงที่ว่าง", "เลือกช่วงที่ยังว่าง"]] as const) {
      const edited = row.text.replace(from, to);
      expect(edited).not.toBe(row.text);
      const r = await p.post("save", { slide: row.id, before: row.text, after: edited });
      expect([row.id, r.status, r.body.saved]).toEqual([row.id, 200, true]);
      const now = read(c.notes);
      const g = region(original, now);
      const line = original.split("\n").slice(g.from, g.toA);
      expect(line).toHaveLength(1);
      expect(now.split("\n").slice(g.from, g.toB)).toEqual([line[0]!.replace(from, to)]);
      expect(entries(c.notes)[row.id]).toBe(edited);
      const back = await p.post("save", { slide: row.id, before: edited, after: row.text });
      expect([row.id, back.status, back.body.saved]).toEqual([row.id, 200, true]);
      expect(read(c.notes)).toBe(original);
    }
  });
});

test("a script file with no newline at its end: its last entry is read-only and says so; the others still save", async () => {
  const c = copy();
  writeFileSync(c.notes, read(c.notes).replace(/\n$/, ""));
  const original = read(c.notes);
  expect(original).not.toEndWith("\n");
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    const pump = d.rows.find((r) => r.id === "pump")!; // the file's last entry
    expect([pump.present, pump.editable]).toEqual([true, false]);
    expect(pump.why).toContain(`its entry in ${c.notes} ends the file, and the file does not end with a newline`);
    expect(pump.why).not.toContain("indentation or quoting");
    expect(d.rows.filter((r) => r.id !== "pump").every((r) => r.editable)).toBe(true);
    expect(d.rewriteRefused).toContain("the entry of pump ends the file, and the file does not end with a newline");
    const r = await p.post("save", { slide: "pump", before: pump.text, after: `${pump.text}\n\nอ้างอิง: อีกหนึ่งบรรทัด` });
    expect(r.status).toBe(422);
    expect(read(c.notes)).toBe(original);
    const rota = d.rows.find((x) => x.id === "rota")!;
    const ok = await p.post("save", { slide: "rota", before: rota.text, after: rota.text.replace("[plain] ช่วงเวลา", "[plain] เวลา") });
    expect([ok.status, ok.body.saved]).toEqual([200, true]);
    expect(read(c.notes)).toEndWith(original.slice(-40)); // still no newline at the end
  });
});

test("a write that would not read back as the new text, or that would change another slide too, is refused with nothing written", async () => {
  // a list indented four spaces with one-line notes: each passes as written back, but a printer's two-line block, or
  // its folded long line, lands at the printer's indentation, which is not deeper than this file's key
  const indented = deckOf(`${ONE_LANGUAGE}
slides:
    - id: welcome
      layout: statement
      text: One tap for 40 plots
      notes: Welcome to the garden.
    - id: thanks
      layout: end
      title: Thank you
      lines: [Questions are welcome]
      notes: Thank you for listening.
`);
  const first = read(indented.deck);
  await withPage(indented.deck, async (p) => {
    const welcome = (await p.data()).rows.find((r) => r.id === "welcome")!;
    expect(welcome.editable).toBe(true);
    // read back, its two lines are two keys of the slide and its notes are empty
    const two = await p.post("save", { slide: "welcome", before: welcome.text, after: "Hold 1: Welcome to the garden.\nHold 2: Our 40 plots share one tap." });
    expect(two.status).toBe(422);
    expect(two.body.error).toContain("the result would not hold the new text exactly");
    const long = await p.post("save", { slide: "welcome", before: welcome.text, after: `Welcome to the garden, ${"where every plot shares one tap and one rota ".repeat(3)}` });
    expect(long.status).toBe(422);
    expect(long.body.error).toContain("the result would not be valid YAML");
    expect(read(indented.deck)).toBe(first);
    // a one-line edit lands
    const one = await p.post("save", { slide: "welcome", before: welcome.text, after: "Welcome to our garden." });
    expect([one.status, one.body.saved]).toEqual([200, true]);
    expect(read(indented.deck)).toBe(first.replace("notes: Welcome to the garden.", "notes: Welcome to our garden."));
  });

  // an entry with an anchor that another slide's notes repeat: writing it would change that slide's script as well
  const shared = deckOf(`${ONE_LANGUAGE}
slides:
  - id: welcome
    layout: statement
    text: One tap for 40 plots
    notes: &shared |-
      Hold 1: [warm] Welcome to the garden.
  - id: thanks
    layout: end
    title: Thank you
    lines: [Questions are welcome]
    notes: *shared
`);
  const second = read(shared.deck);
  await withPage(shared.deck, async (p) => {
    const rows = (await p.data()).rows;
    expect(rows.map((r) => [r.id, r.editable])).toEqual([["welcome", true], ["thanks", false]]);
    const welcome = rows[0]!;
    const r = await p.post("save", { slide: "welcome", before: welcome.text, after: "Hold 1: [warm] Welcome, everyone." });
    expect(r.status).toBe(422);
    expect(r.body.error).toContain("the result would change more than this slide's entry");
    expect(read(shared.deck)).toBe(second);
  });
});

test("a slide with no entry in the script file is listed read-only: its first draft goes into the file", async () => {
  const c = copy();
  writeFileSync(c.notes, read(c.notes).replace(/\nthanks: \|-\n {2}Hold 1: [^\n]*\n/, "\n"));
  const original = read(c.notes);
  await withPage(c.deck, async (p) => {
    const d = await p.data();
    const thanks = d.rows.find((r) => r.id === "thanks")!;
    expect([thanks.text, thanks.present, thanks.editable]).toEqual(["", false, false]);
    expect(thanks.why).toContain("no entry for this slide in");
    expect(thanks.findings.map((f) => f.level)).toContain("error"); // the check names the missing script
    expect(d.rows.filter((r) => r.id !== "thanks").every((r) => r.editable)).toBe(true);
    expect(d.rewriteRefused).toBeUndefined();
    const r = await p.post("save", { slide: "thanks", before: "", after: "Hold 1: [warm] ขอบคุณครับ" });
    expect(r.status).toBe(422);
    expect(read(c.notes)).toBe(original);
  });
});

test("with audio: each clip plays from voice/, and after a save that changed its words the clip is marked as voiced from other words", async () => {
  const c = copy();
  const lines: string[] = [];
  const noFetch = (async () => {
    throw new Error("no request may leave this test");
  }) as unknown as typeof fetch;
  const code = await narrate(c.deck, {}, { out: (l) => lines.push(l), err: (l) => lines.push(l), provider: createFakeProvider(), credentialDir: keys, fetch: noFetch });
  if (code !== 0) console.log(lines.join("\n"));
  expect(code).toBe(0);
  await withPage(c.deck, async (p) => {
    const rota = (await p.data()).rows.find((r) => r.id === "rota")!;
    expect(rota.clips.map((cl) => [cl.key, !!cl.file, cl.stale])).toEqual([["rota/1", true, false], ["rota/2", true, false], ["rota/3", true, false]]);
    const mp3 = await fetch(`${p.base}voice/${rota.clips[1]!.file}`);
    expect(mp3.status).toBe(200);
    expect(mp3.headers.get("content-type")).toBe("audio/mpeg");
    expect((await mp3.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    for (const path of ["voice/manifest.json", "voice/..%2Fdeck.yaml", "voice/.hidden.mp3", "voice/none-h1-00000000.mp3", "deck.yaml"]) {
      expect([path, (await fetch(p.base + path)).status]).toEqual([path, 404]);
    }
    const r = await p.post("save", { slide: "rota", before: rota.text, after: rota.text.replace("[warm] ไม่มีใคร", "[warm] จะได้ไม่มีใคร") });
    expect(r.status).toBe(200);
    expect(r.body.stale).toContain("its clips are now stale");
    const row = r.body.row as PageData["rows"][number];
    expect(row.clips.map((cl) => [cl.key, cl.stale])).toEqual([["rota/1", false], ["rota/2", true], ["rota/3", false]]);
  });
}, 120_000); // a whole fake-voice narrate run: one encode per clip

test("withOwnerRewrite: a header line rewritten in place, a new one below the last comment, or a first line of its own", () => {
  expect(withOwnerRewrite("# a\n#  owner-rewrite: 2020-01-01 (first pass)\n# b\n\nx: 1\n", TODAY)).toBe(`# a\n# owner-rewrite: ${TODAY}\n# b\n\nx: 1\n`);
  expect(withOwnerRewrite("# a\n# b\n\nx: 1\n# owner-rewrite: 2020-01-01\n", TODAY)).toBe(`# a\n# b\n# owner-rewrite: ${TODAY}\n\nx: 1\n# owner-rewrite: 2020-01-01\n`);
  expect(withOwnerRewrite("x: 1\n", TODAY)).toBe(`# owner-rewrite: ${TODAY}\n\nx: 1\n`);
  expect(withOwnerRewrite("# a\r\n\r\nx: 1\r\n", TODAY)).toBe(`# a\r\n# owner-rewrite: ${TODAY}\r\n\r\nx: 1\r\n`);
  // a leading "---" is part of the header, as ownerRewrite reads it: one line, never a second
  expect(withOwnerRewrite("---\n# a\n# owner-rewrite: 2020-01-01\nx: 1\n", TODAY)).toBe(`---\n# a\n# owner-rewrite: ${TODAY}\nx: 1\n`);
  expect(withOwnerRewrite("---\n# a\n\nx: 1\n", TODAY)).toBe(`---\n# a\n# owner-rewrite: ${TODAY}\n\nx: 1\n`);
  expect(localDate(new Date(2026, 0, 2, 23, 59))).toBe("2026-01-02");
});

/** `anim deck …` in a child process, with an empty credential folder. */
function spawnAnim(args: string[]) {
  return Bun.spawn([process.execPath, "core/src/cli/anim.ts", "deck", ...args], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: keys },
  });
}

test("anim deck script-edit: one stdout line with the URL, the page served, exit 0 on SIGINT", async () => {
  const c = copy();
  const p = spawnAnim(["script-edit", c.deck, "--port", "0"]);
  const reader = p.stdout.getReader();
  const dec = new TextDecoder();
  let stdout = "";
  try {
    while (!stdout.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      stdout += dec.decode(value, { stream: true });
    }
    const url = stdout.split("\n")[0]!;
    expect(url).toMatch(/^http:\/\/localhost:\d+\/$/);
    const page = await fetch(url.replace("localhost", "127.0.0.1"));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>Script: Narrated fixture</title>");
  } finally {
    p.kill("SIGINT");
  }
  expect(await p.exited).toBe(0);
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    stdout += dec.decode(value, { stream: true });
  }
  expect(stdout.trim().split("\n")).toHaveLength(1);
}, 30_000);

test("anim deck script-edit: its usage line, and its errors", async () => {
  const c = copy();
  const run = async (...args: string[]) => {
    const p = spawnAnim(args);
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, stdout, stderr };
  };
  expect((await run("--help")).stdout).toContain("anim deck script-edit <deck.yaml> [--port N]");
  const plain = join(work, "plain");
  mkdirSync(plain, { recursive: true });
  writeFileSync(join(plain, "deck.yaml"), "meta:\n  title: Plain\n  aspect: \"16:9\"\n  lang: en\nslides:\n  - id: a\n    layout: statement\n    text: Hi\n");
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  try {
    for (const [args, says] of [
      [["script-edit"], "script-edit: missing <deck.yaml>"],
      [["script-edit", c.deck, "--out", join(work, "x")], "--out is for build and check (script-edit writes only into the script file)"],
      [["script-edit", c.deck, "--slide", "rota"], "--slide is for check, narrate and script-check"],
      [["script-edit", c.deck, "--times"], "--times is for script-check"],
      [["script-edit", c.deck, "--dry-run"], "--dry-run, --all, --quota and --force are for narrate"],
      [["script-edit", c.deck, "--port", "x"], "--port must be an integer from 0 to 65535"],
      [["check", c.deck, "--port", "1"], "--port is for serve, present and script-edit"],
      [["script-edit", join(plain, "deck.yaml"), "--port", "0"], "meta.narration is not set"],
      [["script-edit", c.deck, "--port", String(taken.port)], `anim deck script-edit: cannot listen on 127.0.0.1:${taken.port}`],
    ] as const) {
      const r = await run(...args);
      expect([args, r.code]).toEqual([args, 2]);
      expect(r.stderr).toContain(says);
    }
  } finally {
    taken.stop(true);
  }
  expect(existsSync(join(work, "x"))).toBe(false);
}, 60_000);

test.skipIf(!E2E)("in Chrome: a box saved lands in the file; a save against newer text shows it and keeps the box; Rewrite done records the day", async () => {
  const c = copy();
  writeFileSync(c.notes, read(c.notes).replace(/^# owner-rewrite: \d{4}-\d{2}-\d{2}\n/m, ""));
  voicedClip(c.dir, "rota/2"); // so that a change of rota's words leaves a clip stale
  const s = await scriptEdit(c.deck, { port: 0, today: () => TODAY });
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`page error: ${String(e)}`));
    page.on("console", (m) => {
      // Chrome logs the refused save below (409) as a resource that failed to load: that one is expected
      if (m.type() === "error" && !m.text().includes("status of 409")) errors.push(`console error: ${m.text()}`);
    });
    page.on("dialog", (d) => void d.accept());
    await page.goto(s.url, { waitUntil: "load" });
    await page.waitForSelector("#slide-rota textarea");
    const box = (id: string) => page.$eval(`#slide-${id} textarea`, (t) => (t as HTMLTextAreaElement).value);
    const type = (id: string, value: string) =>
      page.$eval(`#slide-${id} textarea`, (t, v) => {
        (t as HTMLTextAreaElement).value = v;
        t.dispatchEvent(new Event("input"));
      }, value);
    const textOf = (sel: string) => page.$eval(sel, (e) => e.textContent ?? "");
    const until = (sel: string, part: string) =>
      page.waitForFunction((q, w) => (document.querySelector(q)?.textContent ?? "").includes(w), { timeout: 10_000 }, sel, part);
    expect(await page.$eval("#slide-rota textarea", (t) => (t as HTMLTextAreaElement).lang)).toBe("th");
    expect(await page.$eval("#rewrite-state", (e) => e.textContent)).toContain("owner-rewrite: none yet");

    // an edit, saved: the file has it, and one line says the clips are stale
    const rota = await box("rota");
    const mine = rota.replace("[warm] ไม่มีใคร", "[warm] จะได้ไม่มีใคร");
    await type("rota", mine);
    expect(await textOf("#unsaved")).toBe("1 slide not saved");
    expect(await page.$eval("#rewrite", (b) => (b as HTMLButtonElement).disabled)).toBe(true);
    await page.click("#slide-rota .save");
    await until("#slide-rota .status", "Saved at");
    expect(entries(c.notes).rota).toBe(mine);
    expect(await textOf("#slide-rota .stale")).toContain("--slide rota");
    expect(await textOf("#unsaved")).toBe("all saved");

    // the AI edits the same slide in the file; the owner's next save is refused, the newer text shown, the box kept
    writeFileSync(c.notes, read(c.notes).replace("กระดานข้างประตูบอกไว้แล้ว", "ดูได้ที่กระดานข้างประตู"));
    const theirs = read(c.notes);
    const second = mine.replace("[calm] ทั้ง 40 แปลง", "[calm] ทุกแปลง");
    await type("rota", second);
    await page.click("#slide-rota .save");
    await page.waitForSelector("#slide-rota .conflict:not([hidden])");
    expect(await textOf("#slide-rota .conflict pre")).toBe(entries(c.notes).rota!);
    expect(await box("rota")).toBe(second);
    expect(read(c.notes)).toBe(theirs);
    // keep my text: the next save writes it over the file's text, knowingly
    await page.click("#slide-rota .conflict .keep");
    await page.click("#slide-rota .save");
    await until("#slide-rota .status", "Saved at");
    expect(entries(c.notes).rota).toBe(second);

    // Rewrite done, confirmed: today's date in the header
    await page.click("#rewrite");
    await page.waitForSelector("#confirm:not([hidden]) button.primary");
    await page.click("#confirm button.primary");
    await until("#confirm", "Recorded");
    expect(ownerRewrite(c.notes).date).toBe(TODAY);
    expect(await textOf("#rewrite-state")).toBe(`owner-rewrite: ${TODAY}`);

    // a draft not saved comes back after a reload
    await type("welcome", "Hold 1: [warm] ร่างที่ยังไม่ได้บันทึก");
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#slide-welcome textarea");
    expect(await box("welcome")).toBe("Hold 1: [warm] ร่างที่ยังไม่ได้บันทึก");
    expect(await textOf("#unsaved")).toBe("1 slide not saved");
    expect(errors).toEqual([]);
  } finally {
    await browser.close().catch(() => undefined);
    await s.stop();
  }
}, 120_000);
