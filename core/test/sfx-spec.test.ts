// SFX loader validation: the library file (id -> prompt | path) and the per-beat `sfx:` placements.
import { test, expect, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSfxConfig, type SfxSpecLike } from "../src/sfx/library.ts";

const dirs: string[] = [];
function project(files: Record<string, string> = {}): string {
  const d = mkdtempSync(join(tmpdir(), "anim-sfx-spec-"));
  dirs.push(d);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(d, name, ".."), { recursive: true });
    writeFileSync(join(d, name), content);
  }
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type BeatLike = SfxSpecLike["sequences"][number]["beats"][number];
const spec = (beats: BeatLike[], meta: SfxSpecLike["meta"] = {}): SfxSpecLike => ({ meta, sequences: [{ id: "s01", beats }] });

const LIB = `
whoosh: { prompt: "fast whoosh", duration: 1.5 }
ding: { prompt: "soft ding", influence: 0.7 }
click: { path: sounds/click.wav }
`;
const NARR_B01 = "หนึ่ง{{cue:open}}\nสอง{{cue:close}}";
const NARR_B02 = "สาม{{cue:later}}";

test("no sfx on any beat and no library file: undefined, the spec is untouched", () => {
  const s = spec([{ id: "b01", narration: NARR_B01 }]);
  const before = structuredClone(s);
  expect(loadSfxConfig(s, project())).toBeUndefined();
  expect(s).toEqual(before);
});

test("defaults: sfx.yaml next to video.yaml, bus -8 dB, influence 0.4, offset 0, gainDb 0, path relative to the library", () => {
  const dir = project({ "sfx.yaml": LIB, "sounds/click.wav": "x" });
  const s = spec([{ id: "b01", narration: NARR_B01, sfx: [{ sound: "whoosh" }, { sound: "click", at: "close", offset: -0.2, gainDb: 3 }] }]);
  const c = loadSfxConfig(s, dir)!;
  expect(c.libraryPath).toBe(join(dir, "sfx.yaml"));
  expect(c.busGainDb).toBe(-8);
  expect(c.library).toEqual({
    whoosh: { prompt: "fast whoosh", duration: 1.5, influence: 0.4 },
    ding: { prompt: "soft ding", influence: 0.7 },
    click: { path: join(dir, "sounds/click.wav") },
  });
  expect(s.sequences[0]!.beats[0]!.sfx).toEqual([
    { sound: "whoosh", offset: 0, gainDb: 0 },
    { sound: "click", at: "close", offset: -0.2, gainDb: 3 },
  ]);
});

test("meta.sfx.library overrides the library path (relative to video.yaml); its path entries resolve against the library's dir", () => {
  const dir = project({ "audio/lib.yaml": "tick: { path: tick.wav }", "audio/tick.wav": "x" });
  const s = spec([{ id: "b01", narration: NARR_B01, sfx: [{ sound: "tick" }] }], { sfx: { library: "audio/lib.yaml", gainDb: -12 } });
  const c = loadSfxConfig(s, dir)!;
  expect(c.libraryPath).toBe(join(dir, "audio/lib.yaml"));
  expect(c.busGainDb).toBe(-12);
  expect(c.library.tick).toEqual({ path: join(dir, "audio/tick.wav") });
});

test("a library with no placements still loads (and is validated)", () => {
  const dir = project({ "sfx.yaml": "ding: { prompt: soft ding }" });
  expect(loadSfxConfig(spec([{ id: "b01", narration: NARR_B01 }]), dir)?.library).toEqual({ ding: { prompt: "soft ding", influence: 0.4 } });
  const bad = project({ "sfx.yaml": "ding: { prompt: soft ding, duration: 99 }" });
  expect(() => loadSfxConfig(spec([{ id: "b01", narration: NARR_B01 }]), bad)).toThrow(/"ding".*duration/);
});

test("unknown sound id: error names the beat, the sound and the library's ids", () => {
  const dir = project({ "sfx.yaml": LIB, "sounds/click.wav": "x" });
  const s = spec([{ id: "b01", narration: NARR_B01, sfx: [{ sound: "whoosh" }, { sound: "boom" }] }]);
  expect(() => loadSfxConfig(s, dir)).toThrow(/beat b01 sfx\[1\]: unknown sound "boom".*whoosh, ding, click/);
});

test("`at` must be a cue of that beat: a cue of another beat is rejected, the beat's cues are listed", () => {
  const dir = project({ "sfx.yaml": LIB, "sounds/click.wav": "x" });
  const s = spec([
    { id: "b01", narration: NARR_B01 },
    { id: "b02", narration: NARR_B02, sfx: [{ sound: "ding", at: "open" }] },
  ]);
  expect(() => loadSfxConfig(s, dir)).toThrow(/beat b02 sfx\[0\]: at "open" is not a cue of beat b02 \(its cues: later\)/);
  const none = spec([{ id: "b01", narration: "ไม่มีคิว", sfx: [{ sound: "ding", at: "x" }] }]);
  expect(() => loadSfxConfig(none, dir)).toThrow(/at "x" is not a cue of beat b01 \(it has no cues\)/);
});

test("`at` naming the cue of a marker-only line is rejected: parseNarration drops that cue", () => {
  const dir = project({ "sfx.yaml": LIB, "sounds/click.wav": "x" });
  const s = spec([{ id: "b01", narration: "หนึ่ง{{cue:open}}\n{{cue:orphan}}", sfx: [{ sound: "ding", at: "orphan" }] }]);
  expect(() => loadSfxConfig(s, dir)).toThrow(/at "orphan" is not a cue of beat b01 \(its cues: open\)/);
});

test("bad duration or influence in the library: clear error naming the sound", () => {
  for (const [entry, re] of [
    ["{ prompt: p, duration: 0.2 }", /"x" duration must be a number from 0\.5 to 30 s, got 0\.2/],
    ["{ prompt: p, duration: 31 }", /"x" duration must be a number from 0\.5 to 30 s, got 31/],
    ["{ prompt: p, duration: long }", /"x" duration must be a number from 0\.5 to 30 s, got "long"/],
    ["{ prompt: p, influence: -0.1 }", /"x" influence must be a number from 0 to 1, got -0\.1/],
    ["{ prompt: p, influence: 1.5 }", /"x" influence must be a number from 0 to 1, got 1\.5/],
  ] as const) {
    const dir = project({ "sfx.yaml": `x: ${entry}` });
    expect(() => loadSfxConfig(spec([{ id: "b01", narration: NARR_B01 }]), dir)).toThrow(re);
  }
});

test("library entries: exactly one of prompt / path, no unknown keys, the path file must exist", () => {
  const cases: [string, RegExp][] = [
    ["x: { prompt: p, path: a.wav }", /"x" needs exactly one of prompt or path/],
    ["x: { duration: 2 }", /"x" needs exactly one of prompt or path/],
    ["x: { prompt: '' }", /"x" prompt must be a non-empty string/],
    ["x: { prompt: p, durration: 2 }", /"x" unknown key "durration"/],
    ["x: { path: missing.wav }", /"x" file not found: .*missing\.wav/],
    ["x: fast whoosh", /"x" must be a mapping/],
    ["- x", /must map sound ids to entries/],
  ];
  for (const [yaml, re] of cases) {
    const dir = project({ "sfx.yaml": yaml });
    expect(() => loadSfxConfig(spec([{ id: "b01", narration: NARR_B01 }]), dir)).toThrow(re);
  }
});

test("placements: number-typed offset and gainDb, a sound, no unknown keys, a list", () => {
  const dir = project({ "sfx.yaml": LIB, "sounds/click.wav": "x" });
  const bad = (sfx: unknown) => spec([{ id: "b01", narration: NARR_B01, sfx }]);
  expect(() => loadSfxConfig(bad([{ sound: "ding", offset: "0.2" }]), dir)).toThrow(/beat b01 sfx\[0\]: offset must be a number/);
  expect(() => loadSfxConfig(bad([{ sound: "ding", gainDb: "loud" }]), dir)).toThrow(/beat b01 sfx\[0\]: gainDb must be a number/);
  expect(() => loadSfxConfig(bad([{ at: "open" }]), dir)).toThrow(/beat b01 sfx\[0\]: sound must be a library id/);
  expect(() => loadSfxConfig(bad([{ sound: "ding", ofset: 1 }]), dir)).toThrow(/beat b01 sfx\[0\]: unknown key "ofset"/);
  expect(() => loadSfxConfig(bad("ding"), dir)).toThrow(/beat b01 sfx must be a list/);
  expect(() => loadSfxConfig(bad(["ding"]), dir)).toThrow(/beat b01 sfx\[0\] must be a mapping/);
  expect(loadSfxConfig(bad(null), dir)).toBeDefined(); // `sfx:` left empty in YAML: no placements
});

test("a beat with sfx but no library file: error names the expected path", () => {
  const dir = project();
  const s = spec([{ id: "b01", narration: NARR_B01, sfx: [{ sound: "ding" }] }]);
  expect(() => loadSfxConfig(s, dir)).toThrow(new RegExp(`beat b01 uses sfx but there is no sfx library at ${join(dir, "sfx.yaml")}`));
});

test("meta.sfx: a library that is set but missing, a non-number gainDb and unknown keys are errors", () => {
  const dir = project();
  const s = (meta: unknown) => spec([{ id: "b01", narration: NARR_B01 }], { sfx: meta });
  expect(() => loadSfxConfig(s({ library: "nope.yaml" }), dir)).toThrow(/meta\.sfx\.library not found: .*nope\.yaml/);
  expect(() => loadSfxConfig(s({ gainDb: "-8" }), dir)).toThrow(/meta\.sfx\.gainDb must be a number/);
  expect(() => loadSfxConfig(s({ gain: -8 }), dir)).toThrow(/meta\.sfx: unknown key "gain"/);
});

test("normalize: false opts a sound out of mix-time level normalisation (prompt or path); default leaves the key out", () => {
  const dir = project({ "sfx.yaml": "room: { prompt: quiet room tone, normalize: false }\nhum: { path: hum.wav, normalize: false }\nding: { prompt: d, normalize: true }", "hum.wav": "x" });
  const c = loadSfxConfig(spec([{ id: "b01", narration: NARR_B01 }]), dir)!;
  expect(c.library).toEqual({
    room: { prompt: "quiet room tone", influence: 0.4, normalize: false },
    hum: { path: join(dir, "hum.wav"), normalize: false },
    ding: { prompt: "d", influence: 0.4 },
  });
  const bad = project({ "sfx.yaml": "x: { prompt: p, normalize: 'no' }" });
  expect(() => loadSfxConfig(spec([{ id: "b01", narration: NARR_B01 }]), bad)).toThrow(/"x" normalize must be true or false/);
});

// ---- through loadVideoSpec (the sfx fixture; worlds made absolute so a temp copy loads) ----
import { cpSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadVideoSpec } from "../src/spec/load.ts";

const SFX_FIXTURE = resolve(import.meta.dir, "fixtures/sfx");
const E2E_SEQ = resolve(import.meta.dir, "fixtures/e2e/sequences");
/** A temp copy of the sfx fixture whose video.yaml went through `edit`. */
function fixtureCopy(edit: (yaml: string) => string = (y) => y): string {
  const d = project();
  for (const f of ["sfx.yaml", "sounds", "cache"]) cpSync(join(SFX_FIXTURE, f), join(d, f), { recursive: true });
  const yaml = readFileSync(join(SFX_FIXTURE, "video.yaml"), "utf8").replaceAll("../e2e/sequences", E2E_SEQ);
  writeFileSync(join(d, "video.yaml"), edit(yaml));
  return join(d, "video.yaml");
}

test("loadVideoSpec: LoadedSpec.sfx holds the library and the bus gain; placements get their defaults", async () => {
  const l = await loadVideoSpec(fixtureCopy());
  expect(l.sfx?.busGainDb).toBe(-6);
  expect(Object.keys(l.sfx!.library)).toEqual(["tick", "chime"]);
  expect(l.spec.sequences[0]!.beats[0]!.sfx).toEqual([
    { sound: "tick", offset: 0, gainDb: 0 },
    { sound: "chime", at: "sign", offset: -0.1, gainDb: 2 },
  ]);
});

test("loadVideoSpec: a spec without sfx and without a library has no sfx (as before)", async () => {
  const l = await loadVideoSpec(resolve(import.meta.dir, "fixtures/e2e/video.yaml"));
  expect(l.sfx).toBeUndefined();
  expect("sfx" in l).toBe(false);
});

test("loadVideoSpec: sfx errors surface, in unselected sequences too", async () => {
  const badSound = fixtureCopy((y) => y.replace("{ sound: tick, at: status, offset: 0.25 }", "{ sound: thud, at: status }"));
  await expect(loadVideoSpec(badSound)).rejects.toThrow(/beat b03 sfx\[0\]: unknown sound "thud"/);
  await expect(loadVideoSpec(badSound, { sequences: ["s01"] })).rejects.toThrow(/unknown sound "thud"/);
  const badCue = fixtureCopy((y) => y.replace("{ sound: tick, at: status, offset: 0.25 }", "{ sound: tick, at: sign }"));
  await expect(loadVideoSpec(badCue)).rejects.toThrow(/at "sign" is not a cue of beat b03 \(its cues: status\)/);
});
