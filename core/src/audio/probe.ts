/** Run a command; reject with its stderr on non-zero exit. */
export async function run(cmd: string[], stdin?: Uint8Array): Promise<{ stdout: string; stderr: string }> {
  const p = Bun.spawn(cmd, { stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${stderr.trim().slice(-2000)}`);
  return { stdout, stderr };
}

/**
 * ffmpeg args that read a filter graph from a file, for the `ffmpeg -version` first line given. ffmpeg 7.0 added
 * `-/filter_complex <file>` and deprecated `-filter_complex_script`; 8.0 removed the old flag. A line without a
 * release number (a git snapshot such as "N-117000-g…") is a recent build, so it gets the new form.
 */
export function filterComplexFileArgs(versionLine: string, file: string): string[] {
  const m = /^ffmpeg version n?(\d+)\./.exec(versionLine.trim());
  return m && Number(m[1]) < 7 ? ["-filter_complex_script", file] : ["-/filter_complex", file];
}

let ffmpegVersionLine: Promise<string> | undefined;

/** filterComplexFileArgs for the ffmpeg on PATH (its version is asked once per process). */
export async function filterComplexFromFile(file: string): Promise<string[]> {
  ffmpegVersionLine ??= run(["ffmpeg", "-hide_banner", "-version"]).then(({ stdout }) => stdout.split("\n")[0] ?? "");
  return filterComplexFileArgs(await ffmpegVersionLine, file);
}

export async function probeDuration(path: string): Promise<number> {
  const { stdout } = await run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", path]);
  const d = Number(stdout.trim());
  if (!Number.isFinite(d)) throw new Error(`ffprobe: no duration for ${path}`);
  return d;
}
