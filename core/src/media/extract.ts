// Build-time media (spec P1 item 7, route B of the footage spike): a video window becomes JPEG frames at the
// composition fps, a still is re-encoded upright. Both land in <build>/media/<sha256>/, content-addressed by the file
// bytes and every extraction setting, so a rerun is a no-op. The page preloads them (runtime/compose.ts).
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { probeDuration, run } from "../audio/probe.ts";
import type { MediaAsset } from "../runtime/types.ts";
import { isStill } from "../spec/load.ts";
import type { MediaSpec, SequenceSpec } from "../spec/types.ts";

export interface ExtractOpts {
  /** Frames whose long side is bigger are scaled down to it (default 1920: the composition's long side). */
  maxSide?: number;
}

/** JPEG quality (ffmpeg -q:v; 2 = best). The spike measured ~100 KB per 1080p frame of real footage at 2. */
const JPEG_Q = 2;
/** Bumped when the extraction itself changes, so old frames are never reused for a new recipe.
 *  2: off-grid `from` fix; stills re-encoded upright. */
const RECIPE = 2;
const MANIFEST = "manifest.json";

/** sha256 of the file bytes (streamed) and the settings. */
async function contentKey(file: string, settings: Record<string, unknown>): Promise<string> {
  const h = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(file).stream()) h.update(chunk);
  h.update(`\n${JSON.stringify(settings)}`);
  return h.digest("hex");
}

async function size(path: string): Promise<{ w: number; h: number }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
    "-of", "csv=p=0", path]);
  const [w, h] = stdout.trim().split(",").map(Number);
  if (!(w! > 0 && h! > 0)) throw new Error(`media ${path}: ffprobe found no picture size`);
  return { w: w!, h: h! };
}

/**
 * `item` (from the loaded spec: absolute file) into `<outDir>/media/<key>/`. Returns the manifest entry; its URLs
 * are relative to `outDir` (the composition dir).
 * Video: N = ceil((to-from)·fps) frames, frame k the source frame showing at from + k/fps, scaled to `maxSide` on the
 * long side when bigger: `ffmpeg -ss S -i file -vf setpts=PTS-(from-S)/TB,fps=<fps>:round=up:start_time=0 -frames:v N`
 * with S = max(0, from-1). Seeking a second early keeps the source frame that is already showing at `from`; a plain
 * `-ss from -t (to-from)` dropped it when `from` was not on a source frame, so a video-only clip came out one source
 * frame early and 1-2 frames short (measured exact on 23.976, 25, 29.97 and 30 fps sources, with and without audio).
 * Fewer than N frames means the last frame time is at or past the end of the video: it throws.
 * Still: re-encoded by ffmpeg, which applies an EXIF orientation, to `still.jpg` (a JPEG, q 2) or `still.png` (PNG or
 * WebP: lossless, alpha kept). The browser draws an EXIF-rotated file rotated, so its coded size (what ffprobe
 * reports) would be the wrong crop for footage(); the re-encoded file has no EXIF and its size is the size shown.
 */
export async function extractMedia(item: MediaSpec, fps: number, outDir: string, opts: ExtractOpts = {}): Promise<MediaAsset> {
  const maxSide = opts.maxSide ?? 1920;
  const still = isStill(item.file);
  const key = await contentKey(item.file, still
    ? { recipe: RECIPE, kind: "still" }
    : { recipe: RECIPE, kind: "video", from: item.from, to: item.to, fps, maxSide, q: JPEG_Q });
  const mediaDir = join(outDir, "media");
  const dir = join(mediaDir, key);
  const manifest = join(dir, MANIFEST);
  if (existsSync(manifest)) return (await Bun.file(manifest).json()) as MediaAsset;

  await mkdir(mediaDir, { recursive: true });
  const tmp = join(mediaDir, `.tmp-${randomUUID()}`);
  await mkdir(tmp);
  try {
    let asset: MediaAsset;
    if (still) {
      const jpeg = /^\.jpe?g$/.test(extname(item.file).toLowerCase());
      const name = jpeg ? "still.jpg" : "still.png";
      await run(["ffmpeg", "-v", "error", "-y", "-i", item.file, "-an", "-sn", "-dn", "-frames:v", "1",
        ...(jpeg ? ["-q:v", String(JPEG_Q)] : []), join(tmp, name)]);
      asset = { kind: "still", url: `media/${key}/${name}`, ...(await size(join(tmp, name))) };
    } else {
      const from = item.from!, to = item.to!;
      const src = await size(item.file);
      // the expression keeps the orientation ffmpeg's autorotate gives the frames
      const scale = Math.max(src.w, src.h) > maxSide
        ? `,scale='if(gte(iw,ih),${maxSide},-2)':'if(gte(iw,ih),-2,${maxSide})':flags=lanczos` : "";
      const seek = Math.max(0, from - 1);
      const want = Math.ceil((to - from) * fps - 1e-9);
      await run(["ffmpeg", "-v", "error", "-y", "-ss", String(seek), "-i", item.file, "-an", "-sn", "-dn",
        "-vf", `setpts=PTS-${(from - seek).toFixed(6)}/TB,fps=${fps}:round=up:start_time=0${scale}`,
        "-frames:v", String(want), "-q:v", String(JPEG_Q), join(tmp, "f%05d.jpg")]);
      const files = (await readdir(tmp)).filter((f) => /^f\d{5}\.jpg$/.test(f)).sort();
      if (files.length < want) {
        const len = await probeDuration(item.file).catch(() => NaN);
        throw new Error(`media ${item.file}: from = ${from}, to = ${to} gave ${files.length} frames at ${fps} fps, ` +
          `expected ${want}: \`to\` is past the end of the video (the file is ${Number.isFinite(len) ? `${len.toFixed(3)} s` : "of unknown length"})`);
      }
      asset = { kind: "video", frames: files.map((f) => `media/${key}/${f}`), fps, ...(await size(join(tmp, files[0]!))) };
    }
    await Bun.write(join(tmp, MANIFEST), JSON.stringify(asset));
    try {
      await rename(tmp, dir);
    } catch (e) {
      if (!existsSync(manifest)) throw e; // else a parallel run finished the same item first
    }
    return asset;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Preload cost per frame in one page (footage spike: 300 frames 3.0 s, 1770 frames 19.1 s, 1080p JPEG q2). */
export const PRELOAD_SECONDS_PER_FRAME = 0.0108;

/**
 * Every declared media item of `sequences` into `<outDir>/media/`, in spec order. Returns sequence id -> id -> asset
 * (only sequences that declare media). Directories under media/ that no item uses (an earlier window, a removed
 * clip) are deleted: footage frames are tens of MB per clip. A `.tmp-*` dir is kept: it may be another build's
 * extraction in flight (each extraction removes its own when it ends).
 */
export async function extractSequenceMedia(sequences: SequenceSpec[], fps: number, outDir: string, opts: ExtractOpts = {}):
  Promise<Record<string, Record<string, MediaAsset>>> {
  const out: Record<string, Record<string, MediaAsset>> = {};
  const used = new Set<string>();
  for (const seq of sequences) {
    if (!seq.media) continue;
    const items: Record<string, MediaAsset> = {};
    for (const [id, item] of Object.entries(seq.media)) {
      try {
        items[id] = await extractMedia(item, fps, outDir, opts);
      } catch (e) {
        throw new Error(`sequence ${seq.id} media "${id}": ${e instanceof Error ? e.message : String(e)}`);
      }
      const a = items[id]!;
      used.add((a.kind === "video" ? a.frames[0]! : a.url).split("/")[1]!);
    }
    out[seq.id] = items;
  }
  const mediaDir = join(outDir, "media");
  if (existsSync(mediaDir)) {
    for (const d of await readdir(mediaDir)) {
      if (!used.has(d) && !d.startsWith(".tmp-")) await rm(join(mediaDir, d), { recursive: true, force: true });
    }
  }
  return out;
}
