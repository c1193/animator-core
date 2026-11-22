// End to end: records the fixture prototype in the HyperFrames-managed Chrome and checks the clips with ffmpeg.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "puppeteer-core";
import { launchChrome, resolveChrome } from "../src/browser.ts";
import { loadCases, parseCases } from "../src/cases.ts";
import { FPS, LEAD, TAIL, type Mark } from "../src/marks.ts";
import { recordCases, type CaseResult, type RecordOptions, type RunSummary } from "../src/recorder.ts";
import { CASES_FILE, FIXTURE, frameHashes, probe, tempDir } from "./helpers.ts";

/** The fixture's hooked elements, from its stylesheet (fixed px at 1920×1080). */
const BOX = {
  "task-list": { x: 160, y: 200, w: 880, h: 600 },
  "task-5": { x: 160, y: 200 + 4 * 96, w: 880, h: 96 },
  "details-panel": { x: 1120, y: 200, w: 640, h: 720 },
};

let browser: Browser;
let first: RunSummary;
let again: RunSummary;
const outA = tempDir("a");
const outB = tempDir("b");
const quiet = () => undefined;

const result = (s: RunSummary, name: string): CaseResult => s.cases.find((c) => c.case === name)!;
const marksOf = (r: CaseResult): Mark[] => JSON.parse(readFileSync(r.marks!, "utf8")) as Mark[];

beforeAll(async () => {
  browser = await launchChrome(resolveChrome());
  first = await recordCases({ cases: loadCases(CASES_FILE), base: FIXTURE, out: outA, browser, log: quiet });
  again = await recordCases({ cases: loadCases(CASES_FILE), base: FIXTURE, out: outB, browser, only: ["add-task"], log: quiet });
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

describe("recording the fixture", () => {
  test("every case succeeds and the run writes a summary", () => {
    expect(first.cases.map((c) => [c.case, c.ok, c.error ?? null])).toEqual([["add-task", true, null], ["details", true, null]]);
    const summary = JSON.parse(readFileSync(join(outA, "summary.json"), "utf8")) as RunSummary;
    expect(summary.ok).toBe(true);
    // what a re-record needs to reproduce the run
    expect(summary.settings).toEqual({ now: "2026-01-01T00:00:00Z", timezone: "UTC", stillTimeout: 5, allowBlocked: false });
    for (const c of first.cases) expect(c.warnings).toEqual([]);
  });

  test("a case records to 1920x1080 H.264 yuv420p at a constant 30 fps", async () => {
    const r = result(first, "add-task");
    const p = await probe(r.clip!);
    expect(p.streams.map((s) => s.codec_type)).toEqual(["video"]); // no audio
    const v = p.streams[0]!;
    expect([v.codec_name, v.width, v.height, v.pix_fmt, v.r_frame_rate, v.avg_frame_rate]).toEqual(["h264", 1920, 1080, "yuv420p", "30/1", "30/1"]);
    expect(Number(v.nb_frames)).toBe(r.frames!);
    expect(r.duration).toBeCloseTo(r.frames! / FPS, 5);
  }, 30_000);

  test("mark times ascend and each spot is the hooked element's box", () => {
    const r = result(first, "add-task");
    const marks = marksOf(r);
    const ts = marks.map((m) => m.t);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    expect(new Set(ts).size).toBe(ts.length);
    // hold, then the spotlight is released before typing starts, then the final hold
    expect(marks.map((m) => [m.hold ?? false, m.spot === null ? null : "box"])).toEqual([[true, "box"], [false, null], [true, "box"]]);
    expect(marks[0]!.spot).toEqual(BOX["task-list"]);
    expect(marks[2]!.spot).toEqual(BOX["task-5"]);
    expect(marksOf(result(first, "details"))).toEqual([{ t: result(first, "details").holds![0]!.t, hold: true, spot: BOX["details-panel"] }]);
    // every t sits on a frame centre; a hold that ends the case is the clip's last frame
    for (const m of marks) expect(Math.abs(m.t * FPS - 0.5 - Math.round(m.t * FPS - 0.5))).toBeLessThan(1e-4);
    expect(marks[2]!.t).toBeCloseTo((r.frames! - 0.5) / FPS, 5);
  });

  test("the frames inside a hold are identical, from the still point to the end of the hold", async () => {
    for (const name of ["add-task", "details"]) {
      const r = result(first, name);
      const hashes = await frameHashes(r.clip!);
      expect(hashes.length).toBe(r.frames!);
      for (const h of r.holds!) {
        const final = h.frame === r.frames! - 1;
        const end = final ? h.frame : h.frame + TAIL;
        expect(h.frame - h.stillFrom).toBeGreaterThanOrEqual(LEAD);
        expect(end - h.stillFrom + 1).toBeGreaterThanOrEqual(FPS / 2); // at least 0.5 s
        expect(new Set(hashes.slice(h.stillFrom, end + 1)).size).toBe(1);
        // the still point is where the picture stopped changing
        if (h.stillFrom > 0) expect(hashes[h.stillFrom - 1]).not.toBe(hashes[h.stillFrom]);
        // the deck compares the frames 0.3 s either side of a hold: both are inside the still stretch
        const at = (t: number) => Math.min(r.frames! - 1, Math.floor(t * FPS));
        expect(hashes[at(h.t - 0.3)]).toBe(hashes[h.frame]);
        if (!final) expect(hashes[at(h.t + 0.3)]).toBe(hashes[h.frame]);
      }
    }
  }, 30_000);

  test("the clip shows motion between holds (the page and the cursor were recorded)", async () => {
    const hashes = await frameHashes(result(first, "add-task").clip!);
    expect(new Set(hashes).size).toBeGreaterThan(40);
  }, 30_000);

  test("two recordings of a case give identical frames and marks", async () => {
    // add-task covers typing, a click with a pressed-button transition, a timer and a keyframe animation
    const a = result(first, "add-task");
    const b = result(again, "add-task");
    expect(b.ok).toBe(true);
    expect(await frameHashes(b.clip!)).toEqual(await frameHashes(a.clip!));
    expect(readFileSync(b.marks!, "utf8")).toBe(readFileSync(a.marks!, "utf8"));
    expect(again.cases.map((c) => c.case)).toEqual(["add-task"]);
  }, 30_000);
});

/** Records one case of the fixture folder. */
const run = async (name: string, url: string, steps: unknown[], stillTimeout: number, extra: Partial<RecordOptions> = {}) => {
  const out = tempDir("case");
  const cases = parseCases([{ case: name, url, steps }]);
  const s = await recordCases({ cases, base: FIXTURE, out, browser, stillTimeout, log: quiet, ...extra });
  const r = s.cases[0]!;
  return { s, r, out };
};

describe("failures", () => {
  test("a missing hook fails the case, naming the case and the hook, and leaves no clip", async () => {
    const { s, r, out } = await run("missing-hook", "index.html?case=details", [{ hold: "no-such-hook" }], 0.5);
    expect(s.ok).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('case "missing-hook", step 1 (hold "no-such-hook"): no element matches [data-demo="no-such-hook"]');
    expect(existsSync(join(out, "missing-hook.mp4"))).toBe(false);
    expect(existsSync(join(out, "missing-hook.marks.json"))).toBe(false);
    expect(existsSync(join(out, ".missing-hook.partial.mp4"))).toBe(false);
  }, 30_000);

  test("a page that never settles fails the hold", async () => {
    const { r } = await run("never-still", "index.html?case=spinner", [{ hold: "task-list" }], 1);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/^case "never-still", step 1 \(hold "task-list"\): the page did not become still within 1 s \(running: CSSAnimation spin on span\.spinner\)$/);
  }, 30_000);

  test("a click selector that matches several elements fails", async () => {
    const { r } = await run("ambiguous", "index.html?case=details", [{ click: ".row .open" }, { hold: "details-panel" }], 0.3);
    expect(r.error).toBe('case "ambiguous", step 1 (click .row .open): .row .open matches 4 visible elements; it must match exactly one');
  }, 30_000);

  test("two holds in a row: the spot moves on without a release and the picture stays still", async () => {
    const { r } = await run("two-stops", "index.html?case=details", [{ hold: "task-list" }, { hold: "new-task" }], 1);
    expect(r.ok).toBe(true);
    const marks = marksOf(r);
    expect(marks).toEqual([
      { t: r.holds![0]!.t, hold: true, spot: BOX["task-list"] },
      { t: r.holds![1]!.t, hold: true, spot: { x: 160, y: 840, w: 640, h: 80 } },
    ]);
    expect(marks[1]!.t - marks[0]!.t).toBeGreaterThanOrEqual(0.45); // room for the deck's spotlight to move
    const hashes = await frameHashes(r.clip!);
    expect(new Set(hashes).size).toBe(1);
    expect(hashes.length).toBe(r.frames!);
  }, 30_000);

  test("an invalid selector fails before recording, naming the step", async () => {
    const { r, out } = await run("bad-selector", "probes.html", [{ hold: "panel" }, { click: "[data-demo=01-toggle]" }], 0.3);
    expect(r.error).toBe('case "bad-selector", step 2 (click [data-demo=01-toggle]): [data-demo=01-toggle] is not a valid CSS selector'
      + ' (an attribute value that is not a CSS identifier, for example one starting with a digit, needs quotes: [data-demo="name"])');
    expect(existsSync(join(out, ".bad-selector.partial.mp4"))).toBe(false);
  }, 30_000);

  test("one failing case does not stop the others", async () => {
    const out = tempDir("mixed");
    const cases = parseCases([
      { case: "broken", url: "index.html?case=details", steps: [{ hold: "nope" }] },
      { case: "fine", url: "index.html?case=details", steps: [{ hold: "task-list" }] },
    ]);
    const s = await recordCases({ cases, base: FIXTURE, out, browser, stillTimeout: 0.3, log: quiet });
    expect(s.cases.map((c) => [c.case, c.ok])).toEqual([["broken", false], ["fine", true]]);
    expect(s.ok).toBe(false);
    expect(existsSync(join(out, "fine.mp4"))).toBe(true);
    const summary = JSON.parse(readFileSync(join(out, "summary.json"), "utf8")) as RunSummary;
    expect(summary.cases.map((c) => c.ok)).toEqual([false, true]);
  }, 30_000);
});

describe("prototype edge cases", () => {
  const PROBE = { panel: { x: 160, y: 200, w: 600, h: 300 }, status: { x: 440, y: 560, w: 400, h: 80 }, arrived: { x: 160, y: 200, w: 600, h: 300 } };

  test("hooks repeated on a screen hidden with display:none are ignored, for a click and a hold", async () => {
    const { r } = await run("other-screen", "probes.html", [{ hold: "panel" }, { click: "[data-demo=toggle]" }, { hold: "panel" }], 1);
    expect([r.ok, r.error ?? null]).toEqual([true, null]);
    expect(r.warnings).toEqual([]);
    expect(r.holds!.map((h) => h.spot)).toEqual([PROBE.panel, PROBE.panel]);
  }, 30_000);

  test("a hold on a hook that exists but cannot be seen fails, saying why", async () => {
    const ghost = await run("ghost", "probes.html", [{ hold: "ghost" }], 0.3);
    expect(ghost.r.error).toBe('case "ghost", step 1 (hold "ghost"): [data-demo="ghost"] is hidden (visibility: hidden)');
    const faded = await run("faded", "probes.html", [{ hold: "faded" }], 0.3);
    expect(faded.r.error).toBe('case "faded", step 1 (hold "faded"): [data-demo="faded"] is hidden (opacity: 0 on it or a parent)');
    const click = await run("ghost-click", "probes.html", [{ click: "[data-demo=ghost]" }, { hold: "panel" }], 0.3);
    expect(click.r.error).toBe('case "ghost-click", step 1 (click [data-demo=ghost]): [data-demo=ghost] is hidden (visibility: hidden)');
  }, 30_000);

  test("a click that opens a file picker fails", async () => {
    const { r } = await run("picker", "probes.html", [{ click: "[data-demo=attach]" }, { hold: "panel" }], 0.5);
    expect(r.error).toBe('case "picker", step 1 (click [data-demo=attach]): a file chooser opened; file pickers are not supported'
      + " (attach with a button that adds a sample file to the page)");
  }, 30_000);

  test("typing into a native date input fails before any key is sent", async () => {
    const { r } = await run("date-input", "probes.html", [{ type: "[data-demo=when]", text: "03142027" }, { hold: "when" }], 0.5);
    expect(r.error).toBe('case "date-input", step 1 (type into [data-demo=when]): [data-demo=when] is an <input type=date>, whose digit order'
      + " follows the machine's region settings; type dates into a text input");
  }, 30_000);

  test("a native select is set by typing an option's label; clicking an option fails with that advice", async () => {
    const typed = await run("select-type", "probes.html", [{ type: "[data-demo=site]", text: "Site 2" }, { hold: "site" }], 0.5);
    expect([typed.r.ok, typed.r.error ?? null]).toEqual([true, null]);
    const clicked = await run("select-click", "probes.html", [{ click: "[data-demo=site] option[value=s2]" }, { hold: "site" }], 0.3);
    expect(clicked.r.error).toBe('case "select-click", step 1 (click [data-demo=site] option[value=s2]): [data-demo=site] option[value=s2] is an <option>'
      + ' of a native <select>, which cannot be clicked: use { "type": <the select>, "text": <the option\'s label> }');
  }, 30_000);

  test("a blocked request outside the prototype fails the case unless allowed", async () => {
    const strict = await run("offsite", "probes.html?case=offsite", [{ hold: "panel" }], 0.5);
    expect(strict.r.error).toBe('case "offsite", opening the page: blocked a request outside the prototype: https://cdn.example.com/probe.css'
      + " (the prototype must work offline; --allow-blocked records anyway)");
    const lax = await run("offsite", "probes.html?case=offsite", [{ hold: "panel" }], 0.5, { allowBlocked: true });
    expect(lax.r.ok).toBe(true);
    expect(lax.r.warnings).toEqual(["blocked a request outside the prototype: https://cdn.example.com/probe.css"]);
    expect(lax.s.settings.allowBlocked).toBe(true);
  }, 30_000);

  test("a hold taken while a page timer is still due warns", async () => {
    const { r } = await run("late-status", "probes.html", [{ click: "[data-demo=send]" }, { hold: "status" }], 2);
    expect(r.ok).toBe(true);
    expect(r.holds![0]!.spot).toEqual(PROBE.status);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/^step 2 \(hold "status"\): a page timer is due \d\.\d\d s after the mark; if it changes the picture, put a wait before this hold$/);
  }, 30_000);

  test("a case that loads another page records it from its own clock, the same way twice", async () => {
    const out = tempDir("nav");
    const steps = [{ hold: "panel" }, { click: "[data-demo=next-page]" }, { hold: "arrived" }];
    const cases = parseCases([{ case: "nav-a", url: "probes.html", steps }, { case: "nav-b", url: "probes.html", steps }]);
    const s = await recordCases({ cases, base: FIXTURE, out, browser, stillTimeout: 2, log: quiet });
    expect(s.cases.map((c) => [c.case, c.ok, c.error ?? null, c.warnings])).toEqual([["nav-a", true, null, []], ["nav-b", true, null, []]]);
    const [a, b] = s.cases as [CaseResult, CaseResult];
    expect(a.holds!.map((h) => h.spot)).toEqual([PROBE.panel, PROBE.arrived]);
    expect(await frameHashes(b.clip!)).toEqual(await frameHashes(a.clip!));
    expect(readFileSync(b.marks!, "utf8")).toBe(readFileSync(a.marks!, "utf8"));
  }, 60_000);
});

describe("cli", () => {
  test("record exits 1 and names the problem when a case fails", async () => {
    const dir = tempDir("cli");
    const cases = join(dir, "cases.json");
    writeFileSync(cases, JSON.stringify([{ case: "cli-missing", url: "index.html?case=details", steps: [{ hold: "absent" }] }]));
    const p = Bun.spawn(["bun", join(import.meta.dir, "../src/cli.ts"), "record", "--cases", cases, "--base", FIXTURE, "--out", join(dir, "out"), "--still-timeout", "0.3"], { stdout: "pipe", stderr: "pipe" });
    const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
    expect(code).toBe(1);
    expect(err).toContain('cli-missing: FAILED: case "cli-missing", step 1 (hold "absent"): no element matches [data-demo="absent"]');
    expect(existsSync(join(dir, "out", "summary.json"))).toBe(true);
  }, 60_000);
});
