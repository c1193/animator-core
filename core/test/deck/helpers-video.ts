// Test clips for the video slides: every frame shows its own index as a barcode, so a test can tell which frame of a
// source a decoded frame or a screenshot of the playing deck shows.
// Barcode (in 1920×1080 units, scaled to the clip's size): 16 cells of 64×96 px in a row from (448, 492) on a black
// strip, a cell white for a 1 bit: bits 0..11 are the frame index, bits 12..15 the index mod 13 (a checksum). The
// strip lies on a mid-grey plate (400..1520 × 440..700) on a darker grey ground. Sources are lossless H.264
// (-qp 0, profile High 4:4:4 Predictive), as the demo recorder writes them, which a browser cannot play: the deck
// build must re-encode them.
import { inflateSync } from "node:zlib";
import { run } from "../../src/audio/probe.ts";

const REF = { w: 1920, h: 1080 };
const STRIP = { x: 448, y: 492, cell: 64, h: 96, cells: 16 };
const PLATE = { x: 400, y: 440, w: 1120, h: 260 };
/** The largest index the barcode holds (12 bits): 136 s at 30 fps. */
export const MAX_INDEX = 4095;
const LOSSLESS = ["-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p"];

/** The 16-bit word of frame `n`: index in bits 0..11, index mod 13 in bits 12..15. */
const word = (n: number) => (n & 0xfff) | ((n % 13) << 12);

/** ffmpeg filters that draw the barcode of each frame's index (or of `index` on every frame). */
function barcode(w: number, h: number, index?: number): string {
  const sx = w / REF.w;
  const sy = h / REF.h;
  const box = (x0: number, y0: number, x1: number, y1: number, color: string, enable?: string) => {
    const x = Math.round(x0 * sx);
    const y = Math.round(y0 * sy);
    return `drawbox=x=${x}:y=${y}:w=${Math.round(x1 * sx) - x}:h=${Math.round(y1 * sy) - y}:color=${color}:t=fill${enable ? `:enable='${enable}'` : ""}`;
  };
  const f = [
    box(PLATE.x, PLATE.y, PLATE.x + PLATE.w, PLATE.y + PLATE.h, "0x808080"),
    box(STRIP.x, STRIP.y, STRIP.x + STRIP.cells * STRIP.cell, STRIP.y + STRIP.h, "black"),
  ];
  for (let k = 0; k < STRIP.cells; k++) {
    const x0 = STRIP.x + k * STRIP.cell;
    const cell = (enable?: string) => box(x0, STRIP.y, x0 + STRIP.cell, STRIP.y + STRIP.h, "white", enable);
    if (index !== undefined) {
      if ((word(index) >> k) & 1) f.push(cell());
    } else {
      // bit k of the word of frame n, as an ffmpeg expression (commas escaped for the filtergraph)
      f.push(cell(k < 12 ? `mod(floor(n/${2 ** k})\\,2)` : `mod(floor(mod(n\\,13)/${2 ** (k - 12)})\\,2)`));
    }
  }
  return f.join(",");
}

/**
 * Writes a lossless H.264 clip whose every frame shows its index as a 16-cell barcode (or `index` on every frame: a
 * still clip). `seconds` × `fps` frames, at most MAX_INDEX + 1 unless `index` is given.
 */
export async function makeNumberedClip(file: string, o: { seconds: number; fps?: number; w?: number; h?: number; index?: number }): Promise<void> {
  const fps = o.fps ?? 30;
  const w = o.w ?? REF.w;
  const h = o.h ?? REF.h;
  if (o.index === undefined && Math.round(o.seconds * fps) > MAX_INDEX + 1) throw new Error(`a numbered clip holds at most ${MAX_INDEX + 1} frames`);
  await run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "lavfi",
    "-i", `color=c=0x5a5a5a:s=${w}x${h}:r=${fps}:d=${o.seconds},format=yuv420p,${barcode(w, h, o.index)}`,
    ...LOSSLESS, file]);
}

/**
 * Writes a lossless still clip of fine detail (the first frame of ffmpeg's testsrc2: colour bars, gradients, digits):
 * the case where a lossy encode's noise is largest. With `square`, a 24 px white square moves 2 px right each frame
 * over it, about the size and speed of a pointer gliding to a target.
 */
export async function makeDetailClip(file: string, o: { seconds: number; w?: number; h?: number; square?: boolean }): Promise<void> {
  const w = o.w ?? REF.w;
  const h = o.h ?? REF.h;
  const png = `${file}.still.png`;
  await run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", `testsrc2=s=${w}x${h}:r=30`, "-frames:v", "1", png]);
  const square = o.square
    ? ["-f", "lavfi", "-i", `color=c=white:s=24x24:r=30:d=${o.seconds}`, "-filter_complex", "[0:v][1:v]overlay=x='600+2*n':y=400:shortest=1[v]", "-map", "[v]"]
    : [];
  await run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-loop", "1", "-framerate", "30", "-t", String(o.seconds), "-i", png, ...square, ...LOSSLESS, file]);
  await Bun.file(png).delete();
}

/** Frame `index` of a clip as a PNG (RGB, or RGBA with `alpha`), optionally after an ffmpeg filter (e.g. "pad=…"). */
export async function clipFramePng(file: string, index: number, o: { filter?: string; alpha?: boolean } = {}): Promise<Uint8Array> {
  const select = `select=eq(n\\,${index})${o.filter ? `,${o.filter}` : ""}`;
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-nostdin", "-i", file, "-vf", select, "-frames:v", "1",
    "-pix_fmt", o.alpha ? "rgba" : "rgb24", "-f", "image2pipe", "-c:v", "png", "-"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0 || out.byteLength === 0) throw new Error(`ffmpeg could not give frame ${index} of ${file}: ${err.trim()}`);
  return new Uint8Array(out);
}

/** A decoded 8-bit PNG: `ch` bytes per pixel (1 grey, 2 grey+alpha, 3 RGB, 4 RGBA), rows top to bottom. */
export interface Pixels { w: number; h: number; ch: number; px: Uint8Array }

/** Decodes a non-interlaced 8-bit PNG (grey, RGB, with or without alpha: what ffmpeg and Chrome screenshots write). */
export function decodePng(png: Uint8Array): Pixels {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (png.length < 8 || sig.some((b, i) => png[i] !== b)) throw new Error("not a PNG");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let w = 0, h = 0, ch = 0;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= png.length;) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      w = view.getUint32(at + 8);
      h = view.getUint32(at + 12);
      const [depth, color, , , interlace] = data.subarray(8, 13);
      ch = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[color!] ?? 0;
      if (depth !== 8 || !ch || interlace !== 0) throw new Error(`unsupported PNG (bit depth ${depth}, colour type ${color}, interlace ${interlace})`);
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    at += 12 + len;
  }
  if (!ch) throw new Error("PNG without IHDR");
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = px.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? px.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch]! : 0;
      const b = up[i]!;
      const c = i >= ch ? up[i - ch]! : 0;
      let p: number;
      if (filter === 0) p = 0;
      else if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`PNG row ${y}: unknown filter ${filter}`);
      row[i] = (src[i]! + p) & 0xff;
    }
  }
  return { w, h, ch, px };
}

/** Mean luma (0..255) of the pixels within `r` of (cx, cy). */
function lumaAround(img: Pixels, cx: number, cy: number, r: number): number {
  let sum = 0;
  let n = 0;
  for (let y = Math.max(0, Math.round(cy - r)); y <= Math.min(img.h - 1, Math.round(cy + r)); y++) {
    for (let x = Math.max(0, Math.round(cx - r)); x <= Math.min(img.w - 1, Math.round(cx + r)); x++) {
      const i = (y * img.w + x) * img.ch;
      sum += img.ch < 3 ? img.px[i]! : 0.299 * img.px[i]! + 0.587 * img.px[i + 1]! + 0.114 * img.px[i + 2]!;
      n++;
    }
  }
  if (!n) throw new Error(`no pixels around (${cx}, ${cy}) in a ${img.w}×${img.h} picture`);
  return sum / n;
}

/**
 * The frame index shown by a numbered clip drawn at `box` (the clip's whole picture, in pixels of the PNG: a decoded
 * frame, or a screenshot of the deck with the box the video is shown in). Each cell is read at its centre, over a
 * square a quarter of the cell wide. Throws when the grey plate beside the strip is not there (a black or missing
 * picture, a wrong box) or the checksum does not match (not a numbered frame, or a blend of two).
 */
export function readFrameIndex(png: Uint8Array, box: { x: number; y: number; w: number; h: number }): number {
  const img = decodePng(png);
  const sx = box.w / REF.w;
  const sy = box.h / REF.h;
  const r = Math.max(0, Math.floor(Math.min(STRIP.cell * sx, STRIP.h * sy) / 8));
  // the grey plate on both sides of the strip: a black or missing picture, or a wrong box, is no frame (and would
  // otherwise read as frame 0, whose word is all zeros)
  const cy = box.y + (STRIP.y + STRIP.h / 2) * sy;
  const sides = [(PLATE.x + STRIP.x) / 2, (STRIP.x + STRIP.cells * STRIP.cell + PLATE.x + PLATE.w) / 2].map((x) => lumaAround(img, box.x + x * sx, cy, r));
  if (sides.some((l) => l < 96 || l > 160)) {
    throw new Error(`no frame index in the barcode at ${JSON.stringify(box)}: no grey plate beside it (luma ${sides.map((l) => Math.round(l)).join(", ")})`);
  }
  let bits = 0;
  for (let k = 0; k < STRIP.cells; k++) {
    const cx = box.x + (STRIP.x + (k + 0.5) * STRIP.cell) * sx;
    if (lumaAround(img, cx, cy, r) > 128) bits |= 1 << k;
  }
  const index = bits & 0xfff;
  const check = bits >> 12;
  if (check !== index % 13) throw new Error(`no frame index in the barcode at ${JSON.stringify(box)}: read ${index}, checksum ${check} (expected ${index % 13})`);
  return index;
}
