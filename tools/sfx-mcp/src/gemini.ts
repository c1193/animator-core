// Gemini generateContent with inline audio and a strict JSON response schema
// (key from core readCredential("gemini"), sent only in x-goog-api-key).
import { parseRetryAfter, RetryableError, withRetry, type RetryOpts } from "../../../core/src/util/retry.ts";

const API = "https://generativelanguage.googleapis.com/v1beta";

/**
 * The ear. Measured 2026-11-16 on a 0.25 s 264 -> 120 Hz sine glide vs a pink-noise burst (2 runs each):
 * gemini-3.8-flash (the repo's ASR model) heard BOTH as "a muted wooden tap" (glide vocalLike 1.5, below the noise's
 * 2.5); gemini-3.1-pro-preview heard the glide as a gulp-like pitch drop (vocalLike 9/6, tonal 5/7, gulp negative in
 * both runs) and the burst as a noise thud (vocalLike 1, tonal 2). A 4x slowed copy helped neither. So: pro.
 */
export const DEFAULT_EAR_MODEL = "gemini-3.1-pro-preview";

export interface GeminiDeps {
  fetch?: typeof fetch;
  /** returns the API key or throws */
  apiKey: () => string;
  retry?: RetryOpts;
}

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

const scrub = (s: string, k: string) => (k ? s.split(k).join("***") : s);

function errorText(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string; status?: string } };
    if (j.error?.message) return j.error.status ? `${j.error.status}: ${j.error.message}` : j.error.message;
  } catch { /* raw text */ }
  return body;
}

/** The model's JSON answer (text parts that are not thoughts, code fences stripped). */
export function parseJsonAnswer(resp: unknown): unknown {
  const j = resp as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] };
  const text = (j.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought && p.text).map((p) => p.text).join("").trim();
  if (!text) throw new Error(`empty answer (finishReason=${j.candidates?.[0]?.finishReason ?? "none"})`);
  const body = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(body);
}

/**
 * One generateContent call returning parsed JSON. 429/5xx/network, an empty answer and unparseable JSON are retried
 * (core withRetry); anything else throws. The key never appears in an error.
 */
export async function generateJson(deps: GeminiDeps, model: string, parts: Part[], schema: object, temperature: number): Promise<unknown> {
  const apiKey = deps.apiKey();
  const body = JSON.stringify({
    contents: [{ role: "user", parts }],
    generationConfig: { temperature, responseMimeType: "application/json", responseSchema: schema },
  });
  return withRetry(async () => {
    let res: Response;
    try {
      res = await (deps.fetch ?? fetch)(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": apiKey }, body,
      });
    } catch (e) {
      throw new RetryableError(`gemini: network error: ${scrub(e instanceof Error ? e.message : String(e), apiKey)}`);
    }
    if (!res.ok) {
      const msg = `gemini: HTTP ${res.status} (${model}): ${scrub(errorText(await res.text()), apiKey).slice(0, 400)}`;
      if (res.status === 429 || res.status >= 500) {
        throw new RetryableError(msg, { status: res.status, retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) });
      }
      throw new Error(msg);
    }
    try {
      return parseJsonAnswer(await res.json());
    } catch (e) {
      throw new RetryableError(`gemini: unusable answer (${model}): ${scrub(e instanceof Error ? e.message : String(e), apiKey)}`);
    }
  }, { retries: 3, ...deps.retry });
}
