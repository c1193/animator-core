import { RetryableError, type ProviderAudio, type TtsProvider, guardedFetch } from "./types.ts";
import type { VoiceRef } from "../spec/types.ts";
import { parseRetryAfter } from "../util/retry.ts";

const API = "https://generativelanguage.googleapis.com/v1beta";
const PCM_RATE = 24000;

/**
 * Gemini 2.5 / 3.1 TTS reject speech annotations on /interactions ("Speech metadata is not supported"),
 * so they keep generateContent with a `style: text` prompt prefix (which they do not read aloud).
 * Every other model (3.8+) uses /interactions with speech_metadata.style: 3.8 treats generateContent
 * text as a verbatim transcript and SPEAKS the prefix (found in G2).
 */
const LEGACY_MODEL = /^gemini-(2\.5|3\.1)-/;

interface InlineData { mimeType?: string; data?: string }
interface GenerateResponse {
  candidates?: { content?: { parts?: { inlineData?: InlineData }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}
interface InteractionResponse {
  status?: string;
  steps?: { type?: string; content?: { type?: string; mime_type?: string; data?: string }[] }[];
}

/** Error text from a non-2xx body: API message if JSON, else raw text. Key scrubbed, truncated. */
function errorText(body: string, apiKey: string): string {
  let msg = body;
  try {
    const j = JSON.parse(body) as { error?: { message?: string; status?: string; code?: unknown } };
    if (j.error?.message) msg = j.error.status ? `${j.error.status}: ${j.error.message}` : j.error.message;
  } catch { /* not JSON: keep raw text */ }
  return msg.split(apiKey).join("***").slice(0, 500);
}

async function post(f: typeof fetch, url: string, apiKey: string, model: string, body: unknown): Promise<unknown> {
  const res = await guardedFetch(f)(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const msg = `gemini: HTTP ${res.status} (${model}): ${errorText(await res.text(), apiKey)}`;
    throw res.status === 429 || res.status >= 500
      ? new RetryableError(msg, { status: res.status, retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) })
      : new Error(msg);
  }
  return res.json();
}

function checkRate(mime: string | undefined, model: string): void {
  const rate = /rate=(\d+)/.exec(mime ?? "")?.[1];
  if (rate !== undefined && Number(rate) !== PCM_RATE) {
    throw new Error(`gemini: unexpected PCM rate ${rate} (mimeType ${mime}, ${model}); expected ${PCM_RATE}`);
  }
}

async function viaInteractions(f: typeof fetch, apiKey: string, text: string, voice: VoiceRef): Promise<ProviderAudio> {
  const item = voice.style
    ? { type: "text", text, annotations: [{ type: "speech_metadata", style: voice.style }] }
    : { type: "text", text };
  const j = (await post(f, `${API}/interactions`, apiKey, voice.model, {
    model: voice.model,
    input: [{ type: "user_input", content: [item] }],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice: voice.voice }] },
  })) as InteractionResponse;
  const audio = (j.steps ?? []).filter((s) => s.type === "model_output")
    .flatMap((s) => s.content ?? []).filter((c) => c.type === "audio" && c.data).at(-1);
  if (!audio?.data) throw new Error(`gemini: no audio in response (${voice.model}, status=${j.status ?? "unknown"})`);
  const bytes = new Uint8Array(Buffer.from(audio.data, "base64"));
  const mime = (audio.mime_type ?? "audio/wav").toLowerCase();
  if (mime.startsWith("audio/wav") || mime.startsWith("audio/x-wav")) return { audio: bytes, format: "wav" };
  checkRate(mime, voice.model);
  return { audio: bytes, format: "pcm_s16le_24k" };
}

async function viaGenerateContent(f: typeof fetch, apiKey: string, text: string, voice: VoiceRef): Promise<ProviderAudio> {
  const j = (await post(f, `${API}/models/${encodeURIComponent(voice.model)}:generateContent`, apiKey, voice.model, {
    contents: [{ parts: [{ text: voice.style ? `${voice.style}: ${text}` : text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.voice } } },
    },
  })) as GenerateResponse;
  const cand = j.candidates?.[0];
  const inline = cand?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    const why = cand?.finishReason ?? j.promptFeedback?.blockReason ?? "no candidates";
    throw new Error(`gemini: no audio in response (${voice.model}, finishReason=${why})`);
  }
  checkRate(inline.mimeType, voice.model);
  return { audio: new Uint8Array(Buffer.from(inline.data, "base64")), format: "pcm_s16le_24k" };
}

/** Gemini TTS. Style never reaches the spoken text on 3.8+ (speech_metadata annotation); no char timestamps. */
export function createGeminiProvider(apiKey: string, fetchImpl?: typeof fetch): TtsProvider {
  return {
    name: "gemini",
    synthesize(text, voice) {
      const f = fetchImpl ?? fetch;
      return LEGACY_MODEL.test(voice.model) ? viaGenerateContent(f, apiKey, text, voice) : viaInteractions(f, apiKey, text, voice);
    },
  };
}
