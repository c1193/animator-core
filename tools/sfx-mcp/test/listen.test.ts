import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeWav } from "../src/audio.ts";
import { generateJson, parseJsonAnswer } from "../src/gemini.ts";
import { listen, normalizeRun, summarize, SCORE_KEYS } from "../src/listen.ts";
import { noiseBurst, sineGlide } from "./helpers/signals.ts";

const tmp = mkdtempSync(join(tmpdir(), "sfx-listen-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const KEY = "gm-secret-777";
const NEG = ["a rising sine sweep 'piew'", "a gulp or swallowing sound"];

function geminiReply(obj: unknown, fenced = false): Response {
  const text = fenced ? "```json\n" + JSON.stringify(obj) + "\n```" : JSON.stringify(obj);
  return Response.json({ candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text }] } }] });
}

function mockGemini(answers: unknown[]) {
  const bodies: Record<string, any>[] = [], urls: string[] = [], headers: Record<string, string>[] = [];
  let i = 0;
  const f = (async (url: string, init?: RequestInit) => {
    urls.push(String(url));
    headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
    bodies.push(JSON.parse(String(init?.body)));
    return geminiReply(answers[i++ % answers.length], i % 2 === 0);
  }) as typeof fetch;
  return { f, bodies, urls, headers };
}

const ANSWER = (fit: number, vocal: number, negs: string[] = []) => ({
  description: "a short falling tone, like a cartoon gulp", sources: ["a person swallowing", "a slide whistle"],
  fit, annoyance: 7, vocalLike: vocal, tonal: 9, matchesNegative: negs,
});

describe("gemini call", () => {
  test("request shape: model URL, key header only, inline audio, JSON schema, temperature", async () => {
    const m = mockGemini([{ ok: 1 }]);
    const out = await generateJson({ fetch: m.f, apiKey: () => KEY }, "gemini-x", [{ text: "hi" }], { type: "OBJECT" }, 1);
    expect(out).toEqual({ ok: 1 });
    expect(m.urls[0]).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
    expect(m.urls[0]).not.toContain(KEY);
    expect(m.headers[0]!["x-goog-api-key"]).toBe(KEY);
    expect(m.bodies[0]!.generationConfig).toEqual({ temperature: 1, responseMimeType: "application/json", responseSchema: { type: "OBJECT" } });
  });

  test("answer parsing skips thought parts and code fences", () => {
    expect(parseJsonAnswer({ candidates: [{ content: { parts: [{ text: "x", thought: true }, { text: "```json\n{\"a\":2}\n```" }] } }] })).toEqual({ a: 2 });
    expect(() => parseJsonAnswer({ candidates: [] })).toThrow(/empty/);
  });

  test("a 400 is not retried and its message hides the key", async () => {
    let calls = 0;
    const f = (async () => { calls++; return new Response(JSON.stringify({ error: { message: `bad key ${KEY}`, status: "INVALID_ARGUMENT" } }), { status: 400 }); }) as unknown as typeof fetch;
    const err = await generateJson({ fetch: f, apiKey: () => KEY }, "m", [], {}, 1).catch((e: Error) => e);
    expect(calls).toBe(1);
    expect(String(err)).toContain("INVALID_ARGUMENT");
    expect(String(err)).not.toContain(KEY);
  });

  test("a 503 and a garbled answer are retried", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      if (calls === 1) return new Response("down", { status: 503 });
      if (calls === 2) return Response.json({ candidates: [{ content: { parts: [{ text: "not json" }] } }] });
      return geminiReply({ fine: true });
    }) as unknown as typeof fetch;
    const out = await generateJson({ fetch: f, apiKey: () => KEY, retry: { sleep: async () => {} } }, "m", [], {}, 1);
    expect(out).toEqual({ fine: true });
    expect(calls).toBe(3);
  });
});

describe("answers", () => {
  test("normalizeRun clamps scores and keeps only listed negatives (case-insensitive)", () => {
    const r = normalizeRun({ description: "d", sources: ["s"], fit: 14, annoyance: 0, vocalLike: "6", tonal: 5.6,
      matchesNegative: ["A GULP OR SWALLOWING SOUND", "something else"] }, NEG, false);
    expect(r).toMatchObject({ fit: 10, annoyance: 1, vocalLike: 6, tonal: 6, matchesNegative: ["a gulp or swallowing sound"] });
    expect(() => normalizeRun({ fit: 3 }, NEG, false)).toThrow(/description/);
  });

  test("agreement: per-score deltas, negatives in both runs vs any run", () => {
    const s = summarize([normalizeRun(ANSWER(3, 8, [NEG[1]!]), NEG, false), normalizeRun(ANSWER(4, 5, [NEG[1]!, NEG[0]!]), NEG, false)], SCORE_KEYS);
    expect(s.mean).toEqual({ fit: 3.5, annoyance: 7, vocalLike: 6.5, tonal: 9 });
    expect(s.agreement.deltas.vocalLike).toBe(3);
    expect(s.agreement.maxDelta).toBe(3);
    expect(s.agreement.agree).toBe(false);
    expect(s.matchesNegative).toEqual({ both: [NEG[1]!], any: [NEG[1]!, NEG[0]!] });
  });
});

describe("listen", () => {
  test("two runs, audio sent as a padded wav, cached by file + prompt", async () => {
    const p = join(tmp, "glide.wav");
    await writeWav(p, [sineGlide(264, 120, 0.25)]);
    const m = mockGemini([ANSWER(2, 8, [NEG[1]!]), ANSWER(3, 7, [NEG[1]!])]);
    const deps = { fetch: m.f, apiKey: () => KEY, cacheDir: join(tmp, "cache") };
    const r = await listen({ path: p, brief: "a soft paper tap", negatives: NEG }, deps);
    expect(m.bodies).toHaveLength(2);
    const parts = m.bodies[0]!.contents[0].parts;
    expect(parts[0].text).toContain("BRIEF: a soft paper tap");
    expect(parts[0].text).toContain(NEG[0]);
    expect(parts[0].text).toContain("2 times"); // a short sound is played twice
    expect(parts[1].inlineData.mimeType).toBe("audio/wav");
    const wav = Buffer.from(parts[1].inlineData.data, "base64");
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    const schema = m.bodies[0]!.generationConfig.responseSchema;
    expect(schema.propertyOrdering[0]).toBe("description"); // described before it is scored
    expect(schema.properties.matchesNegative.items.enum).toEqual(NEG);
    expect(m.bodies[0]!.generationConfig.temperature).toBeGreaterThan(0); // two independent runs, not one repeated
    expect(r.runs).toHaveLength(2);
    expect(r.mean.vocalLike).toBe(7.5);
    expect(r.matchesNegative.both).toEqual([NEG[1]!]);
    expect(r.cached).toEqual([false, false]);

    const again = await listen({ path: p, brief: "a soft paper tap", negatives: NEG }, deps);
    expect(m.bodies).toHaveLength(2); // no new call
    expect(again.cached).toEqual([true, true]);
    expect(again.mean).toEqual(r.mean);

    await listen({ path: p, brief: "a different brief", negatives: NEG }, deps);
    expect(m.bodies).toHaveLength(4); // the prompt is part of the key
  });

  test("a long sound is played once; a silent file is an error", async () => {
    const p = join(tmp, "long.wav");
    await writeWav(p, [noiseBurst(2.0)]);
    const m = mockGemini([ANSWER(5, 1)]);
    const r = await listen({ path: p, brief: "b" }, { fetch: m.f, apiKey: () => KEY, cacheDir: join(tmp, "c2") });
    expect(r.presentation.repeats).toBe(1);
    const s = join(tmp, "silent.wav");
    await writeWav(s, [new Float32Array(4800)]);
    expect(listen({ path: s, brief: "b" }, { fetch: m.f, apiKey: () => KEY, cacheDir: join(tmp, "c2") })).rejects.toThrow(/silent/);
  });
});
