export interface Probe { width: number; height: number; fps: number; duration: number }

async function run(cmd: string[]): Promise<Uint8Array> {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const out = new Uint8Array(await new Response(p.stdout).arrayBuffer());
  const code = await p.exited;
  if (code !== 0) throw new Error(`${cmd[0]} failed: ${await new Response(p.stderr).text()}`);
  return out;
}

export async function ffprobe(path: string): Promise<Probe> {
  const out = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=width,height,r_frame_rate:format=duration", "-of", "json", path]);
  const j = JSON.parse(new TextDecoder().decode(out));
  const [n, d] = String(j.streams[0].r_frame_rate).split("/").map(Number);
  return { width: j.streams[0].width, height: j.streams[0].height, fps: n / (d || 1), duration: Number(j.format.duration) };
}

export async function pixelAt(path: string, t: number, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
  const p = await ffprobe(path);
  const raw = await run(["ffmpeg", "-v", "error", "-ss", String(t), "-i", path, "-frames:v", "1",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const i = (y * p.width + x) * 3;
  return { r: raw[i], g: raw[i + 1], b: raw[i + 2] };
}

export function colourDistance(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

export async function frameToPng(path: string, t: number, outPng: string): Promise<void> {
  await run(["ffmpeg", "-v", "error", "-y", "-ss", String(t), "-i", path, "-frames:v", "1", outPng]);
}
