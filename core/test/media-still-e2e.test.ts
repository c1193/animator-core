// An EXIF-rotated still through the real build and the `anim check` page (Chrome). Chrome draws a JPEG with EXIF
// orientation 6 rotated (natural size 200x400 for 400x200 coded), so footage() must crop with the shown size, not
// the coded one: with the coded size, cover drew only the red half into the left ~half of the canvas and left the
// rest transparent.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/audio/probe.ts";
import { runChecks } from "../src/check/run.ts";
import { buildVideo, type Built } from "../src/cli/anim.ts";
import { withExifOrientation } from "./helpers/exif.ts";
import { colourDistance, pixelAt } from "./helpers/video.ts";

const SEQ = new URL("./fixtures/footage/sequences/still.ts", import.meta.url).pathname;

let work: string;
let built: Built;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "anim-media-still-"));
  // 400x200 coded, left half red, right half blue; orientation 6 shows it 200x400 with red on top
  const plain = join(work, "plain.jpg");
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=400x200,drawbox=x=200:y=0:w=200:h=200:color=blue:t=fill",
    "-frames:v", "1", "-q:v", "2", plain]);
  writeFileSync(join(work, "rot6.jpg"), withExifOrientation(new Uint8Array(readFileSync(plain)), 6));
  writeFileSync(join(work, "video.yaml"), `meta:
  title: still-e2e
  aspect: "16:9"
  fps: 30
  lang: th
  voice: { provider: fake, model: fake-tone, voice: tone }
  timing: { leadIn: 0.5, sequenceTail: 0.5 }
sequences:
  - id: s01
    world: ${SEQ}
    media:
      photo: { file: rot6.jpg }
    beats:
      - id: b01
        source: "test fixture (synthetic EXIF-rotated still)"
        narration: ทดสอบภาพนิ่ง
`);
  built = await buildVideo(join(work, "video.yaml"), join(work, "out"));
}, 120_000);
afterAll(() => rmSync(work, { recursive: true, force: true }));

test("anim check page: an EXIF-rotated still fills the frame upright (cover: red top, blue bottom, both halves)", async () => {
  // t = 0.1: in the lead-in, before the first caption
  const { stills } = await runChecks(built.build, [0.1], join(work, "check"));
  const RED = { r: 255, g: 0, b: 0 };
  const BLUE = { r: 0, g: 0, b: 255 };
  const got: Record<string, boolean> = {};
  for (const [name, x, y, want] of [["top-left", 300, 300, RED], ["top-right", 1620, 300, RED],
    ["bottom-left", 300, 780, BLUE], ["bottom-right", 1620, 780, BLUE]] as const) {
    got[name] = colourDistance(await pixelAt(stills[0]!, 0, x, y), want) < 60;
  }
  expect(got).toEqual({ "top-left": true, "top-right": true, "bottom-left": true, "bottom-right": true });
}, 120_000);
