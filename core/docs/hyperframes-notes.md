# HyperFrames seam notes (pinned hyperframes 0.9.48) — Task 1B findings, 2026-11-15

Verified by `test/skeleton.test.ts` (hand-written page renders 1920x1080@30, 2.0 s, motion + stage colour correct, Thai line correct).

1. **Registration API**: `window.__timelines["<compositionId>"] = gsap.timeline({ paused: true })` (docs topic `gsap`).
   **Async registration is supported**: the page awaited `document.fonts.load()` + `document.fonts.ready` before registering;
   the capture waits for registration (timeout 45 s). A script that throws before registering blocks the render with
   `sub_timeline_script_failure` and exit code 1 — loud failure, which we want.
2. **Duration**: taken from the root's `data-duration` (root also had `data-start="0"`). Set it explicitly from our plan.
3. **Root attributes**: `<div id="root" data-composition-id="root" data-width="1920" data-height="1080" data-start="0" data-duration="<sec>">`.
   Elements with `data-start` get runtime-controlled visibility — do NOT put `data-start` on our own children.
   Painting the background on a full-size child div works (pixel test passed); don't rely on body/html background.
4. **Chrome**: present at `~/.cache/puppeteer/chrome-headless-shell/linux-150.0.7871.24/...` — `hyperframes browser path` prints it,
   `hyperframes browser ensure` downloads if missing. No Bun `trustedDependencies` needed.
5. **snapshot**: exists in 0.9.48 (`hyperframes snapshot`) — Task 13 may use it; puppeteer screenshot remains the fallback.
6. **@hyperframes/core**: not a dependency of the 0.9.48 CLI package (it is bundled). We do NOT import it; registration uses `window.__timelines`.
7. **Render CLI**: `hyperframes render -c <index.html> -o <out.mp4> -f 30 -q <draft|looks|delivery>`; run with cwd = composition dir.
   The page is served over `http://localhost:<port>/` — **`file://` URLs are blocked**: every asset (fonts, svg, js) must be a
   relative file inside the composition directory.
   Useful flags: `-w <workers>` (default auto), `--no-browser-gpu` / `--browser-gpu`, `--gpu` (NVENC encode), `--chroma-subsampling 444`.
8. **GPU in WSL**: `browserGpuMode probe → software (WebGL unavailable)` → SwiftShader. Effects that need GPU (blur, big shadows,
   WebGL) will be slow; keep them out until measured. 2 s draft render took 5.8 s wall (mostly startup).
9. **Telemetry**: disabled with `hyperframes telemetry disable` (✓ Telemetry disabled).

## Task 11 additions (composition writer + render adapter), 2026-11-15

Verified by `test/render.test.ts` (generated page, bundled runtime, red-square fixture).

10. **Bundled GSAP works**: one IIFE `bundle.js` (Bun.build, format iife, classic `<script>` at end of body). The entry sets
    `window.gsap` to the bundled instance (HF hooks it) and registers `window.__timelines["root"]` spelled out literally:
    `hyperframes lint` only sees the registration when written that way.
11. **Lint false positives**: `hyperframes lint` reports 2 `non_deterministic_code` errors inside bundled GSAP
    (`Math.random` in `gsap.utils.shuffle`, `Date.now` in matchMedia). Library code, never called by sequences. So
    `render --strict` cannot be used on our bundle as is; we render with the default (lint reported, render continues).
12. **Async throw fails the render loudly**: a rejected entry promise (sequence `mount` throws) shows as `[Browser:PAGEERROR]`,
    each timeline wait is cut short after ~5 s, `sub_timeline_script_failure`, exit 1 (~20 s total: HF retries in a
    fresh screenshot session before giving up).
13. **snapshot**: `hyperframes snapshot <dir> --at t1,t2 --no-end --keep --json -o <out>` prints a JSON envelope on stdout:
    `{ ok, outputDir, frames: [{ path, time }], contactSheets }`, frames in requested order, files `at-<t>s.png`
    (1920x1080). Without `--keep` it CLEARS the output dir first. ~5.5 s for 2 stills.
14. **Self-update**: the CLI path contains `/.bun/`, which `detectInstaller` treats as a bun global install (the
    workspace-link and npx/bunx checks before it don't match); in an attended terminal it may
    `bun add -g hyperframes@<newer>` in the background. Our spawns set `HYPERFRAMES_NO_UPDATE_CHECK=1` and
    `HYPERFRAMES_NO_AUTO_INSTALL=1` (plus `HYPERFRAMES_NO_TELEMETRY=1`). Spawned without a TTY it already counts as unattended.
15. **Speed**: 2 s draft render of the generated page = ~6 s wall (HF itself reports ~2.7 s; rest is CLI + browser start),
    software GPU (SwiftShader) in WSL.

## Task 13/14 additions (self-check + CLI), 2026-11-15

16. **Chrome path moved**: `hyperframes browser path` now prints `~/.cache/hyperframes/chrome/chrome-headless-shell/linux-152.0.7977.30/...`
    (not the puppeteer cache in item 4). Never hardcode it: `hyperframesBrowserPath()` (render/hyperframes.ts) asks the CLI once per process.
17. **puppeteer-core under Bun works** (24.43.1, also with the happy-dom test preload): launch + page ~0.15 s. No node fallback needed.
    It is a runtime dependency now (`anim check`). The self-check serves the build dir over `http://127.0.0.1:<random>` (Bun.serve).
18. **Check stills** use `page.screenshot` of the audited page (same seek state the audit saw, ~0.1 s each) rather than
    `hyperframes snapshot` (separate browser session, ~5 s). The final MP4 frames remain the render truth (G1 step 3).
19. **Page error in `render`**: HF reports it as `sub_timeline_script_failure` with the page's message
    (e.g. `text not pre-segmented: "…"`), exit 1, ~11 s. `anim render` passes that through on stderr.
