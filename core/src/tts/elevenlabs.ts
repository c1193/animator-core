import { RetryableError, type CharTime, type TtsProvider, guardedFetch } from "./types.ts";
import { parseRetryAfter } from "../util/retry.ts";

const BASE = "https://api.elevenlabs.io/v1";

interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}
interface TimestampsResponse { audio_base64?: string; alignment?: Alignment | null }

/** Error text from a non-2xx body: {detail: string | {status, message} | [...]} if JSON, else raw. Key scrubbed, truncated. */
export function errorText(body: string, apiKey: string): string {
  let msg = body;
  try {
    const d = (JSON.parse(body) as { detail?: unknown }).detail;
    if (typeof d === "string") msg = d;
    else if (d && typeof d === "object" && "message" in d) {
      const o = d as { status?: string; message?: string };
      msg = o.status ? `${o.status}: ${o.message}` : String(o.message);
    } else if (d !== undefined) msg = JSON.stringify(d);
  } catch { /* not JSON: keep raw text */ }
  return msg.split(apiKey).join("***").slice(0, 500);
}

async function check(res: Response, what: string, apiKey: string): Promise<void> {
  if (res.ok) return;
  const msg = `elevenlabs: HTTP ${res.status} (${what}): ${errorText(await res.text(), apiKey)}`;
  throw res.status === 429 || res.status >= 500
    ? new RetryableError(msg, { status: res.status, retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) })
    : new Error(msg);
}

/**
 * ElevenLabs TTS via /with-timestamps (mp3 44.1 kHz) with per-character times from `alignment`.
 * voice.style is not sent (no style prompt in this API); provider extras go in voice.options.voice_settings.
 */
export function createElevenLabsProvider(apiKey: string, fetchImpl?: typeof fetch): TtsProvider {
  return {
    name: "elevenlabs",
    async synthesize(text, voice) {
      const voiceSettings = voice.options?.voice_settings;
      const res = await guardedFetch(fetchImpl ?? fetch)(
        `${BASE}/text-to-speech/${encodeURIComponent(voice.voice)}/with-timestamps?output_format=mp3_44100_128`, {
          method: "POST",
          headers: { "content-type": "application/json", "xi-api-key": apiKey },
          body: JSON.stringify(voiceSettings === undefined
            ? { text, model_id: voice.model }
            : { text, model_id: voice.model, voice_settings: voiceSettings }),
        });
      await check(res, voice.model, apiKey);
      const j = (await res.json()) as TimestampsResponse;
      if (!j.audio_base64) throw new Error(`elevenlabs: no audio_base64 in response (${voice.model})`);
      const a = j.alignment;
      const charTimes: CharTime[] | undefined = a?.characters?.map((char, i) => ({
        char, start: a.character_start_times_seconds[i], end: a.character_end_times_seconds[i],
      }));
      return { audio: new Uint8Array(Buffer.from(j.audio_base64, "base64")), format: "mp3", charTimes };
    },
  };
}

export async function listVoices(apiKey: string, fetchImpl?: typeof fetch):
  Promise<{ voice_id: string; name: string; labels: Record<string, string> }[]> {
  const res = await (fetchImpl ?? fetch)(`${BASE}/voices`, { method: "GET", headers: { "xi-api-key": apiKey } });
  await check(res, "voices", apiKey);
  const j = (await res.json()) as { voices?: { voice_id: string; name: string; labels?: Record<string, string> }[] };
  return (j.voices ?? []).map((v) => ({ voice_id: v.voice_id, name: v.name, labels: v.labels ?? {} }));
}
