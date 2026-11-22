// The cases file: one entry per recorded clip. Loaded and checked before any browser starts, so a typo fails fast.
import { readFileSync } from "node:fs";
import { basename } from "node:path";

export type Step =
  | { click: string }
  | { type: string; text: string }
  | { wait: number }
  | { hold: string };

export interface DemoCase {
  /** Clip name: <case>.mp4 and <case>.marks.json. */
  case: string;
  /** Page to open, relative to --base unless absolute (http:, https:, file:). */
  url: string;
  steps: Step[];
}

export const CASE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** data-demo names go inside a double-quoted attribute selector. */
const HOOK_NAME = /^[^"\\\n]+$/;

export class CasesError extends Error {}

export function hookSelector(name: string): string {
  return `[data-demo="${name}"]`;
}

/** Describes a step for messages: `step 3 (hold "summary")`. */
export function stepLabel(i: number, s: Step): string {
  if ("click" in s) return `step ${i + 1} (click ${s.click})`;
  if ("type" in s) return `step ${i + 1} (type into ${s.type})`;
  if ("wait" in s) return `step ${i + 1} (wait ${s.wait} ms)`;
  return `step ${i + 1} (hold "${s.hold}")`;
}

export function parseCases(json: unknown, file = "demo-cases.json"): DemoCase[] {
  const where = basename(file);
  const fail = (msg: string): never => { throw new CasesError(`${where}: ${msg}`); };
  if (!Array.isArray(json)) fail("must be a JSON array of cases");
  const list = json as unknown[];
  if (list.length === 0) fail("has no cases");
  const seen = new Set<string>();
  return list.map((raw, ci) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(`[${ci}] must be an object`);
    const c = raw as Record<string, unknown>;
    const name = c.case;
    if (typeof name !== "string" || !CASE_NAME.test(name)) fail(`[${ci}].case must be a name of letters, digits, ".", "_" or "-" (it names the output files)`);
    const label = `case "${name as string}"`;
    if (seen.has(name as string)) fail(`${label} appears twice`);
    seen.add(name as string);
    if (typeof c.url !== "string" || c.url.length === 0) fail(`${label}: url must be a non-empty string`);
    if (!Array.isArray(c.steps) || c.steps.length === 0) fail(`${label}: steps must be a non-empty array`);
    const steps = (c.steps as unknown[]).map((rs, si): Step => {
      const at = `${label}: steps[${si}]`;
      if (!rs || typeof rs !== "object" || Array.isArray(rs)) fail(`${at} must be an object`);
      const s = rs as Record<string, unknown>;
      const actions = ["click", "type", "wait", "hold"].filter((k) => k in s);
      if (actions.length !== 1) fail(`${at} must have exactly one of click, type, wait, hold`);
      const extra = Object.keys(s).filter((k) => k !== actions[0] && !(actions[0] === "type" && k === "text"));
      if (extra.length) fail(`${at} has unknown field ${extra.map((k) => `"${k}"`).join(", ")}`);
      switch (actions[0]) {
        case "click":
          if (typeof s.click !== "string" || !s.click.trim()) fail(`${at}.click must be a CSS selector`);
          return { click: s.click as string };
        case "type":
          if (typeof s.type !== "string" || !s.type.trim()) fail(`${at}.type must be a CSS selector`);
          if (typeof s.text !== "string" || s.text.length === 0) fail(`${at}.text must be a non-empty string`);
          return { type: s.type as string, text: s.text as string };
        case "wait":
          if (typeof s.wait !== "number" || !Number.isFinite(s.wait) || s.wait < 0) fail(`${at}.wait must be a number of milliseconds >= 0`);
          return { wait: s.wait as number };
        default:
          if (typeof s.hold !== "string" || !HOOK_NAME.test(s.hold)) fail(`${at}.hold must be a data-demo name (no quotes or backslashes)`);
          return { hold: s.hold as string };
      }
    });
    return { case: name as string, url: c.url as string, steps };
  });
}

export function loadCases(file: string): DemoCase[] {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new CasesError(`${basename(file)}: ${(e as Error).message}`);
  }
  return parseCases(json, file);
}
