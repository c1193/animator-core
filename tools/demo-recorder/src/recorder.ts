// Records each case of a cases file into <case>.mp4 + <case>.marks.json. The page runs on a virtual clock that only
// moves one frame (1/30 s) at a time between screenshots, so a recording does not depend on how fast the machine is:
// two runs of a case give the same frames.
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser, CDPSession, HTTPRequest, Page } from "puppeteer-core";
import { launchChrome, resolveChrome, VIEWPORT } from "./browser.ts";
import { hookSelector, stepLabel, type DemoCase, type Step } from "./cases.ts";
import { CHAR_FRAMES, Cursor, entryPoint, glideFrames, glidePath, PRESS_FRAMES, type Point } from "./cursor.ts";
import { Encoder } from "./encoder.ts";
import { buildMarks, FPS, frameCentre, insideFrame, LEAD, spotOf, TAIL, type Box, type HoldRecord } from "./marks.ts";
import { pageRuntime, type CursorVisual, type HookReport, type PendingTimer, type RecorderApi, type StepReport } from "./runtime.ts";
import { serveFolder, type FolderServer } from "./serve.ts";

export const VERSION = "0.1.0";

export interface RecordOptions {
  cases: DemoCase[];
  /** A folder (served over http on 127.0.0.1) or an http(s) URL; case URLs are resolved against it. */
  base: string;
  out: string;
  /** Record only these cases. */
  only?: string[];
  /** Chrome executable (see browser.ts for the lookup when omitted). */
  chrome?: string;
  /** Use this browser instead of launching one (it is left open). */
  browser?: Browser;
  /** Clip seconds a hold may wait for the page to become still, and an action for its target. Default 5. */
  stillTimeout?: number;
  /** Date.now() when a page opens. Default 2026-01-01T00:00:00Z. */
  now?: string;
  /** IANA time zone the pages run in. Default UTC. */
  timezone?: string;
  /** A request outside the prototype is blocked either way; this only reports it as a warning instead of failing. */
  allowBlocked?: boolean;
  log?: (line: string) => void;
}

/** The options a re-record needs to reproduce a run, as summary.json records them. */
export interface RunSettings { now: string; timezone: string; stillTimeout: number; allowBlocked: boolean }

export interface HoldResult { name: string; t: number; frame: number; stillFrom: number; spot: Box }

export interface CaseResult {
  case: string;
  ok: boolean;
  clip?: string;
  marks?: string;
  frames?: number;
  duration?: number;
  holds?: HoldResult[];
  error?: string;
  warnings: string[];
}

export interface RunSummary {
  tool: "demo-recorder";
  version: string;
  chrome: string;
  viewport: { width: number; height: number };
  fps: number;
  base: string;
  settings: RunSettings;
  ok: boolean;
  cases: CaseResult[];
}

export class CaseError extends Error {}

const DEFAULT_NOW = "2026-01-01T00:00:00Z";
const NETWORK_TIMEOUT_MS = 30_000;
const PARK = { x: -20, y: -20 }; // where the real pointer waits between clicks: off the page, so nothing stays hovered

type RecorderWindow = { __demoRecorder?: RecorderApi };

function baseUrlOf(base: string): { url: string; server?: FolderServer } {
  if (/^https?:\/\//i.test(base)) {
    const u = new URL(base);
    if (!u.pathname.endsWith("/") && !/\.[a-z0-9]+$/i.test(u.pathname)) u.pathname += "/";
    return { url: u.href };
  }
  const dir = resolve(base);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`--base ${base} is neither a folder nor an http(s) URL`);
  const server = serveFolder(dir);
  return { url: server.url, server };
}

export async function recordCases(o: RecordOptions): Promise<RunSummary> {
  const log = o.log ?? ((l: string) => process.stderr.write(`${l}\n`));
  const wanted = o.only?.length ? o.only : null;
  if (wanted) {
    const missing = wanted.filter((n) => !o.cases.some((c) => c.case === n));
    if (missing.length) throw new Error(`no case named ${missing.map((n) => `"${n}"`).join(", ")} in the cases file`);
  }
  const cases = wanted ? o.cases.filter((c) => wanted.includes(c.case)) : o.cases;
  const settings: RunSettings = { now: o.now ?? DEFAULT_NOW, timezone: o.timezone ?? "UTC", stillTimeout: o.stillTimeout ?? 5, allowBlocked: !!o.allowBlocked };
  const epoch = Date.parse(settings.now);
  if (!Number.isFinite(epoch)) throw new Error(`--now ${o.now} is not a date`);
  const out = resolve(o.out);
  mkdirSync(out, { recursive: true });

  const { url: baseUrl, server } = baseUrlOf(o.base);
  const browser = o.browser ?? (await launchChrome(resolveChrome(o.chrome)));
  const results: CaseResult[] = [];
  try {
    for (const c of cases) {
      const t0 = performance.now();
      const r = await recordCase(browser, c, { baseUrl, out, epoch, timezone: settings.timezone, stillTimeout: settings.stillTimeout, allowBlocked: settings.allowBlocked });
      results.push(r);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      if (r.ok) log(`${c.case}: ${r.frames} frames (${r.duration!.toFixed(2)} s), ${r.holds!.length} hold(s) -> ${r.clip} [${secs} s]`);
      else log(`${c.case}: FAILED: ${r.error}`);
      for (const w of r.warnings) log(`${c.case}: warning: ${w}`);
    }
    const summary: RunSummary = {
      tool: "demo-recorder",
      version: VERSION,
      chrome: await browser.version(),
      viewport: { ...VIEWPORT },
      fps: FPS,
      base: o.base,
      settings,
      ok: results.every((r) => r.ok),
      cases: results,
    };
    writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    return summary;
  } finally {
    if (!o.browser) await browser.close();
    server?.stop();
  }
}

interface CaseEnv { baseUrl: string; out: string; epoch: number; timezone: string; stillTimeout: number; allowBlocked: boolean }

async function recordCase(browser: Browser, c: DemoCase, env: CaseEnv): Promise<CaseResult> {
  const clip = join(env.out, `${c.case}.mp4`);
  const marksFile = join(env.out, `${c.case}.marks.json`);
  const partial = join(env.out, `.${c.case}.partial.mp4`);
  for (const f of [clip, marksFile, partial]) rmSync(f, { force: true });
  const warnings: string[] = [];
  const context = await browser.createBrowserContext();
  let rec: CaseRecorder | null = null;
  try {
    const page = await context.newPage();
    rec = new CaseRecorder(page, await page.createCDPSession(), c, env, partial, warnings);
    const holds = await rec.run();
    const marks = buildMarks(holds);
    renameSync(partial, clip);
    writeFileSync(marksFile, `${JSON.stringify(marks, null, 2)}\n`);
    return {
      case: c.case,
      ok: true,
      clip,
      marks: marksFile,
      frames: rec.frames,
      duration: Number((rec.frames / FPS).toFixed(6)),
      holds: holds.map((h) => ({ name: h.name, t: frameCentre(h.frame), frame: h.frame, stillFrom: h.stillFrom, spot: h.spot })),
      warnings,
    };
  } catch (e) {
    await rec?.abort(); // ffmpeg must have exited, or it could recreate the file after it is removed
    rmSync(partial, { force: true });
    const msg = e instanceof CaseError ? e.message : `case "${c.case}": ${(e as Error).message}`;
    return { case: c.case, ok: false, error: msg, warnings };
  } finally {
    await context.close().catch(() => undefined);
  }
}

interface FrameInfo {
  frame: number;
  /** Same pixels as the frame before. */
  same: boolean;
  /** No animation is running, not even an endless one. */
  quiet: boolean;
  /** No finite animation is running (endless ones may be). */
  settled: boolean;
  names: string[];
}

class CaseRecorder {
  frames = 0;
  private encoder: Encoder | null = null;
  private cursor = new Cursor();
  /** Page clock in frames since the current document opened. */
  private docFrame = 0;
  private prevShot: string | null = null;
  private prevPng: Uint8Array | null = null;
  private last: FrameInfo | null = null;
  private inflight = new Set<HTTPRequest>();
  private navRequests = 0;
  /** performance.timeOrigin of the current document: a new value means a navigation replaced it. */
  private docOrigin = 0;
  private origins: Set<string>;
  private blocked = new Set<string>();
  /** File choosers the page opened (intercepted over CDP, so none is shown). */
  private choosers = 0;
  /** The step being recorded, for messages that come from the frame loop. */
  private where = "opening the page";
  private readonly timeoutFrames: number;
  private readonly page: Page;
  private readonly cdp: CDPSession;
  private readonly c: DemoCase;
  private readonly env: CaseEnv;
  private readonly partial: string;
  private readonly warnings: string[];

  constructor(page: Page, cdp: CDPSession, c: DemoCase, env: CaseEnv, partial: string, warnings: string[]) {
    this.page = page;
    this.cdp = cdp;
    this.c = c;
    this.env = env;
    this.partial = partial;
    this.warnings = warnings;
    this.timeoutFrames = Math.max(1, Math.round(env.stillTimeout * FPS));
    this.origins = new Set([new URL(env.baseUrl).origin, new URL(c.url, env.baseUrl).origin]);
  }

  private fail(where: string, msg: string): never {
    throw new CaseError(`case "${this.c.case}", ${where}: ${msg}`);
  }

  async abort(): Promise<void> {
    await this.encoder?.abort();
  }

  // ---- page setup ---------------------------------------------------------------------------------------------

  private async open(): Promise<void> {
    const { page, cdp } = this;
    await page.setViewport({ ...VIEWPORT, deviceScaleFactor: 1 });
    // Freezes the document timeline of this page (and of every document it navigates to): CSS transitions and
    // animations then move only when the page runtime advances them.
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.emulateTimezone(this.env.timezone);
    await cdp.send("Emulation.setLocaleOverride", { locale: "en-US" });
    await page.emulateMediaFeatures([
      { name: "prefers-color-scheme", value: "light" },
      { name: "prefers-reduced-motion", value: "no-preference" },
    ]);
    await page.evaluateOnNewDocument(pageRuntime, { epoch: this.env.epoch });
    // A file picker cannot be scripted: catch every one the page opens (a click on a file input, its label, or a
    // button that calls input.click()) and fail the step instead of recording a click that did nothing.
    cdp.on("Page.fileChooserOpened", () => { this.choosers++; });
    await cdp.send("Page.enable");
    await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true });
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = req.url();
      if (/^(data|blob|about):/i.test(url)) return void req.continue().catch(() => undefined);
      let allowed = false;
      try { allowed = this.origins.has(new URL(url).origin); } catch { /* unparsable: block */ }
      if (!allowed) {
        if (!this.blocked.has(url)) {
          this.blocked.add(url);
          if (this.env.allowBlocked) this.warnings.push(`blocked a request outside the prototype: ${url}`);
        }
        return void req.abort("blockedbyclient").catch(() => undefined);
      }
      this.inflight.add(req);
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) this.navRequests++;
      req.continue().catch(() => undefined);
    });
    const done = (req: HTTPRequest) => { this.inflight.delete(req); };
    page.on("requestfinished", done);
    page.on("requestfailed", done);
    page.on("pageerror", (e) => { this.warnings.push(`page error: ${e instanceof Error ? e.message : String(e)}`); });
    page.on("console", (m) => {
      // Chrome logs each request the recorder blocked; that is already reported (or failed) with its URL.
      if (m.type() === "error" && !m.text().includes("ERR_BLOCKED_BY_CLIENT")) this.warnings.push(`console error: ${m.text()}`);
    });
    page.on("dialog", (d) => {
      this.warnings.push(`accepted a ${d.type()} dialog: "${d.message()}"`);
      d.accept().catch(() => undefined);
    });

    const url = new URL(this.c.url, this.env.baseUrl).href;
    const res = await page.goto(url, { waitUntil: "load", timeout: NETWORK_TIMEOUT_MS }).catch((e: Error) => this.fail("opening the page", `${url}: ${e.message}`));
    if (res && res.status() >= 400) this.fail("opening the page", `${url} answered ${res.status()}`);
    await this.documentReady("opening the page");
    const env = await page.evaluate(() => ({
      w: innerWidth, h: innerHeight, dpr: devicePixelRatio,
      runtime: !!(window as RecorderWindow).__demoRecorder,
      caret: (window as RecorderWindow).__demoRecorder?.caretAnimationSupported ?? false,
      t0: document.timeline.currentTime,
      origin: performance.timeOrigin,
    }));
    this.docOrigin = env.origin;
    if (!env.runtime) this.fail("opening the page", "the recorder's page runtime did not load");
    if (env.w !== VIEWPORT.width || env.h !== VIEWPORT.height || env.dpr !== 1) {
      this.fail("opening the page", `viewport is ${env.w}x${env.h} at ${env.dpr}x, expected ${VIEWPORT.width}x${VIEWPORT.height} at 1x`);
    }
    if (!env.caret) this.warnings.push("this Chrome does not support caret-animation: a focused text field's caret blinks on the real clock");
    await Bun.sleep(50);
    const t1 = await page.evaluate(() => document.timeline.currentTime);
    if (t1 !== env.t0) this.fail("opening the page", "could not stop Chrome's animation clock (Animation.setPlaybackRate)");
  }

  /** After a load: requests done, fonts ready, the page's own follow-up tasks run. */
  private async documentReady(where: string): Promise<void> {
    await this.networkIdle(where);
    await this.page.evaluate(async () => { await document.fonts.ready; });
    await this.networkIdle(where);
  }

  /** A blocked request fails the case (unless --allow-blocked): the page may be unstyled or missing a font. */
  private checkBlocked(where: string): void {
    if (this.env.allowBlocked || this.blocked.size === 0) return;
    this.fail(where, `blocked a request outside the prototype: ${[...this.blocked][0]} (the prototype must work offline; --allow-blocked records anyway)`);
  }

  private async networkIdle(where: string): Promise<void> {
    this.checkBlocked(where);
    if (this.inflight.size === 0) return;
    const t0 = Date.now();
    while (this.inflight.size > 0) {
      if (Date.now() - t0 > NETWORK_TIMEOUT_MS) {
        this.fail(where, `requests still pending after ${NETWORK_TIMEOUT_MS / 1000} s: ${[...this.inflight].slice(0, 3).map((r) => r.url()).join(", ")}`);
      }
      await Bun.sleep(5);
    }
    await this.call("yieldTasks");
    this.checkBlocked(where);
  }

  /** Calls a method of the page runtime; first waits out a navigation that replaced the document. */
  private async call<T>(method: "step" | "touch" | "query" | "badSelector" | "pendingTimer" | "yieldTasks", ...args: unknown[]): Promise<T> {
    const run = () => this.page.evaluate((m: string, a: unknown[]) => {
      const api = (window as RecorderWindow).__demoRecorder as unknown as Record<string, (...x: unknown[]) => unknown> | undefined;
      if (!api) throw new Error("demo-recorder runtime missing");
      return api[m]!(...a);
    }, method, args) as Promise<T>;
    try {
      return await run();
    } catch (e) {
      if (!/context was destroyed|Cannot find context|runtime missing/i.test((e as Error).message)) throw e;
      await this.newDocument("after a navigation");
      return await run();
    }
  }

  /** A navigation replaced (or is replacing) the page: wait for the new document and restart its clock at 0. */
  private async newDocument(where: string): Promise<void> {
    const t0 = Date.now();
    for (;;) {
      if (Date.now() - t0 > NETWORK_TIMEOUT_MS) this.fail(where, "the new page did not finish loading");
      const origin = await this.page.evaluate(() =>
        document.readyState === "complete" && (window as RecorderWindow).__demoRecorder ? performance.timeOrigin : 0).catch(() => 0);
      if (origin && origin !== this.docOrigin) { this.docOrigin = origin; break; }
      await Bun.sleep(10);
    }
    this.docFrame = 0;
    await this.documentReady(where);
  }

  // ---- frames -----------------------------------------------------------------------------------------------

  /** Advances the page one frame. */
  private async step(cursor: CursorVisual | null): Promise<StepReport> {
    await this.networkIdle(this.where);
    this.docFrame++;
    return this.call<StepReport>("step", (this.docFrame * 1000) / FPS, cursor);
  }

  /** Advances one frame and adds it to the clip. */
  private async frame(): Promise<FrameInfo> {
    const rep = await this.step(this.cursor.visual(this.frames));
    let shot = this.prevShot;
    if (rep.dirty || shot === null) {
      const r = await this.cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, captureBeyondViewport: false, fromSurface: true });
      shot = r.data;
    }
    const same = shot === this.prevShot;
    if (!same) this.prevPng = Buffer.from(shot, "base64");
    this.prevShot = shot;
    this.encoder ??= new Encoder(this.partial, FPS);
    await this.encoder.write(this.prevPng!);
    const info: FrameInfo = { frame: this.frames, same, quiet: rep.running === 0 && rep.infinite === 0, settled: rep.running === 0, names: rep.names };
    this.frames++;
    this.last = info;
    return info;
  }

  private async touch(): Promise<void> {
    await this.call("touch");
  }

  /** Runs the page's clock (without recording) until its first screen has settled, at most 2 s. */
  private async preroll(): Promise<void> {
    let calm = 0;
    for (let i = 0; i < 2 * FPS && calm < 3; i++) {
      const r = await this.step(null);
      calm = r.running === 0 && !r.dirty ? calm + 1 : 0;
    }
  }

  // ---- steps ------------------------------------------------------------------------------------------------

  async run(): Promise<HoldRecord[]> {
    await this.open();
    const steps = this.c.steps;
    // A selector the browser cannot parse fails here, before anything is recorded, naming its step.
    const targets = steps.flatMap((s, i) => ("click" in s ? [{ i, sel: s.click }] : "type" in s ? [{ i, sel: s.type }] : []));
    const bad = await this.call<number>("badSelector", targets.map((t) => t.sel));
    if (bad >= 0) {
      const { i, sel } = targets[bad]!;
      this.fail(stepLabel(i, steps[i]!), `${sel} is not a valid CSS selector (an attribute value that is not a CSS identifier, for example one starting with a digit, needs quotes: [data-demo="name"])`);
    }
    await this.preroll();
    const holds: HoldRecord[] = [];
    if (!("hold" in steps[0]!)) for (let i = 0; i < LEAD; i++) await this.frame(); // let the first screen show
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]!;
      const where = stepLabel(i, s);
      this.where = where;
      if ("click" in s) await this.click(s.click, where);
      else if ("type" in s) await this.type(s.type, s.text, where);
      else if ("wait" in s) for (let k = Math.round((s.wait * FPS) / 1000); k > 0; k--) await this.frame();
      else {
        const next: Step | undefined = steps[i + 1];
        holds.push(await this.hold(s.hold, where, !next, !!next && !("hold" in next)));
      }
    }
    if (!("hold" in steps.at(-1)!)) await this.settleTail();
    if (!this.encoder) this.fail("end", "no frames were recorded");
    await this.encoder.finish();
    return holds;
  }

  /** Records frames until no finite animation runs (endless ones are ignored here). */
  private async waitSettled(where: string): Promise<void> {
    const deadline = this.frames + this.timeoutFrames;
    while (!this.last?.settled) {
      if (this.frames >= deadline) this.fail(where, `the page did not settle within ${this.env.stillTimeout} s (running: ${this.last?.names.join("; ")})`);
      await this.frame();
    }
  }

  private describeHook(q: HookReport, sel: string): string {
    if (q.matches === 0) return `no element matches ${sel}`;
    if (q.kind === "option" && !q.box) return `${sel} is an <option> of a native <select>, which cannot be clicked: use { "type": <the select>, "text": <the option's label> }`;
    if (q.count === 0) return q.matches === 1 ? `${sel} is hidden (${q.hidden})` : `${sel} matches ${q.matches} elements and none is visible (the first: ${q.hidden})`;
    if (q.count > 1) return `${sel} matches ${q.count} visible elements; it must match exactly one`;
    if (!q.box) return `${sel} has no box (zero size)`;
    const b = spotOf(q.box);
    if (!insideFrame(b, VIEWPORT.width, VIEWPORT.height)) return `${sel} at ${b.x},${b.y} ${b.w}x${b.h} is not inside the ${VIEWPORT.width}x${VIEWPORT.height} frame`;
    if (q.covered) return `${sel} is covered by ${q.covered} at its centre`;
    return "";
  }

  /** Waits (recording frames) until `sel` matches one visible, uncovered element inside the frame. */
  private async target(sel: string, where: string): Promise<HookReport & { box: Box }> {
    const deadline = this.frames + this.timeoutFrames;
    for (;;) {
      const q = await this.call<HookReport>("query", sel);
      const problem = this.describeHook(q, sel);
      if (!problem) return q as HookReport & { box: Box };
      if (this.frames >= deadline) this.fail(where, problem);
      await this.frame();
    }
  }

  private async glideTo(p: Point): Promise<void> {
    if (!this.cursor.pos) this.cursor.appear(entryPoint(p, VIEWPORT.width, VIEWPORT.height), this.frames);
    for (const q of glidePath(this.cursor.pos!, p, glideFrames(this.cursor.pos!, p))) {
      this.cursor.pos = q;
      await this.frame();
    }
  }

  private async click(sel: string, where: string): Promise<void> {
    await this.waitSettled(where);
    const t = await this.target(sel, where);
    const p = { x: Math.round(t.box.x + t.box.w / 2), y: Math.round(t.box.y + t.box.h / 2) };
    await this.glideTo(p);
    const { mouse } = this.page;
    const before = this.inputMark();
    await mouse.move(p.x, p.y);
    await mouse.down();
    await this.touch();
    this.cursor.press(this.frames);
    for (let k = 0; k < PRESS_FRAMES; k++) await this.frame();
    await mouse.up();
    await mouse.move(PARK.x, PARK.y);
    await this.afterInput(where, before);
  }

  private async type(sel: string, text: string, where: string): Promise<void> {
    await this.waitSettled(where);
    const t = await this.target(sel, where);
    // Chrome orders the digits of these fields by the OS region (dd/mm/yyyy or mm/dd/yyyy), which neither the
    // recorder's locale override nor --lang changes: the same keys give different dates on different machines.
    if (/^input\[type=(date|datetime-local|month|week|time)\]$/.test(t.kind ?? "")) {
      this.fail(where, `${sel} is an <${t.kind!.replace(/\[(.*)\]$/, " $1")}>, whose digit order follows the machine's region settings; type dates into a text input`);
    }
    if (!t.focused) await this.click(sel, where);
    for (const ch of text) {
      const before = this.inputMark();
      await this.page.keyboard.type(ch);
      await this.afterInput(where, before);
      for (let k = 0; k < CHAR_FRAMES; k++) await this.frame();
    }
  }

  private inputMark(): { nav: number; choosers: number } {
    return { nav: this.navRequests, choosers: this.choosers };
  }

  /** Lets the page finish what the input started; fails on a file picker; follows a navigation it caused. */
  private async afterInput(where: string, before: { nav: number; choosers: number }): Promise<void> {
    try {
      await this.page.evaluate(async () => { await (window as RecorderWindow).__demoRecorder?.yieldTasks(); });
    } catch { /* the document is being replaced */ }
    if (this.choosers > before.choosers) this.fail(where, "a file chooser opened; file pickers are not supported (attach with a button that adds a sample file to the page)");
    if (this.navRequests > before.nav) await this.newDocument(where);
    await this.networkIdle(where);
    await this.touch();
  }

  /**
   * Waits for `name` to exist and the picture to stay still, then places the mark LEAD frames into the still
   * stretch (and, unless this hold ends the case, records TAIL more still frames).
   */
  private async hold(name: string, where: string, final: boolean, release: boolean): Promise<HoldRecord> {
    const sel = hookSelector(name);
    // The wait for a still page may take stillTimeout; the still stretch itself comes on top.
    const deadline = this.frames + this.timeoutFrames + LEAD + 1 + (final ? 0 : TAIL);
    let runStart = -1;
    let problem = "";
    for (;;) {
      if (this.frames >= deadline) {
        const why = problem
          || (this.last && !this.last.quiet ? `the page did not become still within ${this.env.stillTimeout} s (running: ${this.last.names.join("; ")})`
            : `the picture kept changing for ${this.env.stillTimeout} s`);
        this.fail(where, why);
      }
      const f = await this.frame();
      if (!f.quiet) { runStart = -1; continue; }
      if (runStart === -1 || !f.same) runStart = f.frame;
      const q = await this.call<HookReport>("query", sel);
      problem = this.describeHook({ ...q, covered: null }, sel);
      if (problem || f.frame - runStart < LEAD) continue;
      const markFrame = f.frame;
      let broken = false;
      if (!final) {
        for (let k = 0; k < TAIL && !broken; k++) {
          const g = await this.frame();
          if (!g.quiet || !g.same) { broken = true; runStart = g.quiet ? g.frame : -1; }
        }
      }
      if (broken) continue;
      // Still now, but the page may have scheduled a change (a status that moves on, a delayed answer): the hold
      // would then show the state before it. The recorder cannot tell a visible change from a silent one, so warn.
      const due = await this.call<PendingTimer | null>("pendingTimer", this.env.stillTimeout * 1000);
      if (due) {
        const afterMark = due.inMs / 1000 + (this.frames - 1 - markFrame) / FPS;
        this.warnings.push(`${where}: a page ${due.interval ? "interval timer" : "timer"} is due ${afterMark.toFixed(2)} s after the mark; if it changes the picture, put a wait before this hold`);
      }
      return { name, stillFrom: runStart, frame: markFrame, spot: spotOf(q.box!), release };
    }
  }

  /** After a last step that is not a hold: record until the picture has been still for LEAD + 1 frames. */
  private async settleTail(): Promise<void> {
    const deadline = this.frames + this.timeoutFrames;
    let run = 0;
    while (run <= LEAD) {
      if (this.frames >= deadline) {
        this.warnings.push(`the page did not become still after the last step within ${this.env.stillTimeout} s`);
        return;
      }
      const f = await this.frame();
      run = f.quiet ? (f.same ? run + 1 : 1) : 0;
    }
  }
}
