// A narrated deck's settings (meta.narration, loaded by spec.ts) made whole for the narration tools: the voice read
// and checked, the lexicon parsed, the defaults filled in, the script located. Node code.
// It reads only the files meta.narration names, never <deck dir>/lexicon.yaml (the video pipeline's lexicon, another
// shape). Errors are DeckSpecErrors whose message starts with "deck.yaml: meta.narration".
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { cacheKey } from "../../tts/cache.ts";
import { DeckSpecError, type LoadedDeck } from "../spec.ts";
import { speechLang, type SpeechLang } from "./lang/index.ts";
import { parseLexicon, type Lexicon, type LexiconEntry } from "./lexicon.ts";
import { clips, type Clip } from "./script.ts";

/** A voice as the TTS cache keys it (the video pipeline's type, taken through tts/ so deck code never imports spec/). */
export type VoiceRef = Parameters<typeof cacheKey>[0];

/** The providers a voice may name: those of tts/registry.ts. */
export const PROVIDERS = ["elevenlabs", "gemini", "fake"] as const satisfies readonly VoiceRef["provider"][];
/** The voice of a deck that names none: the fake provider's test tone, so a clean clone narrates with no key and no cost. */
export const FAKE_VOICE: VoiceRef = { provider: "fake", model: "fake-tone", voice: "tone" };
/** The defaults of meta.narration's optional settings (audio is narration/<lang> in the deck folder; charsPerSec comes from the language). */
export const NARRATION_DEFAULTS = { processing: { lufs: -16, peak: -1.5, head: 0.06 }, port: 4173 } as const;

export interface Narration {
  /** the language of the script and the voice (meta.narration.lang) */
  lang: string;
  /** its plug-in: core's own for the language, or a generic one (whose notice is in `notices`) */
  speech: SpeechLang;
  voice: VoiceRef;
  /** the voice file the voice was read from; absent for an inline voice and for the default */
  voiceFile?: string;
  /**
   * The file that holds the script: the meta.notes file of `lang`, or deck.yaml itself when `lang` is meta.lang (the
   * script is then the slides' own notes).
   */
  scriptFile: string;
  /**
   * The fact-parity checks are on: the script is a second language's notes and the slides' own notes are its source.
   * Off when the script is the slides' own notes (there is nothing to compare it with).
   */
  parity: boolean;
  /** written term → the spelling the voice gets; empty without a lexicon file */
  lexicon: Lexicon;
  lexiconEntries: LexiconEntry[];
  lexiconFile?: string;
  /** the script-checker rules file, when the deck has one */
  rules?: string;
  /** the clips' folder (absolute); it may not exist yet */
  audio: string;
  processing: { lufs: number; peak: number; head: number };
  charsPerSec: number;
  port: number;
  /** one line each, for a tool to print: the fake voice used for want of one, a language with no plug-in */
  notices: string[];
}

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const show = (v: unknown): string => JSON.stringify(v) ?? String(v);
const fail = (msg: string): never => {
  throw new DeckSpecError(`deck.yaml: meta.narration${msg}`);
};

/** The yaml content of a file meta.narration names (spec.ts has checked that it exists). */
function readYaml(file: string, at: string): unknown {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch (e) {
    return fail(`.${at}: cannot read ${file}: ${(e as Error).message}`);
  }
  try {
    return parse(source);
  } catch (e) {
    return fail(`.${at}: ${file} is not valid YAML: ${(e as Error).message}`);
  }
}

const VOICE_KEYS = ["provider", "model", "voice", "style", "options"];

/** A voice mapping checked: provider (of PROVIDERS), model and voice as text, style as text, options as a mapping. */
function checkVoice(raw: unknown, where: string): VoiceRef {
  const bad = (msg: string): never => fail(`.voice${where}: ${msg}`);
  if (!isObj(raw)) bad(`must be a mapping with provider, model and voice, got ${show(raw)}`);
  const v = raw as Rec;
  const extra = Object.keys(v).find((k) => !VOICE_KEYS.includes(k));
  if (extra !== undefined) bad(`unknown field "${extra}" (allowed: ${VOICE_KEYS.join(", ")})`);
  if (!PROVIDERS.includes(v.provider as VoiceRef["provider"])) bad(`provider must be ${PROVIDERS.join(" | ")}, got ${show(v.provider)}`);
  for (const k of ["model", "voice"]) {
    if (typeof v[k] !== "string" || !(v[k] as string).trim()) bad(`${k} must be non-empty text, got ${show(v[k])}`);
  }
  if (v.style !== undefined && typeof v.style !== "string") bad(`style must be text, got ${show(v.style)}`);
  if (v.options !== undefined && !isObj(v.options)) bad(`options must be a mapping, got ${show(v.options)}`);
  const voice: VoiceRef = { provider: v.provider as VoiceRef["provider"], model: v.model as string, voice: v.voice as string };
  if (v.style !== undefined) voice.style = v.style as string;
  if (v.options !== undefined) voice.options = v.options as Rec;
  return voice;
}

/**
 * The narration settings of a loaded deck. Throws a DeckSpecError when the deck has no meta.narration, or when its
 * voice or lexicon file is not valid. Defaults: the fake voice (with a notice), audio in narration/<lang> beside
 * deck.yaml, NARRATION_DEFAULTS, and the language plug-in's charsPerSec.
 */
export function loadNarration(deck: LoadedDeck): Narration {
  const { meta } = deck.spec;
  const n = meta.narration;
  if (!n) throw new DeckSpecError(`deck.yaml: meta.narration is not set: add meta.narration: { lang: <the script's language> } to narrate this deck (${deck.path})`);
  const speech = speechLang(n.lang);
  const notices: string[] = [];
  if (speech.notice) notices.push(speech.notice);

  let voice: VoiceRef;
  let voiceFile: string | undefined;
  if (n.voice === undefined) {
    voice = { ...FAKE_VOICE };
    notices.push("narration: meta.narration names no voice, so the fake voice is used (a test tone: no key, no cost)");
  } else if (typeof n.voice === "string") {
    voiceFile = n.voice;
    voice = checkVoice(readYaml(n.voice, "voice"), ` (${n.voice})`);
  } else {
    voice = checkVoice(n.voice, "");
  }

  let lexicon: Lexicon = {};
  let lexiconEntries: LexiconEntry[] = [];
  if (n.lexicon !== undefined) {
    try {
      ({ lexicon, entries: lexiconEntries } = parseLexicon(readYaml(n.lexicon, "lexicon"), speech));
    } catch (e) {
      if (e instanceof DeckSpecError) throw e;
      fail(`.lexicon (${n.lexicon}): ${(e as Error).message.replace(/^lexicon: /, "")}`);
    }
  }

  const parity = n.lang !== meta.lang;
  const p = NARRATION_DEFAULTS.processing;
  return {
    lang: n.lang,
    speech,
    voice,
    ...(voiceFile === undefined ? {} : { voiceFile }),
    scriptFile: parity ? meta.notes![n.lang]! : deck.path,
    parity,
    lexicon,
    lexiconEntries,
    ...(n.lexicon === undefined ? {} : { lexiconFile: n.lexicon }),
    ...(n.rules === undefined ? {} : { rules: n.rules }),
    audio: n.audio ?? resolve(deck.dir, join("narration", n.lang)),
    processing: { lufs: n.processing?.lufs ?? p.lufs, peak: n.processing?.peak ?? p.peak, head: n.processing?.head ?? p.head },
    charsPerSec: n.charsPerSec ?? speech.charsPerSec,
    port: n.port ?? NARRATION_DEFAULTS.port,
    notices,
  };
}

/**
 * The script of a narrated deck: slide id → its notes in the narration language (a second language's notes, or the
 * slides' own when the language is meta.lang). A slide with none is left out.
 */
export function scriptOf(deck: LoadedDeck, n: Pick<Narration, "lang" | "parity">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of deck.spec.slides) {
    const text = n.parity ? s.notesAlt?.[n.lang] : s.notes;
    if (typeof text === "string") out[s.id] = text;
  }
  return out;
}

/** The deck's clips, in deck order (main slides, then the appendix), with the lexicon applied to the text sent. */
export function narrationClips(deck: LoadedDeck, n: Narration): Clip[] {
  return clips(scriptOf(deck, n), deck.spec.slides, n.lexicon);
}

/**
 * A manifest entry's `sent`: 12 hex characters of the sha256 of the text given to the voice, and of nothing else. The
 * build puts the same hash of every clip in the page, and the script check matches manifest entries by it.
 */
export function sentHash(tts: string): string {
  return createHash("sha256").update(tts).digest("hex").slice(0, 12);
}
