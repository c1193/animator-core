// `anim render` with sound effects, on a temp copy of the sfx fixture. Every sound is a local file or pre-generated in
// the fixture's cache/sfx, and the credential dir has no ElevenLabs key: any provider call would fail the render.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../src/audio/probe.ts";
import type { TimingPlan } from "../src/timing/build.ts";

const CORE = resolve(import.meta.dir, "..");
const ROOT = resolve(CORE, "..");
const FIXTURE = join(CORE, "test/fixtures/sfx");
const CRED_FIXTURE = join(CORE, "test/fixtures/cred"); // .gemini-key only
const SLUG = "sfx-fixture";

let work: string;
let yaml: string;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "anim-cli-sfx-"));
  for (const f of ["sfx.yaml", "sounds", "cache"]) cpSync(join(FIXTURE, f), join(work, f), { recursive: true });
  // Reuse the e2e fixture's fake-TTS cache when another test already produced it (same narration, same keys).
  // On a clean clone it does not exist yet; the fake provider then synthesizes into the temp dir.
  const e2eTts = join(CORE, "test/fixtures/e2e/cache/tts");
  if (existsSync(e2eTts)) cpSync(e2eTts, join(work, "cache/tts"), { recursive: true });
  yaml = join(work, "video.yaml");
  writeFileSync(yaml, readFileSync(join(FIXTURE, "video.yaml"), "utf8").replaceAll("../e2e/sequences", join(CORE, "test/fixtures/e2e/sequences")));
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

async function anim(...args: string[]): Promise<{ code: number; stderr: string }> {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: CRED_FIXTURE },
  });
  const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
  if (code !== 0) console.log(stderr.slice(-3000));
  return { code, stderr };
}

type Report = { sfx?: { id: string; sound: string; t: number }[] };
const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

/** Mean level (dB) of the mp4's audio above 1.2 kHz in [start, end): the fake voice is 440 Hz, the sounds 1.5-2 kHz. */
async function highBand(mp4: string, start: number, end: number): Promise<number> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", mp4, "-vn",
    "-af", `atrim=start=${start}:end=${end},highpass=f=1200,highpass=f=1200,volumedetect`, "-f", "null", "-"]);
  return Number(stderr.match(/mean_volume: (-?[\d.]+) dB/)![1]);
}

test("render: report.json lists the resolved events; the sounds are in the mix; no provider call, nothing new in cache/sfx", async () => {
  const cacheBefore = readdirSync(join(work, "cache/sfx")).sort();
  const out = join(work, "out");
  expect((await anim("render", yaml, "--out", out, "--quality", "draft")).code).toBe(0);

  const t = read<TimingPlan>(join(out, "timing.json"));
  const [s01, s02] = t.sequences;
  const b01 = t.beats.find((b) => b.id === "b01")!;
  const report = read<Report>(join(out, "report.json"));
  expect(report.sfx!.map((e) => [e.id, e.sound])).toEqual([["b01.sfx[0]", "tick"], ["b01.sfx[1]", "chime"], ["b03.sfx[0]", "tick"]]);
  const [tick, chime, tick2] = report.sfx!.map((e) => e.t);
  expect(tick).toBeCloseTo(b01.start, 5);
  expect(chime).toBeCloseTo(s01!.start + s01!.cues.sign! - 0.1, 5);
  expect(tick2).toBeCloseTo(s02!.start + s02!.cues.status! + 0.25, 5);

  // b03's tick lands after its last word (status is the line's last cue): the 2 kHz band holds it, then silence
  const mp4 = join(out, `${SLUG}.mp4`);
  const hit = await highBand(mp4, tick2!, tick2! + 0.08);
  const after = await highBand(mp4, tick2! + 0.2, tick2! + 0.3);
  console.log(`cli-sfx: high band at b03's tick ${hit} dB, after it ${after} dB`);
  expect(hit - after).toBeGreaterThan(20);
  expect(readdirSync(join(work, "cache/sfx")).sort()).toEqual(cacheBefore);
}, 300_000);

test("render --sequence s02: only s02's event, timed in the selection (rebased to 0)", async () => {
  const out = join(work, "out-seq");
  expect((await anim("render", yaml, "--sequence", "s02", "--out", out, "--quality", "draft")).code).toBe(0);
  const dir = join(out, "seq-s02");
  const t = read<TimingPlan>(join(dir, "timing.json"));
  const report = read<Report>(join(dir, "report.json"));
  expect(report.sfx!.map((e) => e.id)).toEqual(["b03.sfx[0]"]);
  expect(report.sfx![0]!.t).toBeCloseTo(t.sequences[0]!.start + t.sequences[0]!.cues.status! + 0.25, 5);
  expect(t.sequences[0]!.start).toBe(0);
}, 300_000);
