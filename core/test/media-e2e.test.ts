// Footage end to end (spec P1 item 7, route B): a synthetic barcode clip declared in video.yaml goes through the
// real buildVideo (extract -> manifest -> preload), then the HyperFrames render, the `anim check` page and
// `hyperframes snapshot`. Every captured frame must decode to exactly the source frame the timeline asks for.
// Frame-aligned probe times that are not multiples of 3 frames, and `at` = 7 frames: the footage spike's 1e-6
// epsilon made 1 frame in 3 late there, at times its 3-divisible probes never hit.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/audio/probe.ts";
import { runChecks } from "../src/check/run.ts";
import { buildVideo, type Built } from "../src/cli/anim.ts";
import { renderHyperFrames, snapshotHyperFrames } from "../src/render/hyperframes.ts";

const FPS = 30;
const SEQ = new URL("./fixtures/footage/sequences/s01.ts", import.meta.url).pathname;
/** Source: 640x360, 2.5 s at 30 fps. The clip window from 0.5 s: extracted frame k is source frame 15 + k. */
const FROM = 0.5;
const TO = 2.5;
const FIRST = FROM * FPS;
const N = (TO - FROM) * FPS;
/** The footage starts 7 frames into the sequence (the only sequence: also video time). */
const AT_FRAME = 7;

/** Barcode: 11 cells of 40x80 px at (100 + 40k, 140) on a black strip; bits 0-6 = frame index, 7-10 = index mod 13. */
const CELLS = 11;
function barcodeFilter(): string {
  const f = ["drawbox=x=0:y=0:w=iw:h=ih:color=0x5a5a5a:t=fill", "drawbox=x=96:y=136:w=448:h=88:color=black:t=fill"];
  for (let k = 0; k < CELLS; k++) {
    const bit = k < 7 ? `mod(floor(n/${2 ** k})\\,2)` : `mod(floor(mod(n\\,13)/${2 ** (k - 7)})\\,2)`;
    f.push(`drawbox=x=${100 + 40 * k}:y=140:w=40:h=80:color=white:t=fill:enable='${bit}'`);
  }
  return f.join(",");
}

/**
 * Frame indices in a video or image file, read at the barcode row. `s`: the source's scale in the file (the source
 * itself: 1; drawn full-frame, cover, on 1920x1080: 3), so cell k is centred on x = (120 + 40k)s, y = 180s.
 * null: not a valid code (blank, mid-gray cell, bad checksum).
 */
async function decode(file: string, s = 3): Promise<(number | null)[]> {
  const W = 640 * s;
  const { stdout } = await run(["bash", "-c", "set -o pipefail; " +
    `ffmpeg -v error -i "${file}" -vf "format=gray,crop=${W}:1:0:${180 * s}" -f rawvideo - | od -An -v -tu1`]);
  const px = stdout.trim().split(/\s+/).map(Number);
  const out: (number | null)[] = [];
  for (let r = 0; r + W <= px.length; r += W) {
    let word = 0;
    let ok = true;
    for (let k = 0; k < CELLS; k++) {
      const c = r + (120 + 40 * k) * s;
      const cell = px.slice(c - 7 * s, c + 7 * s + 1);
      const m = cell.reduce((a, b) => a + b, 0) / cell.length;
      if (m >= 64 && m <= 192) ok = false;
      if (m > 192) word |= 1 << k;
    }
    const idx = word & 0x7f;
    out.push(ok && word >> 7 === idx % 13 ? idx : null);
  }
  return out;
}

/** Source frame the composition shows at output frame i (exact frame time i / fps). */
const expectedAt = (i: number) => FIRST + Math.min(N - 1, Math.max(0, i - AT_FRAME));

let work: string;
let built: Built;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-media-e2e-"));
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=640x360:r=${FPS}:d=2.5,format=yuv420p,${barcodeFilter()}`,
    "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", join(work, "clip.mp4")]);
  const yaml = (to: number) => `meta:
  title: footage-e2e
  aspect: "16:9"
  fps: ${FPS}
  lang: th
  voice: { provider: fake, model: fake-tone, voice: tone }
  timing: { leadIn: 0.5, sequenceTail: 1.0 }
sequences:
  - id: s01
    world: ${SEQ}
    media:
      clip: { file: clip.mp4, from: ${FROM}, to: ${to} }
    beats:
      - id: b01
        source: "test fixture (synthetic barcode clip)"
        params: { atFrame: ${AT_FRAME} }
        narration: ทดสอบภาพเคลื่อนไหวจากไฟล์
`;
  // a first build with another window: its frames must not survive the second build
  writeFileSync(join(work, "video.yaml"), yaml(2.4));
  await buildVideo(join(work, "video.yaml"), join(work, "out"));
  writeFileSync(join(work, "video.yaml"), yaml(TO));
  built = await buildVideo(join(work, "video.yaml"), join(work, "out"));
}, 120_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

test("source instrument: every frame of the barcode clip decodes to its own index", async () => {
  const idx = await decode(join(work, "clip.mp4"), 1);
  expect(idx).toEqual(Array.from({ length: 75 }, (_, n) => n));
});

test("build: the clip is extracted into build/media/<sha>/ (the earlier window pruned) and carried by the page data", () => {
  const dirs = readdirSync(join(built.build.dir, "media"));
  expect(dirs).toHaveLength(1);
  expect(dirs[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(readdirSync(join(built.build.dir, "media", dirs[0]!)).filter((f) => f.endsWith(".jpg"))).toHaveLength(N);
});

test("render: every output frame shows exactly the expected clip frame (none blank, none late)", async () => {
  const mp4 = join(work, "render.mp4");
  await renderHyperFrames(built.build, mp4, { quality: "draft" });
  const got = await decode(mp4);
  const frames = Math.round(built.timing.duration * FPS);
  expect(Math.abs(got.length - frames)).toBeLessThanOrEqual(1);
  const wrong = got.map((v, i) => (v === expectedAt(i) ? null : `${i}:${v}!=${expectedAt(i)}`)).filter((x) => x !== null);
  expect(wrong).toEqual([]);
}, 300_000);

const PROBES = [20, 41, 58, 86].map((i) => i / FPS); // frame-aligned, none a multiple of 3; 86 is past the clip's end

test("anim check page: stills at frame-aligned times decode exact", async () => {
  const { stills } = await runChecks(built.build, PROBES, join(work, "check"));
  const got = (await Promise.all(stills.map((p) => decode(p)))).map((d) => d[0]);
  expect(got).toEqual(PROBES.map((t) => expectedAt(Math.round(t * FPS))));
}, 120_000);

test("hyperframes snapshot: stills are drawn (the entry's buildReady hook) and exact", async () => {
  const pngs = await snapshotHyperFrames(built.build, PROBES, join(work, "snap"));
  const got = (await Promise.all(pngs.map((p) => decode(p)))).map((d) => d[0]);
  expect(got).toEqual(PROBES.map((t) => expectedAt(Math.round(t * FPS))));
}, 180_000);
