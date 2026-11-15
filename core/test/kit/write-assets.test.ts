// render/write.ts: raster imports (kit grain, project PNGs) are copied into the build dir as
// relative ./name-hash.png URLs (HyperFrames serves the dir over http; file:// is blocked).
import { test, expect } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeComposition } from "../../src/render/write.ts";
import type { CompositionPlan } from "../../src/render/plan.ts";

const SEQ = new URL("../fixtures/kit-png/seq.ts", import.meta.url).pathname;

test("writeComposition: .png imports land in the build dir and are referenced relatively", async () => {
  const plan: CompositionPlan = {
    title: "kit-png", fps: 30, size: { w: 1920, h: 1080 }, aspect: "16:9", duration: 1,
    sequences: [{ id: "s01", start: 0, duration: 1, transitionOut: "cut", cues: {}, beats: [] }],
    sequenceModules: [SEQ], captions: [], segments: {},
  };
  const out = join(mkdtempSync(join(tmpdir(), "anim-kitpng-")), "build");
  const build = await writeComposition(plan, out);
  const files = readdirSync(build.dir);
  const pngs = files.filter((f) => f.endsWith(".png"));
  expect(pngs.some((f) => /^dot-[a-z0-9]+\.png$/.test(f))).toBe(true);
  expect(pngs.some((f) => /^grain-256-[a-z0-9]+\.png$/.test(f))).toBe(true);
  const bundle = readFileSync(join(build.dir, "bundle.js"), "utf8");
  for (const p of pngs) {
    expect(bundle).toContain(`"./${p}"`);
    expect(existsSync(join(build.dir, p))).toBe(true);
  }
  expect(bundle).not.toContain("file://");
  expect(bundle).not.toMatch(/"\/[^"]*\.png"/); // no absolute paths
}, 60_000);
