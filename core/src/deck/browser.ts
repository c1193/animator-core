// Opens a built deck in the Chrome that HyperFrames manages, the way a presenter's Chrome would: over the deck's own
// static server (http) or straight from the folder (file://, with no --allow-file-access-from-files). Node code, shared
// by `anim deck check` (check.ts) and the browser tests (core/test/deck/e2e.ts re-exports it).
import { pathToFileURL } from "node:url";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { hyperframesBrowserPath } from "../render/hyperframes.ts";
import type { DeckBuild } from "./build.ts";
import { serveDir, type DirServer } from "./server.ts";

export type DeckMode = "http" | "file";

export interface OpenDeck {
  page: Page;
  /** The deck folder as the page sees it, ending in "/": http://127.0.0.1:<port>/ or file:///<dir>/ */
  base: string;
  /** index.html in that folder (without the suffix it was opened with). */
  url: string;
  /** Every URL the page requested since it opened, in order. */
  requests: string[];
  /**
   * Page errors, failed requests (status >= 400 included; not a clip's request that Chrome cancels itself, media with
   * net::ERR_ABORTED) and console errors since the page opened.
   */
  errors: string[];
  /** After a reload or a navigation of `page`: awaits __deck.ready; rejects on a page error or a failed request. */
  ready(): Promise<void>;
  /** Closes the page and stops the server, and closes the browser when openDeck launched it. */
  close(): Promise<void>;
}

/** The budget for a page to load and its deck to become ready (fonts, probe mount of every slide, first frame). */
const READY_TIMEOUT_MS = 30_000;

type DeckWindow = { __deck?: { ready: Promise<void> } };

/** The HyperFrames-managed Chrome, headless, with the launch options of core/src/check/run.ts. */
export async function launchBrowser(): Promise<Browser> {
  return puppeteer.launch({ executablePath: await hyperframesBrowserPath(), headless: true });
}

/**
 * Opens `build`'s index.html (plus `suffix`: a `?query` and/or `#hash`) in a new 1920×1080 page and awaits
 * __deck.ready. Rejects on any page error, failed request (as `errors` counts them) or console error. Pass `browser`
 * to share one browser between pages; otherwise one is launched and close() ends it.
 */
export async function openDeck(build: DeckBuild, mode: DeckMode, o: { browser?: Browser; suffix?: string } = {}): Promise<OpenDeck> {
  const server: DirServer | undefined = mode === "http" ? serveDir(build.dir) : undefined;
  const base = server ? server.url : `${pathToFileURL(build.dir).href}/`;
  const url = `${base}index.html`;
  let browser = o.browser;
  let page: Page | undefined;
  const close = async () => {
    await page?.close().catch(() => undefined);
    if (!o.browser) await browser?.close().catch(() => undefined);
    await server?.stop();
  };
  try {
    browser ??= await launchBrowser();
    const p = await browser.newPage();
    page = p;
    await p.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });

    const requests: string[] = [];
    const errors: string[] = [];
    let failed: (e: Error) => void = () => undefined;
    const fail = (msg: string) => {
      errors.push(msg);
      failed(new Error(msg));
    };
    p.on("request", (r) => { requests.push(r.url()); });
    p.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "?";
      // Chrome cancels its own read-ahead of a clip it cannot buffer whole (a seek past what it has read, the slide
      // unmounted). That is no failure; a missing clip still is (status >= 400 over http, another text from file://).
      if (r.resourceType() === "media" && why === "net::ERR_ABORTED") return;
      fail(`request failed: ${r.url()} (${why})`);
    });
    p.on("response", (r) => {
      if (r.status() >= 400) fail(`${r.status()} ${r.url()}`);
    });
    p.on("pageerror", (e: unknown) => fail(`page error: ${e instanceof Error ? e.message : String(e)}`));
    // the player reports a failed key or step with console.error("deck:", …), not as a page error
    p.on("console", (m) => {
      if (m.type() === "error") fail(`console error: ${m.text()}`);
    });

    const ready = async () => {
      const crashed = new Promise<never>((_, reject) => { failed = reject; });
      crashed.catch(() => undefined); // may fire before anyone awaits it
      try {
        if (errors.length) throw new Error(errors.join("; "));
        await Promise.race([crashed, (async () => {
          await p.waitForFunction(() => !!(window as unknown as DeckWindow).__deck, { timeout: READY_TIMEOUT_MS, polling: 50 });
          await p.evaluate(() => (window as unknown as DeckWindow).__deck!.ready);
        })()]);
        if (errors.length) throw new Error(errors.join("; "));
      } finally {
        failed = () => undefined;
      }
    };

    await p.goto(url + (o.suffix ?? ""), { waitUntil: "load" });
    await ready();
    return { page: p, base, url, requests, errors, ready, close };
  } catch (e) {
    await close();
    throw new Error(`openDeck (${mode}): ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}
