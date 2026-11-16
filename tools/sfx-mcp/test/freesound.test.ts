import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSearchParams, classifyLicense, fetchFreesound, FREESOUND_DESCRIPTORS, licenseLabel, missingKeyMessage, searchFreesound,
} from "../src/freesound.ts";

const tmp = mkdtempSync(join(tmpdir(), "sfx-fs-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const KEY = "fs-secret-key-123";

interface Call { url: string; headers: Record<string, string> }
function mockFetch(routes: (url: URL) => Response): { f: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    return routes(new URL(url));
  }) as typeof fetch;
  return { f, calls };
}

const SOUND = {
  id: 12345,
  name: "Pencil line on paper",
  tags: ["pencil", "paper", "foley"],
  description: "A single pencil stroke. ".repeat(30),
  license: "Creative Commons 0",
  duration: 0.84,
  avg_rating: 4.2,
  num_ratings: 9,
  num_downloads: 1520,
  username: "someone",
  url: "https://freesound.org/people/someone/sounds/12345/",
  previews: {
    "preview-hq-mp3": "https://cdn.freesound.org/previews/12/12345_1-hq.mp3",
    "preview-lq-mp3": "https://cdn.freesound.org/previews/12/12345_1-lq.mp3",
  },
  brightness: 61.5,
  hardness: 40.1,
  roughness: 22,
  single_event: true,
  pitch_salience: 0.12,
  warmth: null,
};

describe("licenses", () => {
  test("names and Creative Commons URLs both classify", () => {
    expect(classifyLicense("Creative Commons 0")).toBe("cc0");
    expect(classifyLicense("http://creativecommons.org/publicdomain/zero/1.0/")).toBe("cc0");
    expect(classifyLicense("Attribution")).toBe("by");
    expect(classifyLicense("https://creativecommons.org/licenses/by/4.0/")).toBe("by");
    expect(classifyLicense("Attribution NonCommercial")).toBe("nc");
    expect(classifyLicense("http://creativecommons.org/licenses/by-nc/3.0/")).toBe("nc");
    expect(classifyLicense("Sampling+")).toBe("other");
    expect(classifyLicense("http://creativecommons.org/licenses/sampling+/1.0/")).toBe("other");
    expect(classifyLicense(undefined)).toBe("unknown");
  });

  test("labels: the live API's URLs and the documented names read the same way", () => {
    expect(licenseLabel("http://creativecommons.org/publicdomain/zero/1.0/")).toBe("CC0 1.0");
    expect(licenseLabel("https://creativecommons.org/licenses/by/4.0/")).toBe("CC BY 4.0");
    expect(licenseLabel("https://creativecommons.org/licenses/by-nc/4.0/")).toBe("CC BY-NC 4.0");
    expect(licenseLabel("http://creativecommons.org/licenses/sampling+/1.0/")).toBe("Sampling+ 1.0");
    expect(licenseLabel("Attribution")).toBe("CC BY");
    expect(licenseLabel("Creative Commons 0")).toBe("CC0");
  });
});

describe("search", () => {
  test("request: documented endpoint, filter, sort, fields (descriptors included), page size, token header", () => {
    const p = buildSearchParams({ query: "pencil line", maxDuration: 1.2, license: "cc0", sort: "rating_desc", pageSize: 10 });
    expect(p.get("query")).toBe("pencil line");
    expect(p.get("filter")).toBe('duration:[0 TO 1.2] license:"Creative Commons 0"');
    expect(p.get("sort")).toBe("rating_desc");
    expect(p.get("page_size")).toBe("10");
    const fields = p.get("fields")!.split(",");
    for (const f of ["id", "name", "tags", "description", "license", "duration", "avg_rating", "num_ratings",
      "num_downloads", "username", "url", "previews"]) expect(fields).toContain(f);
    for (const d of ["brightness", "hardness", "depth", "roughness", "warmth", "sharpness", "boominess", "single_event"]) {
      expect(fields).toContain(d);
    }
    expect(p.get("token")).toBeNull(); // the key never goes in a URL
  });

  test("defaults: commercial-safe allow-list, 1.5 s, score sort, 15 per page", () => {
    const p = buildSearchParams({ query: "tap" });
    expect(p.get("filter")).toBe('duration:[0 TO 1.5] license:("Creative Commons 0" OR "Attribution")');
    expect(p.get("sort")).toBe("score");
    expect(p.get("page_size")).toBe("15");
    expect(buildSearchParams({ query: "tap", license: "any" }).get("filter")).toBe("duration:[0 TO 1.5]");
  });

  test("response parsing: fields, truncated description, HQ preview, descriptors grouped, license flags", async () => {
    const { f, calls } = mockFetch((u) => {
      expect(u.origin + u.pathname).toBe("https://freesound.org/apiv2/search/");
      return Response.json({ count: 1, next: null, previous: null, results: [SOUND] });
    });
    const res = await searchFreesound({ query: "pencil" }, { fetch: f, apiKey: () => KEY });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers.authorization).toBe(`Token ${KEY}`);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(res.count).toBe(1);
    const s = res.results[0]!;
    expect(s.id).toBe(12345);
    expect(s.previewHqMp3).toBe(SOUND.previews["preview-hq-mp3"]);
    expect(s.description.length).toBeLessThanOrEqual(241);
    expect(s.description.endsWith("…")).toBe(true);
    expect(s).toMatchObject({ license: "Creative Commons 0", licenseClass: "cc0", commercialOk: true, avg_rating: 4.2,
      num_ratings: 9, num_downloads: 1520, username: "someone", duration: 0.84 });
    expect(s.descriptors).toEqual({ brightness: 61.5, hardness: 40.1, roughness: 22, single_event: true, pitch_salience: 0.12 });
    expect(s.attribution).toBe('"Pencil line on paper" by someone (https://freesound.org/people/someone/sounds/12345/), CC0, via Freesound');
  });

  test("a non-commercial result is flagged even if the filter let it through", async () => {
    const { f } = mockFetch(() => Response.json({ count: 1, results: [{ ...SOUND, license: "Attribution NonCommercial" }] }));
    const res = await searchFreesound({ query: "x", license: "any" }, { fetch: f, apiKey: () => KEY });
    expect(res.results[0]!.commercialOk).toBe(false);
    expect(res.results[0]!.licenseClass).toBe("nc");
  });

  test("HTTP errors never echo the key", async () => {
    const { f } = mockFetch(() => new Response(`{"detail":"Invalid token ${KEY}"}`, { status: 401 }));
    const err = await searchFreesound({ query: "x" }, { fetch: f, apiKey: () => KEY }).catch((e: Error) => e);
    expect(String(err)).toContain("401");
    expect(String(err)).not.toContain(KEY);
  });

  test("no key: a clear how-to-get-one error, and no request is made", async () => {
    const { f, calls } = mockFetch(() => Response.json({}));
    const noKey = () => { throw new Error("credentials: file not found: /x/credential/.freesound"); };
    const err = await searchFreesound({ query: "x" }, { fetch: f, apiKey: noKey }).catch((e: Error) => e);
    expect(calls).toHaveLength(0);
    expect(String(err)).toContain("freesound.org/apiv2/apply");
    expect(String(err)).toContain(".freesound");
    expect(missingKeyMessage("/x/credential/.freesound")).toMatch(/register/i);
  });

  test("the descriptor list is the documented flat field names (no ac_ prefix)", () => {
    expect(FREESOUND_DESCRIPTORS.every((d) => !d.startsWith("ac_"))).toBe(true);
  });
});

describe("fetch", () => {
  test("downloads the HQ preview (no auth header to the CDN) and writes an attribution sidecar", async () => {
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);
    const { f, calls } = mockFetch((u) => {
      if (u.hostname === "freesound.org") {
        expect(u.pathname).toBe("/apiv2/sounds/12345/");
        return Response.json(SOUND);
      }
      return new Response(mp3);
    });
    const r = await fetchFreesound({ id: 12345, dir: tmp }, { fetch: f, apiKey: () => KEY, now: () => new Date("2026-11-16T00:00:00Z") });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.headers.authorization).toBe(`Token ${KEY}`);
    expect(calls[1]!.url).toBe(SOUND.previews["preview-hq-mp3"]);
    expect(calls[1]!.headers.authorization).toBeUndefined();
    expect(r.path).toBe(join(tmp, "freesound-12345-pencil-line-on-paper.mp3"));
    expect(new Uint8Array(readFileSync(r.path))).toEqual(mp3);
    expect(existsSync(`${r.path}.json`)).toBe(true);
    const side = JSON.parse(readFileSync(`${r.path}.json`, "utf8"));
    expect(side).toMatchObject({ source: "freesound", id: 12345, license: "Creative Commons 0", licenseClass: "cc0",
      username: "someone", url: SOUND.url, preview: true, fetchedAt: "2026-11-16T00:00:00.000Z" });
    expect(side.attribution).toContain("Pencil line on paper");
  });

  test("rejects a non-integer id", async () => {
    const { f } = mockFetch(() => Response.json({}));
    expect(fetchFreesound({ id: 1.5, dir: tmp }, { fetch: f, apiKey: () => KEY })).rejects.toThrow(/id/);
  });
});
