// Frames in (PNG), H.264 out: constant 30 fps, yuv420p, BT.709 colour, tagged as such. ffmpeg comes from PATH.
import type { Subprocess } from "bun";

/**
 * Encoder settings. Lossless (qp 0) keeps every still frame of a hold bit-identical after decoding, which is what the
 * deck's hold and motion checks compare; the deck re-encodes each clip for playback anyway.
 */
export const ENCODE_ARGS = [
  "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
  "-c:v", "libx264", "-preset", "veryfast", "-qp", "0",
  "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
  "-r", "30", "-fps_mode", "cfr", "-an", "-movflags", "+faststart",
];

export class Encoder {
  private proc: Subprocess<"pipe", "ignore", "pipe">;
  private stderr: Promise<string>;
  readonly file: string;
  frames = 0;

  constructor(file: string, fps = 30) {
    this.file = file;
    this.proc = Bun.spawn(
      ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "-", ...ENCODE_ARGS, file],
      { stdin: "pipe", stdout: "ignore", stderr: "pipe" },
    );
    this.stderr = new Response(this.proc.stderr).text();
  }

  async write(png: Uint8Array): Promise<void> {
    this.proc.stdin.write(png);
    await this.proc.stdin.flush();
    this.frames++;
  }

  async finish(): Promise<void> {
    await this.proc.stdin.end();
    const code = await this.proc.exited;
    if (code !== 0) throw new Error(`ffmpeg failed (exit ${code}) writing ${this.file}: ${(await this.stderr).trim()}`);
  }

  /** Stops ffmpeg and waits for it to exit, so the caller can remove the file without ffmpeg writing it again. */
  async abort(): Promise<void> {
    // SIGKILL: ffmpeg blocked reading an open stdin does not act on SIGTERM (the read is restarted).
    try { this.proc.kill("SIGKILL"); } catch { /* already gone */ }
    try { await this.proc.stdin.end(); } catch { /* the pipe is closed */ }
    await this.proc.exited;
  }
}
