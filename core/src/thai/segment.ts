import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const PY_PROJECT = resolve(import.meta.dir, "../../python");

function findUv(): string {
  const onPath = Bun.which("uv");
  if (onPath) return onPath;
  const fallback = join(homedir(), ".local", "bin", "uv");
  if (existsSync(fallback)) return fallback;
  throw new Error("thai segment: uv not found on PATH or at ~/.local/bin/uv");
}

/** Segments each text with PyThaiNLP newmm (core/python). Segments rejoin to the exact input. */
export async function segmentTexts(texts: string[], dictPaths: string[]): Promise<string[][]> {
  if (texts.length === 0) return [];
  const input = JSON.stringify({ texts, dicts: dictPaths.map((p) => resolve(p)) });
  const p = Bun.spawn([findUv(), "run", "--project", PY_PROJECT, "animtool-thai-segment"], {
    stdin: new TextEncoder().encode(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`thai segment: animtool-thai-segment exited ${code}\n${err}`);
  const segments = (JSON.parse(out) as { segments: string[][] }).segments;
  if (!Array.isArray(segments) || segments.length !== texts.length) {
    throw new Error(`thai segment: expected ${texts.length} segment lists, got ${out.slice(0, 200)}`);
  }
  return segments;
}
