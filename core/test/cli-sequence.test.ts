// P3: `anim build|check|render --sequence <id>` builds a subset of the video, timed on its own, into <out>/seq-<ids>/.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { probeDuration } from "../src/audio/probe.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { TimingPlan } from "../src/timing/build.ts";

const CORE = resolve(import.meta.dir, "..");
const ROOT = resolve(CORE, "..");
const E2E = join(CORE, "test/fixtures/e2e/video.yaml");
const SLUG = "e2e-fixture-thai-30-days";

type Caption = { start: number; end: number; text: string };
type Timing = TimingPlan & { captions: Caption[] };

let work: string;
beforeAll(() => { work = mkdtempSync(join(tmpdir(), "anim-seq-")); });
afterAll(() => rmSync(work, { recursive: true, force: true }));

async function anim(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
}

function expectOk(r: { code: number; stderr: string }) {
  if (r.code !== 0) console.log(r.stderr.slice(-3000));
  expect(r.code).toBe(0);
}

const readTiming = (dir: string) => JSON.parse(readFileSync(join(dir, "timing.json"), "utf8")) as Timing;

/** One full build of the e2e fixture, shared by the tests (memoized; ~0.5 s). */
let full: Promise<{ dir: string; timing: Timing }> | undefined;
function fullBuild() {
  full ??= (async () => {
    const out = join(work, "full");
    expectOk(await anim("build", E2E, "--out", out));
    return { dir: out, timing: readTiming(out) };
  })();
  return full;
}

/** SRT -> cues (seconds). */
function parseSrt(srt: string): Caption[] {
  const sec = (ts: string) => {
    const [h, m, s] = ts.replace(",", ".").split(":").map(Number);
    return h! * 3600 + m! * 60 + s!;
  };
  return srt.trim().split(/\n\n+/).map((block) => {
    const lines = block.split("\n");
    const [a, b] = lines[1]!.split(" --> ");
    return { start: sec(a!), end: sec(b!), text: lines.slice(2).join("\n") };
  });
}

test("render --sequence <second id>: mp4 as long as that sequence, starts at 0, SRT holds only its captions", async () => {
  const { timing: fullT } = await fullBuild();
  const s02 = fullT.sequences.find((s) => s.id === "s02")!;
  const seqDuration = s02.end - s02.start;
  const own = fullT.captions.filter((c) => c.start >= s02.start && c.end <= s02.end);
  expect(own.length).toBeGreaterThan(0);
  expect(own.length).toBeLessThan(fullT.captions.length);

  const base = join(work, "render");
  const r = await anim("render", E2E, "--sequence", "s02", "--quality", "draft", "--out", base);
  expectOk(r);
  const out = join(base, "seq-s02");
  const mp4 = join(out, `${SLUG}.mp4`);
  for (const f of [mp4, join(out, `${SLUG}.srt`), join(out, "report.json"), join(out, "timing.json"), join(out, "build/index.html")]) {
    expect(existsSync(f)).toBe(true);
  }
  expect(existsSync(join(base, "build"))).toBe(false);
  expect(existsSync(join(base, `${SLUG}.mp4`))).toBe(false);

  // filtered before timing: one sequence, rebased to 0, with its own lead-in and tail
  const t = readTiming(out);
  expect(t.sequences.map((s) => s.id)).toEqual(["s02"]);
  expect(t.beats.map((b) => b.id)).toEqual(["b03"]);
  expect(t.sequences[0]!.start).toBe(0);
  expect(t.duration).toBeCloseTo(seqDuration, 6);
  expect(t.sequences[0]!.cues).toEqual(s02.cues);

  expect(Math.abs((await probeDuration(mp4)) - seqDuration)).toBeLessThan(0.1);

  const srt = parseSrt(readFileSync(join(out, `${SLUG}.srt`), "utf8"));
  expect(srt.map((c) => c.text)).toEqual(own.map((c) => c.text));
  srt.forEach((c, i) => {
    expect(Math.abs(c.start - (own[i]!.start - s02.start))).toBeLessThan(0.002);
    expect(Math.abs(c.end - (own[i]!.end - s02.start))).toBeLessThan(0.002);
  });
}, 300_000);

test("unknown --sequence id: exit 2, stderr names it and lists the valid ids, nothing written for it", async () => {
  const out = join(work, "unknown");
  const r = await anim("build", E2E, "--sequence", "s01,nope", "--out", out);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain('"nope"');
  expect(r.stderr).toMatch(/s01, s02/);
  expect(r.stderr).not.toContain("Usage:");
  expect(existsSync(join(out, "seq-nope"))).toBe(false);
  expect(existsSync(join(out, "seq-s01+nope"))).toBe(false);
  expect(existsSync(join(out, "seq-s01"))).toBe(false);
});

test("empty --sequence is a usage error", async () => {
  for (const v of ["", " , "]) {
    const r = await anim("build", E2E, "--sequence", v, "--out", join(work, "empty"));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--sequence needs at least one sequence id");
  }
  expect(existsSync(join(work, "empty"))).toBe(false);
});

test("build --sequence writes into <out>/seq-<id>/ and leaves a full build in the same <out> untouched", async () => {
  const { dir, timing: fullT } = await fullBuild();
  const files = ["build/index.html", "build/bundle.js", "timing.json"];
  const before = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f))]));
  const buildList = readdirSync(join(dir, "build")).sort();
  const topList = readdirSync(dir).sort();

  const r = await anim("build", E2E, "--sequence", "s01", "--out", dir);
  expectOk(r);
  const out = join(dir, "seq-s01");
  expect(existsSync(join(out, "build/index.html"))).toBe(true);
  expect(existsSync(join(out, "build/bundle.js"))).toBe(true);
  const t = readTiming(out);
  expect(t.sequences.map((s) => s.id)).toEqual(["s01"]);
  expect(t.beats.map((b) => b.id)).toEqual(["b01", "b02"]);
  const s01 = fullT.sequences.find((s) => s.id === "s01")!;
  expect(t.duration).toBeCloseTo(s01.end - s01.start, 6);

  for (const f of files) expect(readFileSync(join(dir, f)).equals(before[f]!)).toBe(true);
  expect(readdirSync(join(dir, "build")).sort()).toEqual(buildList);
  expect(readdirSync(dir).sort()).toEqual([...topList, "seq-s01"].sort());
}, 120_000);

test("check --sequence <fade sequence>: audits only that sequence's times, report + stills under seq-<id>/check", async () => {
  const { timing: fullT } = await fullBuild();
  const s01 = fullT.sequences.find((s) => s.id === "s01")!;
  const base = join(work, "check");
  const r = await anim("check", E2E, "--sequence", "s01", "--out", base);
  expectOk(r);
  expect(readdirSync(base)).toEqual(["seq-s01"]);
  const report = JSON.parse(readFileSync(join(base, "seq-s01/check/report.json"), "utf8"));
  expect(report.issues).toEqual([]);
  expect(report.times.length).toBeGreaterThan(0);
  for (const t of report.times as number[]) expect(t).toBeLessThan(s01.end - s01.start);
  expect(report.stills).toHaveLength(report.times.length);
  for (const s of report.stills as string[]) expect(existsSync(s)).toBe(true);
}, 180_000);

test("--sequence lists: comma-separated and repeated, deduped, spec order, dir named in spec order", async () => {
  const { timing: fullT } = await fullBuild();
  const base = join(work, "multi");
  expectOk(await anim("build", E2E, "--sequence", "s02,s01", "--out", base));
  expectOk(await anim("build", E2E, "--sequence", "s02", "--sequence", "s01,s02", "--out", base));
  expect(readdirSync(base)).toEqual(["seq-s01+s02"]);
  const t = readTiming(join(base, "seq-s01+s02"));
  expect(t.sequences.map((s) => s.id)).toEqual(["s01", "s02"]);
  expect(t.duration).toBeCloseTo(fullT.duration, 6);
}, 120_000);

test("loadVideoSpec({ sequences }): filters spec + sentences in spec order; unselected worlds need not exist yet", async () => {
  const l = await loadVideoSpec(E2E, { sequences: ["s02"] });
  expect(l.spec.sequences.map((s) => s.id)).toEqual(["s02"]);
  expect(new Set(l.sentences.map((s) => s.sequenceId))).toEqual(new Set(["s02"]));
  const both = await loadVideoSpec(E2E, { sequences: ["s02", "s01", "s02"] });
  expect(both.spec.sequences.map((s) => s.id)).toEqual(["s01", "s02"]);
  expect(both.sentences).toHaveLength(4);
  await expect(loadVideoSpec(E2E, { sequences: ["zz"] })).rejects.toThrow(/unknown sequence "zz".*s01, s02/);

  // a later sequence whose world file is not written yet (P5 production order)
  const dir = join(work, "partial");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const yaml = readFileSync(E2E, "utf8")
    .replace("world: sequences/s01.ts", `world: ${join(CORE, "test/fixtures/e2e/sequences/s01.ts")}`)
    .replace("world: sequences/s02.ts", "world: sequences/not-written-yet.ts");
  writeFileSync(join(dir, "video.yaml"), yaml);
  const p = await loadVideoSpec(join(dir, "video.yaml"), { sequences: ["s01"] });
  expect(p.spec.sequences.map((s) => s.id)).toEqual(["s01"]);
  await expect(loadVideoSpec(join(dir, "video.yaml"))).rejects.toThrow(/s02 world not found/);
  await expect(loadVideoSpec(join(dir, "video.yaml"), { sequences: ["s02"] })).rejects.toThrow(/s02 world not found/);
  // and the whole build path (texts import, bundling) never touches the unwritten world
  expectOk(await anim("build", join(dir, "video.yaml"), "--sequence", "s01", "--out", join(dir, "out")));
  expect(readTiming(join(dir, "out/seq-s01")).sequences.map((s) => s.id)).toEqual(["s01"]);
}, 60_000);
