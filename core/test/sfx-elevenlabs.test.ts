// ElevenLabs sound-generation provider. Fake fetch only (the live test is opt-in: ANIMTOOL_LIVE=1).
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RetryableError } from "../src/tts/types.ts";
import { SfxRetryableError, type SfxRequest } from "../src/sfx/types.ts";
import { createElevenLabsSfxProvider, getSfxProvider, parseRetryAfter } from "../src/sfx/elevenlabs.ts";
import { generateSfxCached, SFX_MODEL } from "../src/sfx/generate.ts";
import { probeDuration } from "../src/audio/probe.ts";

const LIVE = process.env.ANIMTOOL_LIVE === "1";
const KEY = "unit-test-eleven-sfx-key-SECRET";
const CRED_FIXTURE = new URL("./fixtures/cred/", import.meta.url).pathname; // has .gemini-key only
const REQ: SfxRequest = { model: SFX_MODEL, prompt: "soft ding", duration: 1.5, influence: 0.4 };

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "anim-sfx-eleven-"));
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
const MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0x00, 0x01]);
const mp3 = () => new Response(MP3, { status: 200, headers: { "content-type": "audio/mpeg" } });
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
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

test("POSTs /v1/sound-generation as mp3_44100_128 with the key in xi-api-key, never the URL", async () => {
  const f = fakeFetch(mp3);
  await createElevenLabsSfxProvider(KEY, f).generate(REQ);
  expect(f.calls.length).toBe(1);
  const c = f.calls[0]!;
  expect(c.url).toBe("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128");
  expect(c.init.method).toBe("POST");
  expect(header(c, "xi-api-key")).toBe(KEY);
  expect(header(c, "content-type")).toBe("application/json");
});

test("body is {text, duration_seconds, prompt_influence, model_id}; duration_seconds only when set", async () => {
  const f = fakeFetch(mp3);
  const p = createElevenLabsSfxProvider(KEY, f);
  await p.generate(REQ);
  expect(bodyOf(f.calls[0]!)).toEqual({ text: "soft ding", duration_seconds: 1.5, prompt_influence: 0.4, model_id: SFX_MODEL });
  await p.generate({ ...REQ, duration: undefined, influence: 0 });
  expect(bodyOf(f.calls[1]!)).toEqual({ text: "soft ding", prompt_influence: 0, model_id: SFX_MODEL });
});

test("returns the response body bytes as is (raw mp3, not base64 JSON)", async () => {
  const r = await createElevenLabsSfxProvider(KEY, fakeFetch(mp3)).generate(REQ);
  expect([...r.audio]).toEqual([...MP3]);
});

test("an empty 200 body is an error", async () => {
  const f = fakeFetch(() => new Response(new Uint8Array(0), { status: 200 }));
  await expect(createElevenLabsSfxProvider(KEY, f).generate(REQ)).rejects.toThrow(/empty/);
});

test("429 and 5xx reject with a retryable error that carries Retry-After (seconds) when the server sends it", async () => {
  for (const status of [429, 500, 502, 503]) {
    const f = fakeFetch(() => json(status, { detail: { status: "busy", message: "try later" } }, { "retry-after": "3" }));
    const err = await createElevenLabsSfxProvider(KEY, f).generate(REQ).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(RetryableError);
    expect(err).toBeInstanceOf(SfxRetryableError);
    expect((err as SfxRetryableError).retryAfterMs).toBe(3000);
    expect((err as SfxRetryableError).status).toBe(status); // 429 gets the larger retry budget
    expect(String(err)).toContain(String(status));
  }
  const noHeader = fakeFetch(() => json(429, { detail: "slow down" }));
  const err = await createElevenLabsSfxProvider(KEY, noHeader).generate(REQ).then(() => null, (e: unknown) => e);
  expect((err as SfxRetryableError).retryAfterMs).toBeUndefined();
});

test("parseRetryAfter: delta-seconds, HTTP-date (never negative), junk -> undefined", () => {
  const now = Date.parse("2026-11-15T10:00:00Z");
  expect(parseRetryAfter("2", now)).toBe(2000);
  expect(parseRetryAfter("0.5", now)).toBe(500);
  expect(parseRetryAfter("Sun, 15 Nov 2026 10:00:07 GMT", now)).toBe(7000);
  expect(parseRetryAfter("Sun, 15 Nov 2026 09:59:00 GMT", now)).toBe(0);
  expect(parseRetryAfter(null, now)).toBeUndefined();
  expect(parseRetryAfter("soon", now)).toBeUndefined();
  expect(parseRetryAfter("-3", now)).toBeUndefined();
});

test("other non-2xx rejects with a plain Error naming status + message, with the key scrubbed", async () => {
  const f = fakeFetch(() => json(401, { detail: { status: "invalid_api_key", message: `Invalid key ${KEY}` } }));
  const err = await createElevenLabsSfxProvider(KEY, f).generate(REQ).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(RetryableError);
  const msg = String(err);
  expect(msg).toContain("401");
  expect(msg).toContain("invalid_api_key");
  expect(msg).not.toContain(KEY);
  const raw = fakeFetch(() => new Response(`bad request for ${KEY}`, { status: 400 }));
  const e2 = await createElevenLabsSfxProvider(KEY, raw).generate(REQ).then(() => null, (e: unknown) => e);
  expect(String(e2)).toContain("400");
  expect(String(e2)).not.toContain(KEY);
});

test("network-level fetch failure is retryable", async () => {
  const boom = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  await expect(createElevenLabsSfxProvider(KEY, boom).generate(REQ)).rejects.toBeInstanceOf(RetryableError);
});

test("a connection dropped while reading the 200 body is retryable", async () => {
  const f = fakeFetch(() => new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array([0xff, 0xfb])); c.error(new Error("socket hang up")); },
  }), { status: 200 }));
  await expect(createElevenLabsSfxProvider(KEY, f).generate(REQ)).rejects.toBeInstanceOf(RetryableError);
});

test("getSfxProvider reads the elevenlabs credential lazily, on the first generate only", async () => {
  await withEnv(CRED_FIXTURE, undefined, async () => {
    const p = getSfxProvider(); // no .elevenlabs in the fixture dir: must not throw yet
    const err = await p.generate(REQ).then(() => null, (e: unknown) => e);
    expect(String(err)).toMatch(/\.elevenlabs/);
    expect(String(err)).not.toContain("test-gemini-123");
  });
});

test("getSfxProvider sends the key from credential/.elevenlabs", async () => {
  const dir = tmp();
  writeFileSync(join(dir, ".elevenlabs"), "API_KEY=test-eleven-sfx-789\n");
  const f = fakeFetch(mp3);
  await withEnv(dir, f, async () => {
    await getSfxProvider().generate(REQ);
  });
  expect(f.calls.length).toBe(1);
  expect(header(f.calls[0]!, "xi-api-key")).toBe("test-eleven-sfx-789");
});

test.skipIf(!LIVE)("live: ElevenLabs generates a 0.5 s sound, cached as 48 kHz stereo wav", async () => {
  const dir = mkdtempSync(join(tmpdir(), "anim-live-sfx-")); // kept on purpose: samples are listened to
  const wav = await generateSfxCached(getSfxProvider(), { model: SFX_MODEL, prompt: "single soft UI click", duration: 0.5, influence: 0.4 }, dir);
  const d = await probeDuration(wav);
  console.log(`live sfx: ${wav} (${d.toFixed(3)} s)`);
  expect(d).toBeGreaterThan(0.3);
  expect(d).toBeLessThan(1.5);
}, 120_000);
