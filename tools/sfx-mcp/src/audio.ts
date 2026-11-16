// ffmpeg I/O and small file helpers. All analysis runs on 48 kHz float samples decoded here.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const SR = 48000;

/** Runs a process; throws with the tail of stderr when it fails. Never inherits stdout (the MCP server owns it). */
export async function run(args: string[], stdin?: Uint8Array): Promise<{ stdout: Uint8Array; stderr: string }> {
  const p = Bun.spawn(args, { stdin: stdin ? "pipe" : "ignore", stdout: "pipe", stderr: "pipe" });
  if (stdin && p.stdin) {
    p.stdin.write(stdin);
    await p.stdin.end();
  }
  const [out, err] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text()]);
  if ((await p.exited) !== 0) throw new Error(`${args[0]} failed: ${err.slice(-600)}`);
  return { stdout: new Uint8Array(out), stderr: err };
}

/**
 * Decodes any file ffmpeg reads into 48 kHz float channels (stereo by default: a mono file is copied to both sides,
 * as the engine's mix does). `start`/`duration` (s) cut a segment.
 */
export async function decode(path: string, opts: { channels?: 1 | 2; start?: number; duration?: number } = {}): Promise<Float32Array[]> {
  const ch = opts.channels ?? 2;
  const cut = [
    ...(opts.start !== undefined ? ["-ss", String(opts.start)] : []),
    ...(opts.duration !== undefined ? ["-t", String(opts.duration)] : []),
  ];
  const { stdout } = await run(["ffmpeg", "-v", "error", ...cut, "-i", path, "-af",
    `aresample=${SR},aformat=channel_layouts=${ch === 2 ? "stereo" : "mono"}`, "-f", "f32le", "-c:a", "pcm_f32le", "pipe:1"]);
  const all = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4));
  const n = Math.floor(all.length / ch);
  const out = Array.from({ length: ch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out[c]![i] = all[i * ch + c]!;
  return out;
}

/** 16-bit PCM WAV bytes (samples clipped to [-1, 1]). */
export function wavBytes(chs: Float32Array[], sr = SR): Uint8Array {
  const nch = chs.length, n = chs[0]?.length ?? 0;
  const data = n * nch * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + data, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nch * 2, true); v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      const s = Math.max(-1, Math.min(1, chs[c]![i]!));
      v.setInt16(o, Math.round(s * 32767), true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

export async function writeWav(path: string, chs: Float32Array[], sr = SR): Promise<void> {
  await Bun.write(path, wavBytes(chs, sr));
}

export function sha256(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function fileHash(path: string): string {
  return sha256(readFileSync(path));
}

export const dbToGain = (db: number) => 10 ** (db / 20);
export const gainToDb = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);
