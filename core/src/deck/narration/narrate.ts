// `anim deck narrate`: a narrated deck's script (meta.narration) voiced into clips. Node code.
// Every clip that narration/script.ts cuts from the script (a whole hold, or one block of a video hold split at its cue
// lines) becomes an mp3. Beside them go manifest.json (per clip: file, length, caption, when each sentence begins) and
// listen.html (all of them on one static page, in deck order), in the audio folder (meta.narration.audio, default
// narration/<lang>).
//
// The voice's output lands in the speech cache, <deck dir>/cache/tts, under a key made of the text sent and the voice:
// the same words in the same voice are bought only once. To make the mp3, the speech is raised or lowered by a single
// fixed gain to reach the target loudness, its peaks are capped by a limiter, and a little silence is put in front.
// Nothing compresses it, so the quiet gaps between sentences keep the level the voice gave them. Output: mono mp3,
// 44.1 kHz, 128 kbit/s. A file's name carries a hash of what went to the voice, which voice, and these settings.
//
// What a run keeps, drops and pays for:
// - an approved take wins: a clip whose mp3 is in the audio folder and whose manifest entry names that file is kept as
//   it is and never sent to the voice again, with or without the speech cache;
// - an mp3 named for a clip as the clip is today is that clip's take even when the manifest has no entry for it (a
//   manifest lost or merged badly, a run cut short): it is never sent again, never moved aside and never written over,
//   and its entry is rebuilt from it, in this run's slides and in every other;
// - a manifest entry stands only for the text it was made from: a clip whose text has changed since loses its entry,
//   in this run's slides and in every other, so old audio is never played for new words;
// - each entry records a short hash of the text the voice was given (`sent`). Outside this run's slides, an entry
//   whose `sent` is the hash of the clip's text today, but whose mp3 came from another voice or other processing, is
//   kept with its mp3 as it is, and the run names it; the slides of the run always get today's voice and processing;
// - mp3s the manifest no longer names move to <deck dir>/cache/narration-old/ (ignored by git), so a project's repo
//   does not grow with every re-voice.
// The run begins only once the script check (check.ts) finds no error on any slide, this run's slides or not, with one
// exception: a slide outside the run that has no script at all is only warned about (it has no clips, so nothing of it
// can be voiced or kept). The check's warnings are printed and stop nothing. A voice other than fake is used only when
// the script file's header records the owner's own rewrite (`# owner-rewrite: <date>`), or with --force: the owner's
// wording comes before any real audio. If the voice errors, no new clip is started; if a clip's own check fails once
// its speech has come back, that clip stays out of the manifest and the others carry on. The API key is fetched
// through readCredential, only when some clip really has to be sent (and for --quota); it is never echoed. --dry-run
// only reads and reports.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../audio/probe.ts";
import { readCredential } from "../../credentials.ts";
import { cacheKey, synthesizeText } from "../../tts/cache.ts";
import { errorText } from "../../tts/elevenlabs.ts";
import { getProvider } from "../../tts/registry.ts";
import type { CachedAudio, TtsProvider } from "../../tts/types.ts";
import { mapLimit } from "../../util/map-limit.ts";
import { loadDeck } from "../spec.ts";
import { checkScript, findingText, ownerRewriteLine, rewriteMissing, unpinnedLine, type Finding } from "./check.ts";
import { loadNarration, narrationClips, scriptOf, sentHash, type Narration, type VoiceRef } from "./config.ts";
import { clips, sentenceStarts, spokenChars, type Clip, type Manifest, type ManifestClip } from "./script.ts";

// kept here for the callers that have always taken them from narrate
export { sentHash, spokenChars };

/** Loudness (LUFS), peak (dBFS) and lead-in silence (s) of every clip: meta.narration.processing with its defaults. */
export type Processing = Narration["processing"];

const ENCODE = ["-ar", "44100", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k"];
/** Clips voiced at once. */
const CONCURRENCY = 2;
const API = "https://api.elevenlabs.io/v1";
/** A clip's mp3 as narrate names it: `<slide>-h<hold>[-<block>]-<hash8>.mp3`. */
const CLIP_FILE = /-[0-9a-f]{8}\.mp3$/;
/** Where mp3s the manifest no longer names go, under the deck folder. */
export const OLD_CLIPS = join("cache", "narration-old");

/**
 * The processing settings (loudness, peak, lead-in, encoder) as the string audioHash mixes in. Its shape is fixed:
 * altering it would give every clip of every deck a new name, so each would be made again, and sent to the voice (and
 * paid for) again wherever the speech cache no longer holds its speech.
 */
export function processKey(p: Processing): string {
  return JSON.stringify({ LUFS: p.lufs, PEAK_DB: p.peak, HEAD: p.head, ENCODE, v: 1 });
}

/** The 8-character hex hash in a clip's file name: sha256 of the speech cache key (text sent and voice) and processKey. */
export function audioHash(tts: string, voice: VoiceRef, p: Processing): string {
  return createHash("sha256").update(`${cacheKey(voice, tts)}|${processKey(p)}`).digest("hex").slice(0, 8);
}

/** The part of a clip's mp3 name ahead of its hash: slide id, hold, and block when the hold is cut at cue lines. */
const stem = (c: Clip) => {
  const block = c.key.split("/")[2];
  return `${c.slide}-h${c.hold}${block === undefined ? "" : `-${block}`}`;
};

/** A clip's mp3 name: slide id, hold, block (when the hold is cut at cue lines), then audioHash. */
export function fileName(c: Clip, voice: VoiceRef, p: Processing): string {
  return `${stem(c)}-${audioHash(c.tts, voice, p)}.mp3`;
}

/** An ElevenLabs account's character count so far in its billing period, and its allowance. Recent calls may not show yet. */
export interface Quota { used: number; limit: number }

/** Asks ElevenLabs for the account's Quota (a read, nothing is billed). The key comes from readCredential. */
export async function subscription(o: { credentialDir?: string; fetch?: typeof fetch } = {}): Promise<Quota> {
  const key = readCredential("elevenlabs", o.credentialDir).apiKey;
  const r = await (o.fetch ?? fetch)(`${API}/user/subscription`, { headers: { "xi-api-key": key } });
  if (!r.ok) throw new Error(`ElevenLabs account: HTTP ${r.status}: ${errorText(await r.text(), key)}`);
  const j = (await r.json()) as { character_count: number; character_limit: number };
  return { used: j.character_count, limit: j.character_limit };
}
export const quotaLine = (q: Quota) => `ElevenLabs: ${q.used.toLocaleString("en")} characters spent of ${q.limit.toLocaleString("en")} in this billing period`;

const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** "1 clip", "2 clips". */
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Where each sentence begins in the finished mp3, paired with the sentence as the script writes it. The lexicon only
 * rewrites words between tags, so every tag of the script is still in the text sent and marks where a sentence opens.
 * A voice that reports character times (ElevenLabs) gives the time of that tag directly; the lead-in is added. A voice
 * that reports none (fake, gemini) gets an estimate: the lead-in plus the clip's length scaled by the spoken
 * characters that come before the sentence, and `estimated` is true. Throws when the speech or its times belong to
 * another text, or when the starts come out of order.
 */
export function sentenceTimes(c: Clip, a: Pick<CachedAudio, "ttsText" | "charTimes" | "duration">, head: number): { sentences: { t: number; text: string }[]; estimated: boolean } {
  if (a.ttsText !== c.tts) throw new Error(`${c.key}: the speech in the cache was made from a different text`);
  const ct = a.charTimes;
  if (ct && (ct.length !== c.tts.length || ct.some((x, i) => x.char !== c.tts[i]))) throw new Error(`${c.key}: the voice's character times do not line up with the text sent`);
  const starts = sentenceStarts(c.tts);
  if (starts.length !== c.sentences.length) throw new Error(`${c.key}: the text sent has ${starts.length} sentences, the script ${c.sentences.length}`);
  const total = spokenChars(c.tts);
  const at = (i: number): number => {
    if (ct) return ct[i]!.start;
    return total ? (a.duration * spokenChars(c.tts.slice(0, i))) / total : 0;
  };
  const out = starts.map((s, i) => ({ t: r3(head + at(s.at)), text: c.sentences[i]! }));
  for (let i = 1; i < out.length; i++) if (out[i]!.t < out[i - 1]!.t) throw new Error(`${c.key}: sentence ${i + 1} would begin ahead of sentence ${i}`);
  if (out.length && out.at(-1)!.t > head + a.duration) throw new Error(`${c.key}: the closing sentence would begin past the end of the clip`);
  return { sentences: out, estimated: !ct };
}

/**
 * The mp3's length as a player hears it: the samples ffmpeg decodes, counted. The duration ffprobe reports from the
 * container is a few tens of milliseconds longer, because it includes the padding the mp3 encoder adds, which a
 * decoder that honours the encoder's header (as browsers and ffmpeg do) drops.
 */
export async function decodedSeconds(mp3: string): Promise<number> {
  const p = Bun.spawn(["ffmpeg", "-v", "error", "-i", mp3, "-f", "s16le", "-ac", "1", "-ar", "44100", "-"], { stdout: "pipe", stderr: "pipe" });
  const [pcm, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${err.trim().slice(-500)}`);
  return pcm.byteLength / 2 / 44100;
}

/** Integrated loudness (LUFS) and true peak (dBTP) of an audio file, measured by ffmpeg's loudnorm filter. Throws on silence. */
export async function loudness(file: string, p: Processing): Promise<{ i: number; tp: number }> {
  const { stderr } = await run(["ffmpeg", "-hide_banner", "-nostats", "-i", file, "-af", `loudnorm=I=${p.lufs}:TP=${p.peak}:print_format=json`, "-f", "null", "-"]);
  const m = JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1)) as { input_i: string; input_tp: string };
  const out = { i: Number(m.input_i), tp: Number(m.input_tp) };
  if (!Number.isFinite(out.i) || out.i < -60) throw new Error(`${file}: ffmpeg found no measurable loudness (${m.input_i} LUFS): is it silent?`);
  return out;
}

/** What encode measured and did: the input's loudness and peak, the gain applied, the output's loudness. */
export interface Level { i: number; tp: number; gain: number; out: number }

/**
 * Writes the mp3 of a speech file: gain to the target, limiter, lead-in, encode. Capping the peaks can leave a spiky
 * clip a little under the target, so the result is measured and, when it is more than 0.3 LU off, encoded once more
 * with the gain corrected by the difference.
 */
export async function encode(wav: string, mp3: string, p: Processing): Promise<Level> {
  const m = await loudness(wav, p);
  const pass = async (gain: number) => {
    const af = [`volume=${gain.toFixed(2)}dB`, `alimiter=limit=${(10 ** (p.peak / 20)).toFixed(4)}:level=false:latency=true`,
      `adelay=${Math.round(p.head * 1000)}:all=1`].join(",");
    await run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-af", af, ...ENCODE, mp3]);
    return (await loudness(mp3, p)).i;
  };
  let gain = p.lufs - m.i;
  let out = await pass(gain);
  if (Math.abs(out - p.lufs) > 0.3) {
    gain += p.lufs - out;
    out = await pass(gain);
  }
  return { ...m, gain, out };
}

/**
 * Runs `synth` (the voice) and then `make` on every clip, `limit` clips at a time, and hands each result to `done`.
 * When `synth` throws, the run is `stopped`: clips already under way finish, no other clip starts (a failing voice or
 * account would only fail again). When `make` throws, only that clip is listed in `failed` and the others go on: its
 * speech is already cached, so the same check would fail on every rerun and must not block the rest. `failed` keeps
 * the order of `list`.
 */
export async function makeAll<A, M>(list: Clip[], synth: (c: Clip) => Promise<A>, make: (c: Clip, a: A) => Promise<M>,
  done: (c: Clip, m: M) => void, limit = CONCURRENCY): Promise<{ failed: { key: string; message: string }[]; stopped?: { error: unknown } }> {
  const failed = new Map<string, string>();
  let stopped: { error: unknown } | undefined;
  try {
    await mapLimit(list, limit, async (c) => {
      const a = await synth(c);
      let m: M;
      try {
        m = await make(c, a);
      } catch (e) {
        const msg = (e as Error)?.message ?? String(e);
        failed.set(c.key, msg.startsWith(`${c.key}: `) ? msg.slice(c.key.length + 2) : msg);
        return;
      }
      done(c, m);
    });
  } catch (e) {
    stopped = { error: e };
  }
  return { failed: list.filter((c) => failed.has(c.key)).map((c) => ({ key: c.key, message: failed.get(c.key)! })), ...(stopped ? { stopped } : {}) };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * listen.html: one page to hear all the manifest's clips, slide by slide, each with its sentences and where they
 * begin. Plain HTML, no JavaScript; the mp3s are linked by bare file name, so the page works opened from the folder.
 * It names the provider, model and settings of the voice, never the voice id. `older`: the keys of clips kept from
 * another voice or other processing (their words unchanged), each marked as such.
 */
export function listenHtml(m: Manifest, o: { lang: string; voice: VoiceRef; processing: Processing; older?: ReadonlySet<string> }): string {
  const keys = Object.keys(m);
  const secs = keys.reduce((s, k) => s + m[k]!.duration, 0);
  const estimated = keys.some((k) => m[k]!.timing === "estimated");
  const older = keys.filter((k) => o.older?.has(k)).length;
  let body = "";
  let slide = "";
  for (const k of keys) {
    const e = m[k]!;
    const id = k.split("/")[0]!;
    if (id !== slide) {
      body += `<h2>${esc(id)}</h2>\n`;
      slide = id;
    }
    const est = e.timing === "estimated" ? " · sentence starts estimated" : "";
    const other = o.older?.has(k) ? " · <strong>made with other voice or processing settings</strong>" : "";
    body += `<section><p><code>${esc(k)}</code> · ${e.duration.toFixed(1)} s${est}${other}${e.cue ? `<br><span class="cue">waits for: ${esc(e.cue)}</span>` : ""}</p>\n`
      + `<audio controls preload="none" src="${esc(e.file)}"></audio>\n<ol>${e.sentences.map((s) => `<li><span class="t">${s.t.toFixed(2)}</span> ${esc(s.text)}</li>`).join("")}</ol></section>\n`;
  }
  const v = o.voice;
  const settings = v.options === undefined ? "" : `, settings ${JSON.stringify(v.options)}`;
  const p = o.processing;
  return `<!doctype html>
<html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Narration, clip by clip</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1a1a1a;--dim:#666;--rule:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#161616;--fg:#e8e8e8;--dim:#999;--rule:#333}}
body{background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:24px 16px}
h2{margin:2em 0 .4em;padding-bottom:.2em;border-bottom:1px solid var(--rule)}
section{margin:1em 0 1.6em}p{margin:.2em 0}.cue,.t{color:var(--dim)}.t{font:12px ui-monospace,monospace;margin-right:.5em}
audio{width:100%;margin:.3em 0}ol{margin:.3em 0;padding-left:1.4em}li{margin:.15em 0}
</style></head><body>
<h1>Narration, clip by clip</h1>
<p>${count(keys.length, "clip")} to hear, ${(secs / 60).toFixed(1)} minutes in all, voiced by ${esc(v.provider)} (model ${esc(v.model)}${esc(settings)}). Every clip is brought to ${p.lufs} LUFS, its peaks held under ${p.peak} dBFS, and opens with a lead-in of ${Math.round(p.head * 1000)} ms.${older ? ` The ${count(older, "clip")} marked below ${older === 1 ? "is an exception: it was" : "are exceptions: they were"} made earlier with another voice or other processing, and kept because ${older === 1 ? "its" : "their"} words are unchanged.` : ""} Each sentence is listed with the second at which it begins in the clip${estimated ? " (an estimate from character counts where the voice gave no character times)" : ""}.</p>
${body}</body></html>
`;
}

export interface NarrateOptions {
  /** print what a run would send, keep and move; write nothing, send nothing */
  dryRun?: boolean;
  /** these slides only (main or appendix ids) */
  slides?: string[];
  /** every slide, the appendix included (default: the main slides) */
  all?: boolean;
  /** print the ElevenLabs account's characters used this period, and nothing else */
  quota?: boolean;
  /** use a voice other than fake although the script file's header has no `owner-rewrite:` line */
  force?: boolean;
}

export interface NarrateIo {
  /** a line of the run's report (stdout) */
  out(line: string): void;
  /** a notice, warning or error (stderr) */
  err(line: string): void;
  /** the voice's provider (default: tts/registry.ts getProvider for the deck's voice) */
  provider?: TtsProvider;
  /**
   * where the key check and the quota read the key (default: readCredential's own: ANIMTOOL_CREDENTIAL_DIR, else
   * credential/). It does not reach the voice: the default provider (getProvider) reads its key from that default
   * place, whatever is set here. A caller that sets credentialDir for a voice with a key passes `provider` as well.
   */
  credentialDir?: string;
  /** for the ElevenLabs account requests (default: the global fetch) */
  fetch?: typeof fetch;
}

const NAME = "anim deck narrate";

/** Moves a file, across file systems too. */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    copyFileSync(from, to);
    rmSync(from);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * An old manifest entry is current for a clip when it names the clip's file as named today (its hash covers the words
 * given to the voice, the voice itself and the processing).
 */
const current = (o: ManifestClip | undefined, c: Clip, file: string): o is ManifestClip =>
  isObj(o) && o.file === file && Array.isArray(o.sentences) && o.sentences.length === c.sentences.length;

/** `f` is an mp3 name narrate gives this clip under some voice and processing: its stem, a dash, 8 hex digits. */
const namedFor = (f: unknown, c: Clip): f is string => {
  if (typeof f !== "string" || !f.startsWith(`${stem(c)}-`)) return false;
  return /^[0-9a-f]{8}\.mp3$/.test(f.slice(stem(c).length + 1));
};

/**
 * An old manifest entry was made from the words the clip has today, whatever voice and processing made it: its
 * `sent` is the hash of the clip's text sent today, and its file is named for this clip. An entry with no `sent`
 * (written before narrate recorded it) never counts, since nothing tells which words its mp3 says.
 */
const sameWords = (o: ManifestClip | undefined, c: Clip): o is ManifestClip =>
  isObj(o) && typeof o.sent === "string" && o.sent === sentHash(c.tts) && namedFor(o.file, c)
  && Array.isArray(o.sentences) && o.sentences.length === c.sentences.length;

/**
 * An entry kept for a clip (current, or of the same words): its audio and times as they were, the clip's caption,
 * written sentences and `sent` as they are now. Either way its mp3 says the clip's text of today, so `sent` is that
 * text's hash, which an entry written before narrate recorded `sent` gains here.
 */
const kept = (o: ManifestClip, c: Clip): ManifestClip => ({
  file: o.file, sent: sentHash(c.tts), duration: o.duration, ...(c.cue === undefined ? {} : { cue: c.cue }),
  sentences: o.sentences.map((s, i) => ({ t: s.t, text: c.sentences[i]! })), ...(o.timing ? { timing: o.timing } : {}),
});

/**
 * `anim deck narrate`: loads the deck and its narration settings, checks the whole script (check.ts), then voices the
 * main slides (or `slides`, or `all`). Returns the exit code: 0 done; 1 the script check found errors (a slide outside
 * the run with no script is only a warning), a voice other than fake with no `owner-rewrite:` line in the script
 * file's header (and no `force`), clips failed a check after their speech was made, or an mp3 with no manifest entry
 * could not be read; 2 an unknown slide, a manifest that is not a JSON object, a missing key, --quota on a voice that
 * is not ElevenLabs, or a run stopped by an error from the voice. A deck, narration settings or a rules file that do
 * not load throw a DeckSpecError.
 */
export async function narrate(deckPath: string, opts: NarrateOptions, io: NarrateIo): Promise<number> {
  const deck = await loadDeck(deckPath);
  const n = loadNarration(deck);
  for (const notice of n.notices) io.err(notice);
  const { voice, processing } = n;
  const keyDir = io.credentialDir;

  if (opts.quota) {
    if (voice.provider !== "elevenlabs") {
      io.err(`${NAME}: --quota reads an ElevenLabs account, and this deck's voice is ${voice.provider}`);
      return 2;
    }
    try {
      io.out(quotaLine(await subscription({ credentialDir: keyDir, fetch: io.fetch })));
      return 0;
    } catch (e) {
      io.err(`${NAME}: --quota: ${(e as Error).message}`);
      return 2;
    }
  }

  const every = deck.spec.slides;
  const unknown = (opts.slides ?? []).filter((id) => !every.some((s) => s.id === id));
  if (unknown.length) {
    io.err(`${NAME}: no slide with the id ${unknown.join(", ")} in ${deck.path}`);
    return 2;
  }
  const pick = opts.slides ? every.filter((s) => opts.slides!.includes(s.id)) : opts.all ? every : every.filter((s) => !s.appendix);
  const picked = new Set(pick.map((s) => s.id));

  // Every slide's script is checked now, even for a run of one slide: the manifest is rebuilt from all of them below,
  // and a broken line on any slide must stop the run while nothing has been sent. A slide outside the run with no
  // script at all is the one exception: it has no clips, so the run has nothing of it to voice, keep or rebuild.
  const checked = await checkScript(deck, n);
  const script = scriptOf(deck, n);
  // checkSlide reports a slide with no script by that one finding alone
  const unscripted = (f: Finding) => f.slide !== undefined && !picked.has(f.slide) && !Object.hasOwn(script, f.slide);
  const say = (f: Finding) => io.err(`${NAME}: ${f.level}: ${findingText(f)}`);
  const findings = checked.findings.map((f): Finding => (f.level === "error" && unscripted(f) ? { ...f, level: "warning" } : f));
  const warnings = findings.filter((f) => f.level === "warning");
  for (const f of warnings) {
    if (!unscripted(f)) say(f);
    else io.err(`${NAME}: warning: ${findingText(f)} (outside this run, so it stops nothing; the slide has no clips until it has a script, and a run moves any mp3 of it to ${OLD_CLIPS})`);
  }
  const stop = (errors: Finding[]) => {
    errors.forEach(say);
    io.err(`${NAME}: the script check found ${count(errors.length, "error")}: nothing is voiced while ${errors.length === 1 ? "it stands" : "they stand"}, --dry-run included (anim deck script-check lists ${errors.length === 1 ? "it" : "them"} too)`);
    return 1;
  };
  const errors = findings.filter((f) => f.level === "error");
  if (errors.length) return stop(errors);
  let everyClip: Clip[];
  try {
    everyClip = narrationClips(deck, n);
  } catch (e) {
    // the check parses every slide as this does, so this is only a safety net
    return stop([{ level: "error", message: (e as Error).message }]);
  }
  io.out(`script: ${count(everyClip.length, "clip")} on ${count(new Set(everyClip.map((c) => c.slide)).size, "slide")}, checked: 0 errors, ${count(warnings.length, "warning")} (${n.scriptFile})`);

  // The owner's own rewrite of the script comes before any real audio: a voice other than fake needs the line in the
  // script file's header that records it. The gate reads the deck's voice, before any key is read or anything is sent.
  const rewrite = checked.rewrite;
  const gated = voice.provider !== "fake" && rewrite.date === undefined;
  if (gated && !opts.dryRun && !opts.force) {
    io.err(`${NAME}: refused: the ${voice.provider} voice makes real audio, and ${rewriteMissing(rewrite)}. The owner's own rewrite of the script comes before any real audio: once it is done, add the line "${ownerRewriteLine("<YYYY-MM-DD>")}" to its header (or give --force). Nothing was sent or made.`);
    return 1;
  }

  const list = everyClip.filter((c) => picked.has(c.slide));
  const nameOf = new Map(everyClip.map((c) => [c.key, fileName(c, voice, processing)]));
  const file = (c: Clip) => nameOf.get(c.key)!;
  const ttsDir = join(deck.dir, "cache", "tts");
  const tmpDir = join(deck.dir, "cache", "narrate-tmp");
  const oldDir = join(deck.dir, OLD_CLIPS);
  const manifestPath = join(n.audio, "manifest.json");
  let old: Manifest = {};
  if (existsSync(manifestPath)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (e) {
      io.err(`${NAME}: ${manifestPath} is not valid JSON (${(e as Error).message}): restore it from git, or move it aside and run --dry-run first`);
      return 2;
    }
    if (!isObj(raw)) {
      const what = raw === null ? "null" : Array.isArray(raw) ? "a list" : `a ${typeof raw}`;
      io.err(`${NAME}: ${manifestPath} is not a JSON object of clips (it holds ${what}): restore it from git, or move it aside and run --dry-run first`);
      return 2;
    }
    old = raw as Manifest;
  }
  const onDisk = (f: string) => existsSync(join(n.audio, f));
  const take = (c: Clip) => (current(old[c.key], c, file(c)) && onDisk(file(c)) ? old[c.key] : undefined);
  // An mp3 named for the clip as it is today, with no current entry: today's words, voice and processing all went into
  // that name, so it is that clip's take all the same. It is never sent again and never swept; its entry is rebuilt.
  const found = (c: Clip) => !take(c) && onDisk(file(c));
  const cached = (c: Clip) => {
    const k = cacheKey(voice, c.tts);
    return existsSync(join(ttsDir, `${k}.json`)) && existsSync(join(ttsDir, `${k}.wav`));
  };

  const keep = list.filter((c) => take(c));
  // every clip of the deck, in this run or not, whose entry is rebuilt from its mp3
  const adopt = everyClip.filter(found);
  const adoptIn = adopt.filter((c) => picked.has(c.slide));
  const adoptOut = adopt.filter((c) => !picked.has(c.slide));
  // a clip is made only when no mp3 of its words is here, so nothing already in the audio folder is sent or written over
  const toMake = list.filter((c) => !onDisk(file(c)));
  const toSend = toMake.filter((c) => !cached(c));
  // Clips outside this run with no mp3 named as they are today. Older: the entry was made from today's words with
  // another voice or other processing, and its mp3 is here: a run keeps both as they are. Stale: the entry was made
  // from other words, or cannot say which (no `sent`): a run drops it. Gone: the entry would stand, but its mp3 is
  // not in the folder: a run drops it.
  const outside = everyClip.filter((c) => !picked.has(c.slide) && !onDisk(file(c)));
  const olderOutside = outside.filter((c) => !current(old[c.key], c, file(c)) && sameWords(old[c.key], c) && onDisk(old[c.key]!.file));
  const older = new Set(olderOutside.map((c) => c.key));
  const staleOutside = outside.filter((c) => old[c.key] !== undefined && !current(old[c.key], c, file(c)) && !sameWords(old[c.key], c));
  const goneOutside = outside.filter((c) => !older.has(c.key) && (current(old[c.key], c, file(c)) || sameWords(old[c.key], c)));
  const chars = (cs: Clip[]) => cs.reduce((s, c) => s + c.tts.length, 0).toLocaleString("en");
  const minutes = (cs: Clip[]) => (cs.reduce((s, c) => s + spokenChars(c.tts), 0) / n.charsPerSec / 60).toFixed(1);
  const ids = (cs: Clip[]) => [...new Set(cs.map((c) => c.slide))].join(",");
  const keys = (cs: Clip[]) => cs.map((c) => c.key).join(", ");
  const clipFiles = () => (existsSync(n.audio) ? readdirSync(n.audio).filter((f) => CLIP_FILE.test(f)) : []);

  if (opts.dryRun) {
    const width = Math.max(10, ...list.map((c) => c.key.length));
    for (const c of list) {
      const o = old[c.key];
      const entry = o === undefined ? "no entry" : current(o, c, file(c)) ? "mp3 missing" : sameWords(o, c) ? "entry of other voice settings" : "entry out of date";
      const state = take(c) ? "kept: approved take" : found(c) ? "kept: mp3 found, entry to rebuild" : `${cached(c) ? "speech cached" : "NEW"} · ${entry}`;
      io.out(`${c.key.padEnd(width)} ${String(c.tts.length).padStart(5)} chars  ${state}`);
    }
    const scope = opts.slides ? opts.slides.join(",") : opts.all ? "all" : "main";
    io.out("");
    io.out(`${scope}: ${count(pick.length, "slide")}, ${count(list.length, "clip")}, ${chars(list)} characters; at ${n.charsPerSec} chars/s the voice takes some ${minutes(list)} min`);
    io.out(`to send to the voice (${voice.provider}): ${count(toSend.length, "clip")}, ${chars(toSend)} characters; from the speech cache: ${toMake.length - toSend.length}; approved takes kept: ${keep.length}; entries rebuilt from their mp3: ${adoptIn.length}`);
    if (adoptOut.length) io.out(`outside this run, entries rebuilt from their mp3: ${keys(adoptOut)} (each mp3 is named for the clip's words today and has no manifest entry; nothing is sent)`);
    /** "its entry" or "their entries", and the like, by how many clips `cs` holds */
    const one = (cs: Clip[], single: string, plural: string) => (cs.length === 1 ? single : plural);
    if (olderOutside.length) io.out(`other voice settings outside this run: ${keys(olderOutside)}: made from the same words with another voice or other processing; a run leaves ${one(olderOutside, "its mp3 and entry", "their mp3s and entries")} as they are, and --slide ${ids(olderOutside)} voices ${one(olderOutside, "it", "them")} with today's`);
    if (staleOutside.length) io.out(`stale outside this run: ${keys(staleOutside)}: audio for an older text (or an entry that does not say which); a run drops ${one(staleOutside, "its entry, and it is", "their entries, and they are")} silent until voiced (--slide ${ids(staleOutside)})`);
    if (goneOutside.length) io.out(`mp3 missing outside this run: ${keys(goneOutside)}: a run drops ${one(goneOutside, "its entry, and it is", "their entries, and they are")} silent until voiced (--slide ${ids(goneOutside)})`);
    // after a run the manifest names this run's clips, every other clip whose mp3 of today's words is here, and the
    // clips kept from other voice settings
    const named = new Set([...list.map(file), ...everyClip.filter((c) => onDisk(file(c))).map(file), ...olderOutside.map((c) => old[c.key]!.file)]);
    io.out(`old clips: ${clipFiles().filter((f) => !named.has(f)).length} mp3 no longer in the manifest would move to ${oldDir}`);
    const longest = list.reduce<Clip | undefined>((a, c) => (!a || c.tts.length > a.tts.length ? c : a), undefined);
    if (longest) io.out(`the longest clip is ${longest.key} (${longest.tts.length} characters)`);
    const written = new Map(clips(scriptOf(deck, n), every).map((c) => [c.key, c.tts]));
    io.out(`lexicon: ${count(Object.keys(n.lexicon).length, "term")}, swapping a word in ${count(list.filter((c) => written.get(c.key) !== c.tts).length, "clip")} of this run`);
    const loose = unpinnedLine(checked);
    if (loose) io.out(loose);
    if (gated) {
      io.out(opts.force
        ? `owner-rewrite: ${rewriteMissing(rewrite)}; --force lets a real run with the ${voice.provider} voice go ahead`
        : `owner-rewrite: ${rewriteMissing(rewrite)}, so a real run with the ${voice.provider} voice would refuse (add "${ownerRewriteLine("<YYYY-MM-DD>")}" to its header once the owner's rewrite is done)`);
    }
    return 0;
  }

  if (toSend.length && voice.provider !== "fake") {
    try {
      readCredential(voice.provider, keyDir);
    } catch (e) {
      io.err(`${NAME}: the ${voice.provider} voice needs its key to voice ${count(toSend.length, "clip")}, and none was found: ${(e as Error).message} (put API_KEY=… in that file, or point ANIMTOOL_CREDENTIAL_DIR at the folder that holds it). Nothing was made.`);
      return 2;
    }
  }
  const quotaToo = toSend.length > 0 && voice.provider === "elevenlabs";
  if (quotaToo) {
    let q: Quota;
    try {
      q = await subscription({ credentialDir: keyDir, fetch: io.fetch });
    } catch (e) {
      io.err(`${NAME}: the account could not be read before the run: ${(e as Error).message}. Nothing was sent or made.`);
      return 2;
    }
    io.out(`read before the run: ${quotaLine(q)}; ${count(toSend.length, "clip")} (${chars(toSend)} characters) to send`);
  }

  mkdirSync(n.audio, { recursive: true });
  const provider = io.provider ?? getProvider(voice);
  const fresh: Manifest = {};
  const width = Math.max(10, ...list.map((c) => c.key.length));
  const report = (c: Clip, e: ManifestClip, what: string) =>
    io.out(`${c.key.padEnd(width)} ${String(c.tts.length).padStart(5)} chars  ${e.duration.toFixed(1).padStart(5)} s  ${what}`);
  const entryOf = (c: Clip, duration: number, times: ReturnType<typeof sentenceTimes>): ManifestClip => ({
    file: file(c), sent: sentHash(c.tts), duration, ...(c.cue === undefined ? {} : { cue: c.cue }), sentences: times.sentences,
    ...(times.estimated ? { timing: "estimated" as const } : {}),
  });
  for (const c of keep) {
    fresh[c.key] = kept(take(c)!, c);
    report(c, fresh[c.key]!, "kept (approved take)");
  }

  // set when a voice with no character times gave the speech behind an entry of this run (one warning at the end)
  let estimated = false;

  // Entries rebuilt from an mp3 already here, before anything is sent, so a run that the voice stops keeps them too.
  // The speech cache is only read, through a provider that refuses every request: nothing here can be sent.
  const unsent: TtsProvider = {
    name: voice.provider,
    synthesize: async () => {
      throw new Error("nothing is sent while an entry is rebuilt");
    },
  };
  /**
   * The entry of a clip whose mp3 is here with no current entry. Its length is the mp3's. Its sentence starts come from
   * the speech cache when that holds the same take (the mp3 decodes to its length plus the lead-in); otherwise they
   * are estimated over the mp3's length less the lead-in, and `fromMp3` is true.
   */
  const rebuild = async (c: Clip): Promise<{ entry: ManifestClip; fromMp3: boolean }> => {
    const duration = r3(await decodedSeconds(join(n.audio, file(c))));
    if (cached(c)) {
      try {
        const a = await synthesizeText(unsent, c.tts, voice, ttsDir);
        if (Math.abs(duration - (a.duration + processing.head)) <= 0.01) {
          const times = sentenceTimes(c, a, processing.head);
          if (times.estimated) estimated = true;
          return { entry: entryOf(c, duration, times), fromMp3: false };
        }
      } catch {
        // speech that is not this take, or times that do not fit it: the estimate below
      }
    }
    const speech = { ttsText: c.tts, duration: Math.max(0, duration - processing.head) };
    return { entry: entryOf(c, duration, sentenceTimes(c, speech, processing.head)), fromMp3: true };
  };
  type Rebuilt = { c: Clip; entry: ManifestClip; fromMp3: boolean } | { c: Clip; error: string };
  const rebuilt = await mapLimit(adopt, CONCURRENCY, async (c): Promise<Rebuilt> => {
    try {
      return { c, ...(await rebuild(c)) };
    } catch (e) {
      return { c, error: (e as Error)?.message ?? String(e) };
    }
  });
  const fromMp3: Clip[] = [];
  const unreadable: { key: string; message: string }[] = [];
  for (const r of rebuilt) {
    if ("error" in r) {
      unreadable.push({ key: r.c.key, message: r.error });
      continue;
    }
    fresh[r.c.key] = r.entry;
    if (r.fromMp3) fromMp3.push(r.c);
    if (picked.has(r.c.slide)) report(r.c, r.entry, "kept (mp3 found, entry rebuilt)");
  }

  // The new mp3 is checked before it enters the audio folder, so only a take that passed its check is ever there.
  const make = async (c: Clip, a: CachedAudio): Promise<{ entry: ManifestClip; level: Level }> => {
    const times = sentenceTimes(c, a, processing.head);
    mkdirSync(tmpDir, { recursive: true });
    const tmp = join(tmpDir, file(c));
    const level = await encode(a.wavPath, tmp, processing);
    const duration = r3(await decodedSeconds(tmp));
    if (Math.abs(duration - (a.duration + processing.head)) > 0.01) {
      throw new Error(`${c.key}: the mp3 decodes to ${duration} s, not the ${a.duration.toFixed(3)} s of speech plus ${processing.head} s of lead-in`);
    }
    moveFile(tmp, join(n.audio, file(c)));
    if (times.estimated) estimated = true;
    return { entry: entryOf(c, duration, times), level };
  };
  const { failed, stopped } = await makeAll(toMake, (c) => synthesizeText(provider, c.tts, voice, ttsDir), make, (c, m) => {
    fresh[c.key] = m.entry;
    const lv = `level ${m.level.i.toFixed(1)} -> ${m.level.out.toFixed(1)} LUFS (gain ${m.level.gain >= 0 ? "+" : ""}${m.level.gain.toFixed(1)} dB; ${(m.level.tp + m.level.gain).toFixed(1)} dBTP peak ahead of the limiter)`;
    report(c, m.entry, `${count(m.entry.sentences.length, "sentence")}  ${lv}`);
  });

  // The new manifest, in deck order. A clip this run voiced or kept gets that entry. Any other clip keeps its old entry
  // only if it was made from the words the clip has today: a current entry, or, outside this run, one of the same
  // words from other voice settings. A clip that failed its check gets none. A hold with no clip is simply silent,
  // whereas a clip of old words would say the wrong thing.
  const bad = new Set(failed.map((f) => f.key));
  const merged: Manifest = {};
  for (const c of everyClip) {
    const o = old[c.key];
    const e = fresh[c.key] ?? (!bad.has(c.key) && current(o, c, file(c)) ? kept(o, c) : older.has(c.key) ? kept(o!, c) : undefined);
    if (e && onDisk(e.file)) merged[c.key] = e;
  }
  writeFileSync(`${manifestPath}.tmp`, `${JSON.stringify(merged, null, 1)}\n`);
  renameSync(`${manifestPath}.tmp`, manifestPath);
  writeFileSync(join(n.audio, "listen.html"), listenHtml(merged, { lang: n.lang, voice, processing, older }));
  // an mp3 of a clip's words today stays even when its entry could not be rebuilt: moving it would only lead to a resend
  const named = new Set([...Object.values(merged).map((e) => e.file), ...adopt.map(file)]);
  const unused = clipFiles().filter((f) => !named.has(f));
  if (unused.length) mkdirSync(oldDir, { recursive: true });
  for (const f of unused) moveFile(join(n.audio, f), join(oldDir, f));
  rmSync(tmpDir, { recursive: true, force: true });

  const made = toMake.filter((c) => fresh[c.key]);
  const adopted = adopt.filter((c) => fresh[c.key]);
  io.out("");
  io.out(`voiced ${made.length} of ${count(toMake.length, "clip")} to make, kept ${keep.length}${adopted.length ? `, rebuilt the entries of ${adopted.length} from their mp3` : ""}; the manifest now holds ${count(Object.keys(merged).length, "clip")} (${(Object.values(merged).reduce((s, e) => s + e.duration, 0) / 60).toFixed(1)} min)${unused.length ? `; moved ${unused.length} mp3 it no longer names to ${oldDir}` : ""}`);
  io.out(`listen page: ${join(n.audio, "listen.html")}, the manifest beside it`);
  if (quotaToo) {
    try {
      io.out(`read after the run: ${quotaLine(await subscription({ credentialDir: keyDir, fetch: io.fetch }))} (the newest calls may not show yet)`);
    } catch (e) {
      io.err(`${NAME}: warning: the quota after the run could not be read: ${(e as Error).message}`);
    }
  }
  if (estimated) {
    io.err(`${NAME}: warning: the ${voice.provider} voice gives no character times, so each sentence's start is estimated from its share of the characters (timing: "estimated" in the manifest); a highlight that follows the sentences may run ahead of or behind the voice`);
  }
  if (adopted.length) {
    const est = fromMp3.length ? `; sentence starts estimated from the mp3's length for ${keys(fromMp3)} (where the manifest in git has measured times, restoring it from git brings them back)` : "";
    io.err(`${NAME}: ${count(adopted.length, "clip")} had an mp3 in ${n.audio} but no manifest entry (a manifest lost or merged, or a run cut short): ${adopted.length === 1 ? "its entry was" : "their entries were"} rebuilt from the mp3, and nothing was sent${est}`);
  }
  if (olderOutside.length) {
    io.err(`${NAME}: outside this run, ${keys(olderOutside)} kept ${olderOutside.length === 1 ? "its mp3" : "their mp3s"} from another voice or other processing, as the words are the same; --slide ${ids(olderOutside)} voices ${olderOutside.length === 1 ? "it" : "them"} with today's`);
  }
  if (staleOutside.length) {
    io.err(`${NAME}: outside this run, ${keys(staleOutside)} had audio for an older text (or an entry that does not say which), and lost it: silent until voiced (--slide ${ids(staleOutside)})`);
  }
  if (goneOutside.length) {
    io.err(`${NAME}: outside this run, ${goneOutside.map((c) => `${c.key}: its mp3 (${old[c.key]!.file}) is gone`).join("; ")} from ${n.audio}, so ${goneOutside.length === 1 ? "its entry is" : "their entries are"} dropped: silent until voiced (--slide ${ids(goneOutside)})`);
  }
  if (unreadable.length) io.err(`${NAME}: ${count(unreadable.length, "clip")} with an mp3 but no manifest entry could not be read, and ${unreadable.length === 1 ? "its mp3 stays" : "their mp3s stay"} where ${unreadable.length === 1 ? "it is" : "they are"} (move one aside to voice it again):\n  ${unreadable.map((f) => `${f.key}: ${f.message}`).join("\n  ")}`);
  if (failed.length) io.err(`${NAME}: no audio for ${count(failed.length, "clip")}, whose check failed once the speech was made:\n  ${failed.map((f) => `${f.key}: ${f.message}`).join("\n  ")}`);
  if (stopped) io.err(`${NAME}: stopped: ${(stopped.error as Error)?.message ?? String(stopped.error)}`);
  return stopped ? 2 : failed.length || unreadable.length ? 1 : 0;
}
