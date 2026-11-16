import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SfxProvider } from "../../../core/src/sfx/types.ts";
import { wavBytes, writeWav } from "../src/audio.ts";
import { inContext, placeCandidate } from "../src/context.ts";
import { generate } from "../src/generate.ts";
import { measureFile } from "../src/measure.ts";
import { callTool, licenseOf, type Deps } from "../src/tools.ts";
import { noiseBurst, pinkNoise, SR, sine, sineGlide } from "./helpers/signals.ts";

const tmp = mkdtempSync(join(tmpdir(), "sfx-tools-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Gemini stub: answers every ear request with the same scores; records the requests. */
function earStub(answer: Record<string, unknown>) {
  const bodies: any[] = [];
  const f = (async (_u: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  }) as typeof fetch;
  return { f, bodies };
}
const ANSWER = { description: "a soft dry tap", heard: true, sources: ["fingertip on paper"], fit: 7, contextFit: 7,
  annoyance: 3, vocalLike: 2, tonal: 2, masksSpeech: 2, sticksOut: 3, matchesNegative: [] };

function deps(f: typeof fetch, over: Partial<Deps> = {}): Deps {
  return { fetch: f, geminiKey: () => "k", freesoundKey: () => { throw new Error("credentials: file not found: /c/.freesound"); },
    sfxProvider: () => { throw new Error("no provider in tests"); }, cacheDir: join(tmp, "cache"), now: () => new Date("2026-11-16T00:00:00Z"), ...over };
}

let bg: string, glide: string, tap: string;
beforeAll(async () => {
  bg = join(tmp, "bg.wav");
  tap = join(tmp, "tap.wav");
  glide = join(tmp, "glide.wav");
  const speechish = pinkNoise(8, 11, 0.3, 0.05); // a steady stand-in for a voice track
  await writeWav(bg, [speechish, speechish]);
  await writeWav(tap, [noiseBurst(0.3, 5)]);
  await writeWav(glide, [sineGlide(264, 120, 0.25)]);
});

describe("in context", () => {
  test("placeCandidate adds the effect at the offset with the gain, nothing else", () => {
    const b = [new Float32Array(SR), new Float32Array(SR)];
    const { mix, fxPlaced } = placeCandidate(b, [Float32Array.from([1, 1, 1])], 0.5, 0.5);
    expect(mix[1]![SR / 2]).toBe(0.5);
    expect(mix[0]![SR / 2 - 1]).toBe(0);
    expect(fxPlaced[0]!.reduce((a, v) => a + v, 0)).toBe(1.5);
  });

  test("fixed gain: level vs the background is measured; the ear gets a without/with pair", async () => {
    const ear = earStub(ANSWER);
    const r = await inContext({ mixWav: bg, at: 4, candidate: tap, gainDb: -20, normalizePeakDb: -6, brief: "a tap", negatives: ["a gulp"] },
      { fetch: ear.f, apiKey: () => "k", cacheDir: join(tmp, "cache") });
    expect(r.snippet.start).toBe(1);
    expect(r.snippet.duration).toBeCloseTo(6, 2);
    expect(r.snippet.eventAt).toBe(3);
    expect(existsSync(r.snippet.with) && existsSync(r.snippet.without)).toBe(true);
    const peakDb = (await measureFile(tap)).peakDb;
    expect(r.gain.appliedDb).toBeCloseTo(-6 - peakDb - 20, 1); // peak brought to -6 dBFS, then -20 dB
    expect(r.levels.relativeDb).toBeCloseTo(r.levels.candidateLufs - r.levels.backgroundLufs, 6);
    expect(r.levels.relativeDb).toBeLessThan(0);
    const parts = ear.bodies[0].contents[0].parts;
    expect(parts.filter((p: any) => p.inlineData)).toHaveLength(2);
    expect(parts[0].text).toContain("Clip A is the soundtrack alone");
    expect(ear.bodies[0].generationConfig.responseSchema.properties.masksSpeech).toBeDefined();
    expect(r.ear.mean).toMatchObject({ contextFit: 7, masksSpeech: 2, sticksOut: 3 });
  });

  test("a sum over full scale is turned down as a pair (no hard clipping heard), relative level unchanged", async () => {
    const ear = earStub(ANSWER);
    const r = await inContext({ mixWav: bg, at: 4, candidate: tap, gainDb: 20, normalizePeakDb: -1, brief: "a tap" },
      { fetch: ear.f, apiKey: () => "k", cacheDir: join(tmp, "cache") });
    expect(r.levels.clipped).toBe(true);
    expect(r.levels.pairGainDb).toBeLessThan(0);
    expect((await measureFile(r.snippet.with)).peakDb).toBeLessThanOrEqual(-0.9);
    const quiet = await inContext({ mixWav: bg, at: 4, candidate: tap, gainDb: -30, brief: "a tap" },
      { fetch: ear.f, apiKey: () => "k", cacheDir: join(tmp, "cache") });
    expect(quiet.levels.pairGainDb).toBe(0);
  });

  test("matchRelativeDb places the effect at that level vs the speech", async () => {
    const ear = earStub(ANSWER);
    const r = await inContext({ mixWav: bg, at: 4, candidate: tap, matchRelativeDb: -10, brief: "a tap" },
      { fetch: ear.f, apiKey: () => "k", cacheDir: join(tmp, "cache") });
    expect(r.levels.relativeDb).toBeCloseTo(-10, 1);
    expect(r.gain.matchRelativeDb).toBe(-10);
  });
});

describe("generate (core cache)", () => {
  test("one provider call per request; cached after; provenance sidecar", async () => {
    let calls = 0;
    const provider: SfxProvider = { name: "fake", async generate() { calls++; return { audio: wavBytes([sine(800, 0.5, 0.3)]) }; } };
    const dir = join(tmp, "gen");
    const a = await generate({ prompt: "a soft tick", duration: 0.5, dir }, provider);
    const b = await generate({ prompt: "a soft tick", duration: 0.5, dir }, provider);
    expect(calls).toBe(1);
    expect([a.cached, b.cached]).toEqual([false, true]);
    expect(a.path).toBe(b.path);
    expect(a.path).toMatch(/[0-9a-f]{64}\.wav$/); // core's cache key layout
    expect(a.request).toEqual({ model: "eleven_text_to_sound_v2", prompt: "a soft tick", duration: 0.5, influence: 0.4 });
    expect(JSON.parse(readFileSync(a.sidecar, "utf8"))).toMatchObject({ source: "elevenlabs", licenseClass: "generated" });
    expect(licenseOf(a.path).class).toBe("generated");
  });
});

describe("tool table", () => {
  test("arguments are validated against the schema", async () => {
    expect(callTool("sfx_measure", {}, deps(earStub(ANSWER).f))).rejects.toThrow(/path/);
    expect(callTool("sfx_measure", { path: tap, extra: 1 }, deps(earStub(ANSWER).f))).rejects.toThrow(/extra|unrecognized/i);
    expect(callTool("nope", {}, deps(earStub(ANSWER).f))).rejects.toThrow(/unknown tool/);
  });

  test("short names work and measure runs", async () => {
    const m = (await callTool("measure", { path: glide }, deps(earStub(ANSWER).f))) as { pitch: { pitched: boolean } };
    expect(m.pitch.pitched).toBe(true);
  });

  test("Freesound tools without a key explain how to get one", async () => {
    const err = await callTool("sfx_search_freesound", { query: "tap" }, deps(earStub(ANSWER).f)).catch((e: Error) => e);
    expect(String(err)).toContain("freesound.org/apiv2/apply");
    expect(String(err)).toContain("/c/.freesound");
  });

  test("licenseOf reads fetch sidecars; non-commercial ones are rejected by sfx_rank", async () => {
    const nc = join(tmp, "nc.wav");
    await writeWav(nc, [noiseBurst(0.3, 9)]);
    writeFileSync(`${nc}.json`, JSON.stringify({ source: "freesound", license: "https://creativecommons.org/licenses/by-nc/4.0/", licenseClass: "nc" }));
    expect(licenseOf(nc)).toMatchObject({ class: "nc", label: "CC BY-NC 4.0" });
    expect(licenseOf(tap).class).toBe("unknown");
  });

  test("sfx_rank end to end (stub ear): the measured glide is gated, the report is written", async () => {
    const ear = earStub(ANSWER);
    const reportPath = join(tmp, "out", "rank.md");
    const nc = join(tmp, "nc.wav");
    const out = (await callTool("sfx_rank", {
      role: { name: "tap", brief: "a soft paper tap", negatives: ["a gulp"], maxDuration: 0.6, targetLevelDb: -10 },
      candidates: [glide, tap, nc], reportPath, context: { mixWav: bg, at: 4 },
    }, deps(ear.f))) as { ranked: { path: string; verdict: string; rationale: string }[] };
    expect(out.ranked[0]).toMatchObject({ path: tap, verdict: "pick" });
    const rejected = Object.fromEntries(out.ranked.slice(1).map((r) => [r.path, r]));
    expect(rejected[glide]!.verdict).toBe("reject");
    expect(rejected[glide]!.rationale).toMatch(/glid/);
    expect(rejected[nc]!.verdict).toBe("reject");
    expect(rejected[nc]!.rationale).toMatch(/commercial/);
    const md = readFileSync(reportPath, "utf8");
    expect(md).toContain("# SFX ranking: tap");
    expect(md).toContain("glide.wav");
  }, 30_000);
});

describe("cli", () => {
  test("bun cli.ts measure --json prints JSON; bad JSON exits 1 on stderr", async () => {
    const cli = join(import.meta.dir, "..", "cli.ts");
    const ok = Bun.spawnSync(["bun", cli, "sfx_measure", "--json", JSON.stringify({ path: tap })]);
    expect(ok.exitCode).toBe(0);
    expect(JSON.parse(ok.stdout.toString()).pitch.pitched).toBe(false);
    const bad = Bun.spawnSync(["bun", cli, "sfx_measure", "--json", "{nope"]);
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr.toString()).toContain("not valid JSON");
    expect(bad.stdout.toString()).toBe("");
  });
});
