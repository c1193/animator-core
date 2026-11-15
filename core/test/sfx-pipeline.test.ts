// The SFX chain on the sfx fixture, without the CLI: spec -> config -> timing -> events -> sounds -> bus track.
// The fixture's prompt sounds are pre-generated in its cache/sfx, and every sound's level sidecar is there too, so no
// provider is ever called and nothing is written into the repo (the CLI e2e relies on it).
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../src/audio/probe.ts";
import { buildSfxTrack } from "../src/audio/sfx-track.ts";
import { loadSfxConfig, type SfxSpecLike } from "../src/sfx/library.ts";
import { resolveSfxEvents, type SfxSequenceLike } from "../src/sfx/resolve.ts";
import { prepareSfx } from "../src/sfx/generate.ts";
import type { SfxProvider } from "../src/sfx/types.ts";
import { loadVideoSpec } from "../src/spec/load.ts";
import { buildTiming } from "../src/timing/build.ts";
import type { CachedAudio } from "../src/tts/types.ts";

const FIXTURE = resolve(import.meta.dir, "fixtures/sfx");
const dir = mkdtempSync(join(tmpdir(), "anim-sfx-pipe-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const offline: SfxProvider & { calls: number } = {
  name: "offline",
  calls: 0,
  async generate(req) {
    offline.calls++;
    throw new Error(`sfx fixture: "${req.prompt}" is not pre-generated in ${FIXTURE}/cache/sfx`);
  },
};

test("sfx fixture: every placed sound is a local file or already cached; the bus track has a hit at every event", async () => {
  const loaded = await loadVideoSpec(join(FIXTURE, "video.yaml"));
  const config = loadSfxConfig(loaded.spec as unknown as SfxSpecLike, loaded.dir)!;
  expect(config.busGainDb).toBe(-6);
  const audio = new Map<string, CachedAudio>(loaded.sentences.map((ls) =>
    [ls.sentence.id, { wavPath: "x.wav", duration: 1.1, ttsText: ls.sentence.display }]));
  const timing = buildTiming(loaded, audio);
  const events = resolveSfxEvents(timing, loaded.spec.sequences as unknown as SfxSequenceLike[], config.busGainDb);
  expect(events.map((e) => [e.id, e.sound, e.gainDb])).toEqual([
    ["b01.sfx[0]", "tick", -6], ["b01.sfx[1]", "chime", -4], ["b03.sfx[0]", "tick", -6],
  ]);

  const cacheList = readdirSync(join(FIXTURE, "cache/sfx")).sort();
  const sounds = await prepareSfx(config, events, join(FIXTURE, "cache/sfx"), offline);
  expect(offline.calls).toBe(0);
  expect(readdirSync(join(FIXTURE, "cache/sfx")).sort()).toEqual(cacheList); // sidecars pre-seeded: nothing measured or written
  expect(sounds.get("tick")!.path).toBe(join(FIXTURE, "sounds/tick.wav"));
  expect(sounds.get("chime")!.path.startsWith(join(FIXTURE, "cache/sfx/"))).toBe(true);
  for (const s of sounds.values()) expect(s.peakDb).toBeGreaterThan(-70);

  const out = join(dir, "bus.wav");
  await buildSfxTrack(events.map((e) => ({ t: e.t, gainDb: e.gainDb, ...sounds.get(e.sound)!, wavPath: sounds.get(e.sound)!.path })),
    timing.duration, out);
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", out, "-af", "silencedetect=noise=-60dB:d=0.05", "-f", "null", "-"]);
  const onsets = [...stderr.matchAll(/silence_end: (-?[\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t < timing.duration - 0.01);
  expect(onsets.length).toBe(events.length);
  onsets.forEach((t, k) => expect(Math.abs(t - events[k]!.t)).toBeLessThanOrEqual(0.01));
}, 60_000);
