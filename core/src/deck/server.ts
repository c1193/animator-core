// The deck's own static server: one folder on 127.0.0.1, with byte ranges (a <video> or <audio> seeks through them),
// more folders under URL prefixes (a narrated deck's clips at /voice/), for `anim deck serve` a live mode that pushes
// reload and error events to the open page, and for `anim deck present` a Host check.
// Node code. Bun.serve answering `new Response(Bun.file(path))` ignores Range (200 and the whole file, measured on
// Bun 1.3.11), so every file goes through respond(), which slices it.
import { join, resolve, sep } from "node:path";

export interface DirServer { port: number; url: string; stop(): Promise<void>; broadcast(event: "reload" | "error", data?: string): void }

export interface ServeOptions {
  /** 0 or absent: any free port */
  port?: number;
  /** the reload client in index.html and the event stream it listens to (`anim deck serve`) */
  live?: boolean;
  /**
   * More folders, each served under its URL prefix, which starts and ends with "/" ({ "/voice/": <audio folder> }),
   * with the same inside-the-folder check as the main one. A folder that does not exist (yet) answers 404. The
   * manifest.json at a mounted folder's top is served no-store: narrate rewrites it while a page is open.
   */
  mounts?: Record<string, string>;
  /**
   * For presenting: a request is answered only when its Host header names this server, localhost:<port> or
   * 127.0.0.1:<port> (else 403), and only for GET and HEAD (else 405). A site that re-points its own name at
   * 127.0.0.1 (DNS rebinding) gets requests the browser counts as same-origin, sent with no Origin header; their
   * Host is still that site's name, and that is how they are refused.
   */
  hostCheck?: boolean;
}

const EVENTS = "/__deck/events";
/** Set explicitly so a clip is never served with a guessed type. */
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg" };

/**
 * Appended to index.html in live mode. `reload` reloads the page (the player puts it back on the same slide and hold
 * from the URL hash); `error` shows the failed rebuild's message over the deck, which stays the last good build.
 * EventSource fires its own "error" (a plain Event) when the connection drops: only a MessageEvent is ours.
 */
const LIVE_CLIENT = `<script>
(() => {
  const events = new EventSource("${EVENTS}");
  events.addEventListener("reload", () => location.reload());
  events.addEventListener("error", (e) => {
    if (!(e instanceof MessageEvent)) return;
    let box = document.getElementById("deck-live-error");
    if (!box) {
      box = document.createElement("pre");
      box.id = "deck-live-error";
      box.style.cssText = "position:fixed;left:32px;right:32px;bottom:32px;z-index:2147483647;margin:0;padding:24px 32px;" +
        "max-height:60vh;overflow:auto;white-space:pre-wrap;font:28px/1.4 monospace;color:#ffffff;background:#a31515;border-radius:8px";
      document.body.append(box);
    }
    box.textContent = "Rebuild failed: still showing the last good build.\\n" + e.data;
  });
})();
</script>
`;

/** The live client goes right before the last </body>, or at the end when there is none. */
function withLiveClient(html: string): string {
  const at = html.lastIndexOf("</body>");
  return at < 0 ? html + LIVE_CLIENT : html.slice(0, at) + LIVE_CLIENT + html.slice(at);
}

/**
 * A `Range` header against a body of `size` bytes: the inclusive byte span, "unsatisfiable", or undefined when the
 * header is not one plain byte range (absent, another unit, several ranges, malformed), which a server may ignore:
 * the whole body is sent.
 */
function parseRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | undefined {
  const m = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return undefined;
  const a = m[1]!;
  const b = m[2]!;
  if (a === "") {
    const n = Number(b);
    return n === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  const end = b === "" ? size - 1 : Number(b);
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end: Math.min(end, size - 1) };
}

/** `body` (a file or the live index.html) as 200, 206 or 416, by the request's Range. */
function respond(req: Request, body: Blob, type: string, cache = "no-cache"): Response {
  const headers: Record<string, string> = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": cache };
  const range = parseRange(req.headers.get("range"), body.size);
  if (range === undefined) return new Response(body, { headers });
  if (range === "unsatisfiable") return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${body.size}` } });
  const { start, end } = range;
  return new Response(body.slice(start, end + 1, type), {
    status: 206,
    headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${body.size}` },
  });
}

const text = (status: number, body: string) => new Response(body, { status });

export function serveDir(dir: string, o: ServeOptions = {}): DirServer {
  const root = resolve(dir);
  const index = join(root, "index.html");
  const live = o.live === true;
  const enc = new TextEncoder();
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const mounts = Object.entries(o.mounts ?? {}).map(([prefix, folder]) => {
    if (!/^\/[^/].*\/$/.test(prefix)) throw new Error(`serveDir: a mount's URL prefix starts and ends with "/", got "${prefix}"`);
    const top = resolve(folder);
    return { prefix, root: top, manifest: join(top, "manifest.json") };
  });
  /** Hosts a request may name under hostCheck: filled in once the port is known (port 0 picks one). */
  const hosts = new Set<string>();

  /** One server-sent event stream per open page; `retry` makes a page whose server restarted reconnect within a second. */
  const openEvents = (req: Request): Response => {
    server.timeout(req, 0); // no idle timeout: the stream is quiet until the next build
    let ctrl: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
        clients.add(c);
        c.enqueue(enc.encode(": deck events\nretry: 1000\n\n"));
      },
      cancel() {
        clients.delete(ctrl);
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: o.port ?? 0,
    async fetch(req) {
      if (o.hostCheck) {
        if (!hosts.has(req.headers.get("host") ?? "")) return text(403, "forbidden");
        if (req.method !== "GET" && req.method !== "HEAD") return text(405, "only GET and HEAD");
      }
      let path: string;
      try {
        path = decodeURIComponent(new URL(req.url).pathname);
      } catch {
        return text(400, "bad request");
      }
      // a NUL makes Bun.file throw (a 500 whose page names the folder)
      if (path.includes("\0")) return text(400, "bad request");
      if (live && path === EVENTS) return openEvents(req);
      const mount = mounts.find((m) => path.startsWith(m.prefix));
      const [top, rel] = mount ? [mount.root, path.slice(mount.prefix.length - 1)] : [root, path];
      // the check of core/src/check/run.ts: the resolved file must lie inside its folder
      const file = resolve(top, `.${rel.endsWith("/") ? `${rel}index.html` : rel}`);
      if (!file.startsWith(top + sep)) return text(403, "forbidden");
      const f = Bun.file(file);
      if (!(await f.exists())) return text(404, "not found"); // a folder does not "exist" either
      const type = TYPES[file.slice(file.lastIndexOf(".")).toLowerCase()] ?? f.type;
      if (live && file === index) return respond(req, new Blob([withLiveClient(await f.text())]), type);
      return respond(req, f, type, file === mount?.manifest ? "no-store" : "no-cache");
    },
  });
  for (const h of ["localhost", "127.0.0.1"]) hosts.add(`${h}:${server.port}`);

  return {
    port: server.port!,
    url: `http://127.0.0.1:${server.port}/`,
    broadcast(event, data = "") {
      const lines = data.split(/\r\n|\r|\n/).map((l) => `data: ${l}\n`).join("");
      const chunk = enc.encode(`event: ${event}\n${lines}\n`);
      for (const c of clients) {
        try {
          c.enqueue(chunk);
        } catch {
          clients.delete(c); // that page went away
        }
      }
    },
    // The force stop drops the event streams with their sockets. Closing a stream's controller first and stopping in
    // the same tick leaves server.stop(true) pending forever (Bun 1.3.11, with two or more streams open).
    async stop() {
      clients.clear();
      await server.stop(true);
    },
  };
}
