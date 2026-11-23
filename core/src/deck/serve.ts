// `anim deck serve`: build the deck, serve the build with serveDir and, while editing, rebuild on every change in
// the deck folder and reload the open page. Node code.
// Bun 1.3.11 (Linux): the recursive watch reports a folder created after it started, but not the files later written
// inside it. So an event that names a folder starts a fresh recursive watch, which takes the new folder in.
// Bun 1.3.11 (macOS): copyFile clones a file above 128 KiB (APFS clonefile), and FSEvents reports the clone's source as
// changed. Each build copies the deck's pictures out of the deck folder, so without changed() below every rebuild set
// off the next one, for ever.
import { statSync, watch, type FSWatcher } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { DeckBuild } from "./build.ts";
import { serveDir, type DirServer } from "./server.ts";

const CORE = resolve(import.meta.dir, "../..");
const BUILD = pathToFileURL(join(import.meta.dir, "build.ts")).href;
const DEBOUNCE_MS = 150;
/**
 * Top-level folders of the deck dir that are output, not deck: the build writes out/, media encodes cache/. A top-level
 * name that starts with a dot (.git, .DS_Store) is not deck either.
 */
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
  const live = o.watch !== false;
  // The first build reads every file whose ctime is before `since`: the next millisecond, begun before it starts.
  const since = Date.now() + 1;
  await Bun.sleep(1);

  let server: DirServer | undefined; // up once the first build is in: a change counted before then waits for it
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
      if (r instanceof Error) server!.broadcast("error", r.message);
      else server!.broadcast("reload");
    }
    running = undefined;
  };
  const kick = () => {
    timer = undefined;
    if (stopped) return;
    pending = true;
    if (server) running ??= loop();
  };

  /** Each path's ctime when an event last counted as a change for it. */
  const seen = new Map<string, number>();
  /**
   * Whether an event for `rel` is a change, and whether `rel` is now a folder. Every write, rename or chmod moves a
   * file's ctime, a clone of it does not: an event whose path still has the ctime it had at its last counted change
   * (never counted: a ctime from before the first build) changes nothing, as every build since then started after
   * that ctime was read. A gone path is a change. A ctime with no fraction of a millisecond may come from a coarse
   * filesystem (HFS+, FAT), where two writes can share one; such a ctime is always a change. Those cannot clone.
   */
  const changed = (rel: string): { change: boolean; dir: boolean } => {
    let st;
    try {
      st = statSync(join(deckDir, rel));
    } catch {
      seen.delete(rel);
      return { change: true, dir: false };
    }
    if (!Number.isInteger(st.ctimeMs) && st.ctimeMs <= (seen.get(rel) ?? since)) return { change: false, dir: false };
    seen.set(rel, st.ctimeMs);
    return { change: true, dir: st.isDirectory() };
  };
  const failed = (e: unknown) => server?.broadcast("error", `watching ${deckDir} failed: ${e instanceof Error ? e.message : String(e)}`);
  let watcher: FSWatcher | undefined;
  /** A recursive watch of the deck folder. An event that names a new folder hands over to a fresh watch (rearm). */
  const arm = (): FSWatcher => {
    const w = watch(deckDir, { recursive: true }, (_event, name) => {
      const rel = name === null ? undefined : String(name);
      const top = rel?.split(/[\\/]/)[0];
      if (top !== undefined && (IGNORED.has(top) || top.startsWith("."))) return;
      if (rel !== undefined) {
        const c = changed(rel);
        if (!c.change) return;
        if (c.dir) rearm();
      }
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
      watcher?.close();
      watcher = next;
    } catch (e) {
      failed(e);
    }
  };

  // The watch starts before the first build: a change during that build gives one more build after it, and the watch
  // is running when serveDeck returns (Bun 1.3.11, macOS: a change made within ~20 ms of watch() can go unreported).
  // A watch that cannot start is reported after the build, whose error (a deck folder that is not there) comes first.
  let unwatched: unknown;
  if (live) {
    try {
      watcher = arm();
    } catch (e) {
      unwatched = e;
    }
  }
  const first = await build(deck, out);
  if (first instanceof Error || unwatched !== undefined) {
    stopped = true;
    watcher?.close();
    clearTimeout(timer);
    throw first instanceof Error ? first : unwatched;
  }
  o.onBuild?.(first);
  const s = serveDir(first.dir, { port: o.port, live });
  server = s;
  if (pending) running ??= loop();

  return {
    server: s,
    async stop() {
      stopped = true;
      watcher?.close();
      clearTimeout(timer);
      await running;
      await s.stop();
    },
  };
}
