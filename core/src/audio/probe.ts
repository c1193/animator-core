/** Run a command; reject with its stderr on non-zero exit. */
export async function run(cmd: string[], stdin?: Uint8Array): Promise<{ stdout: string; stderr: string }> {
  const p = Bun.spawn(cmd, { stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${stderr.trim().slice(-2000)}`);
  return { stdout, stderr };
}

export async function probeDuration(path: string): Promise<number> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", path]);
  const d = Number(stdout.trim());
  if (!Number.isFinite(d)) throw new Error(`ffprobe: no duration for ${path}`);
  return d;
}
