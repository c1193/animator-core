// Spec P1 item 7 (route B of the footage spike): footage and stills declared per sequence in video.yaml, extracted
// to content-addressed frames at build, preloaded and decoded before any mount, drawn by the kit's footage().
import { test, expect, beforeAll, afterAll } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/audio/probe.ts";
import { withExifOrientation } from "./helpers/exif.ts";
import { extractMedia, extractSequenceMedia } from "../src/media/extract.ts";
import { buildCompositionPlan } from "../src/render/plan.ts";
import { startComposition, type CompositionData, type MediaAsset, type MediaHandle, type SequenceModule } from "../src/runtime/index.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import type { SequenceSpec } from "../src/spec/types.ts";

const WORLD = new URL("./fixtures/red-square/sequences/s01.ts", import.meta.url).pathname;

const ff = (...args: string[]) => run(["ffmpeg", "-v", "error", "-y", ...args]);

let work: string;
/** Source clips, made once with lavfi. lum.mp4: 640x360, 30 fps, 2.5 s, lossless, frame N has luma 3N (limited range). */
const SRC = { lum: "", big: "", tall: "", short: "", still: "", rot6: "", webp: "" };
/**
 * Luma ramps for the off-grid sweep: 160x90, 3 s, lossless, frame N has luma 16 + 2N (limited range: in range up
 * to N = 109). Video-only (the case the old `-ss from -t` recipe got wrong) unless `audio`.
 */
const RAMPS = [
  { name: "r2397", rate: "24000/1001", fps: 24000 / 1001, audio: false, file: "" },
  { name: "r25", rate: "25", fps: 25, audio: false, file: "" },
  { name: "r2997", rate: "30000/1001", fps: 30000 / 1001, audio: false, file: "" },
  { name: "r30", rate: "30", fps: 30, audio: false, file: "" },
  { name: "r2397a", rate: "24000/1001", fps: 24000 / 1001, audio: true, file: "" },
];
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-media-"));
  const src = join(work, "src");
  mkdirSync(src);
  Object.assign(SRC, {
    lum: join(src, "lum.mp4"), big: join(src, "big.mp4"), tall: join(src, "tall.mp4"),
    short: join(src, "short.mp4"), still: join(src, "still.png"), rot6: join(src, "rot6.jpg"), webp: join(src, "alpha.webp"),
  });
  /** 800x600 RGBA: a gradient, opaque on the left half, alpha ramping on the right */
  const alpha = "nullsrc=s=800x600,format=rgba,geq=r='X/4':g='Y/3':b=128:a='if(lt(X,400),255,(X-400)/2)'";
  await Promise.all([
    ff("-f", "lavfi", "-i", "nullsrc=s=640x360:r=30:d=2.5,geq=lum='N*3':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", SRC.lum),
    ff("-f", "lavfi", "-i", "testsrc=s=2560x1440:r=30:d=0.4", "-pix_fmt", "yuv420p", SRC.big),
    ff("-f", "lavfi", "-i", "testsrc=s=1440x2560:r=30:d=0.4", "-pix_fmt", "yuv420p", SRC.tall),
    ff("-f", "lavfi", "-i", "testsrc=s=320x180:r=30:d=1", "-pix_fmt", "yuv420p", SRC.short),
    ff("-f", "lavfi", "-i", alpha, "-frames:v", "1", SRC.still),
    ff("-f", "lavfi", "-i", alpha, "-frames:v", "1", "-c:v", "libwebp", "-lossless", "1", SRC.webp),
    // 400x200, left half red, right half blue, tagged EXIF orientation 6 (shown rotated 90° clockwise: 200x400, red on top)
    ff("-f", "lavfi", "-i", "color=c=red:s=400x200,drawbox=x=200:y=0:w=200:h=200:color=blue:t=fill", "-frames:v", "1", "-q:v", "2", `${SRC.rot6}.plain.jpg`)
      .then(async () => writeFileSync(SRC.rot6, withExifOrientation(new Uint8Array(readFileSync(`${SRC.rot6}.plain.jpg`)), 6))),
    ...RAMPS.map((r) => {
      r.file = join(src, `${r.name}.mp4`);
      const video = ["-f", "lavfi", "-i", `nullsrc=s=160x90:r=${r.rate},geq=lum='16+2*N':cb=128:cr=128`];
      const audio = r.audio ? ["-f", "lavfi", "-i", "sine=f=440:r=48000", "-c:a", "aac"] : [];
      return ff(...video, ...audio, "-t", "3", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", r.file);
    }),
  ]);
}, 60_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

// ---- loader ---------------------------------------------------------------------------------------

let specN = 0;
/** A temp project: video.yaml with one sequence whose `media:` block is `media` (YAML), plus the given files. */
function project(media: string, files: string[] = ["clip.mp4", "photo.jpg"], extraSeq = ""): string {
  const dir = join(work, `spec-${specN++}`);
  mkdirSync(join(dir, "media"), { recursive: true });
  for (const f of files) writeFileSync(join(dir, f), "x");
  const yaml = `meta:
  title: media
  aspect: "16:9"
  fps: 30
  lang: th
  voice: { provider: fake, model: m, voice: v }
sequences:
  - id: s01
    world: ${WORLD}
${media}
    beats:
      - id: b01
        source: "test fixture"
        narration: ทดสอบ
${extraSeq}`;
  const path = join(dir, "video.yaml");
  writeFileSync(path, yaml);
  return path;
}

test("loader: media items resolve relative to video.yaml; a video keeps from/to, a still has neither", async () => {
  const path = project(`    media:
      clip: { file: clip.mp4, from: 0.5, to: 2.5 }
      photo: { file: photo.jpg }`);
  const l = await loadVideoSpec(path);
  const dir = join(path, "..");
  expect(l.spec.sequences[0]!.media).toEqual({
    clip: { file: join(dir, "clip.mp4"), from: 0.5, to: 2.5 },
    photo: { file: join(dir, "photo.jpg") },
  });
});

test("loader: a sequence without media loads as before (no media key); an empty `media:` is none", async () => {
  const l = await loadVideoSpec(project(""));
  expect("media" in l.spec.sequences[0]!).toBe(false);
  const empty = await loadVideoSpec(project("    media:\n      # clip: { file: clip.mp4, from: 0, to: 1 }"));
  expect("media" in empty.spec.sequences[0]!).toBe(false);
});

test("loader: rejects bad media declarations, naming the sequence and the id", async () => {
  const bad: [string, RegExp][] = [
    ["    media: [clip.mp4]", /sequence s01 media must map ids to \{ file, from\?, to\? \}/],
    ["    media:\n      clip: clip.mp4", /sequence s01 media "clip" must be a mapping/],
    ["    media:\n      clip: { file: clip.mp4, from: 0, to: 1, loop: true }", /media "clip": unknown key "loop" \(allowed: file, from, to\)/],
    ["    media:\n      clip: { from: 0, to: 1 }", /media "clip": file must be a non-empty path/],
    ["    media:\n      clip: { file: gone.mp4, from: 0, to: 1 }", /media "clip": file not found: .*gone\.mp4/],
    ["    media:\n      clip: { file: clip.mp4 }", /media "clip": a video needs from and to/],
    ["    media:\n      clip: { file: clip.mp4, from: 1 }", /media "clip": a video needs from and to/],
    ["    media:\n      clip: { file: clip.mp4, from: 2, to: 2 }", /media "clip": .*from < to/],
    ["    media:\n      clip: { file: clip.mp4, from: 3, to: 2 }", /media "clip": .*from < to/],
    ["    media:\n      clip: { file: clip.mp4, from: -1, to: 2 }", /media "clip": .*0 <= from/],
    ["    media:\n      clip: { file: clip.mp4, from: \"0\", to: 2 }", /media "clip": a video needs from and to/],
    ["    media:\n      photo: { file: photo.jpg, from: 0, to: 1 }", /media "photo": a still \(\.jpg, \.jpeg, \.png, \.webp\) takes no from\/to/],
    // ids are unique per sequence: YAML itself refuses a repeated key
    ["    media:\n      clip: { file: clip.mp4, from: 0, to: 1 }\n      clip: { file: clip.mp4, from: 1, to: 2 }", /unique/],
  ];
  for (const [media, re] of bad) {
    await expect(loadVideoSpec(project(media))).rejects.toThrow(re);
  }
});

test("loader: a missing media file of an unselected sequence is fine with --sequence (like its world)", async () => {
  const other = `  - id: s02
    world: ${WORLD}
    media:
      later: { file: not-yet.mp4, from: 0, to: 1 }
    beats:
      - id: b02
        source: "test fixture"
        narration: ทดสอบ
`;
  const path = project("", undefined, other);
  await expect(loadVideoSpec(path)).rejects.toThrow(/media "later": file not found/);
  const l = await loadVideoSpec(path, { sequences: ["s01"] });
  expect(l.spec.sequences.map((s) => s.id)).toEqual(["s01"]);
  // still validated for shape
  const shape = project("", undefined, other.replace("from: 0, to: 1", "from: 1, to: 0"));
  await expect(loadVideoSpec(shape, { sequences: ["s01"] })).rejects.toThrow(/media "later": .*from < to/);
});

// ---- extraction -----------------------------------------------------------------------------------

/** Source frame index of each extracted frame of lum.mp4 (mean luma of a corner, back from full-range JPEG). */
async function lumIndices(build: string, frames: string[]): Promise<number[]> {
  const { stdout } = await run(["bash", "-c", `set -o pipefail; ffmpeg -v error -i "${join(build, frames[0]!.replace(/f00001\.jpg$/, "f%05d.jpg"))}" ` +
    `-vf "crop=8:8:0:0,format=gray" -f rawvideo - | od -An -v -tu1`]);
  const px = stdout.trim().split(/\s+/).map(Number);
  const out: number[] = [];
  for (let i = 0; i < px.length; i += 64) {
    const mean = px.slice(i, i + 64).reduce((a, b) => a + b, 0) / 64;
    out.push(Math.round((mean * 219 / 255 + 16) / 3));
  }
  return out;
}

const dims = async (path: string) => {
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path]);
  const [w, h] = stdout.trim().split(",").map(Number);
  return { w, h };
};

test("extractMedia: a video window becomes ceil((to-from)*fps) JPEG frames at the composition fps, starting at `from`", async () => {
  const build = join(work, "x-build");
  const m = await extractMedia({ file: SRC.lum, from: 0.5, to: 2.5 }, 30, build);
  if (m.kind !== "video") throw new Error("expected a video");
  expect(m.frames.length).toBe(60);
  expect(m.fps).toBe(30);
  expect({ w: m.w, h: m.h }).toEqual({ w: 640, h: 360 }); // smaller than the frame: never upscaled
  expect(m.frames[0]).toMatch(/^media\/[0-9a-f]{64}\/f00001\.jpg$/);
  for (const f of m.frames) expect(existsSync(join(build, f))).toBe(true);
  // frame k is source frame 15 + k (0.5 s at 30 fps): the window starts exactly at `from`, one source frame per frame
  const idx = await lumIndices(build, m.frames);
  expect(idx).toEqual(m.frames.map((_, k) => 15 + k));
}, 60_000);

/** Source frame index of each frame `<dir>/f%05d.jpg` made from a RAMPS source (luma 16 + 2N, back from full-range JPEG). */
async function rampIndices(dir: string): Promise<number[]> {
  const { stdout } = await run(["bash", "-c", `set -o pipefail; ffmpeg -v error -framerate 1 -i "${join(dir, "f%05d.jpg")}" ` +
    `-vf "crop=8:8:76:41,format=gray" -f rawvideo - | od -An -v -tu1`]);
  const px = stdout.trim().split(/\s+/).map(Number);
  const out: number[] = [];
  for (let i = 0; i < px.length; i += 64) out.push(Math.round((px.slice(i, i + 64).reduce((a, b) => a + b, 0) / 64) * 219 / 255 / 2));
  return out;
}
const dirOfFrames = (build: string, m: MediaAsset) => join(build, m.kind === "video" ? m.frames[0]!.replace(/\/f00001\.jpg$/, "") : "");

test("ramp instrument: every frame of each ramp source, through a q2 JPEG, decodes to its own index", async () => {
  for (const r of RAMPS) {
    const dir = join(work, `inst-${r.name}`);
    mkdirSync(dir);
    await ff("-i", r.file, "-an", "-q:v", "2", join(dir, "f%05d.jpg"));
    const n = readdirSync(dir).length;
    expect(n).toBeGreaterThan(70);
    expect({ r: r.name, idx: await rampIndices(dir) }).toEqual({ r: r.name, idx: Array.from({ length: n }, (_, i) => i) });
  }
}, 60_000);

test("extractMedia: an off-grid `from` (23.976 / 25 / 29.97 / 30 fps, video-only and with audio): exactly ceil((to-from)*fps) frames, frame k the source frame showing at from + k/fps", async () => {
  const build = join(work, "x-offgrid");
  const wrong: string[] = [];
  for (const r of RAMPS) {
    for (const from of [0.37, 0.644, 1.051, 1.3, 1.777]) {
      const to = from + 1;
      let m;
      try {
        m = await extractMedia({ file: r.file, from, to }, 30, build);
      } catch (e) {
        wrong.push(`${r.name} from ${from}: throws ${(e as Error).message}`);
        continue;
      }
      if (m.kind !== "video") throw new Error("expected a video");
      if (m.frames.length !== 30) wrong.push(`${r.name} from ${from}: ${m.frames.length} frames, want 30`);
      const idx = await rampIndices(dirOfFrames(build, m));
      const want = idx.map((_, k) => Math.floor((from + k / 30) * r.fps + 1e-6));
      const off = idx.map((g, k) => g - want[k]!).filter((d) => d !== 0);
      if (off.length) wrong.push(`${r.name} from ${from}: ${off.length} frames off (${[...new Set(off)].join(", ")} source frames)`);
    }
  }
  expect(wrong).toEqual([]);
}, 120_000);

test("extractMedia: a window ending exactly at the end of the video gives every frame; a frame past it throws", async () => {
  const build = join(work, "x-end");
  const r2397 = RAMPS[0]!; // 72 frames, the last one showing 2.961..3.003 s
  const m = await extractMedia({ file: r2397.file, from: 2, to: 3.003 }, 30, build);
  if (m.kind !== "video") throw new Error("expected a video");
  expect(await rampIndices(dirOfFrames(build, m))).toEqual(Array.from({ length: 31 }, (_, k) => Math.floor((2 + k / 30) * r2397.fps + 1e-6)));
  // 32 frames: the last at 3.033 s, after the video ends
  await expect(extractMedia({ file: r2397.file, from: 2, to: 3.037 }, 30, build)).rejects.toThrow(/r2397\.mp4.*to = 3\.037 gave 31 frames .*expected 32/);
}, 60_000);

test("extractMedia: content-addressed by file bytes + window + fps; a rerun is a no-op", async () => {
  const build = join(work, "x-cache");
  const a = await extractMedia({ file: SRC.lum, from: 0.5, to: 1.5 }, 30, build);
  if (a.kind !== "video") throw new Error("expected a video");
  const first = join(build, a.frames[0]!);
  const mtime = statSync(first).mtimeMs;
  const again = await extractMedia({ file: SRC.lum, from: 0.5, to: 1.5 }, 30, build);
  expect(again).toEqual(a);
  expect(statSync(first).mtimeMs).toBe(mtime);
  // same bytes under another name: same frames
  const copy = join(work, "src", "lum-copy.mp4");
  copyFileSync(SRC.lum, copy);
  expect(await extractMedia({ file: copy, from: 0.5, to: 1.5 }, 30, build)).toEqual(a);
  // another window or fps: another directory
  const dirOf = (m: Awaited<ReturnType<typeof extractMedia>>) => (m.kind === "video" ? m.frames[0]! : m.url).split("/")[1];
  const b = await extractMedia({ file: SRC.lum, from: 0.5, to: 1.6 }, 30, build);
  const c = await extractMedia({ file: SRC.lum, from: 0.5, to: 1.5 }, 25, build);
  expect(new Set([dirOf(a), dirOf(b), dirOf(c)]).size).toBe(3);
  // nothing left behind but the three item directories
  expect(readdirSync(join(build, "media")).sort()).toEqual([dirOf(a), dirOf(b), dirOf(c)].sort());
}, 60_000);

test("extractMedia: frames from a source bigger than the composition are scaled to 1920 px on the long side", async () => {
  const build = join(work, "x-scale");
  const wide = await extractMedia({ file: SRC.big, from: 0, to: 0.2 }, 30, build);
  const tall = await extractMedia({ file: SRC.tall, from: 0, to: 0.2 }, 30, build);
  if (wide.kind !== "video" || tall.kind !== "video") throw new Error("expected videos");
  expect({ w: wide.w, h: wide.h }).toEqual({ w: 1920, h: 1080 });
  expect(await dims(join(build, wide.frames[0]!))).toEqual({ w: 1920, h: 1080 });
  expect({ w: tall.w, h: tall.h }).toEqual({ w: 1080, h: 1920 });
  expect(await dims(join(build, tall.frames[0]!))).toEqual({ w: 1080, h: 1920 });
}, 60_000);

/** Raw RGBA bytes of an image file, decoded by ffmpeg. */
async function rgba(path: string): Promise<Uint8Array> {
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { stdout: "pipe", stderr: "pipe" });
  const out = new Uint8Array(await new Response(p.stdout).arrayBuffer());
  if ((await p.exited) !== 0) throw new Error(`ffmpeg could not decode ${path}`);
  return out;
}

test("extractMedia: a PNG or WebP still is re-encoded to PNG: same pixels, alpha kept, with its size", async () => {
  const build = join(work, "x-still");
  for (const file of [SRC.still, SRC.webp]) {
    const m = await extractMedia({ file }, 30, build);
    if (m.kind !== "still") throw new Error("expected a still");
    expect(m.url).toMatch(/^media\/[0-9a-f]{64}\/still\.png$/);
    expect({ w: m.w, h: m.h }).toEqual({ w: 800, h: 600 });
    expect(await dims(join(build, m.url))).toEqual({ w: 800, h: 600 });
    const [got, want] = [await rgba(join(build, m.url)), await rgba(file)];
    expect(got.length).toBe(want.length);
    expect(Buffer.from(got).equals(Buffer.from(want))).toBe(true);
    expect(got[(300 * 800 + 600) * 4 + 3]).toBe(100); // (600, 300): alpha (600 - 400) / 2
  }
});

test("extractMedia: an EXIF-rotated JPEG (orientation 6) is baked upright: the size is the shown 200x400, and no EXIF is left", async () => {
  const build = join(work, "x-exif");
  const m = await extractMedia({ file: SRC.rot6 }, 30, build);
  if (m.kind !== "still") throw new Error("expected a still");
  expect(m.url).toMatch(/^media\/[0-9a-f]{64}\/still\.jpg$/);
  // the browser draws an EXIF-rotated picture rotated: footage() must crop with the rotated size
  expect({ w: m.w, h: m.h }).toEqual({ w: 200, h: 400 });
  expect(await dims(join(build, m.url))).toEqual({ w: 200, h: 400 });
  expect(readFileSync(join(build, m.url)).includes("Exif")).toBe(false);
  const px = await rgba(join(build, m.url));
  const at = (x: number, y: number) => Array.from(px.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 3));
  const near = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) < 40;
  expect([near(at(100, 100), [255, 0, 0]), near(at(100, 300), [0, 0, 255])]).toEqual([true, true]); // red on top
});

test("extractMedia: a window past the end of the file throws, naming the file (never a silently short clip)", async () => {
  const build = join(work, "x-short");
  await expect(extractMedia({ file: SRC.short, from: 0, to: 3 }, 30, build)).rejects.toThrow(/short\.mp4.*to = 3/);
  expect(existsSync(join(build, "media")) ? readdirSync(join(build, "media")) : []).toEqual([]);
}, 60_000);

test("extractSequenceMedia: the prune deletes stale item dirs but never another build's .tmp-* dir in flight", async () => {
  const build = join(work, "x-prune");
  const media = join(build, "media");
  const stale = join(media, "0".repeat(64));
  const inFlight = join(media, ".tmp-0f1e2d3c");
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, "f00001.jpg"), "old");
  mkdirSync(inFlight, { recursive: true });
  writeFileSync(join(inFlight, "f00001.jpg"), "being written");
  const seq = { id: "s01", world: WORLD, beats: [], media: { clip: { file: SRC.short, from: 0, to: 0.5 } } } as unknown as SequenceSpec;
  const out = await extractSequenceMedia([seq], 30, build);
  const clip = out.s01!.clip!;
  if (clip.kind !== "video") throw new Error("expected a video");
  expect(existsSync(stale)).toBe(false);
  expect(readFileSync(join(inFlight, "f00001.jpg"), "utf8")).toBe("being written");
  expect(readdirSync(media).sort()).toEqual([".tmp-0f1e2d3c", clip.frames[0]!.split("/")[1]!].sort());
}, 60_000);

// ---- runtime: preload before mount ------------------------------------------------------------------

type Seq = CompositionData["sequences"][number];
const realDecode = HTMLImageElement.prototype.decode;
/** decode() stub: resolves on a later macrotask (or rejects for `failing`); logs every event in order. */
function stubDecode(log: string[], failing = new Set<string>(), inFlight = { now: 0, max: 0 }) {
  HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
    const src = this.getAttribute("src")!;
    inFlight.now++;
    inFlight.max = Math.max(inFlight.max, inFlight.now);
    return new Promise<void>((resolve, reject) => setTimeout(() => {
      inFlight.now--;
      log.push(`decoded ${src}`);
      if (failing.has(src)) reject(new Error("EncodingError: The source image cannot be decoded."));
      else resolve();
    }, 1));
  };
}

function pageSetup() {
  document.body.innerHTML = "";
  const stage = document.createElement("div");
  document.body.append(stage);
  Object.defineProperty(document, "fonts", {
    value: { ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) }, configurable: true, writable: true,
  });
  delete (window as unknown as { __animtool?: unknown }).__animtool;
  return stage;
}

const video = (dir: string, n: number): MediaAsset =>
  ({ kind: "video", frames: Array.from({ length: n }, (_, i) => `media/${dir}/f${String(i + 1).padStart(5, "0")}.jpg`), fps: 30, w: 640, h: 360 });

function mediaComp(sequences: Seq[]): CompositionData {
  const duration = Math.max(...sequences.map((s) => s.start + s.duration));
  return { fps: 30, size: { w: 1920, h: 1080 }, aspect: "16:9", duration, sequences, captions: [], segments: {} };
}
const seqOf = (id: string, start: number, media?: Record<string, MediaAsset>): Seq =>
  ({ id, start, duration: 1, transitionOut: "cut", cues: {}, beats: [], ...(media ? { media } : {}) });
function recorder(log: string[], seen: Record<string, Record<string, MediaHandle>>): SequenceModule {
  return {
    mount(_root, ctx) {
      const id = (_root.parentElement as HTMLElement).dataset.seq!;
      log.push(`mount ${id}`);
      seen[id] = ctx.media;
      const tl = ctx.gsap.timeline({ paused: true });
      tl.to({}, { duration: 1 }, 0);
      return tl;
    },
  };
}

test("compose: every media item of every sequence is decoded before the first mount; ctx.media hands each sequence its own", async () => {
  const stage = pageSetup();
  const log: string[] = [];
  stubDecode(log);
  try {
    const seen: Record<string, Record<string, MediaHandle>> = {};
    const data = mediaComp([
      seqOf("s01", 0, { clip: video("a", 2), photo: { kind: "still", url: "media/b/still.png", w: 800, h: 600 } }),
      seqOf("s02", 1),
      seqOf("s03", 2, { other: video("c", 1) }),
    ]);
    await startComposition(stage, data, [recorder(log, seen), recorder(log, seen), recorder(log, seen)]);
    expect(log.slice(0, 4).every((l) => l.startsWith("decoded "))).toBe(true);
    expect(log.slice(4)).toEqual(["mount s01", "mount s02", "mount s03"]);
    expect(log.slice(0, 4).sort()).toEqual(
      ["media/a/f00001.jpg", "media/a/f00002.jpg", "media/b/still.png", "media/c/f00001.jpg"].map((u) => `decoded ${u}`));

    const clip = seen.s01!.clip!;
    expect(clip.kind).toBe("video");
    expect(clip.frames!.map((f) => f.getAttribute("src"))).toEqual(["media/a/f00001.jpg", "media/a/f00002.jpg"]);
    expect([clip.fps, clip.duration, clip.w, clip.h]).toEqual([30, 2 / 30, 640, 360]);
    expect(clip.image).toBeUndefined();
    const photo = seen.s01!.photo!;
    expect([photo.kind, photo.image!.getAttribute("src"), photo.w, photo.h]).toEqual(["still", "media/b/still.png", 800, 600]);
    expect(seen.s02).toEqual({});
    expect(Object.keys(seen.s03!)).toEqual(["other"]);
  } finally {
    HTMLImageElement.prototype.decode = realDecode;
  }
});

test("compose: at most 8 decodes in flight", async () => {
  const stage = pageSetup();
  const inFlight = { now: 0, max: 0 };
  stubDecode([], new Set(), inFlight);
  try {
    await startComposition(stage, mediaComp([seqOf("s01", 0, { clip: video("a", 30) })]), [recorder([], {})]);
    expect(inFlight.max).toBe(8);
  } finally {
    HTMLImageElement.prototype.decode = realDecode;
  }
});

test("compose: a media item that fails to load fails the page, naming the sequence, the id and the file; nothing mounts", async () => {
  const stage = pageSetup();
  const log: string[] = [];
  stubDecode(log, new Set(["media/a/f00002.jpg"]));
  try {
    const p = startComposition(stage, mediaComp([seqOf("s01", 0, { clip: video("a", 3) })]), [recorder(log, {})]);
    await expect(p).rejects.toThrow(/sequence s01 media "clip": cannot load media\/a\/f00002\.jpg \(.*EncodingError/);
    expect(log.some((l) => l.startsWith("mount"))).toBe(false);
    expect((window as unknown as { __animtool?: { error?: string } }).__animtool?.error).toMatch(/media "clip"/);
  } finally {
    HTMLImageElement.prototype.decode = realDecode;
  }
});

// ---- plan ---------------------------------------------------------------------------------------------

test("plan: each sequence carries its media manifest; a sequence without media has no media key", async () => {
  const path = project(`    media:
      clip: { file: clip.mp4, from: 0.5, to: 2.5 }`, undefined, `  - id: s02
    world: ${WORLD}
    beats:
      - id: b02
        source: "test fixture"
        narration: ทดสอบ
`);
  const loaded = await loadVideoSpec(path);
  const timing = {
    duration: 2, sentences: [],
    beats: [{ id: "b01", sequenceId: "s01", start: 0.2, end: 0.6 }, { id: "b02", sequenceId: "s02", start: 1.2, end: 1.6 }],
    sequences: [{ id: "s01", start: 0, end: 1, cues: {} }, { id: "s02", start: 1, end: 2, cues: {} }],
  };
  const clip = video("abc", 60);
  const plan = buildCompositionPlan(loaded, timing, [], {}, { s01: { clip } });
  expect(plan.sequences[0]!.media).toEqual({ clip });
  expect("media" in plan.sequences[1]!).toBe(false);
  expect("media" in buildCompositionPlan(loaded, timing, [], {}).sequences[0]!).toBe(false);
});
