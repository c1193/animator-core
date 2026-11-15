// core/src/assets: addAssets with an injected fetch (no network).
import { test, expect } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addAssets, fluent3dCandidates, parseAssetId, FLUENT_LICENSE_URL } from "../src/assets/index.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#f3eef8" d="M0 0h32v32H0z"/></svg>';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const MIT = "    MIT License\n\n    Copyright (c) Microsoft Corporation.\n\n    Permission is hereby granted, free of charge, to any person obtaining a copy\n";
const COLLECTIONS: Record<string, unknown> = {
  "fluent-emoji-flat": { name: "Fluent Emoji Flat", author: { name: "Microsoft Corporation", url: "https://github.com/microsoft/fluentui-emoji" }, license: { title: "MIT", spdx: "MIT", url: "https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE" } },
  fluent: { name: "Fluent UI System Icons", author: { name: "Microsoft Corporation" }, license: { title: "MIT", spdx: "MIT", url: "https://x/LICENSE" } },
  copyleft: { name: "Copyleft Icons", author: { name: "Someone" }, license: { title: "GPL", spdx: "GPL-3.0-only", url: "https://x/GPL" } },
};

/** Fake network: routes by URL, records every request. */
function fakeFetch(extra: Record<string, Response | (() => Response)> = {}) {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (extra[url]) { const r = extra[url]!; return typeof r === "function" ? r() : r.clone(); }
    const col = url.match(/\/collections\?prefixes=(.+)$/);
    if (col) {
      const p = decodeURIComponent(col[1]!);
      return Response.json(COLLECTIONS[p] ? { [p]: COLLECTIONS[p] } : {});
    }
    if (url === FLUENT_LICENSE_URL) return new Response(MIT);
    if (/api\.iconify\.design\/[^/]+\/[^/]+\.svg$/.test(url)) {
      return url.includes("/missing.svg") ? new Response("404", { status: 404 }) : new Response(SVG);
    }
    if (url.includes("/Potted%20plant/3D/potted_plant_3d.png")) return new Response(PNG);
    if (url.includes("/Man%20technologist/Default/3D/man_technologist_3d_default.png")) return new Response(PNG);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

const project = () => mkdtempSync(join(tmpdir(), "anim-assets-"));

test("parseAssetId / fluent3dCandidates", () => {
  expect(parseAssetId("fluent-emoji-flat:page-facing-up")).toEqual({ prefix: "fluent-emoji-flat", name: "page-facing-up" });
  expect(() => parseAssetId("nocolon")).toThrow(/bad id/);
  expect(() => parseAssetId("fluent:../../etc")).toThrow(/bad Iconify id/);
  expect(fluent3dCandidates("office-building")[0]).toBe("https://raw.githubusercontent.com/microsoft/fluentui-emoji/main/assets/Office%20building/3D/office_building_3d.png");
  expect(fluent3dCandidates("man-technologist")[1]).toMatch(/Man%20technologist\/Default\/3D\/man_technologist_3d_default\.png$/);
});

test("addAssets: Iconify SVG + Fluent 3D PNG → files, lock (source, license, author, date, sha256), LICENSES-assets.md rows", async () => {
  const dir = project();
  const { f, calls } = fakeFetch();
  const r = await addAssets(dir, ["fluent-emoji-flat:page-facing-up", "fluent:alert-24-regular", "fluent-3d:potted-plant", "fluent-3d:man-technologist"], { fetch: f, today: "2026-11-15" });
  expect(r.added.map((e) => e.id)).toEqual(["fluent-emoji-flat:page-facing-up", "fluent:alert-24-regular", "fluent-3d:potted-plant", "fluent-3d:man-technologist"]);
  expect(readFileSync(join(dir, "assets/icons/fluent-emoji-flat/page-facing-up.svg"), "utf8")).toBe(`${SVG}\n`);
  expect(existsSync(join(dir, "assets/fluent-3d/potted-plant.png"))).toBe(true);
  expect(existsSync(join(dir, "assets/fluent-3d/man-technologist.png"))).toBe(true); // Default/ fallback

  const lock = JSON.parse(readFileSync(join(dir, "assets.lock.json"), "utf8"));
  const e = lock.assets["fluent-emoji-flat:page-facing-up"];
  expect(e).toMatchObject({
    file: "assets/icons/fluent-emoji-flat/page-facing-up.svg",
    source: "https://api.iconify.design/fluent-emoji-flat/page-facing-up.svg",
    license: "MIT", author: "Microsoft Corporation", fetched: "2026-11-15", set: "Fluent Emoji Flat",
  });
  expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
  // the Fluent repo LICENSE is fetched once, verified, and recorded
  expect(lock.licenseChecks["fluent-3d"]).toMatchObject({ url: FLUENT_LICENSE_URL, spdx: "MIT", holder: "Microsoft Corporation", checked: "2026-11-15" });
  expect(calls.filter((u) => u === FLUENT_LICENSE_URL).length).toBe(1);
  expect(lock.assets["fluent-3d:potted-plant"].note).toMatch(/repo LICENSE verified 2026-11-15/);

  const md = readFileSync(join(dir, "LICENSES-assets.md"), "utf8");
  expect(md).toContain("| fluent-emoji-flat:page-facing-up | assets/icons/fluent-emoji-flat/page-facing-up.svg | https://api.iconify.design/fluent-emoji-flat/page-facing-up.svg | MIT");
  expect(md.match(/^\| fluent-3d:potted-plant \|/m)).not.toBeNull();
});

test("addAssets: cached + locked: a second run fetches nothing and appends no duplicate rows", async () => {
  const dir = project();
  const cacheDir = join(dir, "shared-cache");
  const first = fakeFetch();
  await addAssets(dir, ["fluent-emoji-flat:bell"], { fetch: first.f, today: "2026-11-15", cacheDir });
  const second = fakeFetch();
  const r = await addAssets(dir, ["fluent-emoji-flat:bell"], { fetch: second.f, today: "2026-11-16", cacheDir });
  expect(second.calls).toEqual([]);
  expect(r.skipped).toEqual(["fluent-emoji-flat:bell"]);
  const md = readFileSync(join(dir, "LICENSES-assets.md"), "utf8");
  expect(md.split("\n").filter((l) => l.startsWith("| fluent-emoji-flat:bell |")).length).toBe(1);
  // another project sharing the HTTP cache gets the file with zero network
  const other = project();
  const third = fakeFetch();
  await addAssets(other, ["fluent-emoji-flat:bell"], { fetch: third.f, today: "2026-11-16", cacheDir });
  expect(third.calls).toEqual([]);
  expect(existsSync(join(other, "assets/icons/fluent-emoji-flat/bell.svg"))).toBe(true);
});

test("addAssets: refuses non-allowed licenses, missing icons, non-SVG bodies, a changed Fluent LICENSE", async () => {
  const dir = project();
  await expect(addAssets(dir, ["copyleft:thing"], { fetch: fakeFetch().f, today: "2026-11-15" })).rejects.toThrow(/GPL-3.0-only, not in the allowed list/);
  const ok = await addAssets(dir, ["copyleft:thing"], { fetch: fakeFetch().f, today: "2026-11-15", allowLicenses: ["GPL-3.0-only"] });
  expect(ok.added[0]!.license).toBe("GPL-3.0-only");
  await expect(addAssets(project(), ["fluent:missing"], { fetch: fakeFetch().f })).rejects.toThrow(/HTTP 404 \(no such icon\)/);
  await expect(addAssets(project(), ["nope:x"], { fetch: fakeFetch().f })).rejects.toThrow(/no icon set "nope"/);
  const evil = fakeFetch({ "https://api.iconify.design/fluent/evil.svg": () => new Response('<svg><script>x()</script></svg>') });
  await expect(addAssets(project(), ["fluent:evil"], { fetch: evil.f })).rejects.toThrow(/clean <svg>/);
  const changed = fakeFetch({ [FLUENT_LICENSE_URL]: () => new Response("All rights reserved.") });
  await expect(addAssets(project(), ["fluent-3d:potted-plant"], { fetch: changed.f })).rejects.toThrow(/not the expected MIT license/);
  await expect(addAssets(project(), ["fluent-3d:no-such-emoji"], { fetch: fakeFetch().f })).rejects.toThrow(/no Fluent 3D PNG for "no-such-emoji"; tried/);
});
