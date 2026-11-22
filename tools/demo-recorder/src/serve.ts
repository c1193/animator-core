// A static file server for a prototype folder (127.0.0.1, a free port). Pages get a real origin, so fetch(),
// modules and storage behave as they would when the prototype is hosted.
import { existsSync, statSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";

export interface FolderServer {
  /** http://127.0.0.1:<port>/ */
  url: string;
  stop(): void;
}

export function serveFolder(dir: string): FolderServer {
  const root = resolve(dir);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      let path: string;
      try {
        path = decodeURIComponent(new URL(req.url).pathname);
      } catch {
        return new Response("bad request", { status: 400 });
      }
      let file = normalize(join(root, path));
      if (file !== root && !file.startsWith(root + sep)) return new Response("forbidden", { status: 403 });
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) return new Response("not found", { status: 404 });
      return new Response(Bun.file(file), { headers: { "cache-control": "no-store" } });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/`, stop: () => server.stop(true) };
}
