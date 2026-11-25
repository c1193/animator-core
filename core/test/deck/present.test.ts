// `anim deck present` and the server under it: the built deck at /, a narrated deck's audio folder at /voice/ (its
// manifest never cached), byte ranges, paths that try to leave either folder, the Host check, the port, and the CLI.
// Nothing here reads a key or reaches the network: the only voice is the fake one, narrate gets a fake provider and a
// fetch that throws, and the CLI runs with an empty credential folder. No test binds the default port.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { narrate } from "../../src/deck/narration/narrate.ts";
import type { Manifest } from "../../src/deck/narration/script.ts";
import { presentDeck, type Presenting } from "../../src/deck/serve.ts";
import { createFakeProvider } from "../../src/tts/fake.ts";
import { stageNarrated } from "./narration/stage.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const bytes = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31 + 7) % 256);
const CLIP = "welcome-h1-0a1b2c3d.mp3";
/** A one-slide English deck; `narration` is its meta.narration (the script is then its own notes), undefined for none. */
const deckYaml = (narration: string | undefined) => `meta:
  title: Present test
  aspect: "16:9"
  lang: en
${narration === undefined ? "" : `  narration: ${narration}\n`}slides:
  - id: welcome
    layout: statement
    text: One tap for the whole garden
    notes: |-
      Hold 1: [warm] Welcome to the garden.
`;

let work: string;
/** A deck folder with a stand-in build in out/deck (index.html, a clip) and an audio folder with one mp3. */
let deck: string;
let audio: string;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "deck-present-"));
  deck = join(work, "deck.yaml");
  writeFileSync(deck, deckYaml("{ lang: en }"));
  const out = join(work, "out", "deck");
  mkdirSync(join(out, "media"), { recursive: true });
  writeFileSync(join(out, "index.html"), "<!doctype html><title>stand-in build</title>");
  writeFileSync(join(out, "media", "clip.mp4"), bytes.slice(0, 64));
  audio = join(work, "narration", "en");
  mkdirSync(audio, { recursive: true });
  writeFileSync(join(audio, CLIP), bytes);
  writeFileSync(join(work, "secret.txt"), "not part of the deck");
  for (const d of ["out/deck-x", "narration/en-x"]) {
    mkdirSync(join(work, d), { recursive: true });
    writeFileSync(join(work, d, "secret.txt"), "a neighbour whose name begins with a served folder's");
  }
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** presentDeck on the stand-in build (no build run) on a free port, stopped afterwards even when the test fails. */
async function withPresent(fn: (p: Presenting, base: string) => Promise<void>, deckPath = deck): Promise<void> {
  const p = await presentDeck(deckPath, { port: 0, build: false });
  try {
    await fn(p, `http://127.0.0.1:${p.server.port}`);
  } finally {
    await p.stop();
  }
}

/** One GET written byte for byte on a socket: fetch would tidy the path, and this one also sets its own Host. */
function raw(port: number, path: string, host = `127.0.0.1:${port}`): Promise<string> {
  return new Promise((done, fail) => {
    const c = connect(port, "127.0.0.1", () => c.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
    let text = "";
    c.on("data", (b) => (text += b));
    c.on("end", () => done(text));
    c.on("error", fail);
  });
}

/** A port that was free a moment ago. */
function freePort(): number {
  const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const port = s.port!;
  s.stop(true);
  return port;
}

test("the build at /, the audio folder at /voice/; manifest.json is no-store, and missing until narrate writes it", async () => {
  rmSync(join(audio, "manifest.json"), { force: true });
  await withPresent(async (p, base) => {
    expect(p.url).toBe(`http://localhost:${p.server.port}/`);
    expect(p.voice).toBe(audio);
    const index = await fetch(`${base}/`);
    expect(index.status).toBe(200);
    expect(await index.text()).toContain("<title>stand-in build</title>");
    expect(index.headers.get("cache-control")).toBe("no-cache");
    const missing = await fetch(`${base}/voice/manifest.json`);
    expect(missing.status).toBe(404);
    await missing.text();
    const entries = { "welcome/1": { file: CLIP } };
    writeFileSync(join(audio, "manifest.json"), JSON.stringify(entries));
    const m = await fetch(`${base}/voice/manifest.json`);
    expect(m.status).toBe(200);
    expect(m.headers.get("cache-control")).toBe("no-store");
    expect(m.headers.get("content-type")).toStartWith("application/json");
    expect(await m.json()).toEqual(entries);
    const clip = await fetch(`${base}/voice/${CLIP}`);
    expect(clip.headers.get("cache-control")).toBe("no-cache"); // only the manifest changes under an open page
    await clip.arrayBuffer();
    for (const path of ["/voice/", "/voice", "/media", "/media/nope.mp4", "/manifest.json"]) {
      const r = await fetch(`${base}${path}`);
      expect([path, r.status]).toEqual([path, 404]);
      await r.text();
    }
    for (const method of ["POST", "PUT", "DELETE"]) expect([method, (await fetch(`${base}/`, { method })).status]).toEqual([method, 405]);
    expect((await fetch(`${base}/`, { method: "HEAD" })).status).toBe(200);
  });
});

test("only localhost or 127.0.0.1 at the server's own port is answered as Host", async () => {
  await withPresent(async (p, base) => {
    const port = p.server.port;
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      const r = await fetch(`${base}/`, { headers: { Host: host } });
      expect([host, r.status]).toEqual([host, 200]);
      await r.text();
    }
    // a page of another site whose name points at 127.0.0.1 (DNS rebinding) sends that name; so does any other port
    for (const host of [`evil.example:${port}`, "evil.example", `localhost:${port + 1}`, `127.0.0.1:${port + 1}`, "localhost", `0.0.0.0:${port}`]) {
      for (const path of ["/", `/voice/${CLIP}`]) {
        const r = await fetch(`${base}${path}`, { headers: { Host: host } });
        expect([host, path, r.status]).toEqual([host, path, 403]);
        const body = await r.text();
        expect(body).not.toContain("stand-in build");
        expect(body.length).toBeLessThan(100);
      }
    }
    expect((await raw(port, "/", "evil.example")).slice(0, 12)).toBe("HTTP/1.1 403");
    expect((await raw(port, "/", `localhost:${port}`)).slice(0, 12)).toBe("HTTP/1.1 200");
  });
});

test("clips and videos come in byte ranges: 206 for a span, 416 past the end", async () => {
  await withPresent(async (_p, base) => {
    const mp3 = `${base}/voice/${CLIP}`;
    const whole = await fetch(mp3);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("audio/mpeg");
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);
    const part = await fetch(mp3, { headers: { Range: "bytes=100-199" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 100-199/4096");
    expect(part.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(100, 200));
    const tail = await fetch(mp3, { headers: { Range: "bytes=-10" } });
    expect(tail.status).toBe(206);
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.slice(4086));
    const past = await fetch(mp3, { headers: { Range: "bytes=5000-" } });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe("bytes */4096");
    const mp4 = await fetch(`${base}/media/clip.mp4`, { headers: { Range: "bytes=0-7" } });
    expect(mp4.status).toBe(206);
    expect(mp4.headers.get("content-type")).toBe("video/mp4");
    expect(new Uint8Array(await mp4.arrayBuffer())).toEqual(bytes.slice(0, 8));
  });
});

test("paths cannot leave either folder", async () => {
  await withPresent(async (p, base) => {
    // fetch and Bun.serve tidy a plain /../ away before the server sees it: an escape has to come percent-encoded
    for (const path of [
      "/..%2fsecret.txt", "/media%2f..%2f..%2fsecret.txt", "/%2e%2e%2fsecret.txt", "/..%2fdeck-x%2fsecret.txt",
      "/voice/..%2fsecret.txt", "/voice/..%2fen-x%2fsecret.txt", "/voice/..%2f..%2fdeck.yaml", "/voice/..%2f..%2fout%2fdeck%2findex.html",
    ]) {
      const r = await fetch(`${base}${path}`);
      expect([path, r.status]).toEqual([path, 403]);
      const t = await r.text();
      expect(t).not.toContain("not part of the deck");
      expect(t).not.toContain("a neighbour");
      expect(t).not.toContain("Welcome to the garden");
    }
    for (const path of ["/../secret.txt", "/voice/../../secret.txt", "/voice/../../deck.yaml"]) {
      const r = await raw(p.server.port, path);
      expect([path, r.slice(0, 12)]).toEqual([path, "HTTP/1.1 404"]);
      expect(r).not.toContain("not part of the deck");
      expect(r).not.toContain("Welcome to the garden");
    }
    expect((await fetch(`${base}/%E0%A4%A`)).status).toBe(400); // a malformed escape
    expect((await fetch(`${base}/a%00.js`)).status).toBe(400);
    const nul = await fetch(`${base}/voice/x%00.mp3`);
    expect(nul.status).toBe(400);
    expect(await nul.text()).not.toContain(work); // not Bun's error page, which names the folder
  });
});

test("the port: the one given, else meta.narration.port; a port in use is an error that says so", async () => {
  const own = join(work, "own-port");
  mkdirSync(join(own, "out", "deck"), { recursive: true });
  writeFileSync(join(own, "out", "deck", "index.html"), "<!doctype html><title>own port</title>");
  const port = freePort();
  writeFileSync(join(own, "deck.yaml"), deckYaml(`{ lang: en, port: ${port} }`));
  const p = await presentDeck(join(own, "deck.yaml"), { build: false });
  try {
    expect(p.server.port).toBe(port);
    expect(p.url).toBe(`http://localhost:${port}/`);
    expect(p.voice).toBe(join(own, "narration", "en")); // the default folder, though it does not exist
    const taken = await presentDeck(join(own, "deck.yaml"), { build: false }).then(() => "listened", (e: Error) => e.message);
    expect(taken).toStartWith(`cannot listen on 127.0.0.1:${port} `);
    expect(taken).toContain("Give another --port");
    // the port given beats meta.narration.port: had the deck's own port won, this would try the taken one and throw
    const given = await presentDeck(join(own, "deck.yaml"), { port: 0, build: false });
    try {
      expect(given.server.port).toBeGreaterThan(0);
      expect(given.server.port).not.toBe(port);
    } finally {
      await given.stop();
    }
  } finally {
    await p.stop();
  }
});

test("a deck without meta.narration is presented as built, with nothing at /voice/; --no-build without a build is an error", async () => {
  const plain = join(work, "plain");
  mkdirSync(join(plain, "out", "deck"), { recursive: true });
  writeFileSync(join(plain, "out", "deck", "index.html"), "<!doctype html><title>plain</title>");
  writeFileSync(join(plain, "deck.yaml"), deckYaml(undefined));
  await withPresent(async (p, base) => {
    expect(p.voice).toBeUndefined();
    expect(await (await fetch(`${base}/`)).text()).toContain("<title>plain</title>");
    expect((await fetch(`${base}/voice/manifest.json`)).status).toBe(404);
    expect((await fetch(`${base}/`, { headers: { Host: "evil.example" } })).status).toBe(403);
  }, join(plain, "deck.yaml"));

  const unbuilt = join(work, "unbuilt");
  mkdirSync(unbuilt);
  writeFileSync(join(unbuilt, "deck.yaml"), deckYaml("{ lang: en }"));
  const err = await presentDeck(join(unbuilt, "deck.yaml"), { port: 0, build: false }).then(() => null, (e: Error) => e.message);
  expect(err).toBe(`no built deck in ${join(unbuilt, "out", "deck")}: leave out --no-build, so the deck is built first`);
});

/** `bun core/src/cli/anim.ts deck …` from the animationTool root with an empty credential folder. */
function spawnAnim(args: string[], keys: string) {
  return Bun.spawn([process.execPath, "core/src/cli/anim.ts", "deck", ...args], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, ANIMTOOL_CREDENTIAL_DIR: keys },
  });
}

test("anim deck present builds the narrated fixture, serves it silent before narrate and its clips after, one stdout line, exit 0 on SIGINT", async () => {
  const staged = await stageNarrated();
  let p: ReturnType<typeof spawnAnim> | undefined;
  try {
    const keys = join(staged.dir, "no-keys"); // empty: nothing in this test may need a key
    mkdirSync(keys);
    p = spawnAnim(["present", staged.deck, "--port", "0"], keys);
    const reader = p.stdout.getReader();
    const dec = new TextDecoder();
    let stdout = "";
    try {
      while (!stdout.includes("\n")) {
        const { value, done } = await reader.read();
        if (done) break;
        stdout += dec.decode(value, { stream: true });
      }
      const url = stdout.split("\n")[0]!;
      expect(url).toMatch(/^http:\/\/localhost:\d+\/$/);
      const base = url.replace("localhost", "127.0.0.1");
      const port = Number(new URL(url).port);

      // built afresh into out/deck, with the narration runtime; no audio folder was made, and nothing was asked of a voice
      const html = await (await fetch(base)).text();
      expect(html).toContain("<title>Narrated fixture</title>");
      expect(readFileSync(join(staged.dir, "out", "deck", "bundle.js"), "utf8")).toContain("deck-narration-style");
      expect(existsSync(join(staged.dir, "narration"))).toBe(false);
      const none = await fetch(`${base}voice/manifest.json`);
      expect(none.status).toBe(404);
      await none.text();
      expect((await fetch(base, { headers: { Host: `evil.example:${port}` } })).status).toBe(403);

      // narrate while the deck is presented (fake voice): the next manifest request gets the new one, and its clips play
      const lines: string[] = [];
      const noFetch = (async () => { throw new Error("no request may leave this test"); }) as unknown as typeof fetch;
      const code = await narrate(staged.deck, {}, { out: (l) => lines.push(l), err: (l) => lines.push(l), provider: createFakeProvider(), credentialDir: keys, fetch: noFetch });
      if (code !== 0) console.log(lines.join("\n"));
      expect(code).toBe(0);
      const m = await fetch(`${base}voice/manifest.json`);
      expect(m.status).toBe(200);
      expect(m.headers.get("cache-control")).toBe("no-store");
      const manifest = (await m.json()) as Manifest;
      expect(Object.keys(manifest)).toContain("welcome/1");
      const mp3 = await fetch(`${base}voice/${manifest["welcome/1"]!.file}`, { headers: { Range: "bytes=0-1" } });
      expect(mp3.status).toBe(206);
      expect(mp3.headers.get("content-type")).toBe("audio/mpeg");
      await mp3.arrayBuffer();
    } finally {
      p.kill("SIGINT");
    }
    expect(await p.exited).toBe(0);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      stdout += dec.decode(value, { stream: true });
    }
    expect(stdout.trim().split("\n")).toHaveLength(1); // the URL, and no line per request
    const stderr = await new Response(p.stderr).text();
    expect(stderr).toContain("anim deck present: 4 slides + 1 in the appendix");
    expect(stderr).toContain(`anim deck present: no manifest.json in ${join(staged.dir, "narration", "th")} yet`);
  } finally {
    // whichever assertion failed: present has stopped before its folder goes
    if (p && p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
    await p?.exited;
    staged.dispose();
  }
}, 120_000);

test("anim deck present: its usage line and options, and their errors", async () => {
  const keys = join(work, "no-keys");
  mkdirSync(keys, { recursive: true });
  const run = async (...args: string[]) => {
    const p = spawnAnim(args, keys);
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, stdout, stderr };
  };
  const help = await run("--help");
  expect(help.stdout).toContain("anim deck present <deck.yaml> [--port N] [--no-build]");
  const unbuilt = join(work, "cli-unbuilt");
  mkdirSync(unbuilt, { recursive: true });
  writeFileSync(join(unbuilt, "deck.yaml"), deckYaml("{ lang: en }"));
  for (const [args, says] of [
    [["present"], "present: missing <deck.yaml>"],
    [["present", deck, "--port", "x"], "--port must be an integer from 0 to 65535"],
    [["present", deck, "--out", join(work, "x")], "--out is for build and check (present builds into <deck dir>/out/deck)"],
    [["present", deck, "--no-watch"], "--no-watch is for serve"],
    [["serve", deck, "--no-build"], "--no-build is for present"],
    [["build", deck, "--port", "1"], "--port is for serve, present and script-edit"],
    [["present", join(unbuilt, "deck.yaml"), "--no-build", "--port", "0"], "anim deck present: no built deck in"],
  ] as const) {
    const r = await run(...args);
    expect([args, r.code]).toEqual([args, 2]);
    expect(r.stderr).toContain(says);
  }
  expect(existsSync(join(work, "x"))).toBe(false);
}, 30_000);
