// `anim deck serve`: build the deck, serve the build with serveDir and, while editing, rebuild on every change in
// the deck folder and reload the open page. Node code.
// Bun 1.3.11 (Linux): the recursive watch reports a folder created after it started, but not the files later written
// inside it. So an event that names a folder starts a fresh recursive watch, which takes the new folder in.
import { statSync, watch, type FSWatcher } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { DeckBuild } from "./build.ts";
import { serveDir, type DirServer } from "./server.ts";

const CORE = resolve(import.meta.dir, "../..");
const BUILD = pathToFileURL(join(import.meta.dir, "build.ts")).href;
const DEBOUNCE_MS = 150;
/** Top-level folders of the deck dir that are output, not deck: the build writes out/, media encodes cache/. */
const IGNORED = new Set(["out", "cache"]);

/**
 * One buildDeck in a fresh `bun` process. Bun caches every import()ed module for the life of the process, so an
 * in-process rebuild would read a scene's `texts` as they were at the first build. The child prints the DeckBuild
 * as JSON on its last stdout line, or exits 2 with the message on stderr. It runs in core/, so no bunfig.toml or .env
 * of the caller's working folder reaches it (as bundle() in build.ts).
 */
async function build(deck: string, out: string): Promise<DeckBuild | Error> {
  const code = `const { buildDeck } = await import(${JSON.stringify(BUILD)});
try {
  process.stdout.write("\\n" + JSON.stringify(await buildDeck(${JSON.stringify(deck)}, ${JSON.stringify(out)})) + "\\n");
} catch (e) {
  process.stderr.write(e instanceof Error ? e.message : String(e));
  process.exit(2);
}`;
  try {
    const p = Bun.spawn([process.execPath, "-e", code], { cwd: CORE, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exit] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (exit !== 0) return new Error(stderr.trim() || `deck build exited with code ${exit}`);
    return JSON.parse(stdout.trim().split("\n").pop()!) as DeckBuild;
  } catch (e) {
    return new Error(`deck build process: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function serveDeck(
  deckPath: string,
  o: { port?: number; watch?: boolean; onBuild?(r: DeckBuild | Error): void } = {},
): Promise<{ server: DirServer; stop(): Promise<void> }> {
  const deck = resolve(deckPath);
  const deckDir = dirname(deck);
  const out = join(deckDir, "out", "deck");
  const first = await build(deck, out);
  if (first instanceof Error) throw first;
  o.onBuild?.(first);
  const live = o.watch !== false;
  const server = serveDir(first.dir, { port: o.port, live });
  if (!live) return { server, stop: () => server.stop() };

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let running: Promise<void> | undefined;

  /** Builds until no change arrived during the last build: never two at once, one more for any change meanwhile. */
  const loop = async () => {
    while (pending && !stopped) {
      pending = false;
      const r = await build(deck, out);
      if (stopped) break;
      o.onBuild?.(r);
      if (r instanceof Error) server.broadcast("error", r.message);
      else server.broadcast("reload");
    }
    running = undefined;
  };
  const kick = () => {
    timer = undefined;
    if (stopped) return;
    pending = true;
    running ??= loop();
  };

  const isDir = (path: string) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const failed = (e: unknown) => server.broadcast("error", `watching ${deckDir} failed: ${e instanceof Error ? e.message : String(e)}`);
  let watcher: FSWatcher;
  /** A recursive watch of the deck folder. An event that names a folder hands over to a fresh watch (rearm). */
  const arm = (): FSWatcher => {
    const w = watch(deckDir, { recursive: true }, (_event, name) => {
      const rel = name === null ? undefined : String(name);
      const top = rel?.split(/[\\/]/)[0];
      if (top !== undefined && IGNORED.has(top)) return;
      if (rel !== undefined && isDir(join(deckDir, rel))) rearm();
      clearTimeout(timer);
      timer = setTimeout(kick, DEBOUNCE_MS);
    });
    w.on("error", failed);
    return w;
  };
  /** The new watch first, then the old one closed: nothing goes unwatched in between (a change seen twice is one build). */
  const rearm = () => {
    if (stopped) return;
    try {
      const next = arm();
      watcher.close();
      watcher = next;
    } catch (e) {
      failed(e);
    }
  };
  try {
    watcher = arm();
  } catch (e) {
    await server.stop();
    throw e;
  }

  return {
    server,
    async stop() {
      stopped = true;
      watcher.close();
      clearTimeout(timer);
      await running;
      await server.stop();
    },
  };
}
