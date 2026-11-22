import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const FIXTURE = resolve(import.meta.dir, "fixtures/tasks");
export const CASES_FILE = join(FIXTURE, "demo-cases.json");

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `demo-recorder-${prefix}-`));
}

async function run(cmd: string[]): Promise<string> {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err}`);
  return out;
}

export interface Probe {
  streams: { codec_type: string; codec_name: string; width?: number; height?: number; pix_fmt?: string; r_frame_rate?: string; avg_frame_rate?: string; nb_frames?: string }[];
}

export async function probe(file: string): Promise<Probe> {
  return JSON.parse(await run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", file])) as Probe;
}

/** MD5 of every decoded frame, in order. */
export async function frameHashes(file: string): Promise<string[]> {
  const out = await run(["ffmpeg", "-v", "error", "-i", file, "-f", "framemd5", "-"]);
  return out.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(",").at(-1)!.trim());
}
