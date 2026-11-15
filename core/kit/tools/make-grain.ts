// Generates core/kit/assets/grain-256.png: a tileable, neutral paper/concrete grain (seeded, so the
// file is reproducible byte for byte). Run: bun core/kit/tools/make-grain.ts
// The PNG is composited with plain alpha (no blend modes, no filters) and rendered once as a static layer.
import { deflateSync } from "node:zlib";
import { join } from "node:path";

const SIZE = 256;
const SEED = 0x5eed;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encodes RGBA pixels as a PNG (filter 0 on every row). */
export function encodePng(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function grain(): Uint8Array {
  const r = rng(SEED);
  const px = new Uint8Array(SIZE * SIZE * 4);
  // 1) fine speckle: most pixels empty, some faint dark or light specks
  for (let i = 0; i < SIZE * SIZE; i++) {
    const u = r();
    const o = i * 4;
    if (u < 0.2) { px[o] = 31; px[o + 1] = 38; px[o + 2] = 51; px[o + 3] = Math.round(10 + r() * 16); }
    else if (u < 0.36) { px[o] = 255; px[o + 1] = 253; px[o + 2] = 246; px[o + 3] = Math.round(14 + r() * 22); }
  }
  // 2) sparse fibres: short soft dark strokes (wrapping, so the tile stays seamless)
  for (let f = 0; f < 120; f++) {
    let x = r() * SIZE, y = r() * SIZE;
    const ang = r() * Math.PI * 2, len = 4 + r() * 10, a = 10 + r() * 14;
    for (let s = 0; s < len; s++) {
      const xi = ((Math.round(x) % SIZE) + SIZE) % SIZE, yi = ((Math.round(y) % SIZE) + SIZE) % SIZE;
      const o = (yi * SIZE + xi) * 4;
      px[o] = 31; px[o + 1] = 38; px[o + 2] = 51; px[o + 3] = Math.max(px[o + 3]!, Math.round(a));
      x += Math.cos(ang); y += Math.sin(ang);
    }
  }
  return px;
}

if (import.meta.main) {
  const out = join(import.meta.dir, "../assets/grain-256.png");
  await Bun.write(out, encodePng(SIZE, SIZE, grain()));
  console.log(`wrote ${out}`);
}
