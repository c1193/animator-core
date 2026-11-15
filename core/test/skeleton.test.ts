import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffprobe, pixelAt, colourDistance, frameToPng } from "./helpers/video.ts";

const HF = new URL("../node_modules/.bin/hyperframes", import.meta.url).pathname;
const PAGE = new URL("./fixtures/skeleton/index.html", import.meta.url).pathname;

test("HyperFrames renders the hand-written skeleton: duration, size, motion, background", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-skel-"));
  const out = join(dir, "skel.mp4");
  const t0 = performance.now();
  const p = Bun.spawn([HF, "render", "-c", PAGE, "-o", out, "-f", "30", "-q", "draft"], {
    cwd: new URL("./fixtures/skeleton/", import.meta.url).pathname, stdout: "pipe", stderr: "pipe",
  });
  const log = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  const code = await p.exited;
  await Bun.write(join(dir, "render.log"), log);
  console.log(`render seconds: ${((performance.now() - t0) / 1000).toFixed(1)} log: ${join(dir, "render.log")}`);
  expect(code).toBe(0);
  const pr = await ffprobe(out);
  expect(pr.width).toBe(1920);
  expect(pr.height).toBe(1080);
  expect(pr.fps).toBe(30);
  expect(pr.duration).toBeGreaterThan(1.95);
  expect(pr.duration).toBeLessThan(2.05);
  const px = await pixelAt(out, 1.0, 960, 540);
  expect(px.r).toBeGreaterThan(200);
  expect(px.g).toBeLessThan(60);
  const bg = await pixelAt(out, 1.0, 100, 900);
  expect(colourDistance(bg, { r: 0x1b, g: 0x24, b: 0x33 })).toBeLessThan(20);
  await frameToPng(out, 1.0, join(dir, "t1.png"));
  console.log(`frame: ${join(dir, "t1.png")}`);
}, 300_000);
