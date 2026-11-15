// Characterization guard: finalizeAudio without SFX must stay bit-for-bit what it was before the SFX bus existed.
// The hashes were taken from the pre-SFX mix.ts with this exact ffmpeg build; ffmpeg's float paths (loudnorm,
// alimiter, resampling) can differ between builds, so another build skips (with a note) instead of failing.
import { test, expect, afterAll } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/audio/probe.ts";
import { finalizeAudio } from "../src/audio/mix.ts";

const FFMPEG_BUILD = "ffmpeg version 6.1.1-3ubuntu5";
const version = (await run(["ffmpeg", "-version"])).stdout.split("\n")[0] ?? "";
const sameBuild = version.startsWith(`${FFMPEG_BUILD} `);
if (!sameBuild) console.log(`mix-golden: skipped, hashes are for "${FFMPEG_BUILD}", this is "${version}"`);

const T = 60_000;
const dir = mkdtempSync(join(tmpdir(), "anim-mix-golden-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const p = (name: string): string => join(dir, name);
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

async function lavfi(src: string, out: string, args: string[]): Promise<string> {
  await run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", src, ...args, "-c:a", "pcm_s16le", p(out)]);
  return p(out);
}
/** 6 s mono narration stand-in, two levels so LRA > 0, no limiting needed. */
const narration = () => lavfi("aevalsrc=exprs='0.2*(1-0.5*mod(floor(t/2)\\,2))*sin(2*PI*330*t)':s=48000:d=6", "narr.wav", ["-ac", "1"]);
const OPTS = { targetLufs: -14, truePeak: -1.5 };

test.skipIf(!sameBuild)("finalizeAudio, no music, no sfx: bit-identical to the pre-SFX output", async () => {
  const out = p("plain.wav");
  await finalizeAudio(await narration(), out, OPTS);
  expect(sha(out)).toBe("b97940abf5ec75ebdf35c53b184af68c3e1158f28793b723f27fa3aa237f0ada");
}, T);

test.skipIf(!sameBuild)("finalizeAudio, looped ducked music bed, no sfx: bit-identical to the pre-SFX output", async () => {
  const music = await lavfi("sine=frequency=220:duration=2.5", "music.wav", ["-ar", "44100", "-ac", "2"]);
  const out = p("music-out.wav");
  await finalizeAudio(await narration(), out, { ...OPTS, music: { path: music, gainDb: -12, duck: true } });
  expect(sha(out)).toBe("235b5a1f1e9d0983b276b379d52a79cc9ccb862bb28b8470f7e5ab50967e64f5");
}, T);

test.skipIf(!sameBuild)("finalizeAudio, high-crest narration (limiter path), no sfx: bit-identical to the pre-SFX output", async () => {
  const narr = await lavfi(
    "aevalsrc=exprs='0.168*(1-0.6*mod(floor(t/3)\\,2))*sin(2*PI*330*t) + 0.4*lt(mod(t\\,0.75)\\,0.002)*sin(2*PI*2000*t)':s=48000:d=12",
    "crest.wav", ["-ac", "1"]);
  const out = p("crest-out.wav");
  const r = await finalizeAudio(narr, out, OPTS);
  expect(r.limiter).not.toBeNull(); // really the limiter path
  expect(sha(out)).toBe("24084d67b71bd4044e5717c1196e033ea0c9747a4dee1694d9475ebdb682bdd1");
}, T);
