// Pure parts: the cases file, the Chrome lookup, marks, the cursor path and the CLI arguments.
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHROME_ENV, findCachedChrome, resolveChrome } from "../src/browser.ts";
import { CasesError, loadCases, parseCases } from "../src/cases.ts";
import { parseArgs, UsageError } from "../src/cli.ts";
import { Cursor, easeInOutCubic, glideFrames, glidePath } from "../src/cursor.ts";
import { buildMarks, frameCentre, insideFrame, spotOf } from "../src/marks.ts";
import { CASES_FILE, tempDir } from "./helpers.ts";

describe("cases file", () => {
  test("the fixture's cases file loads", () => {
    const cases = loadCases(CASES_FILE);
    expect(cases.map((c) => c.case)).toEqual(["add-task", "details"]);
    expect(cases[0]!.steps[1]).toEqual({ type: "[data-demo=new-task]", text: "Call the bakery" });
  });

  const bad: [string, unknown, RegExp][] = [
    ["not an array", { case: "a" }, /must be a JSON array/],
    ["empty", [], /has no cases/],
    ["bad name", [{ case: "a/b", url: "x", steps: [{ wait: 1 }] }], /\[0\]\.case must be a name/],
    ["duplicate", [{ case: "a", url: "x", steps: [{ wait: 1 }] }, { case: "a", url: "y", steps: [{ wait: 1 }] }], /case "a" appears twice/],
    ["no steps", [{ case: "a", url: "x", steps: [] }], /case "a": steps must be a non-empty array/],
    ["two actions", [{ case: "a", url: "x", steps: [{ click: "#b", hold: "c" }] }], /steps\[0\] must have exactly one of click, type, wait, hold/],
    ["unknown field", [{ case: "a", url: "x", steps: [{ click: "#b", delay: 3 }] }], /steps\[0\] has unknown field "delay"/],
    ["type without text", [{ case: "a", url: "x", steps: [{ type: "#b" }] }], /steps\[0\]\.text must be a non-empty string/],
    ["negative wait", [{ case: "a", url: "x", steps: [{ wait: -5 }] }], /steps\[0\]\.wait must be a number/],
    ["quote in hook", [{ case: "a", url: "x", steps: [{ hold: 'x"y' }] }], /steps\[0\]\.hold must be a data-demo name/],
  ];
  for (const [label, json, re] of bad) {
    test(`rejects: ${label}`, () => {
      expect(() => parseCases(json, "/some/where/demo-cases.json")).toThrow(re);
      expect(() => parseCases(json, "/some/where/demo-cases.json")).toThrow(CasesError);
    });
  }
  test("errors start with the file name", () => {
    expect(() => parseCases([], "/x/my-cases.json")).toThrow(/^my-cases\.json: /);
  });
});

describe("chrome lookup", () => {
  const fakeCache = () => {
    const root = tempDir("chrome");
    for (const [ver, plat] of [["mac-9.0.1.2", "chrome-headless-shell-mac-x64"], ["linux64-152.0.7977.30", "chrome-headless-shell-linux64"], ["linux64-21.0.0.0", "chrome-headless-shell-linux64"]]) {
      const dir = join(root, "chrome", "chrome-headless-shell", ver!, plat!);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "chrome-headless-shell"), "");
      chmodSync(join(dir, "chrome-headless-shell"), 0o755);
    }
    return root;
  };
  test("finds the newest headless shell in any platform folder", () => {
    const root = fakeCache();
    expect(findCachedChrome(root)).toBe(join(root, "chrome", "chrome-headless-shell", "linux64-152.0.7977.30", "chrome-headless-shell-linux64", "chrome-headless-shell"));
    expect(findCachedChrome(join(root, "missing"))).toBeNull();
  });
  test("--chrome beats the env var, which beats the cache", () => {
    const root = fakeCache();
    const flag = join(root, "flag-chrome");
    const env = join(root, "env-chrome");
    writeFileSync(flag, "");
    writeFileSync(env, "");
    expect(resolveChrome(flag, { [CHROME_ENV]: env }, root)).toBe(flag);
    expect(resolveChrome(undefined, { [CHROME_ENV]: env }, root)).toBe(env);
    expect(resolveChrome(undefined, {}, root)).toContain("linux64-152.0.7977.30");
    expect(() => resolveChrome(join(root, "nope"), {}, root)).toThrow(/Chrome not found at .*nope \(from --chrome\)/);
    expect(() => resolveChrome(undefined, {}, join(root, "empty"))).toThrow(/no Chrome found/);
  });
});

describe("marks", () => {
  test("frameCentre gives frame centres that the deck's snapping leaves alone", () => {
    expect(frameCentre(0)).toBe(0.016667);
    expect(frameCentre(15)).toBe(0.516667);
    for (const i of [0, 1, 14, 15, 299, 4499]) {
      const t = frameCentre(i);
      expect((Math.round(t * 30 - 0.5) + 0.5) / 30).toBeCloseTo(t, 5);
      expect(Math.round(t * 30 - 0.5)).toBe(i);
    }
  });
  test("spots are whole pixels rounded outwards", () => {
    expect(spotOf({ x: 10, y: 20, w: 300, h: 40 })).toEqual({ x: 10, y: 20, w: 300, h: 40 });
    expect(spotOf({ x: 10.4, y: 20.6, w: 100.2, h: 40.1 })).toEqual({ x: 10, y: 20, w: 101, h: 41 });
    expect(insideFrame({ x: 0, y: 0, w: 1920, h: 1080 }, 1920, 1080)).toBe(true);
    expect(insideFrame({ x: 1900, y: 0, w: 21, h: 10 }, 1920, 1080)).toBe(false);
    expect(insideFrame({ x: 5, y: 5, w: 0, h: 10 }, 1920, 1080)).toBe(false);
  });
  test("buildMarks releases the spotlight one frame after a hold followed by an action", () => {
    const spot = { x: 1, y: 2, w: 3, h: 4 };
    expect(buildMarks([
      { name: "a", stillFrom: 0, frame: 15, spot, release: true },
      { name: "b", stillFrom: 40, frame: 55, spot, release: false },
      { name: "c", stillFrom: 66, frame: 81, spot, release: false },
    ])).toEqual([
      { t: frameCentre(15), hold: true, spot },
      { t: frameCentre(16), spot: null },
      { t: frameCentre(55), hold: true, spot },
      { t: frameCentre(81), hold: true, spot },
    ]);
  });
});

describe("cursor", () => {
  test("a glide ends on its target, eases, and is the same every time", () => {
    const from = { x: 1500, y: 900 };
    const to = { x: 400, y: 300 };
    const n = glideFrames(from, to);
    expect(n).toBeGreaterThanOrEqual(11);
    expect(n).toBeLessThanOrEqual(24);
    const path = glidePath(from, to, n);
    expect(path.length).toBe(n);
    expect(path.at(-1)).toEqual(to);
    expect(glidePath(from, to, n)).toEqual(path);
    const step = (i: number) => Math.hypot(path[i]!.x - (i ? path[i - 1]!.x : from.x), path[i]!.y - (i ? path[i - 1]!.y : from.y));
    expect(step(0)).toBeLessThan(step(Math.floor(n / 2))); // slow start
    expect(step(n - 1)).toBeLessThan(step(Math.floor(n / 2))); // slow end
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
  });
  test("the cursor fades in, presses and shows a ripple that fades", () => {
    const c = new Cursor();
    expect(c.visual(0)).toBeNull();
    c.appear({ x: 10, y: 20 }, 5);
    expect(c.visual(5)!.opacity).toBeCloseTo(1 / 6, 2);
    expect(c.visual(10)!.opacity).toBe(1);
    c.press(20);
    expect(c.visual(20)!.scale).toBeLessThan(1);
    expect(c.visual(24)!.scale).toBe(1);
    expect(c.visual(20)!.ring!.a).toBeGreaterThan(c.visual(28)!.ring!.a);
    expect(c.visual(32)!.ring).toBeNull();
  });
});

describe("cli arguments", () => {
  test("parses record options; --base defaults to the cases file's folder", () => {
    expect(parseArgs(["record", "--cases", "/p/demo-cases.json", "--out", "o", "--case", "a", "--case", "b", "--still-timeout", "2.5"])).toEqual({
      cases: "/p/demo-cases.json", out: "o", base: "/p", only: ["a", "b"], chrome: undefined, stillTimeout: 2.5, now: undefined, timezone: undefined, allowBlocked: false,
    });
    expect(parseArgs(["record", "--cases", "c.json", "--out", "o", "--base", "http://localhost:5173/", "--chrome", "/c", "--now", "2026-03-03T09:00:00Z", "--tz", "Asia/Bangkok"]))
      .toMatchObject({ base: "http://localhost:5173/", chrome: "/c", now: "2026-03-03T09:00:00Z", timezone: "Asia/Bangkok" });
  });
  test("--allow-blocked is a flag without a value", () => {
    expect(parseArgs(["record", "--allow-blocked", "--cases", "c.json", "--out", "o"])).toMatchObject({ cases: "c.json", out: "o", allowBlocked: true });
  });
  for (const [argv, re] of [
    [[], /missing command/],
    [["play"], /unknown command "play"/],
    [["record", "--out", "o"], /--cases is required/],
    [["record", "--cases", "c"], /--out is required/],
    [["record", "--cases", "c", "--out", "o", "--fps", "60"], /unknown option --fps/],
    [["record", "--cases", "--out", "o"], /--cases needs a value/],
    [["record", "--cases", "c", "--out", "o", "--still-timeout", "0"], /--still-timeout must be a positive number/],
  ] as [string[], RegExp][]) {
    test(`usage error: ${argv.join(" ") || "(none)"}`, () => {
      expect(() => parseArgs(argv)).toThrow(re);
      expect(() => parseArgs(argv)).toThrow(UsageError);
    });
  }
});
