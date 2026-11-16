// Live smoke tests: real Gemini and Freesound calls. Opt-in (they cost a little and need the network):
//   SFX_LIVE=1 bun test test/live.test.ts
// Each prints its real outputs. Keys come from credential/ via core readCredential and are never printed.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCredential } from "../../../core/src/credentials.ts";
import { writeWav } from "../src/audio.ts";
import { fetchFreesound, searchFreesound } from "../src/freesound.ts";
import { listen } from "../src/listen.ts";
import { measureFile } from "../src/measure.ts";
import { noiseBurst, sineGlide } from "./helpers/signals.ts";

const LIVE = process.env.SFX_LIVE === "1";
const hasKey = (n: "gemini" | "freesound") => { try { return !!readCredential(n).apiKey; } catch { return false; } };
const tmp = mkdtempSync(join(tmpdir(), "sfx-live-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const CACHE = join(import.meta.dir, "..", "cache"); // the tool's own cache: re-running never re-bills

describe.skipIf(!LIVE || !hasKey("gemini"))("live Gemini ear", () => {
  test("a sine glide reads more tonal and more vocal-like than a noise burst", async () => {
    const glide = join(tmp, "glide.wav"), burst = join(tmp, "burst.wav");
    await writeWav(glide, [sineGlide(264, 120, 0.25)]);
    await writeWav(burst, [noiseBurst(0.3)]);
    const brief = "a short soft UI sound for a card appearing on screen; sits under a voice";
    const negatives = ["a gulp or swallowing sound", "a rising sine sweep 'piew'"];
    const deps = { apiKey: () => readCredential("gemini").apiKey, cacheDir: CACHE };
    const [g, b] = await Promise.all([listen({ path: glide, brief, negatives }, deps), listen({ path: burst, brief, negatives }, deps)]);
    for (const [name, r] of [["sine glide 264->120 Hz", g], ["pink noise burst", b]] as const) {
      console.log(`\n=== ${name} (${r.model}, cached ${r.cached.join("/")})`);
      console.log(JSON.stringify({ mean: r.mean, agreement: r.agreement, matchesNegative: r.matchesNegative,
        runs: r.runs.map((x) => ({ description: x.description, sources: x.sources, fit: x.fit, annoyance: x.annoyance,
          vocalLike: x.vocalLike, tonal: x.tonal, matchesNegative: x.matchesNegative })) }, null, 2));
    }
    expect(g.mean.tonal!).toBeGreaterThan(b.mean.tonal!);
    expect(g.mean.vocalLike!).toBeGreaterThan(b.mean.vocalLike!);
  }, 180_000);
});

describe.skipIf(!LIVE || !hasKey("freesound"))("live Freesound", () => {
  test("CC0 search (<= 1.5 s) returns sounds with license, preview and descriptors; fetch downloads one preview", async () => {
    const deps = { apiKey: () => readCredential("freesound").apiKey };
    const res = await searchFreesound({ query: "pencil paper", license: "cc0", maxDuration: 1.5, pageSize: 5 }, deps);
    console.log(`\n=== freesound search "pencil paper" cc0 <= 1.5 s: count ${res.count}`);
    console.log(JSON.stringify(res.results.map((s) => ({ id: s.id, name: s.name, license: s.license, duration: s.duration,
      avg_rating: s.avg_rating, num_ratings: s.num_ratings, num_downloads: s.num_downloads, username: s.username,
      preview: s.previewHqMp3, descriptors: s.descriptors })), null, 2));
    expect(res.results.length).toBeGreaterThan(0);
    for (const s of res.results) {
      expect(s.licenseClass).toBe("cc0");
      expect(s.duration).toBeLessThanOrEqual(1.5);
      expect(s.previewHqMp3).toMatch(/^https:\/\//);
    }
    const got = await fetchFreesound({ id: res.results[0]!.id, dir: tmp }, deps);
    const m = await measureFile(got.path);
    const side = JSON.parse(readFileSync(got.sidecar, "utf8"));
    console.log(`\n=== freesound fetch ${got.sound.id}: ${got.path.split("/").pop()} (${Bun.file(got.path).size} bytes)`);
    console.log(JSON.stringify({ sidecar: { license: side.license, licenseClass: side.licenseClass, attribution: side.attribution },
      measured: { duration: m.duration, audible: m.audible, momentaryMaxLufs: m.momentaryMaxLufs, pitched: m.pitch.pitched } }, null, 2));
    expect(existsSync(got.path)).toBe(true);
    expect(side.licenseClass).toBe("cc0");
    expect(m.duration).toBeGreaterThan(0);
  }, 60_000);
});
