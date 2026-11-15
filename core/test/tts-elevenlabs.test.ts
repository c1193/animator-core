import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VoiceRef } from "../src/spec/types.ts";
import { RetryableError } from "../src/tts/types.ts";
import { createElevenLabsProvider, listVoices } from "../src/tts/elevenlabs.ts";
import { getProvider } from "../src/tts/registry.ts";
import { synthesizeCached } from "../src/tts/cache.ts";
import { readCredential } from "../src/credentials.ts";

const LIVE = process.env.ANIMTOOL_LIVE === "1";
const KEY = "unit-test-eleven-key-SECRET";
const V: VoiceRef = { provider: "elevenlabs", model: "eleven_v4", voice: "voice123" };
const CRED_FIXTURE = new URL("./fixtures/cred/", import.meta.url).pathname; // has .gemini-key only

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "anim-eleven-"));
  dirs.push(d);
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Call { url: string; init: RequestInit }
type FakeFetch = typeof fetch & { calls: Call[] };
function fakeFetch(respond: (c: Call) => Response): FakeFetch {
  const calls: Call[] = [];
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(input), init: init ?? {} };
    calls.push(c);
    return respond(c);
  };
  return Object.assign(f, { calls }) as unknown as FakeFetch;
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const MP3_BYTES = [0xff, 0xfb, 0x90, 0x44, 0x00];
const ALIGN = {
  characters: ["ส", "ว", "ั"],
  character_start_times_seconds: [0, 0.1, 0.2],
  character_end_times_seconds: [0.1, 0.2, 0.3],
};
const okBody = (alignment: unknown = ALIGN) => ({
  audio_base64: Buffer.from(MP3_BYTES).toString("base64"),
  alignment,
  normalized_alignment: { characters: ["x"], character_start_times_seconds: [9], character_end_times_seconds: [9] },
});
const bodyOf = (c: Call) => JSON.parse(String(c.init.body));
const header = (c: Call, name: string) => new Headers(c.init.headers).get(name);

async function withEnv<T>(credDir: string, fetchImpl: typeof fetch | undefined, fn: () => Promise<T>): Promise<T> {
  const prevDir = process.env.ANIMTOOL_CREDENTIAL_DIR;
  const prevFetch = globalThis.fetch;
  process.env.ANIMTOOL_CREDENTIAL_DIR = credDir;
  if (fetchImpl) globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    if (prevDir === undefined) delete process.env.ANIMTOOL_CREDENTIAL_DIR;
    else process.env.ANIMTOOL_CREDENTIAL_DIR = prevDir;
    globalThis.fetch = prevFetch;
  }
}

test("POSTs /with-timestamps as mp3_44100_128 with the key in xi-api-key, never the URL", async () => {
  const f = fakeFetch(() => json(200, okBody()));
  await createElevenLabsProvider(KEY, f).synthesize("สวั", V);
  expect(f.calls.length).toBe(1);
  const c = f.calls[0];
  expect(c.url).toContain("api.elevenlabs.io/v1/text-to-speech/voice123/with-timestamps");
  expect(c.url).toContain("output_format=mp3_44100_128");
  expect(c.url).not.toContain(KEY);
  expect(c.init.method).toBe("POST");
  expect(header(c, "xi-api-key")).toBe(KEY);
});

test("body is {text, model_id}; voice_settings only when voice.options.voice_settings is set; style is not spoken", async () => {
  const f = fakeFetch(() => json(200, okBody()));
  const p = createElevenLabsProvider(KEY, f);
  await p.synthesize("สวั", { ...V, style: "calm" });
  expect(bodyOf(f.calls[0])).toEqual({ text: "สวั", model_id: "eleven_v4" });
  const vs = { stability: 0.4, similarity_boost: 0.8 };
  await p.synthesize("สวั", { ...V, options: { voice_settings: vs } });
  expect(bodyOf(f.calls[1])).toEqual({ text: "สวั", model_id: "eleven_v4", voice_settings: vs });
});

test("decodes audio_base64 as mp3; alignment (not normalized_alignment) becomes charTimes", async () => {
  const f = fakeFetch(() => json(200, okBody()));
  const r = await createElevenLabsProvider(KEY, f).synthesize("สวั", V);
  expect(r.format).toBe("mp3");
  expect([...r.audio]).toEqual(MP3_BYTES);
  expect(r.charTimes?.length).toBe(3);
  expect(r.charTimes![1]).toEqual({ char: "ว", start: 0.1, end: 0.2 });
});

test("null alignment gives no charTimes rather than a crash", async () => {
  const f = fakeFetch(() => json(200, okBody(null)));
  const r = await createElevenLabsProvider(KEY, f).synthesize("สวั", V);
  expect(r.charTimes).toBeUndefined();
});

test("429 and 5xx reject with RetryableError carrying the status and the server's Retry-After", async () => {
  for (const status of [429, 500, 502, 503]) {
    const f = fakeFetch(() => json(status, { detail: { status: "too_many_concurrent_requests", message: "busy" } }));
    await expect(createElevenLabsProvider(KEY, f).synthesize("สวั", V)).rejects.toBeInstanceOf(RetryableError);
    const g = fakeFetch(() => new Response(JSON.stringify({ detail: "busy" }), { status, headers: { "retry-after": "3" } }));
    const err = (await createElevenLabsProvider(KEY, g).synthesize("สวั", V).then(() => null, (e: unknown) => e)) as RetryableError;
    expect(err).toBeInstanceOf(RetryableError);
    expect(err.status).toBe(status);
    expect(err.retryAfterMs).toBe(3000);
  }
  const noHeader = fakeFetch(() => json(429, { detail: "slow down" }));
  const err = (await createElevenLabsProvider(KEY, noHeader).synthesize("สวั", V).then(() => null, (e: unknown) => e)) as RetryableError;
  expect(err.retryAfterMs).toBeUndefined();
});

test("other non-2xx rejects with a plain Error naming status + message, with the key scrubbed", async () => {
  const f = fakeFetch(() => json(401, { detail: { status: "invalid_api_key", message: `Invalid key ${KEY}` } }));
  const err = await createElevenLabsProvider(KEY, f).synthesize("สวั", V).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(RetryableError);
  const msg = String(err);
  expect(msg).toContain("401");
  expect(msg).toContain("invalid_api_key");
  expect(msg).not.toContain(KEY);
});

test("listVoices GETs /v1/voices and returns {voice_id, name, labels}", async () => {
  const f = fakeFetch(() => json(200, {
    voices: [
      { voice_id: "a1", name: "Ann", labels: { accent: "thai" }, category: "premade", extra: 1 },
      { voice_id: "b2", name: "Bob", labels: {} },
    ],
  }));
  const voices = await listVoices(KEY, f);
  expect(voices).toEqual([
    { voice_id: "a1", name: "Ann", labels: { accent: "thai" } },
    { voice_id: "b2", name: "Bob", labels: {} },
  ]);
  const c = f.calls[0];
  expect(c.url).toBe("https://api.elevenlabs.io/v1/voices");
  expect(c.init.method ?? "GET").toBe("GET");
  expect(header(c, "xi-api-key")).toBe(KEY);
});

test("registry: elevenlabs reads its credential lazily and only its own file", async () => {
  await withEnv(CRED_FIXTURE, undefined, async () => {
    const p = getProvider(V); // no .elevenlabs in the fixture dir: must not throw yet
    expect(p.name).toBe("elevenlabs");
    const err = await p.synthesize("สวั", V).then(() => null, (e: unknown) => e);
    expect(String(err)).toMatch(/\.elevenlabs/);
    expect(String(err)).not.toContain("test-gemini-123");
  });
});

test("registry: elevenlabs sends the key from credential/.elevenlabs", async () => {
  const dir = tmp();
  writeFileSync(join(dir, ".elevenlabs"), "API_KEY=test-eleven-456\n");
  const f = fakeFetch(() => json(200, okBody()));
  await withEnv(dir, f, async () => {
    const r = await getProvider(V).synthesize("สวั", V);
    expect(r.charTimes?.length).toBe(3);
  });
  expect(f.calls.length).toBe(1);
  expect(header(f.calls[0], "xi-api-key")).toBe("test-eleven-456");
});

test.skipIf(!LIVE)("live: ElevenLabs synthesizes Thai with per-character timestamps", async () => {
  const model = process.env.ANIMTOOL_EL_MODEL ?? "eleven_v4";
  const voices = await listVoices(readCredential("elevenlabs").apiKey);
  expect(voices.length).toBeGreaterThan(0);
  const voice: VoiceRef = { provider: "elevenlabs", model, voice: voices[0].voice_id };
  const text = "สวัสดีครับ ยินดีต้อนรับ";
  const dir = mkdtempSync(join(tmpdir(), "anim-live-eleven-")); // kept on purpose: samples are listened to
  const r = await synthesizeCached(getProvider(voice), text, voice, {}, dir);
  console.log(`live elevenlabs: model=${model} voice=${voices[0].name} (${voices[0].voice_id}) ` +
    `duration=${r.duration.toFixed(3)}s chars=${r.charTimes?.length} wav=${r.wavPath}`);
  expect(r.duration).toBeGreaterThan(0.3);
  expect(r.charTimes?.map((c) => c.char).join("")).toBe(text);
  expect(r.charTimes?.length).toBe(text.length);
}, 120_000);

test("network-level fetch failure is retryable", async () => {
  const boom = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  await expect(createElevenLabsProvider("k", boom).synthesize("สวัสดี", { provider: "elevenlabs", model: "eleven_v4", voice: "x" }))
    .rejects.toBeInstanceOf(RetryableError);
});
