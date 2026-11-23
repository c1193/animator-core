// Video slides at build: the encode (format, cut, cache, scale), the marks (snapping, the end hold, the rules that
// need the clip) and the warning for a hold on a moving picture. Clips are generated per run (helpers-video.ts):
// lossless numbered sources, small where the size does not matter.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { run } from "../../src/audio/probe.ts";
import { buildDeck } from "../../src/deck/build.ts";
import { encodeClip, motionAtMarks, resolveAssets, snapMarks, withEndHold } from "../../src/deck/media.ts";
import type { Mark, VideoRef } from "../../src/deck/runtime/types.ts";
import { loadDeck } from "../../src/deck/spec.ts";
import { collectStrings } from "../../src/deck/text.ts";
import { clipFramePng, makeDetailClip, makeNumberedClip, readFrameIndex } from "./helpers-video.ts";

/** ffmpeg work on a machine that other agents keep busy */
const SLOW = 120_000;
const ROOT = resolve(import.meta.dir, "../../..");
const META = 'meta:\n  title: Video deck\n  aspect: "16:9"\n  lang: en\n';
const SMALL = { w: 640, h: 360 };
const WHOLE = { x: 0, y: 0, ...SMALL };

let work: string;
/** 640×360, 4 s at 30 fps: frames 0..119, each showing its index */
let numbered: string;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "deck-video-"));
  numbered = join(work, "src", "numbered.mp4");
  mkdirSync(dirname(numbered), { recursive: true });
  await makeNumberedClip(numbered, { seconds: 4, ...SMALL });
}, SLOW);
afterAll(() => rmSync(work, { recursive: true, force: true }));

const cacheIn = (name: string) => join(work, name, "cache");

async function probeJson(file: string, entries: string): Promise<{ streams: Record<string, string | number>[] }> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries", entries, "-of", "json", file]);
  return JSON.parse(stdout) as { streams: Record<string, string | number>[] };
}

/** A deck folder under `work` with `yaml` and the numbered clip as clip.mp4 (plus `files`). */
function videoDeck(name: string, yaml: string, files: Record<string, string> = {}): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  copyFileSync(numbered, join(dir, "clip.mp4"));
  for (const [p, c] of Object.entries(files)) writeFileSync(join(dir, p), c);
  writeFileSync(join(dir, "deck.yaml"), `${META}slides:\n${yaml}`);
  return join(dir, "deck.yaml");
}
const slide = (fields: string) => `  - id: demo\n    layout: video\n    title: Demo\n    src: clip.mp4\n${fields}`;

test("encodeClip writes 30 fps yuv420p H.264 with no audio and a keyframe every 15 frames", async () => {
  // a 25 fps lossless source with a sound track: the deck clip is 30 fps, browser-playable High profile, silent
  const plain = join(work, "src", "n25.mp4");
  const src = join(work, "src", "n25-audio.mp4");
  await makeNumberedClip(plain, { seconds: 3, fps: 25, ...SMALL });
  await run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", plain, "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
    "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", src]);
  const source = (await probeJson(src, "stream=codec_type,profile")).streams;
  expect(source.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
  expect(source.find((s) => s.codec_type === "video")!.profile).toBe("High 4:4:4 Predictive");

  const clip = await encodeClip(src, { cacheDir: cacheIn("format") });
  const streams = (await probeJson(clip.file, "stream=codec_type,codec_name,profile,pix_fmt,r_frame_rate,width,height")).streams;
  expect(streams).toEqual([{ codec_name: "h264", profile: "High", codec_type: "video", width: 640, height: 360, pix_fmt: "yuv420p", r_frame_rate: "30/1" }]);
  expect(clip.ref).toEqual({ w: 640, h: 360, duration: 3, fps: 30, source: { w: 640, h: 360 } });
  expect(clip.bytes).toBe(statSync(clip.file).size);

  const { stdout } = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", clip.file]);
  const keys = stdout.trim().split("\n").map((l) => l.split(",")).filter(([, flags]) => flags!.startsWith("K"))
    .map(([pts]) => Math.round(Number(pts) * 30)).sort((a, b) => a - b);
  expect(keys.filter((k) => k < 60)).toEqual([0, 15, 30, 45]);
}, SLOW);

test("from/to cut the clip and the first frame is the frame at `from`", async () => {
  const clip = await encodeClip(numbered, { from: 2, to: 3.5, cacheDir: cacheIn("cut") });
  expect(clip.ref.duration).toBeCloseTo(1.5, 9);
  expect(readFrameIndex(await clipFramePng(clip.file, 0), WHOLE)).toBe(60);
  expect(readFrameIndex(await clipFramePng(clip.file, 44), WHOLE)).toBe(104);
  // `to` alone cuts the end; the clip still starts on frame 0
  const head = await encodeClip(numbered, { to: 1, cacheDir: cacheIn("cut") });
  expect(head.ref.duration).toBeCloseTo(1, 9);
  expect(readFrameIndex(await clipFramePng(head.file, 0), WHOLE)).toBe(0);
  expect(readFrameIndex(await clipFramePng(head.file, 29), WHOLE)).toBe(29);
}, SLOW);

test("the cache is hit on the second call and missed when from changes", async () => {
  const cacheDir = cacheIn("cache");
  const first = await encodeClip(numbered, { from: 1, cacheDir });
  expect(first.cached).toBe(false);
  expect(dirname(first.file)).toBe(cacheDir);
  const written = statSync(first.file).mtimeMs;
  const again = await encodeClip(numbered, { from: 1, cacheDir });
  expect(again).toEqual({ ...first, cached: true });
  expect(statSync(again.file).mtimeMs).toBe(written);
  // the key is the bytes, not the path: the same clip elsewhere hits
  const moved = join(work, "src", "moved.mp4");
  copyFileSync(numbered, moved);
  expect((await encodeClip(moved, { from: 1, cacheDir })).cached).toBe(true);
  const other = await encodeClip(numbered, { from: 1.5, cacheDir });
  expect(other.cached).toBe(false);
  expect(other.file).not.toBe(first.file);
  // only finished encodes are in the cache (the encode goes to a temporary name first)
  expect(readdirSync(cacheDir).sort()).toEqual([first.file, other.file].map((f) => f.slice(cacheDir.length + 1)).sort());
}, SLOW);

test("a source larger than 2560×1440 is scaled down and the ref keeps the source size", async () => {
  const big = join(work, "src", "big.mp4");
  await makeNumberedClip(big, { seconds: 0.2, w: 3840, h: 2160 });
  const clip = await encodeClip(big, { cacheDir: cacheIn("big") });
  expect(clip.ref).toEqual({ w: 2560, h: 1440, duration: 0.2, fps: 30, source: { w: 3840, h: 2160 } });
  expect(readFrameIndex(await clipFramePng(clip.file, 5), { x: 0, y: 0, w: 2560, h: 1440 })).toBe(5);
  // another shape keeps its aspect within the bounds, on even sizes
  const tall = join(work, "src", "tall.mp4");
  await makeNumberedClip(tall, { seconds: 0.1, w: 3000, h: 2000 });
  const t = await encodeClip(tall, { cacheDir: cacheIn("big") });
  expect([t.ref.w, t.ref.h, t.ref.source.w, t.ref.source.h]).toEqual([2160, 1440, 3000, 2000]);
}, SLOW);

test("snapMarks moves t to frame centres and keeps order", () => {
  const marks: Mark[] = [
    { t: 0, caption: "Start" }, { t: 12.5, hold: true, spot: { x: 1, y: 2, w: 3, h: 4 } }, { t: 12.51, spot: null }, { t: 44, rate: 2 }, { t: 60 },
  ];
  const snapped = snapMarks(marks, 52);
  expect(snapped.map((m) => m.t)).toEqual([1 / 60, 375.5 / 30, 375.5 / 30, 1320.5 / 30, 1559.5 / 30]);
  expect(snapped[1]!.t).toBeCloseTo(12.516667, 5);
  // everything but t is kept, a null spot included; the input is not changed
  expect(snapped.map(({ t: _t, ...rest }) => rest)).toEqual(marks.map(({ t: _t, ...rest }) => rest));
  expect("spot" in snapped[2]!).toBe(true);
  expect(marks[0]!.t).toBe(0);
  // recorder marks are frame centres to 6 decimals: each stays on its frame, the release one frame after its hold
  const rec = snapMarks([{ t: 0.516667, hold: true }, { t: 0.55, spot: null }, { t: 4.65, hold: true }], 4.666667);
  expect(rec.map((m) => m.t * 30 - 0.5).map((k) => Math.round(k * 1e6) / 1e6)).toEqual([15, 16, 139]);
  expect(Math.abs(rec[0]!.t - 0.516667)).toBeLessThan(1e-4);
});

test("the end of the clip is always a hold", async () => {
  const end = 139.5 / 30;
  // a recorder clip ends on its last hold: nothing is added
  const rec = snapMarks([{ t: 0.516667, hold: true }, { t: 0.55, spot: null }, { t: 4.65, hold: true }], 4.666667);
  expect(withEndHold(rec, 4.666667)).toEqual(rec);
  // no marks, or a last hold before the end: a hold is appended on the last frame's centre
  expect(withEndHold([], 4.666667)).toEqual([{ t: end, hold: true }]);
  const early = snapMarks([{ t: 1, hold: true }], 4.666667);
  expect(withEndHold(early, 4.666667)).toEqual([...early, { t: end, hold: true }]);
  // a last mark already on the last frame becomes the hold (no second key press on the same frame)
  const onEnd = snapMarks([{ t: 1, hold: true }, { t: 4.66, caption: "Done" }], 4.666667);
  expect(withEndHold(onEnd, 4.666667)).toEqual([onEnd[0]!, { t: end, caption: "Done", hold: true }]);

  // through the build: params become { video, marks, frame }, the marks end with the hold
  const deck = await loadDeck(videoDeck("end", slide("    marks: [{ t: 1, hold: true }, { t: 2, caption: Typing }]\n")));
  const assets = await resolveAssets(deck);
  const params = assets.slides[0]!.params as { video: VideoRef; marks: Mark[]; frame: string };
  expect(Object.keys(params).sort()).toEqual(["frame", "marks", "video"]);
  expect(params.frame).toBe("plain");
  expect(params.video).toEqual({ url: expect.stringMatching(/^\.\/media\/[0-9a-f]{8}-clip\.mp4$/), w: 640, h: 360, duration: 4, fps: 30, source: SMALL });
  expect(params.marks).toEqual([{ t: 30.5 / 30, hold: true }, { t: 60.5 / 30, caption: "Typing" }, { t: 119.5 / 30, hold: true }]);
  expect(assets.copies).toEqual([{ from: expect.stringContaining(join(work, "end", "cache", "media")), to: params.video.url.slice(2) }]);
  expect(assets.clips).toEqual([expect.stringMatching(/^demo: \d+\.\d MB, \d+\.\d Mbps, 4\.0 s$/)]);
}, SLOW);

test("a recorder marks file is read as it is: release marks, spot null, the last hold on the last frame", async () => {
  // the recorder's shape (frame centres, a release after a hold, the clip ending on its last hold), on a 120-frame clip
  const file = [
    { t: 0.516667, hold: true, spot: { x: 160, y: 100, w: 320, h: 120 } },
    { t: 0.55, spot: null },
    { t: 3.983333, hold: true, spot: { x: 0, y: 0, w: 640, h: 360 } },
  ];
  const deckPath = videoDeck("recorder", slide("    marks: clip.marks.json\n    frame: browser\n    url: https://example.com/app\n"),
    { "clip.marks.json": JSON.stringify(file, null, 2) });
  const deck = await loadDeck(deckPath);
  expect(deck.spec.slides[0]!.params.marks).toEqual(file);
  const params = (await resolveAssets(deck)).slides[0]!.params as { marks: Mark[]; frame: string; url: string };
  expect(params.marks.map((m) => Math.round(m.t * 30 - 0.5))).toEqual([15, 16, 119]);
  expect(params.marks[1]).toEqual({ t: 16.5 / 30, spot: null });
  expect(params.marks.filter((m) => m.hold)).toHaveLength(2);
  expect([params.frame, params.url]).toEqual(["browser", "https://example.com/app"]);
}, SLOW);

test("captionAt and intro go through the build; the intro's icon becomes a picture like any other icon", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n';
  const fields = (icon: string) => slide(`    frame: bleed\n    captionAt: top\n    intro: { kicker: Demo 1 of 2, title: Add a task, sub: A team lead · Tasks, icon: ${icon} }\n`
    + "    marks: [{ t: 0, hold: true }, { t: 1, caption: Typing }]\n");
  const deck = await loadDeck(videoDeck("intro", fields("case.svg"), { "case.svg": svg }));
  const params = (await resolveAssets(deck)).slides[0]!.params as Record<string, unknown>;
  expect(Object.keys(params).sort()).toEqual(["captionAt", "frame", "intro", "marks", "video"]);
  expect([params.frame, params.captionAt]).toEqual(["bleed", "top"]);
  // an .svg icon is inlined (its markup), as on an agenda row
  expect(params.intro).toEqual({ kicker: "Demo 1 of 2", title: "Add a task", sub: "A team lead · Tasks", icon: svg });
  expect((params.marks as Mark[])[0]).toEqual({ t: 1 / 60, hold: true });
  // a raster icon is copied to media/ and measured
  const rasterPath = videoDeck("intro-png", fields("case.png"));
  copyFileSync(resolve(import.meta.dir, "../fixtures/deck/basic/assets/pic.png"), join(dirname(rasterPath), "case.png"));
  const raster = await resolveAssets(await loadDeck(rasterPath));
  const icon = (raster.slides[0]!.params as { intro: { icon: { url: string; w: number; h: number } } }).intro.icon;
  expect(icon).toEqual({ url: expect.stringMatching(/^\.\/media\/[0-9a-f]{8}-case\.png$/), w: expect.any(Number), h: expect.any(Number) });
  expect(raster.copies.map((c) => c.to)).toContain(icon.url.slice(2));
  // the intro's text is on-screen text; its icon path is not
  const strings = await collectStrings(deck);
  expect(strings).toEqual(expect.arrayContaining(["Demo 1 of 2", "Add a task", "A team lead · Tasks"]));
  expect(strings.some((s) => s.endsWith("case.svg"))).toBe(false);
}, SLOW);

test("captions are on-screen text, from the yaml or from a marks file", async () => {
  const inline = await loadDeck(videoDeck("captions", slide("    marks: [{ t: 0, caption: Inline caption }, { t: 1, caption: null }]\n")));
  expect(await collectStrings(inline)).toEqual(["Demo", "Inline caption"]);
  const fromFile = await loadDeck(videoDeck("captions-file", slide("    marks: clip.marks.json\n"),
    { "clip.marks.json": JSON.stringify([{ t: 0, caption: "From the file" }]) }));
  expect(await collectStrings(fromFile)).toEqual(["Demo", "From the file"]);
});

test("invalid marks are build errors", async () => {
  const fails = async (name: string, fields: string, err: RegExp, files: Record<string, string> = {}) =>
    expect(buildDeck(videoDeck(name, slide(fields), files), join(work, name, "out"))).rejects.toThrow(err);
  // the loader's rules
  await fails("unsorted", "    marks: [{ t: 0 }, { t: 5 }, { t: 3, hold: true }]\n", /slide "demo": marks\[2\]\.t must not be before marks\[1\]\.t \(3 < 5\)/);
  await fails("rate0", "    marks: [{ t: 0, rate: 0 }]\n", /slide "demo": marks\[0\]\.rate must be a playback rate above 0 and at most 4, got 0/);
  await fails("rate5", "    marks: [{ t: 0, rate: 5 }]\n", /marks\[0\]\.rate must be a playback rate above 0 and at most 4, got 5/);
  await fails("negative", "    marks: [{ t: -1 }]\n", /slide "demo": marks\[0\]\.t must be a number >= 0, got -1/);
  await fails("no-t", "    marks: [{ hold: true }]\n", /slide "demo": marks\[0\]\.t is required/);
  await fails("bad-spot", "    marks: [{ t: 0, spot: { x: 0, y: 0, w: 0, h: 10 } }]\n", /slide "demo": marks\[0\]\.spot\.w must be a number > 0, got 0/);
  await fails("unknown", "    marks: [{ t: 0, name: task-list }]\n", /slide "demo": marks\[0\]: unknown field "name" \(allowed: t, hold, spot, caption, rate\)/);
  await fails("bad-hold", "    marks: [{ t: 0, hold: yes }]\n", /slide "demo": marks\[0\]\.hold must be true or false/);
  // a marks file: named in the message
  await fails("file-order", "    marks: clip.marks.json\n", /slide "demo": marks\[1\]\.t must not be before marks\[0\]\.t \(1 < 2\) \(in .*clip\.marks\.json\)/,
    { "clip.marks.json": '[{ "t": 2 }, { "t": 1 }]' });
  await fails("file-json", "    marks: clip.marks.json\n", /slide "demo": marks: .*clip\.marks\.json is not valid JSON/, { "clip.marks.json": "[{ t: 2 }" });
  await fails("file-shape", "    marks: clip.marks.json\n", /slide "demo": marks must be a list of marks, got \{"t":2\} \(in /, { "clip.marks.json": '{ "t": 2 }' });
  await fails("file-gone", "    marks: gone.marks.json\n", /slide "demo": marks: file not found: .*gone\.marks\.json/);
  // the rules that need the clip: t within the cut, the spot inside the source frame, one hold per frame, the cut itself
  await fails("past-cut", "    from: 1\n    to: 2\n    marks: [{ t: 0.5, hold: true }, { t: 1.5, hold: true }]\n",
    /slide "demo": marks\[1\]\.t \(1\.5 s\) is past the end of the clip \(1 s after the cut\)/);
  await fails("past-end", "    marks: [{ t: 4.5 }]\n", /slide "demo": marks\[0\]\.t \(4\.5 s\) is past the end of the clip \(4 s\)$/);
  await fails("spot-out", "    marks: [{ t: 1, hold: true, spot: { x: 600, y: 0, w: 100, h: 50 } }]\n",
    /slide "demo": marks\[0\]\.spot \{"x":600,"y":0,"w":100,"h":50\} is not inside the source frame \(640×360\)/);
  await fails("same-frame", "    marks: [{ t: 1, hold: true }, { t: 1.01, hold: true }]\n", /slide "demo": marks\[1\] holds on the same frame as marks\[0\]/);
  await fails("from-late", "    from: 5\n    marks: []\n", /slide "demo": src: from \(5 s\) is not before the end of the clip \(4 s\)/);
  await fails("to-late", "    to: 6\n    marks: []\n", /slide "demo": src: to \(6 s\) is past the end of the clip \(4 s\)/);
  await fails("not-video", "    marks: []\n", /slide "demo": src: cannot read the clip .*clip\.mp4/, { "clip.mp4": "not a clip" });

  // accepted: `t` at the very end of the cut (up to one frame over), spot: null and caption: null, an empty hold
  const ok = await loadDeck(videoDeck("ok", slide("    from: 1\n    to: 2\n    marks: [{ t: 0, spot: null, caption: null, hold: }, { t: 1.02, hold: true }]\n")));
  expect(ok.spec.slides[0]!.params.marks).toEqual([{ t: 0, spot: null, caption: null }, { t: 1.02, hold: true }]);
  const marks = ((await resolveAssets(ok)).slides[0]!.params as { marks: Mark[] }).marks;
  expect(marks).toEqual([{ t: 1 / 60, spot: null, caption: null }, { t: 29.5 / 30, hold: true }]);
}, SLOW);

test("motionAtMarks flags a hold on a moving picture and not one on a still stretch", async () => {
  // the numbered clip changes every frame: every hold is on a moving picture; marks that do not hold are not looked at
  const moving = await encodeClip(numbered, { cacheDir: cacheIn("motion") });
  expect(await motionAtMarks(moving.file, [{ t: 0.5 }, { t: 2, hold: true }, { t: 3, caption: "x" }, { t: 119.5 / 30, hold: true }])).toEqual([1, 3]);
  // a 2 s still of fine detail (where lossy noise is largest): no hold flagged, the first and last frames included
  const holds: Mark[] = [{ t: 1 / 60, hold: true }, { t: 1, hold: true }, { t: 1.5 }, { t: 59.5 / 30, hold: true }];
  const stillSrc = join(work, "src", "still.mp4");
  await makeDetailClip(stillSrc, { seconds: 2 });
  const still = await encodeClip(stillSrc, { cacheDir: cacheIn("motion") });
  expect(await motionAtMarks(still.file, holds)).toEqual([]);
  // the same still with a pointer-sized square gliding over it: flagged
  const cursorSrc = join(work, "src", "cursor.mp4");
  await makeDetailClip(cursorSrc, { seconds: 2, square: true });
  const cursor = await encodeClip(cursorSrc, { cacheDir: cacheIn("motion") });
  expect(await motionAtMarks(cursor.file, holds)).toEqual([0, 1, 3]);

  // the build warns, numbering marks from 1 as written; the end hold it adds is named as the clip's end
  const deck = await loadDeck(videoDeck("motion-warn", slide("    marks: [{ t: 0.2 }, { t: 2, hold: true }]\n")));
  expect((await resolveAssets(deck)).warnings).toEqual([
    "demo: mark #2 at 2 s holds on a moving picture",
    "demo: the end of the clip at 3.983 s holds on a moving picture",
  ]);
}, SLOW);

test("readFrameIndex reads RGB and RGBA pictures relative to the box the clip is drawn in", async () => {
  expect(readFrameIndex(await clipFramePng(numbered, 77), WHOLE)).toBe(77);
  // the clip at (100, 50) inside a larger RGBA picture, as in a screenshot of the deck
  const shot = await clipFramePng(numbered, 77, { filter: "pad=1000:600:100:50:color=white", alpha: true });
  expect(readFrameIndex(shot, { x: 100, y: 50, ...SMALL })).toBe(77);
  // a box that misses the barcode does not invent an index
  expect(() => readFrameIndex(shot, { x: 0, y: 0, ...SMALL })).toThrow(/no frame index/);
  // nor does a black picture (frame 0's word is all zeros)
  const black = await clipFramePng(numbered, 0, { filter: "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill" });
  expect(() => readFrameIndex(black, WHOLE)).toThrow(/no grey plate/);
}, SLOW);

test("a video deck builds: the clip is in media/, the bundle holds its ref and marks, stderr reports it", async () => {
  const deckPath = videoDeck("built", slide("    marks: [{ t: 0.2 }, { t: 2, hold: true, caption: Here }]\n"));
  const out = join(work, "built", "out");
  const b = await buildDeck(deckPath, out);
  expect(b.clips).toEqual([expect.stringMatching(/^demo: \d+\.\d MB, \d+\.\d Mbps, 4\.0 s$/)]);
  expect(b.warnings).toEqual([
    "demo: mark #2 at 2 s holds on a moving picture",
    "demo: the end of the clip at 3.983 s holds on a moving picture",
  ]);
  const media = readdirSync(join(out, "media"));
  expect(media).toEqual([expect.stringMatching(/^[0-9a-f]{8}-clip\.mp4$/)]);
  const js = readFileSync(join(out, "bundle.js"), "utf8");
  expect(js).toContain(`./media/${media[0]}`);
  expect(/\bHere"?: ?\["Here"\]/.test(js)).toBe(true); // the caption's segments (Bun may print the key unquoted)
  // no source path, cut or cache path reaches the bundle
  expect(js.includes(join(work, "built"))).toBe(false);

  // the CLI: stdout is the folder only, the clip line and the warnings go to stderr
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", "deck", "build", deckPath, "--out", out], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  expect([code, stdout]).toEqual([0, `${out}\n`]);
  expect(stderr).toMatch(/^anim deck build: demo: \d+\.\d MB, \d+\.\d Mbps, 4\.0 s$/m);
  expect(stderr).toContain("anim deck build: warning: demo: mark #2 at 2 s holds on a moving picture\n");
  expect(existsSync(join(out, "media", media[0]!))).toBe(true);
}, SLOW);
