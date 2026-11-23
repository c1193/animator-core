// Deck assets at build: the file-valued fields of a loaded deck become what the browser bundle needs.
// Node code. A picture becomes an ImageRef (the file is copied to media/<sha8>-<name>, its pixel size read with
// ffprobe, an .svg's from its root <svg> element). Under an `icon` field or `art.src`, an .svg becomes its markup
// instead (the runtime inlines it and draws it in its own colours) and a raster an ImageRef. A video slide's clip is
// cut and encoded with ffmpeg (cached under <deck dir>/cache/media/) and copied to media/<key8>-<name>.mp4; its marks
// are checked against the clip and snapped to frame centres. The loaded deck is never changed: collectStrings reads
// it after this runs.
import { statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { run } from "../audio/probe.ts";
import type { DeckData, ImageRef, Mark, SlideData, VideoRef } from "./runtime/types.ts";
import { eachAt, LAYOUT_FILES, type LoadedDeck, type SlideSpec } from "./spec.ts";

/**
 * `clips`: one line per video slide (`<slide id>: 12.3 MB, 1.9 Mbps, 52.0 s`); `warnings`: clips above
 * CLIP_WARN_BYTES and holds on a moving picture. Both are for the person building (stderr), never for stdout.
 */
export interface ResolvedAssets {
  slides: SlideData[]; brand?: DeckData["brand"]; copies: { from: string; to: string }[]; clips: string[]; warnings: string[];
}

/** Picture types the browser draws as an <image>. */
const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"];

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

async function pixelSize(file: string): Promise<{ w: number; h: number }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
    "-of", "csv=p=0", file]);
  const [w, h] = stdout.trim().split(",").map(Number);
  if (!(w! > 0 && h! > 0)) throw new Error("ffprobe found no picture size");
  return { w: w!, h: h! };
}

/**
 * The size a browser gives an .svg picture, read from its root <svg> tag (plain text: this runs where there is no
 * DOM). ffprobe is no use here: it reports 100x100 for an SVG with only a viewBox, and needs an ffmpeg built with
 * librsvg. Width and height in px (or unitless) win; given one of them, the other follows the viewBox's ratio;
 * given neither (or %, em, mm…), the viewBox's width and height are the size. Anything else is refused.
 */
function svgSize(markup: string): { w: number; h: number } {
  // the first <svg tag outside comments, up to its first unquoted ">"
  const tag = markup.replace(/<!--[\s\S]*?-->/g, "").match(/<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>/)?.[1];
  if (tag === undefined) throw new Error("not an SVG (no <svg> element)");
  const attr = (name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))?.slice(1).find((v) => v !== undefined);
  const px = (v: string | undefined) => {
    const m = v?.match(/^\s*(\d*\.?\d+(?:[eE][+-]?\d+)?)\s*(?:px)?\s*$/);
    const n = m ? Number(m[1]) : NaN;
    return n > 0 && Number.isFinite(n) ? n : undefined;
  };
  const vb = (attr("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const box = vb.length === 4 && vb.every(Number.isFinite) && vb[2]! > 0 && vb[3]! > 0 ? { w: vb[2]!, h: vb[3]! } : undefined;
  const w = px(attr("width"));
  const h = px(attr("height"));
  if (w && h) return { w, h };
  if (box && w) return { w, h: (w * box.h) / box.w };
  if (box && h) return { w: (h * box.w) / box.h, h };
  if (box) return box;
  throw new Error("an SVG picture needs a width and height in px, or a viewBox");
}

/** media/<first 8 hex of the sha256 of the bytes>-<file name>, the name cut down to characters safe in a relative URL. */
async function mediaName(file: string): Promise<string> {
  const sha = new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex");
  return `media/${sha.slice(0, 8)}-${basename(file).replace(/[^A-Za-z0-9._-]+/g, "_")}`;
}

// ---- video slides ---------------------------------------------------------------------------------------------

const FPS = 30;
/** The encode of spec §8.3, exact. The cut (-ss <from> -to <to>) goes in front of -i. */
const VIDEO_FILTER = "setpts=PTS-STARTPTS,fps=30:round=up,scale='min(2560,iw)':'min(1440,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p";
const VIDEO_CODEC = ["-c:v", "libx264", "-preset", "slow", "-crf", "20", "-profile:v", "high", "-g", "15", "-an", "-movflags", "+faststart"];
/** The build warns about a clip larger than this (bytes). */
export const CLIP_WARN_BYTES = 150e6;
/**
 * motionAtMarks: a hold is on a moving picture when some `block`×`block` square of luma differs by more than `limit`
 * on average between the frames `span` before and after it (9 frames = 0.3 s). A whole-frame measure (PSNR, a hash)
 * cannot tell a moving cursor from encoder noise. Measured on deck encodes (crf 20, 1920×1080) of lossless recorder
 * clips: the worst square of a still pair is 1.0 to 4.8 (lossy noise, a keyframe against a P-frame), one frame of a
 * moving cursor or a typed character 20 to 99.
 */
export const MOTION = { block: 16, limit: 10, span: 9 };

const frameOf = (t: number) => Math.round(t * FPS - 0.5);
const centre = (k: number) => (k + 0.5) / FPS;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Seconds as the build prints them: at most 3 decimals, no trailing zeros. */
const secs = (t: number) => String(+t.toFixed(3));

/** A command's stdout as bytes; rejects with its stderr on a non-zero exit. */
async function runBytes(cmd: string[]): Promise<Uint8Array> {
  const p = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err.trim().slice(-2000)}`);
  return new Uint8Array(out);
}

/** sha256 of a file's bytes, read as a stream (sources can be large). */
async function fileHash(file: string): Promise<string> {
  const h = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(file).stream()) h.update(chunk);
  return h.digest("hex");
}

/** The first video stream's size and the container's duration (NaN when ffprobe gives none). */
async function probeSource(file: string): Promise<{ w: number; h: number; duration: number }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration",
    "-of", "json", file]);
  const j = JSON.parse(stdout) as { streams?: { width?: number; height?: number }[]; format?: { duration?: string } };
  const s = j.streams?.[0];
  if (!(s?.width! > 0 && s?.height! > 0)) throw new Error("ffprobe found no video stream");
  return { w: s!.width!, h: s!.height!, duration: Number(j.format?.duration ?? NaN) };
}

/** An encoded clip's size and frame count (its packets: one per frame for H.264 in MP4). */
async function probeClip(file: string): Promise<{ w: number; h: number; frames: number }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-count_packets", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,nb_read_packets", "-of", "json", file]);
  const s = (JSON.parse(stdout) as { streams?: { width?: number; height?: number; nb_read_packets?: string }[] }).streams?.[0];
  return { w: s?.width ?? 0, h: s?.height ?? 0, frames: Number(s?.nb_read_packets ?? 0) };
}

/**
 * Encoded clip for one video slide; cached under `cacheDir` as <key>.mp4, key = sha256 of (the source's sha256, the
 * ffmpeg arguments, from, to), so a moved deck folder or a re-recorded but identical source still hits. The encode
 * goes to a temporary name and is renamed into place, so an interrupted one never counts as cached. `from`/`to` are
 * seconds of the source; the clip starts at the first frame at or after `from`.
 */
export async function encodeClip(src: string, o: { from?: number; to?: number; cacheDir: string }): Promise<{ file: string; ref: Omit<VideoRef, "url">; bytes: number; cached: boolean }> {
  if (!isFile(src)) throw new Error(`file not found: ${src}`);
  let source: { w: number; h: number; duration: number };
  try {
    source = await probeSource(src);
  } catch (e) {
    throw new Error(`cannot read the clip ${src}: ${message(e)}`, { cause: e });
  }
  const end = source.duration;
  if (o.from !== undefined && end >= 0 && o.from >= end) throw new Error(`from (${o.from} s) is not before the end of the clip (${secs(end)} s): ${src}`);
  if (o.to !== undefined && end >= 0 && o.to > end + 1 / FPS) throw new Error(`to (${o.to} s) is past the end of the clip (${secs(end)} s): ${src}`);
  const cut = [...(o.from !== undefined ? ["-ss", String(o.from)] : []), ...(o.to !== undefined ? ["-to", String(o.to)] : [])];
  const args = [...cut, "-i", "<src>", "-vf", VIDEO_FILTER, ...VIDEO_CODEC].join(" ");
  const key = new Bun.CryptoHasher("sha256").update(JSON.stringify([await fileHash(src), args, o.from ?? null, o.to ?? null])).digest("hex");
  const file = join(o.cacheDir, `${key}.mp4`);
  const cached = isFile(file);
  let clip: { w: number; h: number; frames: number };
  if (cached) {
    clip = await probeClip(file);
  } else {
    await mkdir(o.cacheDir, { recursive: true });
    const tmp = join(o.cacheDir, `${key}.tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}.mp4`);
    try {
      await run(["ffmpeg", "-v", "error", "-nostdin", "-y", ...cut, "-i", src, "-vf", VIDEO_FILTER, ...VIDEO_CODEC, tmp]);
      clip = await probeClip(tmp);
      if (clip.frames < 1) throw new Error(`the cut holds no frame (from ${o.from ?? 0} s, to ${o.to ?? "the end"})`);
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true });
      throw new Error(`cannot encode ${src}: ${message(e)}`, { cause: e });
    }
  }
  return {
    file,
    ref: { w: clip.w, h: clip.h, duration: clip.frames / FPS, fps: FPS, source: { w: source.w, h: source.h } },
    bytes: statSync(file).size,
    cached,
  };
}

/** Each mark's `t` moved to the centre of its frame, (round(t·30 − 0.5) + 0.5) / 30, clamped into the clip. Order is kept. */
export function snapMarks(marks: Mark[], duration: number): Mark[] {
  const last = Math.max(0, Math.round(duration * FPS) - 1);
  return marks.map((m) => ({ ...m, t: centre(clamp(frameOf(m.t), 0, last)) }));
}

/**
 * Snapped marks with a hold on the clip's last frame: unchanged when a hold is already there (a recorder clip ends on
 * its last hold), the last mark made a hold when it is on that frame, else a hold appended at its centre.
 */
export function withEndHold(marks: Mark[], duration: number): Mark[] {
  const last = Math.max(0, Math.round(duration * FPS) - 1);
  const onLast = marks.filter((m) => frameOf(m.t) >= last);
  if (onLast.some((m) => m.hold)) return marks;
  if (onLast.length) return [...marks.slice(0, -1), { ...marks[marks.length - 1]!, hold: true }];
  return [...marks, { t: centre(last), hold: true }];
}

/**
 * The rules of a slide's marks that need its clip (the rest are the loader's, checkMarks in spec.ts): `t` at most
 * the clip's length (one frame of slack, which snapping clamps), each spot inside the source frame, one hold per frame.
 */
export function checkClipMarks(marks: Mark[], ref: Omit<VideoRef, "url">, cut: boolean): void {
  const last = Math.max(0, Math.round(ref.duration * FPS) - 1);
  let hold: { i: number; k: number } | undefined;
  marks.forEach((m, i) => {
    if (m.t > ref.duration + 1 / FPS) {
      throw new Error(`marks[${i}].t (${m.t} s) is past the end of the clip (${secs(ref.duration)} s${cut ? " after the cut" : ""})`);
    }
    const s = m.spot;
    if (s && (s.x + s.w > ref.source.w || s.y + s.h > ref.source.h)) {
      throw new Error(`marks[${i}].spot ${JSON.stringify(s)} is not inside the source frame (${ref.source.w}×${ref.source.h}): spots are pixels of the source clip`);
    }
    if (!m.hold) return;
    const k = clamp(frameOf(m.t), 0, last);
    if (hold && hold.k === k) throw new Error(`marks[${i}] holds on the same frame as marks[${hold.i}] (t ${secs(centre(k))} s): one hold per frame`);
    hold = { i, k };
  });
}

/** Frame `k` of an encoded clip as w×h bytes of luma (an accurate seek just before the frame's start). */
async function lumaFrame(file: string, k: number, size: number): Promise<Uint8Array> {
  const px = await runBytes(["ffmpeg", "-v", "error", "-nostdin", "-ss", String(Math.max(0, (k - 0.25) / FPS)), "-i", file,
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
  if (px.length !== size) throw new Error(`ffmpeg gave ${px.length} bytes for frame ${k} of ${file}, expected ${size}`);
  return px;
}

/** The largest mean absolute difference of any MOTION.block square between two luma frames. */
function worstBlock(a: Uint8Array, b: Uint8Array, w: number, h: number): number {
  const n = MOTION.block;
  let worst = 0;
  for (let by = 0; by < h; by += n) {
    for (let bx = 0; bx < w; bx += n) {
      const ye = Math.min(h, by + n);
      const xe = Math.min(w, bx + n);
      let sum = 0;
      for (let y = by; y < ye; y++) for (let i = y * w + bx, e = y * w + xe; i < e; i++) sum += Math.abs(a[i]! - b[i]!);
      worst = Math.max(worst, sum / ((ye - by) * (xe - bx)));
    }
  }
  return worst;
}

/**
 * Indices of the hold marks whose frames 0.3 s before and after (clamped into the clip) differ beyond lossy-encode
 * noise (MOTION): the clip stops in the middle of a movement. `file` is an encoded clip; `marks` count its seconds.
 */
export async function motionAtMarks(file: string, marks: Mark[]): Promise<number[]> {
  const { w, h, frames } = await probeClip(file);
  const last = frames - 1;
  const moving: number[] = [];
  for (const [i, m] of marks.entries()) {
    if (!m.hold) continue;
    const k = clamp(frameOf(m.t), 0, last);
    const a = clamp(k - MOTION.span, 0, last);
    const b = clamp(k + MOTION.span, 0, last);
    if (a === b) continue;
    const [fa, fb] = await Promise.all([lumaFrame(file, a, w * h), lumaFrame(file, b, w * h)]);
    if (worstBlock(fa, fb, w, h) > MOTION.limit) moving.push(i);
  }
  return moving;
}

/** media/<first 8 hex of the clip's key>-<source name>.mp4 */
const clipName = (file: string, src: string) =>
  `media/${basename(file, ".mp4").slice(0, 8)}-${basename(src, extname(src)).replace(/[^A-Za-z0-9._-]+/g, "_")}.mp4`;

/**
 * Replaces file-valued params: images → ImageRef (copied to media/<sha8>-<name>, size from ffprobe; an .svg's from
 * its root <svg>); an `icon` or `art.src` → its markup when it is an .svg, else an ImageRef. A video slide's params
 * become `{ video: VideoRef, marks, frame, url?, captionAt?, intro? }`: the clip encoded and copied, the marks checked
 * against it, snapped to frame centres and ended with a hold on the last frame; the intro's icon a picture as above.
 */
export async function resolveAssets(deck: LoadedDeck): Promise<ResolvedAssets> {
  const images = new Map<string, ImageRef>();
  const icons = new Map<string, string>();
  const copies = new Map<string, string>();
  const clips: string[] = [];
  const warnings: string[] = [];
  const cacheDir = join(deck.dir, "cache", "media");

  async function video(spec: SlideSpec): Promise<Record<string, unknown>> {
    const p = spec.params as {
      src: string; marks: Mark[]; from?: number; to?: number; frame?: string; url?: string; captionAt?: string; intro?: Record<string, unknown>;
    };
    const where = `slide "${spec.id}"`;
    let clip: Awaited<ReturnType<typeof encodeClip>>;
    try {
      clip = await encodeClip(p.src, { from: p.from, to: p.to, cacheDir });
    } catch (e) {
      throw new Error(`${where}: src: ${message(e)}`, { cause: e });
    }
    const { ref, bytes } = clip;
    try {
      checkClipMarks(p.marks, ref, p.from !== undefined || p.to !== undefined);
    } catch (e) {
      throw new Error(`${where}: ${message(e)}`, { cause: e });
    }
    const marks = withEndHold(snapMarks(p.marks, ref.duration), ref.duration);
    const to = clipName(clip.file, p.src);
    copies.set(to, clip.file);
    const mb = (bytes / 1e6).toFixed(1);
    clips.push(`${spec.id}: ${mb} MB, ${((bytes * 8) / ref.duration / 1e6).toFixed(1)} Mbps, ${ref.duration.toFixed(1)} s`);
    if (bytes > CLIP_WARN_BYTES) warnings.push(`${spec.id}: the clip is ${mb} MB, above ${CLIP_WARN_BYTES / 1e6} MB: cut it shorter (from/to) or record a smaller window`);
    for (const i of await motionAtMarks(clip.file, marks)) {
      const what = i < p.marks.length ? `mark #${i + 1} at ${secs(p.marks[i]!.t)} s` : `the end of the clip at ${secs(marks[i]!.t)} s`;
      warnings.push(`${spec.id}: ${what} holds on a moving picture`);
    }
    return {
      video: { url: `./${to}`, ...ref }, marks, frame: p.frame ?? "plain",
      ...(p.url !== undefined ? { url: p.url } : {}),
      ...(p.captionAt !== undefined ? { captionAt: p.captionAt } : {}),
      ...(p.intro !== undefined ? { intro: structuredClone(p.intro) } : {}),
    };
  }

  /**
   * The file fields of a slide's built params (LAYOUT_FILES): an `icon` becomes a picture (inline), any other field an
   * image. A video slide's `src` is not among its built params (video() made it the VideoRef): only its other fields.
   */
  async function files(params: Record<string, unknown>, layout: NonNullable<SlideSpec["layout"]>, id: string): Promise<void> {
    const fields: { holder: Record<string, unknown>; key: string; at: string }[] = [];
    for (const path of LAYOUT_FILES[layout]) eachAt(params, path, "", (holder, key, at) => fields.push({ holder, key, at }));
    for (const { holder, key, at } of fields) {
      const file = holder[key] as string;
      const where = `slide "${id}": ${at}`;
      holder[key] = key === "icon" ? await inline(file, where) : await image(file, where);
    }
  }

  /** `where` names the field in messages: `slide "fig": src`, `meta.brand.logo`. */
  async function image(file: string, where: string): Promise<ImageRef> {
    const seen = images.get(file);
    if (seen) return seen;
    if (!isFile(file)) throw new Error(`${where}: file not found: ${file}`);
    const ext = extname(file).toLowerCase();
    if (!IMAGE_EXTS.includes(ext)) throw new Error(`${where}: not a picture (${IMAGE_EXTS.join(" ")}): ${file}`);
    let size: { w: number; h: number };
    try {
      size = ext === ".svg" ? svgSize(await Bun.file(file).text()) : await pixelSize(file);
    } catch (e) {
      throw new Error(`${where}: cannot read the picture size of ${file}: ${message(e)}`, { cause: e });
    }
    const to = await mediaName(file);
    copies.set(to, file);
    const ref: ImageRef = { url: `./${to}`, ...size };
    images.set(file, ref);
    return ref;
  }

  /** An icon or an art picture: an .svg as its markup, any other picture as an ImageRef. */
  async function inline(file: string, where: string): Promise<string | ImageRef> {
    const seen = icons.get(file);
    if (seen !== undefined) return seen;
    if (!isFile(file)) throw new Error(`${where}: file not found: ${file}`);
    if (extname(file).toLowerCase() !== ".svg") return image(file, where);
    const markup = await Bun.file(file).text();
    if (!/<svg[\s>]/i.test(markup)) throw new Error(`${where}: not an SVG (no <svg> element): ${file}`);
    icons.set(file, markup);
    return markup;
  }

  const slides: SlideData[] = [];
  for (const spec of deck.spec.slides) {
    const { scene: _scene, layout, params, art, ...common } = spec;
    if (layout === "video") {
      const built = await video(spec);
      await files(built, layout, spec.id);
      slides.push({ ...common, layout, params: built });
      continue;
    }
    const slide: SlideData = { ...common, layout: layout ?? "scene", params: structuredClone(params) };
    if (layout) await files(slide.params, layout, spec.id);
    if (art) {
      slide.art = art.src !== undefined
        ? { picture: await inline(art.src, `slide "${spec.id}": art.src`), side: art.side, size: art.size }
        : { scene: true, side: art.side, size: art.size };
    }
    slides.push(slide);
  }

  let brand: DeckData["brand"];
  const b = deck.spec.meta.brand;
  if (b) {
    brand = {};
    if (b.logo !== undefined) brand.logo = await image(b.logo, "meta.brand.logo");
    if (b.footer !== undefined) brand.footer = b.footer;
  }
  return { slides, ...(brand ? { brand } : {}), copies: [...copies].map(([to, from]) => ({ from, to })), clips, warnings };
}
