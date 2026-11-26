#!/usr/bin/env bun
// anim: the animationTool pipeline CLI.
//   build  : video.yaml -> TTS (cached) -> newmm segments -> timing -> captions -> composition page
//   check  : build + in-browser DOM audit and stills at every cue and beat start
//   render : build + narration mix (+ music bed, + sound effects) + HyperFrames render + mux -> <slug>.mp4 / .srt / report.json
//   deck   : live decks (deck.yaml), parsed by core/src/deck/cli.ts before the video commands' parser
//   new    : a production project from a template (core/templates/<template>/scaffold/ -> project/<name>/),
//            parsed by core/src/cli/new.ts, also before that parser
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { buildNarrationTrack, finalizeAudio, muxVideoAudio, type MusicBed } from "../audio/mix.ts";
import { probeDuration } from "../audio/probe.ts";
import { cutSoundbite } from "../audio/soundbite.ts";
import { buildSfxTrack, type SfxClip } from "../audio/sfx-track.ts";
import { chunkCaptions, DEFAULT_MAX_GRAPHEMES, type CaptionCue, type ChunkOptions } from "../captions/chunk.ts";
import { toSrt } from "../captions/srt.ts";
import { runChecks, type Issue } from "../check/run.ts";
import { deckMain } from "../deck/cli.ts";
import { newMain } from "./new.ts";
import { renderHyperFrames, hyperframesVersion, type RenderOpts } from "../render/hyperframes.ts";
import { buildCompositionPlan } from "../render/plan.ts";
import { writeComposition, type CompositionBuild } from "../render/write.ts";
import { loadVideoSpec, type LoadedSentence, type LoadedSpec } from "../spec/load.ts";
import type { SequenceSpec } from "../spec/types.ts";
import { getSfxProvider } from "../sfx/elevenlabs.ts";
import { prepareSfx } from "../sfx/generate.ts";
import { resolveSfxEvents } from "../sfx/resolve.ts";
import type { SfxEvent } from "../sfx/types.ts";
import { segmentTexts } from "../thai/segment.ts";
import { buildTiming, type TimingPlan } from "../timing/build.ts";
import { extractSequenceMedia, PRELOAD_SECONDS_PER_FRAME } from "../media/extract.ts";
import { synthesizeText } from "../tts/cache.ts";
import { getProvider } from "../tts/registry.ts";
import { alignedCharTimes, spokenText } from "../tts/spoken.ts";
import type { CachedAudio } from "../tts/types.ts";
import { mapLimit, settleAll } from "../util/map-limit.ts";

const HELP = `anim: videos from video.yaml (build, check, render), live decks from deck.yaml, new projects from a template

Usage:
  anim build  <video.yaml> [--out <dir>] [--sequence <id>[,<id>...]]
  anim check  <video.yaml> [--out <dir>] [--sequence <id>[,<id>...]]
  anim render <video.yaml> [--out <dir>] [--sequence <id>[,<id>...]] [--quality draft|looks|delivery] [--workers N]
  anim deck   build|serve|check|narrate|present|script-check|script-edit|icons <deck.yaml> …  (live decks: see anim deck --help)
  anim new    <template> <name> [--title <text>] [--lang <code>] [--speech <code>]

Commands:
  build   TTS (cached in <video dir>/cache/tts) -> Thai segments -> timing -> captions -> composition.
          Writes <out>/build/ and <out>/timing.json.
  check   build, then DOM audit + a still at every cue and every beat start.
          Writes <out>/check/report.json and <out>/check/at-<t>s.png. Exit 1 if there are issues.
  render  build, then narration track -> loudness (-14 LUFS, -1.5 dBTP, music bed from meta.music if set,
          sound effects from the beats' sfx: lists if any) -> silent HyperFrames render -> mux.
          Writes <out>/<title-slug>.mp4, .srt and report.json. Sound effects come from <video dir>/sfx.yaml
          (or meta.sfx.library); generated ones (ElevenLabs) are cached in <video dir>/cache/sfx.
  new     A production project from a template: core/templates/<template>/scaffold/ -> project/<name>/, its
          placeholders filled in. Refuses a project folder that is not empty. Details: anim new --help.

Options:
  --out <dir>      output directory (default: <video dir>/out)
  --sequence <id>  only these sequences (repeat the flag or comma-separate; kept in spec order). They are
                   timed on their own (from 0, with their own lead-in and tail) and everything is written to
                   <out>/seq-<id>/ (several: <out>/seq-<id1>+<id2>/), so parallel runs never clobber each
                   other or the full build. The TTS cache is shared. Unknown id: exit 2, valid ids listed.
  --quality <q>    render quality: draft | looks | delivery (default: looks)
  --workers <N>    render workers (default: HyperFrames auto)
  -h, --help       show this help

Environment:
  ANIMTOOL_TTS_CONCURRENCY  TTS requests in flight (default 3); lower it if the provider keeps answering 429

Exit codes: 0 ok, 1 check found issues, 2 error.
`;

const LOUDNESS = { targetLufs: -14, truePeak: -1.5 };
/** meta.music defaults (my call): bed 18 dB under the narration, ducked by it. */
const MUSIC_DEFAULTS = { gainDb: -18, duck: true };
const QUALITIES = ["draft", "looks", "delivery"] as const;
type Quality = (typeof QUALITIES)[number];

const log = (msg: string) => console.error(`anim: ${msg}`);
const r6 = (t: number) => Math.round(t * 1e6) / 1e6;

/** TTS requests in flight: ANIMTOOL_TTS_CONCURRENCY (a positive integer) or 3. */
export function ttsConcurrency(env: Record<string, string | undefined> = process.env): number {
  const v = env.ANIMTOOL_TTS_CONCURRENCY;
  if (v === undefined || v === "") return 3;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`ANIMTOOL_TTS_CONCURRENCY must be a positive integer, got "${v}"`);
  return n;
}

/** ASCII-safe file name from the title ("video" when nothing ASCII is left, e.g. an all-Thai title). */
/** Caption chunk length: `meta.captions.maxGraphemes`, else the core default. */
export function captionMaxGraphemes(meta: { captions?: { maxGraphemes?: number } }): number {
  return meta.captions?.maxGraphemes ?? DEFAULT_MAX_GRAPHEMES;
}

/** chunkCaptions options from meta.captions: the chunk length, and breakAt when it is set. */
export function captionChunkOpts(meta: { captions?: { maxGraphemes?: number; breakAt?: "phrase" } }): ChunkOptions {
  const breakAt = meta.captions?.breakAt;
  return { maxGraphemes: captionMaxGraphemes(meta), ...(breakAt ? { breakAt } : {}) };
}

export function slugify(title: string): string {
  const s = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
  return s || "video";
}

function stringLeaves(v: unknown, out: string[]): void {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringLeaves(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) stringLeaves(x, out);
}

/** A sequence module's `texts` export (imported in Bun: the contract forbids DOM access at module top level). */
async function moduleTexts(seq: SequenceSpec): Promise<string[]> {
  const m = (await import(pathToFileURL(seq.world).href)) as { texts?: unknown };
  if (m.texts === undefined) return [];
  if (!Array.isArray(m.texts) || m.texts.some((t) => typeof t !== "string")) {
    throw new Error(`sequence ${seq.id}: export "texts" must be a string array (${seq.world})`);
  }
  return m.texts as string[];
}

/** Every on-screen string: narration displays, sequence `texts`, string leaves of beat params. */
async function onScreenTexts(loaded: LoadedSpec): Promise<string[]> {
  const all = loaded.sentences.map((s) => s.sentence.display);
  for (const seq of loaded.spec.sequences) {
    all.push(...(await moduleTexts(seq)));
    for (const b of seq.beats) stringLeaves(b.params ?? {}, all);
  }
  return [...new Set(all)];
}

/** One newmm call for all texts. Blank strings need no segmenter. */
async function segmentAll(texts: string[], dictPaths: string[]): Promise<Record<string, string[]>> {
  const real = texts.filter((t) => t.trim() !== "");
  const segs = await segmentTexts(real, dictPaths);
  const map: Record<string, string[]> = Object.fromEntries(real.map((t, i) => [t, segs[i]!]));
  for (const t of texts) if (t.trim() === "") map[t] = t === "" ? [] : [t];
  return map;
}

export interface Built {
  loaded: LoadedSpec;
  timing: TimingPlan;
  captions: CaptionCue[];
  build: CompositionBuild;
  outDir: string;
}

export interface BuildOpts {
  /** Build only these sequence ids (see loadVideoSpec); output then goes to <outDir>/seq-<ids in spec order joined by +>/. */
  sequences?: string[];
}

/** Output subdirectory of a sequence selection: seq-<id>[+<id>...] in spec order, path-safe. */
export function sequenceDirName(ids: string[]): string {
  return `seq-${ids.map((id) => id.replace(/[^\p{L}\p{M}\p{N}_.-]/gu, "_")).join("+")}`;
}

export async function buildVideo(videoYaml: string, outDir: string, opts: BuildOpts = {}): Promise<Built> {
  const loaded = await loadVideoSpec(videoYaml, { sequences: opts.sequences });
  const seqIds = loaded.spec.sequences.map((s) => s.id);
  const { voice } = loaded.spec.meta;
  const provider = getProvider(voice);
  const cacheDir = join(loaded.dir, "cache", "tts");
  const texts = await onScreenTexts(loaded);
  const only = opts.sequences ? `, sequence ${seqIds.join("+")} only` : "";
  const bites = loaded.sentences.filter((ls) => ls.soundbite).length;
  log(`build: ${loaded.sentences.length} sentences (${voice.provider}/${voice.model}/${voice.voice}` +
    `${bites ? `; ${bites} soundbite(s), cut from their media` : ""}), ${texts.length} on-screen texts${only}`);

  // TTS and segmentation are independent: run them side by side. Either failing still lets the other settle, so
  // TTS calls already in flight (billed) finish and are cached before the CLI exits.
  // A soundbite sentence never reaches the TTS: its audio is cut from its media (spec P1 item 9).
  const biteDir = join(loaded.dir, "cache", "soundbite");
  const [audioList, segments] = await settleAll([
    mapLimit(loaded.sentences, ttsConcurrency(), (ls: LoadedSentence) => ls.soundbite
      ? cutSoundbite(ls.soundbite, biteDir)
      : synthesizeText(provider, spokenText(ls.sentence, voice, loaded.lexicon), voice, cacheDir)),
    segmentAll(texts, loaded.dictPaths),
  ]);
  const audio = new Map<string, CachedAudio>(loaded.sentences.map((ls, i) => [ls.sentence.id, audioList[i]!]));

  const timing = buildTiming(loaded, audio);
  const sentenceOf = new Map(loaded.sentences.map((ls) => [ls.sentence.id, ls.sentence]));
  const captions = chunkCaptions(
    timing.sentences.map((s) => {
      // charTimes index the spoken text: re-indexed onto the display (audio tags dropped, lexicon hits spread).
      const charTimes = alignedCharTimes(audio.get(s.id)!, sentenceOf.get(s.id)!, loaded.lexicon);
      return { start: s.start, end: s.end, display: s.display, segments: segments[s.display]!, charTimes };
    }),
    captionChunkOpts(loaded.spec.meta),
  );
  // Caption texts are joins of existing segments: reuse them, never re-segment.
  for (const c of captions) if (!Object.hasOwn(segments, c.text)) segments[c.text] = c.segments;

  const out = opts.sequences ? join(resolve(outDir), sequenceDirName(seqIds)) : resolve(outDir);
  const buildDir = join(out, "build");
  const media = await extractSequenceMedia(loaded.spec.sequences, loaded.spec.meta.fps, buildDir);
  const assets = Object.values(media).flatMap((m) => Object.values(m));
  if (assets.length > 0) {
    const frames = assets.reduce((n, a) => n + (a.kind === "video" ? a.frames.length : 1), 0);
    log(`media: ${assets.length} item(s), ${frames} images; each page (check, every render worker) preloads them first, ` +
      `~${(frames * PRELOAD_SECONDS_PER_FRAME).toFixed(1)} s of its 45 s readiness budget`);
  }

  const plan = buildCompositionPlan(loaded, timing, captions, segments, media);
  const build = await writeComposition(plan, buildDir);
  await Bun.write(join(out, "timing.json"), `${JSON.stringify({ ...timing, captions }, null, 2)}\n`);
  log(`build: ${timing.duration.toFixed(2)} s, ${captions.length} caption cues -> ${build.dir}`);
  return { loaded, timing, captions, build, outDir: out };
}

/** Absolute times of every cue and every beat start: unique, sorted, inside the video. */
export function checkTimes(timing: TimingPlan, captions: CaptionCue[] = []): number[] {
  const cues = timing.sequences.flatMap((s) => Object.values(s.cues).map((c) => r6(s.start + c)));
  const beats = timing.beats.map((b) => r6(b.start));
  const caps = captions.map((c) => r6((c.start + c.end) / 2));
  return [...new Set([...cues, ...beats, ...caps])].filter((t) => t >= 0 && t < timing.duration).sort((a, b) => a - b);
}

export async function checkVideo(videoYaml: string, outDir: string, opts: BuildOpts = {}): Promise<{ issues: Issue[]; report: string }> {
  const b = await buildVideo(videoYaml, outDir, opts);
  const dir = join(b.outDir, "check");
  await rm(dir, { recursive: true, force: true }); // no stale stills from an earlier run
  const times = checkTimes(b.timing, b.captions);
  log(`check: auditing ${times.length} times`);
  const { issues, stills } = await runChecks(b.build, times, dir);
  const report = join(dir, "report.json");
  await Bun.write(report, `${JSON.stringify({ ok: issues.length === 0, times, issues, stills }, null, 2)}\n`);
  for (const i of issues) log(`issue t=${i.t}s ${i.kind}: ${i.detail}`);
  log(`check: ${issues.length} issue(s), ${stills.length} stills -> ${dir}`);
  return { issues, report };
}

function musicBed(loaded: LoadedSpec): MusicBed | undefined {
  const m = loaded.spec.meta.music;
  if (!m) return undefined;
  const path = resolve(loaded.dir, m.path);
  if (!existsSync(path)) throw new Error(`meta.music not found: ${path}`);
  return { path, gainDb: m.gainDb ?? MUSIC_DEFAULTS.gainDb, duck: m.duck ?? MUSIC_DEFAULTS.duck };
}

/** The SFX of the built selection: resolved events and their bus clips (sounds generated or cached). None: undefined. */
async function sfxBus(b: Built): Promise<{ events: SfxEvent[]; clips: SfxClip[] } | undefined> {
  const cfg = b.loaded.sfx;
  if (!cfg) return undefined;
  const events = resolveSfxEvents(b.timing, b.loaded.spec.sequences, cfg.busGainDb);
  if (events.length === 0) return undefined;
  const sounds = await prepareSfx(cfg, events, join(b.loaded.dir, "cache", "sfx"), getSfxProvider());
  log(`sfx: ${events.length} events, ${sounds.size} sounds (bus ${cfg.busGainDb} dB)`);
  const clips = events.map((e): SfxClip => {
    const s = sounds.get(e.sound)!;
    return { t: e.t, gainDb: e.gainDb, wavPath: s.path, peakDb: s.peakDb };
  });
  return { events, clips };
}

export async function renderVideo(
  videoYaml: string,
  outDir: string,
  opts: BuildOpts & { quality: Quality; workers?: RenderOpts["workers"] },
): Promise<string> {
  const t0 = performance.now();
  const b = await buildVideo(videoYaml, outDir, { sequences: opts.sequences });
  // The whole audio side (SFX generation over the network included) is done before the long render, so an audio
  // failure costs seconds, not a finished render. After the render only the mux is left.
  const music = musicBed(b.loaded);
  const sfx = await sfxBus(b);
  const work = b.build.dir;
  const narration = join(work, "narration.wav");
  const mix = join(work, "mix.wav");
  await buildNarrationTrack(b.timing, narration);
  let sfxWav: string | undefined;
  if (sfx) {
    sfxWav = join(work, "sfx.wav");
    await buildSfxTrack(sfx.clips, b.timing.duration, sfxWav);
  }
  const loudness = await finalizeAudio(narration, mix, { ...LOUDNESS, music, sfx: sfxWav });
  const lim = loudness.limiter ? `, peak-limited (gain ${loudness.limiter.gainDb} dB, ceiling ${loudness.limiter.ceilingDb} dBFS)` : "";
  log(`audio: in ${loudness.input.i} LUFS / ${loudness.input.tp} dBTP${lim} -> ${loudness.normalizationType} gain, ` +
    `out ${loudness.output.i} LUFS / ${loudness.output.tp} dBTP`);

  const silent = join(work, "video.mp4");
  log(`render: HyperFrames (${opts.quality}${opts.workers !== undefined ? `, ${opts.workers} workers` : ""})`);
  const r = await renderHyperFrames(b.build, silent, { quality: opts.quality, workers: opts.workers });

  const slug = slugify(b.loaded.spec.meta.title ?? "");
  const mp4 = join(b.outDir, `${slug}.mp4`);
  await muxVideoAudio(silent, mix, mp4);
  await Bun.write(join(b.outDir, `${slug}.srt`), toSrt(b.captions));

  const outputSeconds = r6(await probeDuration(mp4));
  const renderSeconds = Math.round(r.seconds * 100) / 100;
  const report = {
    renderSeconds,
    outputSeconds,
    ratio: Math.round((renderSeconds / outputSeconds) * 1000) / 1000,
    gpuMode: r.gpuMode ?? "unknown",
    hyperframes: hyperframesVersion(),
    voice: b.loaded.spec.meta.voice,
    quality: opts.quality,
    loudness,
    ...(sfx ? { sfx: sfx.events.map(({ id, sound, t }) => ({ id, sound, t })) } : {}),
    totalSeconds: Math.round((performance.now() - t0) / 10) / 100,
  };
  await Bun.write(join(b.outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  log(`render: ${mp4} (${outputSeconds}s, render ${renderSeconds}s = ${report.ratio}x realtime, gpu ${report.gpuMode})`);
  return mp4;
}

class UsageError extends Error {}

function parseCli(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: "string" },
        quality: { type: "string" },
        workers: { type: "string" },
        sequence: { type: "string", multiple: true },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true as const };
  const [command, video, ...rest] = positionals;
  if (!command) throw new UsageError("missing command");
  if (command !== "build" && command !== "check" && command !== "render") throw new UsageError(`unknown command "${command}"`);
  if (!video) throw new UsageError(`${command}: missing <video.yaml>`);
  if (rest.length) throw new UsageError(`unexpected arguments: ${rest.join(" ")}`);
  const quality = (values.quality ?? "looks") as Quality;
  if (!QUALITIES.includes(quality)) throw new UsageError(`--quality must be one of ${QUALITIES.join(", ")}`);
  let workers: number | "auto" | undefined;
  if (values.workers !== undefined) {
    workers = values.workers === "auto" ? "auto" : Number(values.workers);
    if (workers !== "auto" && !(Number.isInteger(workers) && workers > 0)) throw new UsageError("--workers must be a positive integer or auto");
  }
  let sequences: string[] | undefined;
  if (values.sequence !== undefined) {
    sequences = [...new Set(values.sequence.flatMap((v) => v.split(",")).map((id) => id.trim()).filter(Boolean))];
    if (sequences.length === 0) throw new UsageError("--sequence needs at least one sequence id");
  }
  const videoPath = resolve(video);
  const out = resolve(values.out ?? join(dirname(videoPath), "out"));
  return { help: false as const, command, video: videoPath, out, quality, workers, sequences };
}

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === "deck") return deckMain(argv.slice(1));
  if (argv[0] === "new") return newMain(argv.slice(1));
  let args;
  try {
    args = parseCli(argv);
  } catch (e) {
    console.error(`anim: ${e instanceof Error ? e.message : String(e)}\n\n${HELP}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  try {
    await mkdir(args.out, { recursive: true });
    const { sequences } = args;
    if (args.command === "build") {
      await buildVideo(args.video, args.out, { sequences });
      return 0;
    }
    if (args.command === "check") return (await checkVideo(args.video, args.out, { sequences })).issues.length > 0 ? 1 : 0;
    await renderVideo(args.video, args.out, { quality: args.quality, workers: args.workers, sequences });
    return 0;
  } catch (e) {
    console.error(`anim ${args.command}: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
