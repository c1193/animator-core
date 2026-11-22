# demo-recorder

Records an HTML prototype, case by case, into clips that a slide deck plays between holds. Each case gives one
**30 fps 1920×1080 H.264 clip** with a visible fake cursor, plus a **marks file** that says where the clip stops
(holds) and which element to spotlight at each stop. Recording is **deterministic**: two recordings of a case give
the same frames, bit for bit, on the same machine.

```sh
cd tools/demo-recorder && bun install
bun src/cli.ts record --cases <demo-cases.json> --out <dir> [--base <folder|url>] [--case <name>]... [--chrome <path>]
```

| Option | |
|---|---|
| `--cases <file>` | the cases file (below) |
| `--out <dir>` | where `<case>.mp4`, `<case>.marks.json` and `summary.json` are written |
| `--base <folder\|url>` | what case URLs are relative to. A folder is served over http on `127.0.0.1` (a free port) by the recorder; an `http(s)` URL is used as is. Default: the cases file's folder |
| `--case <name>` | record only this case (repeatable) |
| `--chrome <path>` | Chrome to drive. Default: `$DEMO_RECORDER_CHROME`, then the newest headless shell under `~/.cache/hyperframes/chrome/` (the browser the animation tool's renderer installs: `npx hyperframes browser ensure`) |
| `--still-timeout <s>` | clip seconds a hold may wait for the page to become still, and a click for its target to appear (default 5) |
| `--now <date>` | what `Date.now()` returns when a page opens (default `2026-01-01T00:00:00Z`) |
| `--tz <zone>` | IANA time zone of the pages (default `UTC`) |

Needs `bun` and `ffmpeg`/`ffprobe` (with libx264) on `PATH`. Exit code 0 when every case recorded, 1 when any case
failed (the others still record), 2 on a usage error.

## The cases file

```json
[
  {
    "case": "add-task",
    "url": "index.html?case=add-task",
    "steps": [
      { "hold": "task-list" },
      { "type": "[data-demo=new-task]", "text": "Call the bakery" },
      { "click": "[data-demo=add-task]" },
      { "wait": 600 },
      { "hold": "task-5" }
    ]
  }
]
```

- `case`: letters, digits, `.`, `_`, `-`; it names the output files.
- `url`: resolved against `--base` unless absolute.
- Steps, run in order:
  - `{ "click": <css selector> }`: waits until no transition is running, waits for the selector to match exactly one
    visible element inside the frame that nothing covers at its centre, glides the cursor there, presses (a short
    press with a ripple) and clicks.
  - `{ "type": <css selector>, "text": <string> }`: clicks the field first unless it already has focus, then types
    at 10 characters a second (one every 3 frames). `\n` presses Enter. Non-Latin text is inserted character by
    character.
  - `{ "wait": <ms> }`: records that long.
  - `{ "hold": <data-demo name> }`: a stop of the deck on `[data-demo="<name>"]` (see marks).

A failing step fails its case with a message that names the case, the step and the problem, for example
`case "add-task", step 5 (hold "task-5"): no element matches [data-demo="task-5"]`, and leaves no clip or marks
for that case.

## What a clip looks like

- The page opens in a fresh browser context (no storage carried over), fonts and requests finish, and the page's
  clock runs (unrecorded) until its first screen has settled. Frame 0 is that settled screen.
- When the first step is an action, 0.5 s of the still screen comes first.
- The cursor is drawn by the recorder on top of the page (a closed shadow root, `pointer-events: none`). It fades
  in near its first target, glides along a slight arc with ease-in-out (0.35–0.8 s), and shrinks briefly with a
  ripple when it presses.
- The real mouse only touches the page for a click: it moves to the target, presses, releases, and is then parked
  off the page, so nothing stays hovered.
- Format: H.264, yuv420p, BT.709 (tagged), constant 30 fps, no audio, `+faststart`, **lossless** (`-qp 0`). Lossless
  is what keeps every frame of a hold identical after decoding (a lossy encode drifts on still frames). The profile
  this gives is *High 4:4:4 Predictive*: ffmpeg, ffplay, mpv and VLC play it; QuickTime and browsers do not. The deck
  re-encodes every clip for playback, so this only matters for previewing a raw clip.
- After the last step: if it is a hold, the clip ends on that hold's frame; otherwise the recorder records until
  the page has been still for 0.5 s.

## The marks file (`<case>.marks.json`)

A JSON array in the deck's `Mark` shape (`{ t, hold?, spot?, caption?, rate? }`). The recorder writes:

```json
[
  { "t": 0.516667, "hold": true, "spot": { "x": 160, "y": 200, "w": 880, "h": 600 } },
  { "t": 0.55, "spot": null },
  { "t": 4.35, "hold": true, "spot": { "x": 160, "y": 584, "w": 880, "h": 96 } }
]
```

- **One hold mark per `hold` step.** The recorder waits until the hook element exists and the picture stops
  changing (no running animation, identical pixels), then records 0.5 s more of the still picture and puts the mark
  there: the deck's spotlight, which moves in during the 0.45 s before a hold, arrives over a still picture. Another
  ⅓ s of the same picture follows the mark, so the frames 0.3 s before and after it are identical (the deck warns
  about holds on a moving picture). A hold that is the case's last step ends the clip on its mark instead, so the
  clip's end, where the deck always holds, is that same stop and not a second key press.
- `t` is in clip seconds and always the centre of a frame, `(n + 0.5) / 30`, rounded to 6 decimals, so the deck's
  frame snapping leaves it unchanged.
- `spot` is the element's `getBoundingClientRect()` in clip pixels (CSS px at 1920×1080, device pixel ratio 1),
  rounded outwards to whole pixels. A hook whose box is empty or not fully inside the frame fails the case.
- **`{ "t", "spot": null }`** one frame after a hold, when the next step is an action (click, type or wait): it
  takes the spotlight away before the cursor moves. Between two holds in a row the spot simply moves on.
- No `caption` and no `rate`: add them in the deck. Re-recording rewrites this file.

`summary.json` lists every case of the run: `ok`, the clip and marks paths, the frame count and duration, and per
hold its name, `t`, mark frame, first still frame (`stillFrom`) and spot, plus any error and warnings (page errors,
console errors, accepted dialogs, blocked requests).

## How it stays deterministic

A script injected before the page's own (`evaluateOnNewDocument`) replaces the page's clocks with a virtual one that
moves exactly 1/30 s between two screenshots: `setTimeout`/`setInterval`, `requestAnimationFrame`,
`requestIdleCallback`, `performance.now()` and `Date`. Chrome's document timeline is frozen over CDP
(`Animation.setPlaybackRate 0`), and each frame the script moves every running Web Animation (CSS transitions, CSS
animations, `element.animate()`) forward by one frame. Text carets are steady (`caret-animation: manual`) and smooth
scrolling is off. Requests are waited for before the next frame, so a response always lands on the same frame.
Requests to other origins than the prototype's are blocked (and reported). Chrome runs with
`--run-all-compositor-stages-before-draw`, `--disable-checker-imaging` and `--disable-threaded-animation`, so a
screenshot shows a fully drawn frame. Frames in which nothing could have changed reuse the previous screenshot.

## Limits

- Deterministic per machine and Chrome build: fonts render differently on other systems.
- Real-time things the clock does not reach: animated GIFs, `<video>`, SVG SMIL, Web Workers' timers, iframes (they
  keep the real clock), `event.timeStamp`, and work a page schedules with `postMessage`/`MessageChannel` that takes
  longer than one rendering frame (the recorder yields to the page after every input, which covers the render
  scheduling of common frameworks). `document.timeline.currentTime` stays frozen.
- A Web Animation that the page pauses and resumes itself is resumed from where it was, but may gain up to one
  frame.
- A page that keeps changing (a looping animation, a ticking clock) never holds: the hold fails after
  `--still-timeout`. A click waits for finite animations only.
- No scrolling, no second tab or window, no file pickers. Hooks inside shadow DOM are not found by `[data-demo]`.
- Navigations are followed (the new page's clock starts at 0), but a case is meant to stay on one page.

## Tests

`bun test` (about 30 s) records the fixture prototype in `test/fixtures/tasks/` (an invented task list that follows
the demo contract: fixed 1920×1080 layout, seeded data, `?case=` URLs, `data-demo` hooks, short transitions) and
checks the clips with ffprobe and ffmpeg frame hashes: size, frame rate and codec; marks against the fixture's pixel
geometry; identical frames inside every hold; identical frames across two recordings; and the failures (missing
hook, a page that never settles, an ambiguous selector, the CLI's exit code). `bunx tsc --noEmit -p .` typechecks.
