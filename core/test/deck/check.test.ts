// anim deck check: a still of every hold, the deck audit (the frame audit plus legibility and text on text), the
// contact sheet and deck.pdf. Real browser: every checkDeck builds its deck and launches its own Chrome, so the
// basic and audit fixtures are checked once and the tests read the results.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { checkDeck, type DeckCheck } from "../../src/deck/check.ts";
import type { DeckIssue } from "../../src/deck/runtime/audit.ts";
import { slideNotesWarnings } from "../../src/deck/runtime/notes.ts";

const CORE = resolve(import.meta.dir, "../..");
const ROOT = resolve(CORE, "..");
const FIX = join(CORE, "test/fixtures/deck");
const BASIC = join(FIX, "basic/deck.yaml");
const TOOLONG = join(FIX, "toolong/deck.yaml");
const AUDIT = join(FIX, "audit/deck.yaml");
/** One check of a small deck: a build, a browser launch, a still per hold. */
const T = 60_000;

/** Every hold of the basic fixture: title 1, points 3 (build: each), compare 2 (rows), pulse 2, end 1, fig 3 (two spots). */
const BASIC_STILLS = [
  "01-title-h1.png", "02-points-h1.png", "02-points-h2.png", "02-points-h3.png", "03-compare-h1.png", "03-compare-h2.png",
  "04-pulse-h1.png", "04-pulse-h2.png", "05-end-h1.png", "06-fig-h1.png", "06-fig-h2.png", "06-fig-h3.png",
];

let work: string;
let basic: DeckCheck;
let audited: DeckCheck;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-check-"));
  basic = await checkDeck(BASIC, join(work, "basic"));
  audited = await checkDeck(AUDIT, join(work, "audit"));
}, 2 * T);
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Width and height from a PNG's IHDR chunk; throws when `file` is not a PNG. */
function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  if (b.toString("latin1", 1, 4) !== "PNG") throw new Error(`${file} is not a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/** Pages of a PDF: pdfinfo when installed, else the page objects ("/Type /Page", not the "/Type /Pages" tree). */
function pdfPages(file: string): number {
  const pdfinfo = Bun.which("pdfinfo");
  if (pdfinfo) return Number(/^Pages:\s+(\d+)/m.exec(Bun.spawnSync([pdfinfo, file]).stdout.toString())![1]);
  return (readFileSync(file, "latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
}

async function anim(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
}

/** The issues of one slide, as "<kind> <detail>". */
const of = (issues: DeckIssue[], slide: string) => issues.filter((i) => i.slide === slide).map((i) => `${i.kind} ${i.detail}`);

test("notes that do not follow the holds are a warning, not an issue, in every language", () => {
  expect(basic.warnings).toEqual([]);                          // its only notes are not split by hold
  // the audit fixture's notes in a second language (../notes.xx.yaml): tiny's are not split, thin's lack a Hold 1
  expect(audited.warnings).toEqual([
    "tiny: notes have Hold 2, but the slide has 1 hold",
    'tiny (xx): notes have no "Hold N" paragraph, but the slide\'s own notes are split by hold',
    "thin (xx): notes have Hold 2, but the slide has 1 hold",
    "thin (xx): notes have no Hold 1 paragraph",
  ]);
  expect(audited.issues.filter((i) => /notes/.test(i.detail))).toEqual([]);
});

test("slideNotesWarnings: the slide's own notes, then each second language's as <id> (<lang>), split by hold when the own are", () => {
  const own = "Hold 1: One.\n\nHold 2: Two.";
  expect(slideNotesWarnings("a", own, { xx: "Hold 1: [plain] หนึ่ง\n(▸ A cue)\n\nห้ามพูด: สอง" }, 2)).toEqual(["a (xx): notes have no Hold 2 paragraph"]);
  expect(slideNotesWarnings("a", own, { xx: "[plain] หนึ่งและสอง" }, 2)).toEqual(['a (xx): notes have no "Hold N" paragraph, but the slide\'s own notes are split by hold']);
  expect(slideNotesWarnings("a", "Hold 1: One.\n\nHold 3: Three.", { xx: "Hold 1: หนึ่ง\n\nHold 2: สอง\n\nHold 3: สาม", yy: "Hold 2: Zwei." }, 2)).toEqual([
    "a: notes have Hold 3, but the slide has 2 holds", "a: notes have no Hold 2 paragraph",
    "a (xx): notes have Hold 3, but the slide has 2 holds",
    "a (yy): notes have no Hold 1 paragraph",
  ]);
  // nothing for: notes split in neither language, a second language split where the own are not, no entry
  expect(slideNotesWarnings("a", "One text.", { xx: "ข้อความเดียว" }, 2)).toEqual([]);
  expect(slideNotesWarnings("a", undefined, { xx: "Hold 1: หนึ่ง\n\nHold 2: สอง" }, 2)).toEqual([]);
  expect(slideNotesWarnings("a", own, undefined, 2)).toEqual([]);
  expect(slideNotesWarnings("a", own, {}, 2)).toEqual([]);
});

test("the basic fixture checks clean and writes one still per hold", () => {
  expect(basic.issues).toEqual([]);
  expect(basic.stills.map((s) => basename(s))).toEqual(BASIC_STILLS);
  expect(readdirSync(join(work, "basic/stills")).sort()).toEqual([...BASIC_STILLS].sort());
  for (const s of basic.stills) {
    expect(s).toBe(join(work, "basic/stills", basename(s)));
    expect(pngSize(s)).toEqual({ w: 1920, h: 1080 });
  }
  // the build is a temporary folder: the deck folder and the check folder get no deck build
  expect(existsSync(join(FIX, "basic/out"))).toBe(false);
  expect(readdirSync(join(work, "basic")).sort()).toEqual(["contact.png", "deck.pdf", "stills"]);
});

test("stills are stable across two runs", async () => {
  const again = await checkDeck(BASIC, join(work, "again"));
  expect(again.stills.map((s) => basename(s))).toEqual(BASIC_STILLS);
  // every hold, the figure too (its image is decoded before the shot), byte for byte
  const differ = BASIC_STILLS.filter((n) => !readFileSync(join(work, "basic/stills", n)).equals(readFileSync(join(work, "again/stills", n))));
  expect(differ).toEqual([]);
}, T);

test("an overflowing slide is reported with its slide id and hold", async () => {
  const r = await checkDeck(TOOLONG, join(work, "toolong"));
  expect(r.stills.map((s) => basename(s))).toEqual(["01-too-long-h1.png"]);
  const flow = r.issues.filter((i) => i.kind === "text-overflow" || i.kind === "overflow-stage");
  expect(flow.length).toBeGreaterThan(0);
  for (const i of flow) expect({ slide: i.slide, hold: i.hold }).toEqual({ slide: "too-long", hold: 1 });
  expect(flow.some((i) => i.detail.includes("l-statement"))).toBe(true);
}, T);

test("text below 28 px is reported; data-audit small-ok exempts it", () => {
  const tiny = of(audited.issues, "tiny");
  expect(tiny).toHaveLength(2);
  expect(tiny.every((i) => i.startsWith("text-too-small "))).toBe(true);
  expect(tiny.some((i) => i.includes('"Tiny label"') && i.includes("20 px"))).toBe(true);
  expect(tiny.some((i) => i.includes('"Scaled down"') && i.includes("20 px"))).toBe(true);   // 40 px drawn at half size
  // not reported: "Exempt label" (small-ok), "Scaled up" (16 px drawn at 32 px), the page frame (28 px and up)
});

test("rules and strokes below 2 px are reported; data-audit small-ok exempts them", () => {
  const thin = of(audited.issues, "thin");
  expect(thin.every((i) => i.startsWith("line-too-thin "))).toBe(true);
  expect(thin.map((i) => /\.(\S+-(?:border|stroke))/.exec(i)?.[1]).sort()).toEqual(["black-stroke", "scaled-stroke", "thin-border", "thin-stroke"]);
  expect(thin.find((i) => i.includes(".scaled-stroke"))).toContain("1 px");                      // 4 px drawn at a quarter
  // not reported: clear-border (its 1 px sides are fully transparent), seam-poly (a 0.6 px stroke in its own fill)
});

test("kit iso parts do not trip line-too-thin", () => {
  // the iso fixture: an isoBlock (0.6 px seams on its faces, a 1.6 px rim) and an isoBuilding (seams on its windows
  // and door too); only the rule beside them in the same SVG is reported
  expect(audited.stills.map((s) => basename(s))).toContain("09-iso-h1.png");
  expect(of(audited.issues, "iso").filter((i) => !i.includes("line.visible-rule"))).toEqual([]);
});

test("a visible 1 px rule is still reported", () => {
  const iso = of(audited.issues, "iso");
  expect(iso).toHaveLength(1);
  expect(iso[0]).toMatch(/^line-too-thin iso line\.visible-rule "": stroke 1 px on screen < 2 px$/);
});

test("the footnote does not overlap content or footer", () => {
  // a table that fills the content box, a footnote and the footer text: no text on text, nothing cut off
  expect(audited.stills.map((s) => basename(s))).toContain("08-noted-h1.png");
  expect(of(audited.issues, "noted")).toEqual([]);
});

test("text on text is reported, the page title included; nesting and data-audit overlap-ok are not", () => {
  const over = of(audited.issues, "overlap");
  expect(over.every((i) => i.startsWith("overlap "))).toBe(true);
  expect(over).toHaveLength(2);
  expect(over.some((i) => i.includes('"First label"') && i.includes('"Second label"'))).toBe(true);
  expect(over.some((i) => i.includes("deck-title") && i.includes('"On the title"'))).toBe(true);
});

test("text cut off by its box is text-overflow", () => {
  const cut = of(audited.issues, "cut");
  expect(cut.length).toBeGreaterThan(0);
  expect(cut.every((i) => i.startsWith("text-overflow ") && i.includes("div.one-line"))).toBe(true);
  expect(cut.some((i) => /scrollHeight \d+ > clientHeight 73/.test(i))).toBe(true);
});

test("a line-height below the glyph box is reported: glyphs out of their box, and lines one line box apart collide", () => {
  const tight = of(audited.issues, "tight");
  // each label's glyphs hang 7.7 px out of its 57.2 px box (the frame audit, unfiltered)
  for (const name of ["A tight line", "Upper tight", "Lower tight"]) {
    expect(tight.some((i) => i.startsWith("text-overflow ") && i.includes(`"${name}"`) && /scrollHeight \d+ > clientHeight 57/.test(i))).toBe(true);
  }
  // their line boxes only touch, their glyph boxes overlap by 15.4 px
  const over = tight.filter((i) => i.startsWith("overlap "));
  expect(over).toHaveLength(1);
  expect(over[0]).toContain('"Upper tight"');
  expect(over[0]).toContain('"Lower tight"');
  expect(tight).toHaveLength(4);
});

test("an agenda that runs past its content box is reported, and so is its text on the footer", () => {
  const agenda = audited.issues.filter((i) => i.slide === "long-agenda");
  expect(agenda.length).toBeGreaterThan(0);
  expect(agenda.every((i) => i.kind === "overlap" || i.kind === "text-overflow")).toBe(true);
  // past the layout's box (the slide's content box): reported before it ever reaches the footer
  const past = agenda.filter((i) => i.kind === "text-overflow");
  expect(past.length).toBeGreaterThan(0);
  expect(past.every((i) => /l-label|l-minutes|l-num/.test(i.detail) && i.detail.includes("runs past the slide's content box [96, 288, 1824, 960]"))).toBe(true);
  expect(agenda.some((i) => i.kind === "overlap" && /deck-footer-text|deck-page/.test(i.detail))).toBe(true);
  // the layouts that fit report nothing of the kind
  expect(basic.issues.filter((i) => i.detail.includes("content box"))).toEqual([]);
});

test("a stats slide with values below 0 and with decimals checks clean", () => {
  // the roller's sign, digits and point sit in 1.2 em cells, below Anuphan's 1.3 em glyph box: all clip-ok, as the
  // kit counter's, so no text-overflow for a glyph that overhangs its cell
  expect(of(audited.issues, "stats")).toEqual([]);
  expect(audited.stills.map((s) => basename(s))).toContain("07-stats-h1.png");
});

test("deck.pdf has one page per slide and contact.png exists", () => {
  expect(basic.pdf).toBe(join(work, "basic/deck.pdf"));
  expect(readFileSync(basic.pdf, "latin1").startsWith("%PDF-")).toBe(true);
  expect(pdfPages(basic.pdf)).toBe(6);
  // 1920×1080 px pages (1440×810 pt at 96 px per inch), each holding its still at full size
  const raw = readFileSync(basic.pdf, "latin1");
  expect((raw.match(/\/MediaBox\s*\[[^\]]*\]/g) ?? []).map((b) => b.replace(/\s+/g, " "))).toEqual(Array(6).fill("/MediaBox [0 0 1440 810]"));
  expect((raw.match(/\/Width 1920\b/g) ?? []).length).toBe(6);
  expect((raw.match(/\/Height 1080\b/g) ?? []).length).toBe(6);
  expect(pdfPages(audited.pdf)).toBe(9);
  expect(basic.contact).toBe(join(work, "basic/contact.png"));
  // 6 slides at 5 per row, cut to the sheet: 32 px margins, 384×216 thumbnails 24 px apart, a 44 px caption under each
  expect(pngSize(basic.contact)).toEqual({ w: 2 * 32 + 5 * 384 + 4 * 24, h: 2 * 32 + 2 * (216 + 44) + 24 });
});

test("anim deck check exits 1 on issues and 0 when clean", async () => {
  const bad = await anim("deck", "check", "core/test/fixtures/deck/toolong/deck.yaml", "--out", join(work, "cli-bad"));
  if (bad.code !== 1) console.log(bad.stderr.slice(-3000));
  expect(bad.code).toBe(1);
  const lines = bad.stdout.trim().split("\n");
  expect(lines.length).toBeGreaterThan(0);
  for (const l of lines) expect(l).toMatch(/^too-long h1 [a-z-]+: /);
  expect(bad.stderr).toContain(join(work, "cli-bad"));

  const clean = await anim("deck", "check", "core/test/fixtures/deck/basic/deck.yaml", "--out", join(work, "cli-clean"), "--slide", "title");
  if (clean.code !== 0) console.log(clean.stderr.slice(-3000));
  expect(clean.code).toBe(0);
  expect(clean.stdout).toBe("");

  const nope = await anim("deck", "check", "core/test/fixtures/deck/basic/deck.yaml", "--out", join(work, "cli-nope"), "--slide", "nope");
  expect(nope.code).toBe(2);
  expect(nope.stderr).toContain('no slide "nope"');
  expect((await anim("deck", "build", "core/test/fixtures/deck/basic/deck.yaml", "--slide", "title")).code).toBe(2);
}, 3 * T);

test("--slide keeps the other slides' stills", async () => {
  // a full run's output, then one slide checked into it: only that slide's stills are written again (a stale one of
  // it is removed); the other stills, contact.png and deck.pdf stay as the full run left them
  const dir = join(work, "one-slide");
  cpSync(join(work, "basic"), dir, { recursive: true });
  writeFileSync(join(dir, "stills/02-points-h9.png"), "a still of a hold the slide no longer has");
  const kept = [...BASIC_STILLS.filter((n) => !n.startsWith("02-points-")).map((n) => `stills/${n}`), "contact.png", "deck.pdf"];
  const before = new Map(kept.map((f) => [f, { bytes: readFileSync(join(dir, f)), mtime: statSync(join(dir, f)).mtimeMs }]));
  const pointsMtime = statSync(join(dir, "stills/02-points-h1.png")).mtimeMs;

  const r = await anim("deck", "check", "core/test/fixtures/deck/basic/deck.yaml", "--out", dir, "--slide", "points");
  if (r.code !== 0) console.log(r.stderr.slice(-3000));
  expect(r.code).toBe(0);
  expect(readdirSync(join(dir, "stills")).sort()).toEqual([...BASIC_STILLS].sort());
  for (const [f, b] of before) {
    expect([f, readFileSync(join(dir, f)).equals(b.bytes), statSync(join(dir, f)).mtimeMs]).toEqual([f, true, b.mtime]);
  }
  expect(statSync(join(dir, "stills/02-points-h1.png")).mtimeMs).toBeGreaterThan(pointsMtime);
  expect(pdfPages(join(dir, "deck.pdf"))).toBe(6);
}, T);
