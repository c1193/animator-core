// The deck's static server (Range, path checks, the live reload client) and `anim deck serve` (build, watch,
// rebuild, reload). Waits poll a condition against a deadline; the only fixed waits are the quiet windows that show
// one edit makes exactly one rebuild, and the gap that lets an ignored write set off a build before a counted one.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { DeckBuild } from "../../src/deck/build.ts";
import { serveDeck } from "../../src/deck/serve.ts";
import { serveDir, type DirServer } from "../../src/deck/server.ts";

const CORE = resolve(import.meta.dir, "../..");
const ROOT = resolve(CORE, "..");
const BASIC = join(CORE, "test/fixtures/deck/basic");
const HTML = "<!doctype html>\n<html><head><title>Site</title></head>\n<body>\n<p>hi</p>\n</body>\n</html>\n";
const bytes = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31 + 7) % 256);
const BASIC_SLIDES = [
  { id: "title", appendix: false }, { id: "points", appendix: false }, { id: "compare", appendix: false },
  { id: "pulse", appendix: false }, { id: "end", appendix: false }, { id: "fig", appendix: true },
];

let work: string;
let site: string;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "deck-serve-"));
  site = join(work, "site");
  mkdirSync(join(site, "media"), { recursive: true });
  writeFileSync(join(site, "data.bin"), bytes);
  writeFileSync(join(site, "media", "clip.mp4"), bytes.slice(0, 64));
  writeFileSync(join(site, "media", "clip.webm"), bytes.slice(0, 64));
  writeFileSync(join(site, "index.html"), HTML);
  writeFileSync(join(work, "secret.txt"), "outside the served folder");
  mkdirSync(join(work, "site-other"));
  writeFileSync(join(work, "site-other", "x.txt"), "a sibling folder whose name starts with the served one");
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** serveDir(site) for one test, stopped afterwards even when the test fails. */
async function withSite(o: { live?: boolean }, fn: (s: DirServer) => Promise<void>): Promise<void> {
  const s = serveDir(site, o);
  try {
    await fn(s);
  } finally {
    await s.stop();
  }
}

const get = (url: string, range?: string) => fetch(url, range === undefined ? {} : { headers: { Range: range } });

/** A request sent as raw bytes, so the path reaches the server exactly as written (fetch normalizes `..`). */
function rawGet(port: number, path: string): Promise<string> {
  return new Promise((done, fail) => {
    const c = connect(port, "127.0.0.1", () => c.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
    let text = "";
    c.on("data", (b) => (text += b));
    c.on("end", () => done(text));
    c.on("error", fail);
  });
}

/** Polls `ok` every 20 ms; fails with `what` after `ms`. */
async function until(what: string, ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await Bun.sleep(20);
  }
}

interface Events { seen: { event: string; data: string }[]; close(): Promise<void> }

/** Opens the live event stream and collects its events. Resolves once the server has registered the stream. */
async function events(base: string): Promise<Events> {
  const res = await fetch(`${base}__deck/events`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toStartWith("text/event-stream");
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  const seen: Events["seen"] = [];
  let buf = "";
  const first = await reader.read(); // the server's opening comment: the stream is registered
  buf += dec.decode(first.value, { stream: true });
  const parse = () => {
    let at: number;
    while ((at = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, at);
      buf = buf.slice(at + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data:")) data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
      }
      if (data.length) seen.push({ event, data: data.join("\n") });
    }
  };
  parse();
  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      parse();
    }
  })().catch(() => {});
  return { seen, close: async () => { await reader.cancel().catch(() => {}); await pump; } };
}

/**
 * A copy of fixtures/deck/basic under `work` (its scene's relative kit import made absolute), with a cache/ folder.
 * Its picture is padded past 128 KiB with bytes after the PNG's end, which readers skip: Bun's copyFile clones a file
 * that large on macOS (APFS), and FSEvents then reports the clone's source, so every build echoes a change in assets/.
 */
function copyDeck(name: string): string {
  const dir = join(work, name);
  cpSync(BASIC, dir, { recursive: true, filter: (src) => !src.startsWith(join(BASIC, "out")) });
  const scene = join(dir, "scenes", "pulse.ts");
  writeFileSync(scene, readFileSync(scene, "utf8").replace('"../../../../../src/deck/index.ts"', JSON.stringify(join(CORE, "src/deck/index.ts"))));
  appendFileSync(join(dir, "assets", "pic.png"), new Uint8Array(200_000));
  mkdirSync(join(dir, "cache"));
  return join(dir, "deck.yaml");
}

const isBuild = (r: DeckBuild | Error | undefined): r is DeckBuild => r !== undefined && !(r instanceof Error);

/**
 * Waits until no build has arrived for `ms` and returns the count; fails when that has not happened within `ms` plus
 * `slack` (a serve that rebuilds for ever never goes quiet).
 */
async function quiet(builds: unknown[], ms: number, slack = 5000): Promise<number> {
  const end = Date.now() + ms + slack;
  let n = builds.length;
  let last = Date.now();
  for (;;) {
    await Bun.sleep(50);
    if (builds.length !== n) [n, last] = [builds.length, Date.now()];
    else if (Date.now() - last >= ms) return n;
    if (Date.now() > end) throw new Error(`no ${ms} ms without a build within ${ms + slack} ms: ${n} builds so far`);
  }
}

test("a Range request gets 206 with exactly those bytes", async () => {
  await withSite({}, async (s) => {
    const res = await get(`${s.url}data.bin`, "bytes=1000-1999");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 1000-1999/4096");
    expect(res.headers.get("content-length")).toBe("1000");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(1000, 2000));
  });
});

test("open-ended and suffix ranges work", async () => {
  await withSite({}, async (s) => {
    const open = await get(`${s.url}data.bin`, "bytes=4000-");
    expect(open.status).toBe(206);
    expect(open.headers.get("content-range")).toBe("bytes 4000-4095/4096");
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(bytes.slice(4000));

    const suffix = await get(`${s.url}data.bin`, "bytes=-10");
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("content-range")).toBe("bytes 4086-4095/4096");
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(bytes.slice(4086));

    // an end past the file is clamped; a suffix longer than the file is the whole file
    const clamped = await get(`${s.url}data.bin`, "bytes=4000-9999");
    expect(clamped.status).toBe(206);
    expect(clamped.headers.get("content-range")).toBe("bytes 4000-4095/4096");
    expect((await clamped.arrayBuffer()).byteLength).toBe(96);
    const whole = await get(`${s.url}data.bin`, "bytes=-5000");
    expect(whole.status).toBe(206);
    expect(whole.headers.get("content-range")).toBe("bytes 0-4095/4096");
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);
  });
});

test("an unsatisfiable range gets 416", async () => {
  await withSite({}, async (s) => {
    for (const range of ["bytes=4096-", "bytes=5000-6000", "bytes=-0", "bytes=10-5"]) {
      const res = await get(`${s.url}data.bin`, range);
      expect([range, res.status]).toEqual([range, 416]);
      expect(res.headers.get("content-range")).toBe("bytes */4096");
      await res.arrayBuffer();
    }
  });
});

test("a plain request gets 200 with Accept-Ranges", async () => {
  await withSite({}, async (s) => {
    const res = await get(`${s.url}data.bin`);
    expect(res.status).toBe(200);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-length")).toBe("4096");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    // a multi-range or non-byte request is not served in parts: the whole file, 200
    for (const range of ["bytes=0-1,5-6", "items=0-1"]) {
      const r = await get(`${s.url}data.bin`, range);
      expect([range, r.status]).toEqual([range, 200]);
      expect((await r.arrayBuffer()).byteLength).toBe(4096);
    }
    const missing = await get(`${s.url}nope.txt`);
    expect(missing.status).toBe(404);
    expect((await get(`${s.url}media`)).status).toBe(404); // a folder is not a file
  });
});

test("paths cannot escape the folder", async () => {
  await withSite({}, async (s) => {
    // fetch and Bun.serve both collapse a literal /../ before the handler sees it, so an escape arrives encoded
    for (const path of ["..%2fsecret.txt", "media%2f..%2f..%2fsecret.txt", "%2e%2e%2fsecret.txt", "..%2fsite-other%2fx.txt"]) {
      const res = await get(`${s.url}${path}`);
      expect([path, res.status]).toEqual([path, 403]);
      expect(await res.text()).not.toContain("outside the served folder");
    }
    const raw = await rawGet(s.port, "/../secret.txt");
    expect(raw).not.toContain("outside the served folder");
    expect(raw).toStartWith("HTTP/1.1 404");
    expect((await get(`${s.url}%E0%A4%A`)).status).toBe(400); // a malformed escape
  });
});

test("mp4 is served as video/mp4", async () => {
  await withSite({}, async (s) => {
    const mp4 = await get(`${s.url}media/clip.mp4`);
    expect(mp4.status).toBe(200);
    expect(mp4.headers.get("content-type")).toBe("video/mp4");
    expect(mp4.headers.get("accept-ranges")).toBe("bytes");
    await mp4.arrayBuffer();
    const part = await get(`${s.url}media/clip.mp4`, "bytes=0-7");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-type")).toBe("video/mp4");
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(0, 8));
    const webm = await get(`${s.url}media/clip.webm`);
    expect(webm.headers.get("content-type")).toBe("video/webm");
    await webm.arrayBuffer();
  });
});

test("live: false serves index.html untouched; live: true appends the reload client", async () => {
  await withSite({}, async (s) => {
    for (const path of ["", "index.html"]) {
      const res = await get(`${s.url}${path}`);
      expect(res.headers.get("content-type")).toStartWith("text/html");
      expect(await res.text()).toBe(HTML);
    }
    expect((await get(`${s.url}__deck/events`)).status).toBe(404);
  });
  await withSite({ live: true }, async (s) => {
    for (const path of ["", "index.html"]) {
      const res = await get(`${s.url}${path}`);
      const body = await res.text();
      expect(res.headers.get("content-length")).toBe(String(Buffer.byteLength(body)));
      expect(body.match(/<script\b/g)).toHaveLength(1);
      const script = /<script>([\s\S]*?)<\/script>\n/.exec(body);
      expect(script).not.toBeNull();
      expect(body.replace(script![0], "")).toBe(HTML); // appended at the end of <body>, nothing else changed
      expect(body.indexOf(script![0])).toBe(HTML.lastIndexOf("</body>"));
      expect(script![1]).toContain('"/__deck/events"');
      expect(() => new Function(script![1]!)).not.toThrow(); // valid JavaScript
    }
    const head = await get(`${s.url}index.html`, "bytes=0-14");
    expect(head.status).toBe(206);
    expect(await head.text()).toBe("<!doctype html>");
    expect(readFileSync(join(site, "index.html"), "utf8")).toBe(HTML); // served injected, never written
  });
});

test("the live event stream carries reload and multi-line error events; stop() ends open streams", async () => {
  const s = serveDir(site, { live: true });
  const ev = await events(s.url);
  const gone = await events(s.url);
  await gone.close(); // a client that went away does not break a broadcast
  s.broadcast("reload");
  s.broadcast("error", "bundle failed:\nline two\r\nline three");
  await until("two events", () => ev.seen.length >= 2);
  expect(ev.seen).toEqual([
    { event: "reload", data: "" },
    { event: "error", data: "bundle failed:\nline two\nline three" },
  ]);
  await s.stop(); // resolves with a stream still open
  await ev.close();
});

test("a change in the deck folder triggers one rebuild and a reload event", async () => {
  const deck = copyDeck("watch");
  const out = join(dirname(deck), "out", "deck");
  const builds: (DeckBuild | Error)[] = [];
  const s = await serveDeck(deck, { onBuild: (r) => builds.push(r) });
  const ev = await events(s.server.url);
  try {
    expect(builds).toEqual([{ dir: out, indexHtml: join(out, "index.html"), slides: BASIC_SLIDES, clips: [], warnings: [] }]);
    expect(await (await get(s.server.url)).text()).toContain("<title>Fixture deck</title>");

    writeFileSync(deck, readFileSync(deck, "utf8").replace("title: Fixture deck", "title: Edited deck"));
    await until("the rebuild", () => builds.length >= 2, 3000);
    await until("the reload event", () => ev.seen.some((e) => e.event === "reload"), 3000);
    expect(builds[1]).toEqual(builds[0]!);
    const html = await (await get(s.server.url)).text();
    expect(html).toContain("<title>Edited deck</title>");
    expect(html).toContain("/__deck/events");

    // out/ and cache/ are not the deck: writing there rebuilds nothing. One edit, one rebuild: nothing more arrives
    // in 6 s, although the rebuild copied the large picture (on macOS an echo in assets/ that is not a change).
    writeFileSync(join(dirname(deck), "out", "note.txt"), "x");
    writeFileSync(join(dirname(deck), "cache", "note.txt"), "x");
    expect(await quiet(builds, 6000)).toBe(2);
    expect(ev.seen.filter((e) => e.event === "reload")).toHaveLength(1);

    // an edit of the copied picture itself is a change, and still one rebuild
    appendFileSync(join(dirname(deck), "assets", "pic.png"), new Uint8Array(1));
    await until("the rebuild for the picture", () => builds.length >= 3, 3000);
    expect(await quiet(builds, 2000)).toBe(3);
    expect(builds.every(isBuild)).toBe(true);
  } finally {
    await ev.close();
    await s.stop();
  }
}, 25000);

test("writes under .git and other top-level dot entries rebuild nothing", async () => {
  const deck = copyDeck("dots");
  const top = dirname(deck);
  mkdirSync(join(top, ".git", "objects"), { recursive: true });
  const builds: (DeckBuild | Error)[] = [];
  const s = await serveDeck(deck, { onBuild: (r) => builds.push(r) });
  try {
    // what `git status` and Finder write: the index replaced through a lock file, a new object folder, .DS_Store
    writeFileSync(join(top, ".git", "index.lock"), "x");
    writeFileSync(join(top, ".git", "index"), "x");
    rmSync(join(top, ".git", "index.lock"));
    mkdirSync(join(top, ".git", "objects", "ab"));
    writeFileSync(join(top, ".git", "objects", "ab", "cdef"), "x");
    writeFileSync(join(top, ".DS_Store"), "x");
    // a build those writes set off would have started within this gap (six times the debounce), before the edit
    await Bun.sleep(1000);
    writeFileSync(deck, readFileSync(deck, "utf8").replace("title: Fixture deck", "title: Dotted deck"));
    await until("the rebuild for the edit", () => builds.length >= 2, 3000);
    expect(await quiet(builds, 2000)).toBe(2);
  } finally {
    await s.stop();
  }
}, 20000);

test("a file in a folder created after serve started triggers a rebuild", async () => {
  const deck = copyDeck("fresh");
  const builds: (DeckBuild | Error)[] = [];
  const s = await serveDeck(deck, { onBuild: (r) => builds.push(r) });
  try {
    const dir = join(dirname(deck), "fresh", "deeper");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "note.txt"), "one");
    await until("the rebuild for the new folder", () => builds.length >= 2, 3000);
    const n = await quiet(builds, 2000);
    // Bun 1.3.11 does not watch inside a folder made after the watch started: serve watches again when one appears
    writeFileSync(join(dir, "note.txt"), "two");
    await until("the rebuild for the edit inside it", () => builds.length > n, 3000);
    expect(await quiet(builds, 2000)).toBe(n + 1);
    expect(builds.every(isBuild)).toBe(true);
  } finally {
    await s.stop();
  }
}, 20000);

test("a rebuild reads an edited scene's texts afresh", async () => {
  const deck = copyDeck("texts");
  const builds: (DeckBuild | Error)[] = [];
  const s = await serveDeck(deck, { onBuild: (r) => builds.push(r) });
  try {
    const bundle = join(dirname(deck), "out", "deck", "bundle.js");
    expect(/"Pulse one": ?\["Pulse", ?" ", ?"one"\]/.test(readFileSync(bundle, "utf8"))).toBe(true);
    const scene = join(dirname(deck), "scenes", "pulse.ts");
    writeFileSync(scene, readFileSync(scene, "utf8").replace('"Pulse one"', '"Pulse fresh"'));
    await until("the rebuild", () => builds.length >= 2, 10000); // a fresh bun process per build: slow under load
    expect(isBuild(builds[1])).toBe(true);
    // the segments come from the scene's `texts` as the build imports it: a cached module would still say "Pulse one"
    const text = readFileSync(bundle, "utf8");
    expect(/"Pulse fresh": ?\["Pulse", ?" ", ?"fresh"\]/.test(text)).toBe(true);
    expect(/"Pulse one": ?\[/.test(text)).toBe(false);
  } finally {
    await s.stop();
  }
}, 20000);

test("a broken edit keeps the last good build and sends an error event", async () => {
  const deck = copyDeck("broken");
  const good = readFileSync(deck, "utf8");
  const builds: (DeckBuild | Error)[] = [];
  const s = await serveDeck(deck, { onBuild: (r) => builds.push(r) });
  const ev = await events(s.server.url);
  try {
    writeFileSync(deck, good.replace("layout: bullets", "layout: nope").replace("title: Fixture deck", "title: Broken deck"));
    await until("the failed rebuild", () => builds.length >= 2, 3000);
    const err = builds[1];
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('"nope"');
    await until("the error event", () => ev.seen.some((e) => e.event === "error"), 3000);
    expect(ev.seen).toEqual([{ event: "error", data: (err as Error).message }]);
    // still the last good build, with the reload client
    const res = await get(s.server.url);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Fixture deck</title>");
    expect(html).toContain("/__deck/events");
    expect((await get(`${s.server.url}bundle.js`)).status).toBe(200);

    // fixed again: a good build and a reload
    writeFileSync(deck, good.replace("title: Fixture deck", "title: Fixed deck"));
    await until("the good rebuild", () => builds.length >= 3, 3000);
    expect(isBuild(builds[2])).toBe(true);
    await until("the reload event", () => ev.seen.some((e) => e.event === "reload"), 3000);
    expect(await (await get(s.server.url)).text()).toContain("<title>Fixed deck</title>");
  } finally {
    await ev.close();
    await s.stop();
  }
}, 20000);

test("a deck that does not build is an error, and nothing is served", async () => {
  const deck = copyDeck("never");
  writeFileSync(deck, readFileSync(deck, "utf8").replace("layout: bullets", "layout: nope"));
  const builds: (DeckBuild | Error)[] = [];
  await expect(serveDeck(deck, { onBuild: (r) => builds.push(r) })).rejects.toThrow('"nope"');
  expect(builds).toEqual([]);
}, 20000);

test("serve gives a narrated deck its audio folder at voice/; what narrate writes there rebuilds nothing; any Host is answered", async () => {
  const dir = join(work, "voice");
  const audio = join(dir, "narration", "en");
  mkdirSync(audio, { recursive: true }); // a folder made after serve started would count as a change, once
  const deck = join(dir, "deck.yaml");
  writeFileSync(deck, 'meta:\n  title: Voiced deck\n  aspect: "16:9"\n  lang: en\n  narration: { lang: en }\nslides:\n' +
    "  - id: one\n    layout: statement\n    text: One\n    notes: |-\n      Hold 1: [calm] The first words.\n");
  const builds: (DeckBuild | Error)[] = [];
  const s = await serveDeck(deck, { onBuild: (r) => builds.push(r) });
  try {
    const none = await get(`${s.server.url}voice/manifest.json`);
    expect(none.status).toBe(404);
    await none.text();
    // what a narrate run writes: a clip, the manifest and the listen page
    writeFileSync(join(audio, "one-h1-0a1b2c3d.mp3"), bytes);
    writeFileSync(join(audio, "manifest.json"), JSON.stringify({ "one/1": { file: "one-h1-0a1b2c3d.mp3" } }));
    writeFileSync(join(audio, "listen.html"), "<!doctype html><title>listen</title>");
    const m = await get(`${s.server.url}voice/manifest.json`);
    expect(m.status).toBe(200);
    expect(m.headers.get("cache-control")).toBe("no-store");
    expect(await m.json()).toEqual({ "one/1": { file: "one-h1-0a1b2c3d.mp3" } });
    const clip = await get(`${s.server.url}voice/one-h1-0a1b2c3d.mp3`, "bytes=0-9");
    expect(clip.status).toBe(206);
    expect(clip.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await clip.arrayBuffer())).toEqual(bytes.slice(0, 10));
    expect(await quiet(builds, 2000)).toBe(1);
    // the editing server checks no Host and takes any method, as before
    expect((await fetch(s.server.url, { headers: { Host: "evil.example" } })).status).toBe(200);
    expect((await fetch(s.server.url, { method: "POST" })).status).toBe(200);
    // an edit of the deck still rebuilds
    writeFileSync(deck, readFileSync(deck, "utf8").replace("text: One", "text: Two"));
    await until("the rebuild", () => builds.length >= 2, 10000);
    expect(builds.every(isBuild)).toBe(true);
  } finally {
    await s.stop();
  }
}, 30000);

/** `bun core/src/cli/anim.ts deck serve …` from the animationTool root; resolves with the first stdout line. */
async function startServe(...args: string[]) {
  const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", "deck", "serve", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const reader = p.stdout.getReader();
  const dec = new TextDecoder();
  let out = "";
  while (!out.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    out += dec.decode(value, { stream: true });
  }
  reader.releaseLock();
  return { p, url: out.split("\n")[0]!, stderr: () => new Response(p.stderr).text() };
}

test("anim deck serve prints the URL, serves the deck and exits 0 on SIGINT", async () => {
  const deck = copyDeck("cli");
  for (const watch of [true, false]) {
    const { p, url, stderr } = await startServe(deck, ...(watch ? [] : ["--no-watch"]));
    try {
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
      const html = await (await get(url)).text();
      expect(html).toContain("<title>Fixture deck</title>");
      expect(html.includes("/__deck/events")).toBe(watch);
      expect((await get(`${url}__deck/events`)).status).toBe(watch ? 200 : 404);
    } finally {
      p.kill("SIGINT");
    }
    expect(await p.exited).toBe(0);
    expect(await stderr()).toContain("5 slides + 1 in the appendix");
  }

  const usage = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, "core/src/cli/anim.ts", "deck", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const [stderr, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
    return { code, stderr };
  };
  expect((await usage("serve")).stderr).toContain("serve: missing <deck.yaml>");
  for (const port of ["70000", "-1", "x", "1.5"]) {
    const r = await usage("serve", deck, `--port=${port}`);
    expect([port, r.code]).toEqual([port, 2]);
    expect(r.stderr).toContain("--port must be an integer from 0 to 65535");
  }
  expect((await usage("serve", deck, "--out", join(work, "x"))).stderr).toContain("--out is for build");
  expect((await usage("build", deck, "--port", "1")).stderr).toContain("--port is for serve, present and script-edit");
  expect((await usage("build", deck, "--no-watch")).stderr).toContain("--no-watch is for serve");
  const help = await Bun.spawn([process.execPath, "core/src/cli/anim.ts", "deck", "--help"], { cwd: ROOT, stdout: "pipe" });
  expect(await new Response(help.stdout).text()).toContain("anim deck serve <deck.yaml> [--port N] [--no-watch]");
}, 30000);
