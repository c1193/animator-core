// Self-check driver (Node side). Opens a written composition in the Chrome that HyperFrames manages,
// seeks to each time, runs the in-page audit (core/src/runtime/audit.ts) and screenshots that same state.
// The page is served over http://127.0.0.1 (like the renderer does): file:// may block fonts.
import { mkdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { hyperframesBrowserPath } from "../render/hyperframes.ts";
import type { CompositionBuild } from "../render/write.ts";
import type { Issue } from "../runtime/audit.ts";

export type { Issue, IssueKind } from "../runtime/audit.ts";

/** Same budget the renderer gives a page to register its timeline. */
const READY_TIMEOUT_MS = 45_000;

type PageHandle = { seek?(t: number): void; audit?(t: number): Issue[]; error?: string };
type PageWindow = { __animtool?: PageHandle };

export interface OpenComposition {
  page: Page;
  url: string;
  /** Closes the browser and stops the file server. */
  close(): Promise<void>;
}

/** Static server for the composition dir only (no path escapes). */
function serve(dir: string) {
  const root = resolve(dir);
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = decodeURIComponent(new URL(req.url).pathname);
      const file = resolve(root, `.${path.endsWith("/") ? `${path}index.html` : path}`);
      if (!file.startsWith(root + sep)) return new Response("forbidden", { status: 403 });
      const f = Bun.file(file);
      return (await f.exists()) ? new Response(f) : new Response("not found", { status: 404 });
    },
  });
}

/**
 * Loads the page and waits until the runtime is ready (window.__animtool.seek) or failed
 * (window.__animtool.error, or an uncaught page error such as a bundle that throws at load).
 * Rejects with the page's own error message.
 */
export async function openComposition(build: CompositionBuild): Promise<OpenComposition> {
  const server = serve(build.dir);
  let browser: Browser | undefined;
  const close = async () => {
    await browser?.close().catch(() => undefined);
    await server.stop(true);
  };
  try {
    browser = await puppeteer.launch({ executablePath: await hyperframesBrowserPath(), headless: true });
    const page = await browser.newPage();
    await page.setViewport({ width: build.size.w, height: build.size.h, deviceScaleFactor: 1 });

    const failedRequests: string[] = [];
    page.on("response", (r) => {
      if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`);
    });
    let pageError: (e: Error) => void = () => undefined;
    const crashed = new Promise<never>((_, reject) => { pageError = reject; });
    crashed.catch(() => undefined); // may fire before anyone awaits it
    page.on("pageerror", (e: unknown) => pageError(new Error(`composition page error: ${e instanceof Error ? e.message : String(e)}`)));

    const url = `http://127.0.0.1:${server.port}/index.html`;
    await page.goto(url, { waitUntil: "load" });
    const ready = page.waitForFunction(() => {
      const a = (window as unknown as PageWindow).__animtool;
      return !!a && (typeof a.seek === "function" || typeof a.error === "string");
    }, { timeout: READY_TIMEOUT_MS, polling: 50 });
    try {
      await Promise.race([ready, crashed]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.startsWith("composition page error")) throw e;
      throw new Error(`composition page not ready after ${READY_TIMEOUT_MS / 1000}s (${msg})` +
        (failedRequests.length ? `; failed requests: ${failedRequests.join(", ")}` : ""));
    }
    const err = await page.evaluate(() => (window as unknown as PageWindow).__animtool?.error ?? null);
    if (err) throw new Error(`composition page error: ${err}`);
    return { page, url, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/**
 * For each time (seconds): seek, audit, screenshot (`<stillsDir>/at-<t>s.png`, same state the audit saw).
 * Returns all issues in time order and the still paths in `times` order.
 */
export async function runChecks(build: CompositionBuild, times: number[], stillsDir: string): Promise<{ issues: Issue[]; stills: string[] }> {
  const dir = resolve(stillsDir);
  await mkdir(dir, { recursive: true });
  const c = await openComposition(build);
  const issues: Issue[] = [];
  const stills: string[] = [];
  try {
    for (const t of times) {
      const found = await c.page.evaluate((at: number) => {
        const h = (window as unknown as PageWindow).__animtool!;
        h.seek!(at);
        return h.audit!(at);
      }, t);
      issues.push(...found);
      const path = join(dir, `at-${t.toFixed(3)}s.png`) as `${string}.png`;
      await c.page.screenshot({ path, type: "png" });
      stills.push(path);
    }
  } finally {
    await c.close();
  }
  return { issues, stills };
}
