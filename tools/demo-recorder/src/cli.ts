#!/usr/bin/env bun
// demo-recorder CLI: `bun src/cli.ts record --cases <demo-cases.json> --base <folder|url> --out <dir> [...]`
import { dirname } from "node:path";
import { loadCases } from "./cases.ts";
import { CHROME_ENV } from "./browser.ts";
import { recordCases } from "./recorder.ts";

export const USAGE = `usage: demo-recorder record --cases <demo-cases.json> --out <dir> [options]

  --cases <file>         the cases file (JSON array of { case, url, steps })
  --out <dir>            where <case>.mp4, <case>.marks.json and summary.json go
  --base <folder|url>    what case URLs are relative to: a folder (served on 127.0.0.1) or an http(s) URL
                         (default: the cases file's folder)
  --case <name>          record only this case (repeatable)
  --chrome <path>        Chrome executable (default: $${CHROME_ENV}, then the HyperFrames headless shell)
  --still-timeout <s>    clip seconds a hold may wait for a still page (default 5)
  --now <date>           what Date.now() returns when a page opens (default 2026-01-01T00:00:00Z)
  --tz <zone>            IANA time zone of the pages (default UTC)
  --allow-blocked        a request outside the prototype is a warning, not a failed case (it is blocked either way)`;

export interface CliArgs {
  cases: string;
  out: string;
  base: string;
  only: string[];
  chrome?: string;
  stillTimeout?: number;
  now?: string;
  timezone?: string;
  allowBlocked: boolean;
}

export class UsageError extends Error {}

const VALUE_FLAGS = ["--cases", "--out", "--base", "--case", "--chrome", "--still-timeout", "--now", "--tz"];

export function parseArgs(argv: string[]): CliArgs {
  const [cmd, ...rest] = argv;
  if (cmd !== "record") throw new UsageError(cmd ? `unknown command "${cmd}"` : "missing command");
  const v: Record<string, string> = {};
  const only: string[] = [];
  let allowBlocked = false;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!;
    if (flag === "--allow-blocked") { allowBlocked = true; continue; }
    if (!VALUE_FLAGS.includes(flag)) throw new UsageError(`unknown option ${flag}`);
    const val = rest[++i];
    if (val === undefined || val.startsWith("--")) throw new UsageError(`${flag} needs a value`);
    if (flag === "--case") only.push(val);
    else v[flag] = val;
  }
  if (!v["--cases"]) throw new UsageError("--cases is required");
  if (!v["--out"]) throw new UsageError("--out is required");
  let stillTimeout: number | undefined;
  if (v["--still-timeout"] !== undefined) {
    stillTimeout = Number(v["--still-timeout"]);
    if (!Number.isFinite(stillTimeout) || stillTimeout <= 0) throw new UsageError("--still-timeout must be a positive number of seconds");
  }
  return {
    cases: v["--cases"],
    out: v["--out"],
    base: v["--base"] ?? dirname(v["--cases"]),
    only,
    chrome: v["--chrome"],
    stillTimeout,
    now: v["--now"],
    timezone: v["--tz"],
    allowBlocked,
  };
}

export async function main(argv: string[]): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    process.stderr.write(`demo-recorder: ${e.message}\n\n${USAGE}\n`);
    return 2;
  }
  try {
    const summary = await recordCases({
      cases: loadCases(args.cases),
      base: args.base,
      out: args.out,
      only: args.only,
      chrome: args.chrome,
      stillTimeout: args.stillTimeout,
      now: args.now,
      timezone: args.timezone,
      allowBlocked: args.allowBlocked,
    });
    return summary.ok ? 0 : 1;
  } catch (e) {
    process.stderr.write(`demo-recorder: ${(e as Error).message}\n`);
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
