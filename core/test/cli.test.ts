import { test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chunkCaptions, DEFAULT_MAX_GRAPHEMES } from "../src/captions/chunk.ts";
import { segmentTexts } from "../src/thai/segment.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { TimingPlan } from "../src/timing/build.ts";
import { run } from "../src/audio/probe.ts";
import { slugify, ttsConcurrency } from "../src/cli/anim.ts";

const CORE = resolve(import.meta.dir, "..");
const ROOT = resolve(CORE, "..");
const E2E = join(CORE, "test/fixtures/e2e/video.yaml");
const THROWS = join(CORE, "test/fixtures/throws/video.yaml");

let work: string;
beforeAll(() => { work = mkdtempSync(join(tmpdir(), "anim-cli-")); });
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Runs the CLI exactly as documented: `bun core/src/cli/anim.ts …` from the animationTool root. */
async function anim(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
}

/** Expects exit 0, showing the CLI's stderr when it is not. */
function expectOk(r: { code: number; stderr: string }) {
  if (r.code !== 0) console.log(r.stderr.slice(-3000));
  expect(r.code).toBe(0);
}

/** Unique sorted absolute check times, computed independently of the CLI: every cue, every beat start, every caption-cue midpoint. */
function checkTimes(t: TimingPlan & { captions?: { start: number; end: number }[] }): number[] {
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  const cues = t.sequences.flatMap((s) => Object.values(s.cues).map((c) => r(s.start + c)));
  const caps = (t.captions ?? []).map((c) => r((c.start + c.end) / 2));
  return [...new Set([...cues, ...t.beats.map((b) => r(b.start)), ...caps])].filter((x) => x >= 0 && x < t.duration).sort((a, b) => a - b);
}

const srtCueCount = (srt: string) => srt.trim().split(/\n\n+/).filter((b) => /-->/.test(b)).length;

test("--help lists the commands", async () => {
  const r = await anim("--help");
  expectOk(r);
  for (const c of ["build", "check", "render", "--out", "--quality", "--workers", "--sequence", "seq-<id>"]) expect(r.stdout).toContain(c);
  expect(r.stdout).toMatch(/^ +anim new +<template> <name> \[--title <text>\] \[--lang <code>\] \[--speech <code>\]$/m);
});

test("anim new: no arguments exit 2 with its usage; --help exits 0", async () => {
  // nothing here writes: a run that would write a project is in core/test/new.test.ts, in a temporary root
  const none = await anim("new");
  expect(none.code).toBe(2);
  expect(none.stderr).toContain("anim new: missing <template>");
  expect(none.stderr).toContain("anim new <template> <name>");
  expect((await anim("new", "presentation")).code).toBe(2); // no name
  const help = await anim("new", "--help");
  expectOk(help);
  expect(help.stdout).toContain("anim new <template> <name> [--title <text>] [--lang <code>] [--speech <code>]");
  expect(help.stdout).toMatch(/^Templates: presentation\b/m);
});

test("usage errors exit non-zero", async () => {
  expect((await anim()).code).not.toBe(0);
  expect((await anim("explode", E2E)).code).not.toBe(0);
  expect((await anim("build")).code).not.toBe(0);
  expect((await anim("render", E2E, "--quality", "ultra")).code).not.toBe(0);
});

test("slugify: ASCII-safe title slug, 'video' when nothing ASCII is left", () => {
  expect(slugify("E2E Fixture: Thai 30 days")).toBe("e2e-fixture-thai-30-days");
  expect(slugify("ภาพรวม FarmLab v2")).toBe("farmlab-v2");
  expect(slugify("ภาพรวมระบบ")).toBe("video");
  expect(slugify("Café déjà vu")).toBe("cafe-deja-vu");
});

test("ttsConcurrency: 3 by default, ANIMTOOL_TTS_CONCURRENCY overrides, junk is an error", () => {
  expect(ttsConcurrency({})).toBe(3);
  expect(ttsConcurrency({ ANIMTOOL_TTS_CONCURRENCY: "" })).toBe(3);
  expect(ttsConcurrency({ ANIMTOOL_TTS_CONCURRENCY: "1" })).toBe(1);
  expect(ttsConcurrency({ ANIMTOOL_TTS_CONCURRENCY: "8" })).toBe(8);
  for (const bad of ["0", "-2", "1.5", "lots"]) expect(() => ttsConcurrency({ ANIMTOOL_TTS_CONCURRENCY: bad })).toThrow(/ANIMTOOL_TTS_CONCURRENCY/);
});

test("render e2e: mp4 + srt + report.json; SRT cues == chunkCaptions cues", async () => {
  const out = join(work, "render");
  const r = await anim("render", "core/test/fixtures/e2e/video.yaml", "--out", out, "--quality", "draft");
  expectOk(r);
  const slug = "e2e-fixture-thai-30-days";
  const mp4 = join(out, `${slug}.mp4`);
  const srtPath = join(out, `${slug}.srt`);
  for (const f of [mp4, srtPath, join(out, "report.json"), join(out, "timing.json"), join(out, "build/index.html")]) {
    expect(existsSync(f)).toBe(true);
  }

  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
  console.log(`report.json: ${JSON.stringify(report)}`);
  expect(report.renderSeconds).toBeGreaterThan(0);
  expect(report.ratio).toBeGreaterThan(0);
  expect(report.ratio).toBeCloseTo(report.renderSeconds / report.outputSeconds, 2);
  expect(report.hyperframes).toBe("0.9.48");
  expect(typeof report.gpuMode).toBe("string");
  expect(report.voice).toEqual({ provider: "fake", model: "fake-tone", voice: "tone" });
  expect(report.loudness.normalizationType).toBe("linear"); // finalizeAudio's LoudnessReport
  expect(Math.abs(report.loudness.output.i - -14)).toBeLessThanOrEqual(1);
  expect("sfx" in report).toBe(false); // no sfx library, no sfx: placements: report as before

  // timing.json: 2 sequences, 3 beats, 4 sentences, plus the captions the page and SRT use
  const timing = JSON.parse(readFileSync(join(out, "timing.json"), "utf8")) as TimingPlan & { captions: { text: string }[] };
  expect(timing.sequences.map((s) => s.id)).toEqual(["s01", "s02"]);
  expect(timing.beats.map((b) => b.id)).toEqual(["b01", "b02", "b03"]);
  expect(timing.sentences).toHaveLength(4);
  expect(report.outputSeconds).toBeCloseTo(timing.duration, 1);

  // chunkCaptions recomputed here from the timed sentences must match the SRT cue for cue
  const loaded = await loadVideoSpec(E2E);
  const segs = await segmentTexts(timing.sentences.map((s) => s.display), loaded.dictPaths);
  const expected = chunkCaptions(
    timing.sentences.map((s, i) => ({ start: s.start, end: s.end, display: s.display, segments: segs[i]! })),
    { maxGraphemes: DEFAULT_MAX_GRAPHEMES },
  );
  expect(expected.length).toBeGreaterThan(timing.sentences.length); // the long sentence really splits
  const srt = readFileSync(srtPath, "utf8");
  expect(srtCueCount(srt)).toBe(expected.length);
  expect(timing.captions.map((c) => c.text)).toEqual(expected.map((c) => c.text));
  expect(srt).toContain("DocuSign");

  // muxed: one video + one audio stream, durations within 0.05 s
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", mp4]);
  const streams = (JSON.parse(stdout) as { streams: { codec_type: string; duration: string }[] }).streams;
  expect(streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
  const [a, v] = ["audio", "video"].map((k) => Number(streams.find((s) => s.codec_type === k)!.duration));
  expect(Math.abs(a! - v!)).toBeLessThan(0.05);
}, 300_000);

test("check e2e: exit 0, report.json without issues, one still per cue/beat time", async () => {
  const out = join(work, "check");
  const r = await anim("check", E2E, "--out", out);
  expectOk(r);
  const report = JSON.parse(readFileSync(join(out, "check/report.json"), "utf8"));
  expect(report.issues).toEqual([]);
  const timing = JSON.parse(readFileSync(join(out, "timing.json"), "utf8")) as TimingPlan;
  const times = checkTimes(timing);
  expect(times.length).toBeGreaterThan(7); // 4 cues + 3 beat starts + caption midpoints
  expect(report.times).toEqual(times);
  expect(report.stills).toHaveLength(times.length);
  for (const s of report.stills as string[]) expect(existsSync(s)).toBe(true);
  expect(readdirSync(join(out, "check")).filter((f) => f.endsWith(".png"))).toHaveLength(times.length);
}, 180_000);

test("check exits 1 when the audit finds issues (overflow fixture), report.json lists them", async () => {
  const out = join(work, "check-overflow");
  const r = await anim("check", join(CORE, "test/fixtures/overflow/video.yaml"), "--out", out);
  expect(r.code).toBe(1);
  const report = JSON.parse(readFileSync(join(out, "check/report.json"), "utf8"));
  expect(report.ok).toBe(false);
  expect(report.times[0]).toBe(0.8); // the beat start (no cues), then caption midpoints
  const kinds = new Set((report.issues as { kind: string }[]).map((i) => i.kind));
  expect(kinds.has("text-overflow")).toBe(true);
  expect(kinds.has("overflow-stage")).toBe(true);
  for (const s of report.stills as string[]) expect(existsSync(s)).toBe(true);
  expect(r.stderr).toContain("text-overflow");
}, 120_000);

test("build: writes the composition and timing.json only", async () => {
  const out = join(work, "build");
  const r = await anim("build", E2E, "--out", out);
  expectOk(r);
  expect(existsSync(join(out, "build/index.html"))).toBe(true);
  expect(existsSync(join(out, "build/bundle.js"))).toBe(true);
  expect(existsSync(join(out, "timing.json"))).toBe(true);
  expect(existsSync(join(out, "check"))).toBe(false);
  expect(readdirSync(out).some((f) => f.endsWith(".mp4"))).toBe(false);
}, 120_000);

test("page error fails check and render loudly: non-zero exit, stderr says 'not pre-segmented'", async () => {
  const c = await anim("check", THROWS, "--out", join(work, "throws-check"));
  expect(c.code).not.toBe(0);
  expect(c.stderr).toContain("not pre-segmented");
  const r = await anim("render", THROWS, "--out", join(work, "throws-render"), "--quality", "draft");
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("not pre-segmented");
  expect(existsSync(join(work, "throws-render", "throws.mp4"))).toBe(false);
}, 300_000);

test("render: the audio is finalized before the HyperFrames render, so an audio failure exits 2 without rendering", async () => {
  // The e2e fixture with a meta.music file that exists (passes the up-front check) but is not audio.
  const src = join(CORE, "test/fixtures/e2e");
  const dir = join(work, "bad-music");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "video.yaml"), readFileSync(join(src, "video.yaml"), "utf8")
    .replace(/^(\s+voice: .*)$/m, "$1\n  music: { path: music.wav }"));
  symlinkSync(join(src, "sequences"), join(dir, "sequences"));
  cpSync(join(src, "cache"), join(dir, "cache"), { recursive: true });
  writeFileSync(join(dir, "music.wav"), "not audio");
  const out = join(work, "bad-music-out");
  const r = await anim("render", join(dir, "video.yaml"), "--out", out, "--quality", "draft");
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("music.wav"); // the audio step failed: ffmpeg could not read the bed
  expect(existsSync(join(out, "timing.json"))).toBe(true); // the build ran
  expect(existsSync(join(out, "build/render.log"))).toBe(false); // but HyperFrames never did
  expect(existsSync(join(out, "build/video.mp4"))).toBe(false);
}, 300_000);

// ---- G1 finding 1: caption splits follow the vendor's charTimes (only when the spoken text is the display) ----
const LONG = "ระบบส่งอีเมลแจ้งเตือนผ่าน DocuSign ให้ผู้รับผิดชอบเซ็นได้ทันที";

/**
 * The e2e fixture in a temp dir with charTimes seeded into LONG's cache entry (quadratic: far from proportional).
 * `ttsText` overrides the cached spoken text, as a lexicon substitution would.
 */
function fixtureWithCharTimes(name: string, ttsText: string): { yaml: string; starts: number[] } {
  const src = join(CORE, "test/fixtures/e2e");
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(src, "video.yaml"), join(dir, "video.yaml"));
  symlinkSync(join(src, "sequences"), join(dir, "sequences"));
  cpSync(join(src, "cache"), join(dir, "cache"), { recursive: true });
  const tts = join(dir, "cache/tts");
  const file = readdirSync(tts).filter((f) => f.endsWith(".json"))
    .find((f) => JSON.parse(readFileSync(join(tts, f), "utf8")).ttsText === LONG)!;
  const entry = JSON.parse(readFileSync(join(tts, file), "utf8")) as { duration: number; ttsText: string; charTimes?: unknown };
  const starts = Array.from({ length: LONG.length }, (_, i) => entry.duration * (i / LONG.length) ** 2);
  entry.charTimes = starts.map((start, i) => ({ char: LONG[i], start, end: starts[i + 1] ?? entry.duration }));
  entry.ttsText = ttsText;
  writeFileSync(join(tts, file), JSON.stringify(entry));
  return { yaml: join(dir, "video.yaml"), starts };
}

type Built = TimingPlan & { captions: { start: number; end: number; text: string }[] };

/** Builds `yaml`, returns LONG's sentence and its caption cues in order. */
async function buildLong(yaml: string, out: string) {
  expectOk(await anim("build", yaml, "--out", out));
  const t = JSON.parse(readFileSync(join(out, "timing.json"), "utf8")) as Built;
  const s = t.sentences.find((x) => x.display === LONG)!;
  const caps = t.captions.filter((c) => c.start >= s.start - 1e-9 && c.end <= s.end + 1e-9);
  expect(caps.length).toBeGreaterThan(1); // LONG really splits
  // UTF-16 offset of each caption's first char in the display
  let cursor = 0;
  const offsets = caps.map((c) => {
    const at = LONG.indexOf(c.text, cursor);
    expect(at).toBeGreaterThanOrEqual(cursor);
    cursor = at + c.text.length;
    return at;
  });
  return { s, caps, offsets };
}

test("build: with charTimes and ttsText === display, caption splits land on the charTime of each chunk's first char", async () => {
  const { yaml, starts } = fixtureWithCharTimes("ct-match", LONG);
  const { s, caps, offsets } = await buildLong(yaml, join(work, "ct-match-out"));
  expect(caps[0]!.start).toBe(s.start);
  expect(caps.at(-1)!.end).toBe(s.end);
  let maxShift = 0;
  for (let k = 1; k < caps.length; k++) {
    expect(caps[k]!.start).toBeCloseTo(s.start + starts[offsets[k]!]!, 6);
    expect(caps[k - 1]!.end).toBe(caps[k]!.start);
    maxShift = Math.max(maxShift, Math.abs(caps[k]!.start - (s.start + ((s.end - s.start) * offsets[k]!) / LONG.length)));
  }
  expect(maxShift).toBeGreaterThan(0.1); // really not the proportional split
}, 60_000);

test("build: charTimes are ignored for captions when the spoken text differs from the display (lexicon)", async () => {
  const { yaml } = fixtureWithCharTimes("ct-lexicon", `${LONG} `);
  const { s } = await buildLong(yaml, join(work, "ct-lexicon-out"));
  const t = JSON.parse(readFileSync(join(work, "ct-lexicon-out", "timing.json"), "utf8")) as Built;
  const loaded = await loadVideoSpec(yaml);
  const [segs] = await segmentTexts([LONG], loaded.dictPaths);
  const expected = chunkCaptions([{ start: s.start, end: s.end, display: LONG, segments: segs! }], { maxGraphemes: DEFAULT_MAX_GRAPHEMES });
  const got = t.captions.filter((c) => c.start >= s.start - 1e-9 && c.end <= s.end + 1e-9);
  expect(got.map((c) => [c.text, c.start, c.end])).toEqual(expected.map((c) => [c.text, c.start, c.end]));
}, 60_000);
