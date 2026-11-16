// Soundbite beats (spec P1 item 9): a beat whose sound is a window of a declared video (the same `media:` item its
// picture comes from), captioned by a subtitle. Never sent to the TTS: its audio is cut from the file with ffmpeg,
// loudness-matched to the narration and cached by content, and its length drives the timing (audio-first).
import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { probeDuration, run } from "../src/audio/probe.ts";
import { cutSoundbite, SOUNDBITE_LUFS } from "../src/audio/soundbite.ts";
import { buildCompositionPlan } from "../src/render/plan.ts";
import { parseNarration } from "../src/spec/cues.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { VoiceRef } from "../src/spec/types.ts";
import { synthesizeText } from "../src/tts/cache.ts";
import { createFakeProvider } from "../src/tts/fake.ts";
import { spokenText } from "../src/tts/spoken.ts";
import type { TimingPlan } from "../src/timing/build.ts";

const CORE = resolve(import.meta.dir, "..");
const ROOT = resolve(CORE, "..");
const RED = join(CORE, "test/fixtures/red-square/sequences/s01.ts");
const BITE_SEQ = join(CORE, "test/fixtures/footage/sequences/soundbite.ts");
const FPS = 30;
const SUBTITLE = "[เสียงปรบมือ] ขอบคุณทุกคน   ที่มาในวันนี้";
const SHOWN = "[เสียงปรบมือ] ขอบคุณทุกคน ที่มาในวันนี้"; // whitespace collapsed, brackets kept
/** A voice with no credential anywhere: any TTS call fails the build. */
const VOICE: VoiceRef = { provider: "elevenlabs", model: "eleven_v4", voice: "test-voice" };
const NARRATION = "ทดสอบเสียงพากย์";

let work: string;
let emptyCreds: string;
const SRC = { clip: "", peaky: "", mute: "", silent: "" };
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-soundbite-"));
  emptyCreds = join(work, "no-credentials");
  mkdirSync(emptyCreds);
  mkdirSync(join(work, "src"));
  Object.assign(SRC, {
    clip: join(work, "src/clip.mp4"), peaky: join(work, "src/peaky.mp4"), mute: join(work, "src/mute.mp4"), silent: join(work, "src/silent.mp4"),
  });
  // the picture flashes white exactly while clip.mp4 beeps (1.5..1.6 s)
  const v = ["-f", "lavfi", "-i", "testsrc=s=320x180:r=30:d=3,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(t,1.5,1.6)'"];
  const enc = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest"];
  await Promise.all([
    // a quiet 300 Hz bed with a loud 1 kHz beep at 1.5..1.6 s
    run(["ffmpeg", "-v", "error", "-y", ...v, "-f", "lavfi", "-i",
      "aevalsrc='0.05*sin(2*PI*300*t)+0.5*sin(2*PI*1000*t)*between(t\\,1.5\\,1.6)':s=48000:d=3", ...enc, SRC.clip]),
    // the same bed with a 2 ms near-full-scale click (I about -27.5 LUFS, TP about 0 dBTP): +6.5 dB would clip it
    run(["ffmpeg", "-v", "error", "-y", ...v, "-f", "lavfi", "-i",
      "aevalsrc='0.05*sin(2*PI*300*t)+0.95*sin(2*PI*1000*t)*between(t,1.5,1.502)':s=48000:d=3", ...enc, SRC.peaky]),
    run(["ffmpeg", "-v", "error", "-y", ...v, "-c:v", "libx264", "-pix_fmt", "yuv420p", SRC.mute]),
    run(["ffmpeg", "-v", "error", "-y", ...v, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=3", ...enc, SRC.silent]),
  ]);
}, 60_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

// ---- loader ---------------------------------------------------------------------------------------

let n = 0;
/** A temp project: s01 narrated, s02 with `media` and the beat body `beat` (YAML, 8-space indented lines). */
function project(beat: string, media = "      bite: { file: clip.mp4, from: 1.0, to: 2.5 }\n      photo: { file: photo.png }", s02World = RED): string {
  const dir = join(work, `p${n++}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "clip.mp4"), readFileSync(SRC.clip));
  writeFileSync(join(dir, "photo.png"), "x");
  const yaml = `meta:
  title: soundbite
  aspect: "9:16"
  fps: ${FPS}
  lang: th
  voice: { provider: ${VOICE.provider}, model: ${VOICE.model}, voice: ${VOICE.voice} }
sequences:
  - id: s01
    world: ${RED}
    beats:
      - id: b01
        source: "test fixture"
        narration: ${NARRATION}
  - id: s02
    world: ${s02World}
    media:
${media}
    beats:
      - id: b02
        source: "test fixture (synthetic clip)"
${beat}
`;
  writeFileSync(join(dir, "video.yaml"), yaml);
  return join(dir, "video.yaml");
}
const BITE = `        soundbite: { media: bite, subtitle: "${SUBTITLE}" }`;

test("loader: a soundbite beat is one sentence showing the subtitle as written (no tags, no cues), with its audio window", async () => {
  const path = project(BITE);
  const l = await loadVideoSpec(path);
  const bite = l.sentences.find((s) => s.beatId === "b02")!;
  expect(bite.sentence).toEqual({ id: "b02#0", display: SHOWN, cues: [], tags: [] });
  expect(bite.soundbite).toEqual({ file: join(path, "..", "clip.mp4"), from: 1.0, to: 2.5, gainDb: 0 });
  expect(l.sentences.find((s) => s.beatId === "b01")!.soundbite).toBeUndefined();
  const g = await loadVideoSpec(project(`        soundbite: { media: bite, subtitle: "x", gainDb: -3.5 }`));
  expect(g.sentences.find((s) => s.beatId === "b02")!.soundbite!.gainDb).toBe(-3.5);
});

test("loader: rejects a bad soundbite beat, naming the beat", async () => {
  const bad: [string, RegExp, string?][] = [
    [`${BITE}\n        narration: ทดสอบ`, /beat b02: narration and soundbite are mutually exclusive/],
    ["", /beat b02 has no narration \(or soundbite\)/],
    [`        soundbite: bite`, /beat b02 soundbite must be a mapping/],
    [`        soundbite: { media: bite, subtitle: "x", volume: 2 }`, /beat b02 soundbite: unknown key "volume" \(allowed: media, subtitle, gainDb\)/],
    [`        soundbite: { media: nope, subtitle: "x" }`, /beat b02 soundbite: no media "nope" in sequence s02 \(declared: bite, photo\)/],
    [`        soundbite: { media: photo, subtitle: "x" }`, /beat b02 soundbite: media "photo" is a still/],
    [`        soundbite: { media: bite }`, /beat b02 soundbite: subtitle must be a non-empty string/],
    [`        soundbite: { media: bite, subtitle: "   " }`, /beat b02 soundbite: subtitle must be a non-empty string/],
    [`        soundbite: { media: bite, subtitle: "x", gainDb: loud }`, /beat b02 soundbite: gainDb must be a number/],
    // the window and the file are the media item's: checked there
    [BITE, /media "bite": needs 0 <= from < to/, "      bite: { file: clip.mp4, from: 2.5, to: 2.5 }"],
    [BITE, /media "bite": file not found/, "      bite: { file: gone.mp4, from: 1, to: 2 }"],
  ];
  for (const [beat, re, media] of bad) await expect(loadVideoSpec(project(beat, media))).rejects.toThrow(re);
});

test("plan: the soundbite beat names its media id for the sequence (ctx.beats[i].soundbite); other beats have no key", async () => {
  const l = await loadVideoSpec(project(BITE));
  const timing = {
    duration: 4, sentences: [],
    beats: [{ id: "b01", sequenceId: "s01", start: 0.5, end: 1 }, { id: "b02", sequenceId: "s02", start: 2.5, end: 4 }],
    sequences: [{ id: "s01", start: 0, end: 2, cues: {} }, { id: "s02", start: 2, end: 4, cues: {} }],
  };
  const plan = buildCompositionPlan(l, timing, [], {});
  expect(plan.sequences[1]!.beats[0]!.soundbite).toEqual({ media: "bite" });
  expect("soundbite" in plan.sequences[0]!.beats[0]!).toBe(false);
});

// ---- the audio cut --------------------------------------------------------------------------------

/** The file's sound above ~700 Hz (the 1 kHz beep without the 300 Hz bed), mono 24 kHz. */
async function beepBand(wav: string): Promise<Int16Array> {
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-i", wav, "-vn", "-af", "highpass=f=700,highpass=f=700,highpass=f=700", "-f", "s16le", "-ac", "1", "-ar", "24000", "-"], { stdout: "pipe" });
  const buf = await new Response(p.stdout).arrayBuffer();
  await p.exited;
  return new Int16Array(buf);
}
async function integrated(wav: string): Promise<{ i: number; peakDb: number }> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", wav, "-af", "ebur128=peak=sample", "-f", "null", "-"]);
  const sum = stderr.slice(stderr.lastIndexOf("Summary:"));
  return { i: Number(sum.match(/I:\s+(-?[\d.]+) LUFS/)![1]), peakDb: Number(sum.match(/Peak:\s+(-?[\d.]+) dBFS/)![1]) };
}

test("cutSoundbite: exactly to - from long, mono 24 kHz, starting at `from` (the 1.5 s beep lands 0.5 s in), at the narration loudness", async () => {
  const cache = join(work, "cut-cache");
  const a = await cutSoundbite({ file: SRC.clip, from: 1.0, to: 2.5, gainDb: 0 }, cache);
  expect(a.charTimes).toBeUndefined();
  expect(a.ttsText).toBe("");
  expect(a.wavPath.startsWith(cache)).toBe(true);
  expect(Math.abs(a.duration - 1.5)).toBeLessThan(1 / 24000 + 1e-9);
  expect(Math.abs((await probeDuration(a.wavPath)) - 1.5)).toBeLessThan(1 / 24000 + 1e-9);
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries", "stream=sample_rate,channels", "-of", "csv=p=0", a.wavPath]);
  expect(stdout.trim()).toBe("24000,1");

  const s = await beepBand(a.wavPath);
  const peak = s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  const onset = s.findIndex((x) => Math.abs(x) > 0.3 * peak) / 24000;
  expect(Math.abs(onset - 0.5)).toBeLessThan(0.001);

  const m = await integrated(a.wavPath);
  console.log(`soundbite: I ${m.i} LUFS, sample peak ${m.peakDb} dBFS (target ${SOUNDBITE_LUFS})`);
  expect(Math.abs(m.i - SOUNDBITE_LUFS)).toBeLessThan(0.3);
}, 60_000);

test("cutSoundbite: when the matching gain would clip, the peaks are limited under -1 dBFS and the level stays within 1 LU", async () => {
  const a = await cutSoundbite({ file: SRC.peaky, from: 1.0, to: 2.5, gainDb: 0 }, join(work, "cut-peaky"));
  const m = await integrated(a.wavPath);
  console.log(`soundbite (peaky): I ${m.i} LUFS, sample peak ${m.peakDb} dBFS`);
  expect(m.peakDb).toBeLessThanOrEqual(-1);
  expect(Math.abs(m.i - SOUNDBITE_LUFS)).toBeLessThan(1);
  expect(Math.abs(a.duration - 1.5)).toBeLessThan(1 / 24000 + 1e-9);
}, 60_000);

test("cutSoundbite: gainDb offsets the level (linear, no limiting needed); cached by content, a rerun is a no-op", async () => {
  const cache = join(work, "cut-gain");
  const a = await cutSoundbite({ file: SRC.clip, from: 1.0, to: 2.5, gainDb: -8 }, cache);
  const m = await integrated(a.wavPath);
  expect(Math.abs(m.i - (SOUNDBITE_LUFS - 8))).toBeLessThan(0.3);
  const mtime = statSync(a.wavPath).mtimeMs;
  expect(await cutSoundbite({ file: SRC.clip, from: 1.0, to: 2.5, gainDb: -8 }, cache)).toEqual(a);
  expect(statSync(a.wavPath).mtimeMs).toBe(mtime);
  const b = await cutSoundbite({ file: SRC.clip, from: 1.0, to: 2.5, gainDb: -7 }, cache);
  const c = await cutSoundbite({ file: SRC.clip, from: 1.0, to: 2.4, gainDb: -8 }, cache);
  expect(new Set([a.wavPath, b.wavPath, c.wavPath]).size).toBe(3);
  expect(readdirSync(cache).filter((f) => f.includes(".tmp-"))).toEqual([]);
}, 60_000);

test("cutSoundbite: a video without sound, or a silent window, fails naming the file", async () => {
  const cache = join(work, "cut-bad");
  await expect(cutSoundbite({ file: SRC.mute, from: 0, to: 1, gainDb: 0 }, cache)).rejects.toThrow(/mute\.mp4.*no audio/);
  await expect(cutSoundbite({ file: SRC.silent, from: 0, to: 1, gainDb: 0 }, cache)).rejects.toThrow(/silent\.mp4.*silent/);
}, 60_000);

// ---- the CLI --------------------------------------------------------------------------------------

async function anim(...args: string[]): Promise<{ code: number; stderr: string }> {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", ...args], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: emptyCreds },
  });
  const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
  if (code !== 0) console.log(stderr.slice(-3000));
  return { code, stderr };
}
type Timing = TimingPlan & { captions: { start: number; end: number; text: string }[] };
const readTiming = (dir: string) => JSON.parse(readFileSync(join(dir, "timing.json"), "utf8")) as Timing;

/** The narration line's audio, cached under the ElevenLabs voice's key (fake tone): the build needs no TTS for it. */
async function seedNarration(videoYaml: string): Promise<void> {
  const [s] = parseNarration("b01", NARRATION);
  await synthesizeText(createFakeProvider(), spokenText(s!, VOICE, {}), VOICE, join(videoYaml, "..", "cache/tts"));
}

let cli: string;
beforeAll(async () => {
  cli = project(BITE, "      bite: { file: clip.mp4, from: 1.0, to: 2.5 }", BITE_SEQ);
  await seedNarration(cli);
}, 60_000);

test("build: the soundbite never reaches the TTS (ElevenLabs voice, no credentials: any call would fail the build)", async () => {
  const out = join(work, "cli-full");
  expect((await anim("build", cli, "--out", out)).code).toBe(0);
  const files = readdirSync(join(cli, "..", "cache/soundbite"));
  expect(files.filter((f) => f.endsWith(".wav"))).toHaveLength(1);
  expect(readdirSync(join(cli, "..", "cache/tts")).filter((f) => f.endsWith(".wav"))).toHaveLength(1); // the seeded line only
}, 120_000);

test("timing: the soundbite beat lasts the clip window (±1 frame), the same in the full build and with --sequence", async () => {
  const full = readTiming(join(work, "cli-full"));
  const out = join(work, "cli-seq");
  expect((await anim("build", cli, "--sequence", "s02", "--out", out)).code).toBe(0);
  const alone = readTiming(join(out, "seq-s02"));
  const len = (t: Timing) => { const b = t.beats.find((x) => x.id === "b02")!; return b.end - b.start; };
  expect(Math.abs(len(full) - 1.5)).toBeLessThanOrEqual(1 / FPS);
  expect(len(alone)).toBeCloseTo(len(full), 6);
  const sentence = full.sentences.find((s) => s.beatId === "b02")!;
  expect(sentence.wavPath).toContain(join("cache", "soundbite"));
}, 120_000);

test("captions: the soundbite's span shows the subtitle, all of it and nothing else", () => {
  const t = readTiming(join(work, "cli-full"));
  const b = t.beats.find((x) => x.id === "b02")!;
  const inside = t.captions.filter((c) => c.start >= b.start - 1e-6 && c.end <= b.end + 1e-6);
  expect(inside.length).toBeGreaterThan(0);
  const strip = (x: string) => x.replace(/\s+/g, "");
  expect(strip(inside.map((c) => c.text).join(""))).toBe(strip(SHOWN));
  expect(t.captions.filter((c) => c.end > b.start + 1e-6 && c.start < b.end - 1e-6)).toEqual(inside);
});

test("check --sequence: the soundbite sequence draws its clip from the beat start and passes", async () => {
  const out = join(work, "cli-check");
  expect((await anim("check", cli, "--sequence", "s02", "--out", out)).code).toBe(0);
  expect(existsSync(join(out, "seq-s02/check/report.json"))).toBe(true);
}, 120_000);

test("render --sequence: picture and sound come from the same window: the flash and the beep land together, 0.5 s into the beat", async () => {
  const out = join(work, "cli-render");
  expect((await anim("render", cli, "--sequence", "s02", "--quality", "draft", "--out", out)).code).toBe(0);
  const dir = join(out, "seq-s02");
  const mp4 = join(dir, "soundbite.mp4");
  const b = readTiming(dir).beats.find((x) => x.id === "b02")!;
  // first output frame whose mean luma is the flash's
  const { stdout } = await run(["bash", "-c", `set -o pipefail; ffmpeg -v error -i "${mp4}" -vf "format=gray,scale=8:8" -f rawvideo - | od -An -v -tu1`]);
  const px = stdout.trim().split(/\s+/).map(Number);
  let flash = -1;
  for (let i = 0; i * 64 < px.length; i++) {
    if (px.slice(i * 64, i * 64 + 64).reduce((a, x) => a + x, 0) / 64 > 200) { flash = i / FPS; break; }
  }
  const s = await beepBand(mp4);
  const peak = s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  const beep = s.findIndex((x) => Math.abs(x) > 0.3 * peak) / 24000;
  console.log(`soundbite render: beat ${b.start.toFixed(3)} s, flash ${flash.toFixed(3)} s, beep ${beep.toFixed(4)} s`);
  expect(Math.abs(flash - (b.start + 0.5))).toBeLessThanOrEqual(1 / FPS + 1e-6);
  expect(Math.abs(beep - (b.start + 0.5))).toBeLessThan(0.005);
  expect(Math.abs(beep - flash)).toBeLessThanOrEqual(1 / FPS);
}, 300_000);
