// Finds and launches the Chrome the recorder drives. Same browser as the animation tool's renderer (the headless
// shell HyperFrames installs under ~/.cache/hyperframes), looked up on disk here so this tool has no dependency on it.
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import puppeteer, { type Browser } from "puppeteer-core";

export const CHROME_ENV = "DEMO_RECORDER_CHROME";
const BINARIES = ["chrome-headless-shell", "chrome-headless-shell.exe"];

/** "mac-152.0.7977.30" → [152, 0, 7977, 30]; anything else sorts first. */
function versionOf(dir: string): number[] {
  const m = /(\d+(?:\.\d+)*)$/.exec(dir);
  return m ? m[1]!.split(".").map(Number) : [];
}
function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * The newest headless shell under `<root>/chrome/chrome-headless-shell/<platform-version>/<platform folder>/`.
 * The platform folder names differ per OS (mac-x64, mac-arm64, linux64, win64), so every folder is searched.
 */
export function findCachedChrome(root = join(homedir(), ".cache", "hyperframes")): string | null {
  const base = join(root, "chrome", "chrome-headless-shell");
  if (!existsSync(base)) return null;
  const versions = readdirSync(base)
    .filter((d) => statSync(join(base, d)).isDirectory())
    .sort((a, b) => compareVersions(versionOf(b), versionOf(a)));
  for (const v of versions) {
    for (const sub of readdirSync(join(base, v))) {
      for (const bin of BINARIES) {
        const p = join(base, v, sub, bin);
        if (existsSync(p) && statSync(p).isFile()) return p;
      }
    }
  }
  return null;
}

/** --chrome, then $DEMO_RECORDER_CHROME, then the HyperFrames cache. */
export function resolveChrome(flag?: string, env: Record<string, string | undefined> = process.env, cacheRoot?: string): string {
  const pick = flag ?? env[CHROME_ENV];
  if (pick) {
    if (!existsSync(pick)) throw new Error(`Chrome not found at ${pick} (from ${flag ? "--chrome" : CHROME_ENV})`);
    return pick;
  }
  const found = findCachedChrome(cacheRoot);
  if (!found) {
    throw new Error(`no Chrome found: pass --chrome <path>, set ${CHROME_ENV}, or install the HyperFrames browser (\`npx hyperframes browser ensure\`)`);
  }
  return found;
}

export const VIEWPORT = { width: 1920, height: 1080 } as const;

export function launchChrome(executablePath: string): Promise<Browser> {
  return puppeteer.launch({
    executablePath,
    headless: true,
    defaultViewport: { ...VIEWPORT, deviceScaleFactor: 1 },
    args: [
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      "--force-device-scale-factor=1",
      "--hide-scrollbars",
      "--mute-audio",
      // Screenshots wait for a fully rastered frame, images decode before they paint, and animations stay on the
      // main thread where the recorder controls them (the frame-exact parts of Chrome's --deterministic-mode).
      "--run-all-compositor-stages-before-draw",
      "--disable-checker-imaging",
      "--disable-threaded-animation",
      "--disable-threaded-scrolling",
      "--disable-lcd-text",
      // Linux: unhinted glyphs keep their fractional advances, as on macOS. With hinting every advance is rounded to
      // a whole pixel, text runs wider and lines wrap where they do not on a Mac.
      "--font-render-hinting=none",
    ],
  });
}
