---
name: animtool
description: Use when making a narrated explainer video or an animated scene with the animationTool core - writing video.yaml and GSAP sequence modules, Thai TTS narration and captions, and building, checking or rendering 16:9 / 9:16 MP4s with the anim CLI. Covers the project layout, the spec schema, the sequence contract and determinism rules, Thai text, camera, the self-check loop, asset licensing and known gotchas.
---

# animtool: narrated explainer videos with the animationTool core

The pipeline: `video.yaml` + sequence modules → TTS per sentence (cached) → PyThaiNLP newmm segments → audio-first timing → captions → composition page → HyperFrames render → narration mix (−14 LUFS, −1.5 dBTP) → MP4 + SRT.
- Output is 1920×1080 (16:9) or 1080×1920 (9:16) at `meta.fps`.
- Captions are burned in as HTML and also written as `.srt`.

Truth lives in code. When this file and the code disagree, the code wins:
- spec: `core/src/spec/types.ts`, `core/src/spec/load.ts`, `core/src/spec/cues.ts`
- scene contract: `core/src/runtime/types.ts`
- CLI: `core/src/cli/anim.ts`

Examples:
- `project/slice/sequences/s01-slice.ts`: small, plain DOM, no kit.
- `project/kit-demo/`: Explainer Kit usage. It does **not** pass `check` as shipped: about 10 real `overflow-stage` hits where the camera framing cuts labels and cards at the frame edge (around 16.9, 19.75 and 21.5 s).

## 1. Consumer project layout

```
project/<name>/                 (repo root package.json workspaces: ["core", "project/*"])
├─ video.yaml        the clip: meta, sequences, beats, narration. Source of truth.
├─ sequences/        one .ts module per sequence (video.yaml `world:` points here)
├─ lexicon.yaml      optional: on-screen spelling -> what the TTS is sent
├─ dict.txt          optional: extra newmm words for this project, one per line
├─ sfx.yaml          optional sound-effects library: id -> { prompt, duration?, influence?, normalize? } | { path }
├─ assets/           icons/emoji fetched by addAssets (+ assets.lock.json, LICENSES-assets.md at project root)
├─ cache/            tts/ (wav+json per sentence, shared by every run), sfx/ (generated sounds + peak sidecars) and assets/ (HTTP cache). Git-ignored.
└─ out/              default --out: build/, timing.json, check/, <title-slug>.mp4/.srt, report.json, seq-<id>/
```

- `lexicon.yaml` and `dict.txt` are picked up by name, next to `video.yaml`.
- `dict.txt` is added on top of `core/thai/dict.txt`. Put generic words only in the core dictionary, never client terms.
- Sequences import core by relative path (`../../../core/src/...`). Never copy core into a project.
- Client content stays in its own project folder: nothing client-specific goes under `core/`.

## 2. `video.yaml`

```yaml
meta:
  title: "Soil Moisture 101"       # also the output slug (ASCII part only; an all-Thai title gives video.mp4)
  aspect: "16:9"                   # "16:9" (1920x1080) | "9:16" (1080x1920)
  fps: 30                          # positive integer
  lang: th                         # th | en
  voice:                           # provider, model, voice are required
    provider: elevenlabs           # elevenlabs | gemini | fake (a tone; no key; layout work only)
    model: eleven_v4
    voice: <voice-id>              # current provisional lock: see project/slice/video.yaml
    # style: "calm teacher"        # Gemini only (style prompt, not read aloud); ElevenLabs ignores it
    options:                       # provider extras, part of the TTS cache key
      voice_settings: { stability: 0.5 }   # ElevenLabs: sent as-is as the API's voice_settings
  timing:                          # optional, seconds; defaults shown
    leadIn: 0.5                    # sequence start -> its first sentence
    sentenceGap: 0.25              # between sentences of one beat
    beatGap: 0.5                   # between beats
    sequenceTail: 0.6              # last sentence end -> sequence end (per sequence: `tail`)
  music:                           # optional bed, path relative to video.yaml
    path: assets/music/bed.mp3
    gainDb: -18                    # default -18
    duck: true                     # default true: ducked under the narration
  sfx: { gainDb: -8 }              # optional SFX bus gain (default -8 dB); library: <path> (default sfx.yaml)
sequences:
  - id: s01-field                  # unique; used by --sequence and out/seq-<id>/
    world: sequences/s01-field.ts  # relative to video.yaml
    transitionOut: fade            # cut (default) | fade (0.4 s out, and 0.4 s into the next sequence)
    tail: 1.2                      # optional, 0..30 s: overrides meta.timing.sequenceTail for this sequence
    beats:
      - id: b01-dry                # unique across the WHOLE video, not just the sequence
        source: "research/soil.md" # required, non-empty: where this beat's facts come from
        params: { plot: "แปลง A", target: 30 }   # optional; arrives as ctx.beats[i].params
        narration: |
          ดินที่แห้งเกินไป{{cue:dry}}ทำให้รากดูดน้ำไม่ได้
          เซนเซอร์จะวัดความชื้น{{cue:sensor}}ทุกสิบห้านาที
        sfx:                       # optional: at = a cue of THIS beat (omitted: beat start), offset s, gainDb
          - { sound: pop, at: sensor, offset: -0.1 }
```

Sound effects (`core/docs/sfx.md`): `render` generates missing prompt sounds (ElevenLabs, `.elevenlabs` key) into `cache/sfx/`, peak-normalises every sound to −6 dBFS at mix time (`normalize: false` opts out), and lists the events in `report.json`. A prompt change is a new paid sound; `build` and `check` never generate.

Narration rules (`core/src/spec/cues.ts`):
- **One line is one sentence and one TTS call.** Whitespace collapses. Blank lines and marker-only lines are dropped, along with their cues.
- **Cue markers.**
  - `{{cue:name}}` marks a moment at that character. It is stripped before TTS and becomes `ctx.cues.name`, in seconds from the sequence start.
  - Cue names must be ASCII letters, digits, `_` or `-` (case-insensitive), with no spaces inside the braces. A Thai name (`{{cue:เริ่ม}}`), `{{ cue:x }}` or `{{cue:my cue}}` fails the load, naming the beat and line, instead of being spoken and captioned.
  - Cue names are unique within a sequence.
  - A marker adds no space: `ดิน{{cue:x}}แห้ง` is spoken as `ดินแห้ง`.
- **How a cue gets its time.**
  - It uses the vendor's per-character times (ElevenLabs) when the spoken text equals the display text char for char. Otherwise it is estimated in proportion to the character position.
  - A `lexicon.yaml` hit changes the spoken text. That sentence's cues and caption splits then fall back to the estimate.
  - A cue at the very end of a line lands at that sentence's end.
- **Params.** Every string leaf in `params` is pre-segmented automatically, so `ctx.text.th` accepts it.
- **Timing is audio-first** (`core/src/timing/build.ts`).
  - Sentence lengths come from the trimmed TTS audio.
  - A beat runs from its first sentence's start to its last sentence's end.
  - Sequences abut.
  - `<out>/timing.json` holds the real numbers: sentences, beats, per-sequence cues and captions.
- **Load errors.** The loader fails loudly on:
  - a bad aspect or fps, or a missing voice field
  - duplicate sequence or beat ids, or a duplicate cue in a sequence
  - a narration line still holding `{{` or `}}` after cue markers are stripped (a malformed marker)
  - a missing `world` file, `source` or narration
  - a `transitionOut` other than `cut` or `fade`, or a `tail` outside 0–30 s

## 3. Sequence module contract

```ts
import type { SequenceCtx } from "../../../core/src/runtime/index.ts";

const TITLE = "ความชื้นในดิน";
export const texts = [TITLE];            // every string you pass to ctx.text.th beyond narration + params

export function mount(root: HTMLElement, ctx: SequenceCtx) {
  const tl = ctx.gsap.timeline({ paused: true });
  tl.to({}, { duration: ctx.duration }, 0); // must be ctx.duration long (±1/fps) or the page throws
  const c = (n: string) => { const v = ctx.cues[n]; if (v === undefined) throw new Error(`missing cue ${n}`); return v; };
  // build DOM under root, add tweens at c("dry"), ctx.beats[i].start ...
  return tl;
}
```

- `ctx`:
  - `duration`
  - `cues` (name → s), `beats` (`{id, start, end, params}`, both relative to the sequence start)
  - `aspect`, `size` (`{w, h}`)
  - `text.th`, `camera`, `gsap`
- `root` is the camera-bound world element. Its parent is the sequence's clipped, screen-space root: put static backgrounds and grain there.
- The runtime adds the `cue:<name>` and `beat:<id>` labels to your timeline itself.
- Read cues through a helper that throws (`c()` above). A misspelt cue is `undefined`, and GSAP appends the tween at the end of the timeline. On your main timeline that shows up as a duration-mismatch page error that does not name the cue. Inside a kit part it can simply fire at the wrong time.
- No DOM access at module top level: the CLI imports the module in Bun to read `texts`.
- **Imports.** `.svg` imports as markup text (inline it, recolour it). `.png`, `.webp` and `.jpg` import as relative URLs. Types: `core/src/kit/assets.d.ts`.
- **Tokens and fonts.**
  - Use the tokens in `core/tokens/tokens.css` (colours, `--fs-*` per aspect, `--safe-x`/`--safe-y`, `--lh-th`).
  - Fonts: `var(--font-display)` (Anuphan) and `var(--font-body)` (IBM Plex Sans Thai).
  - Fonts are bundled in `core/fonts/`. Never load a web font provider.
- **The DOM must be a pure function of timeline time**, in any seek order, with or without events. Seeks may suppress `onUpdate`, so never drive state from `onUpdate` or `call()`. Write state through tweened values or setters (the kit's `channel`).
- **Effects.** No `filter: blur`, `backdrop-filter`, `drop-shadow` or big soft shadows. Render is software GL.

Determinism and isolation rules (verbatim from the engine plan's Global Constraints):

- **Sequence determinism:**
  - No unseeded `Math.random`, `Date`, `setTimeout`/`setInterval`, `requestAnimationFrame`, or CSS transitions/animations that GSAP doesn't control.
  - No wall-clock animation libraries (e.g. `motion.div`).
- **HyperFrames:**
  - Sequences never import or reference HyperFrames APIs.

For seeded randomness, use the kit's `rng(seed)`.

## 4. Thai text rules

Verbatim from the Global Constraints:

- **Thai text:**
  - Every on-screen Thai string goes through PyThaiNLP newmm segments, rendered as `white-space:nowrap` spans.
  - Never `split('')`, never per-code-point splitting.
  - Never use `Intl.Segmenter` for word wrapping. Grapheme counting is fine.

In practice:
- **`ctx.text.th(el, text, { maxWidth? })`** replaces `el`'s content with one `span.tw` per newmm word.
  - It throws `text not pre-segmented` unless `text` is exactly a narration line, a param string leaf or an entry of `texts`.
  - Dynamic strings (`เหลือ ${n} วัน`) must be enumerated in `texts`. So must `"+"` and digits.
- **`maxWidth` (px)** lets a single word wider than the box break instead of overflowing. Pass it for any narrow box or wrapping text.
- **Spacing and motion.** Line height is `--lh-th` (1.65), never lower. Words are the smallest animated unit of Thai: no per-character tweens.
- **Fixing the words.**
  - Mis-segmented word: add it to the project's `dict.txt`.
  - Mispronounced word: map it in `lexicon.yaml` (`on-screen: spoken`). The screen and the SRT keep the original spelling.
  - Respell only acronyms, names and words that a listen proves wrong. Common tech terms stay in English.

## 5. Camera (`core/src/runtime/camera.ts`)

`ctx.camera` moves the world under a fixed stage. A pose is `{ x, y, zoom }`: the world point to centre on, and the zoom. Identity is `{ x: w/2, y: h/2, zoom: 1 }`.

```ts
ctx.camera.set({ x: 960, y: 540, zoom: 1 });               // initial pose, written immediately (call in mount)
ctx.camera.to(tl, c("dry"), { x: 1400, y: 500, zoom: 1.8 }, 1.6);       // ease defaults to "power2.inOut"
```

- `to` adds a tween to `tl` at `at` seconds. Moves are tweens of a private pose, so there is no getter: keep your own pose variables.
- **Every tween, camera moves included, must end by `ctx.duration`.** A move that starts on a late cue and overruns makes the timeline longer, and the page throws `duration … does not match planned`. Clamp it with `Math.min(dur, ctx.duration - at)`.
- With the kit, use `shot(ctx.camera, tl, at, pose, kind)` with kind `push`, `pull`, `truck`, `whip`, `snap` or `drift`. It returns the end time.
  - Rest at least 0.6 s after a big move before the next hero action.
  - Land new text on a held frame, not at the start of a move.
- **Zoom.** The world may be bigger than the frame. Text entirely off-frame is fine; text cut by the frame edge is a defect. Detail shots work at 1.8–2.3; above 2.5 shows raster softness.
- **Keep world text out of the caption band.**
  - Captions sit at the bottom, above `--safe-y`: 54 px in 16:9, 240 px in 9:16.
  - Keep labels out of the bottom ~18 % of the frame in screen space.
  - Check every pose against this.

## 6. CLI and the self-check loop

Run from the animationTool root. Below, `anim check` is shorthand for `bun core/src/cli/anim.ts check`; bare `anim` is not on PATH.

```
bun core/src/cli/anim.ts build  project/<name>/video.yaml [--sequence <id>[,<id>...]] [--out <dir>]
bun core/src/cli/anim.ts check  project/<name>/video.yaml [--sequence <id>[,<id>...]] [--out <dir>]
bun core/src/cli/anim.ts render project/<name>/video.yaml [--sequence <id>] [--quality draft|looks|delivery] [--workers N] [--out <dir>]
```

| command | does | writes (under `<out>`, default `<video dir>/out`) |
|---|---|---|
| `anim build` | TTS (cached) → segments → timing → captions → composition | `build/` (index.html, bundle.js), `timing.json` |
| `anim check` | build + DOM audit + a still at every cue, beat start and caption midpoint | `check/report.json` (`ok`, `times`, `issues`, `stills`), `check/at-<t>s.png` |
| `anim render` | build + HyperFrames render + narration + loudness + music bed + mux | `<title-slug>.mp4`, `.srt`, `report.json` (render ratio, loudness, voice) |

- **`--sequence s02`** (or `s02,s03`, or the flag repeated) builds only those sequences.
  - They are timed on their own from 0, with their own lead-in and tail, so times differ from the full video.
  - Output goes to `<out>/seq-s02/` (several: `<out>/seq-s02+s03/`).
  - Only the selected worlds need to exist yet. An unknown id exits 2 and lists the valid ids.
- **`--quality`**: `draft` while iterating, `looks` (the default) for review, `delivery` for the final.
- **`--workers N`** sets render workers (default: HyperFrames auto).
- **Exit codes.**
  - 0: ok.
  - 1: `check` found issues.
  - 2: error. Covers usage errors, spec validation, a page error such as `text not pre-segmented` or a duration mismatch, and TTS failure.
- **Audit issue kinds** (`core/src/runtime/audit.ts`):
  - `text-overflow`: scroll size is greater than client size on a text element of an active sequence. It is checked even while the element is transparent.
  - `overflow-stage`: visible text cut by the frame edge.
  - `thai-word-broken`: a word span across two lines.
  - `caption-outside-safe-area`
  - `font-not-loaded`

The loop, per sequence:
1. **Write or edit** `video.yaml` and the sequence module.
2. **Run `anim check` with `--sequence <id>`.** Read the issues on stderr and in `check/report.json`. Fix each one. Never learn to ignore exit 1: what the audit skips or clips (SVG text, `data-audit="clip-ok"` windows, unstarted wipes) is in Gotchas 1–3.
3. **Look at the stills.** Open the PNGs in `<out>/seq-<id>/check/`. The audit cannot judge composition, overlap, legibility or whether the hero action lands on its word.
4. **Fix, and rerun `check`** until it exits 0 *and* the stills look right.
5. **Render a draft:** `anim render` with `--sequence <id> --quality draft`.
   - Then pull frames *between* the check times, especially mid-camera-move: `ffmpeg -ss <t> -i <mp4> -frames:v 1 f.png`.
   - Watch the clip for sync.
6. **Render the full video** with `--quality delivery` once every sequence passes.

## 7. Assets and licences (spec §6.6)

Fetch icons and emoji with `addAssets(projectDir, ids)` from `core/src/assets/index.ts`. It has no CLI command: call it from a small script in the project, like `project/kit-demo/fetch-assets.ts`.
- **Ids.**
  - `<iconify-prefix>:<name>` covers any Iconify set (`fluent:alert-24-regular`, `fluent-emoji-flat:bell`) and gives `assets/icons/<prefix>/<name>.svg`.
  - `fluent-3d:<name>` gives `assets/fluent-3d/<slug>.png`. The repo LICENSE is verified as MIT before the first download.
- **Writes** go into `projectDir`:
  - `assets.lock.json`: source URL, set, licence, author, date, sha256
  - one row per asset appended to `LICENSES-assets.md`
  - the HTTP cache in `cache/assets`
  - Reruns are free.
- **Licence allowlist.** It fetches only MIT, ISC, Apache-2.0, CC0-1.0, CC-BY-4.0/3.0, OFL-1.1 and BSD-2/3-Clause. Anything else throws unless you pass `allowLicenses`. Opt in only after reading the licence at the source.
- **Other sources.** Assets that don't come through Iconify or Fluent 3D are fetched by hand. Spec §6.6 lists Open Peeps or Humaaans for people (CC0 per their official pages; one set per clip) and Kenney packs (historically CC0, not rechecked). Check the licence at the source before use, then hand-write a row in `LICENSES-assets.md` (source, licence, check date).

Rules (spec §6.6):
- **Every asset used in a clip is in a register** with its source, licence and check date. That is the project's `LICENSES-assets.md`; core's own dependencies, fonts and icons are in `core/LICENSES.md`.
- **No collage look.** Per clip, use one main icon set and one character/emoji set, recoloured to tokens. **Never recolour brand logos.**
- **What core may bundle.** Core bundles only redistributable assets (MIT/ISC/CC0/Apache). Restricted assets and trademarks are fetched into the project only:
  - unDraw: no AI training, limited redistribution
  - logos
- **Logos.**
  - A logo file's licence is not a trademark grant. Use logos only to identify, and never imply endorsement.
  - Official Microsoft 365/Entra architecture icons are allowed in diagrams, training and docs. Don't crop, flip, rotate or recolour them. Place the product name next to the icon, and never use one to stand for our own product.
  - Client or partner logos come from their owner and stay in that client's project.
- **Backgrounds and texture** are made in code. They raise no licence issue (but follow STYLE: no `feTurbulence`, no animated noise).

## 8. Explainer Kit (`core/src/kit/`)

The kit is the shared visual vocabulary. Import it from `core/src/kit/index.ts`. **Read `core/kit/STYLE.md` before designing a shot.** It is the art direction: palette tokens and their meanings, shape language, characters and moods, type, motion and camera grammar, and the do/don't list. Don't restate it in your sequence.

Plumbing in one breath:
- **Parts.** Every component returns `{ el, tl }` with a paused timeline. Every `at` is a sequence time. Append `el` to a layer, then call `place(tl, part, 0)`. End `mount` with `preroll(tl)`.
- **Layers in paint order:** `background` (screen-space) → `world` SVG (`svgLayer`) → `ui` HTML → `fx` SVG → `labels` HTML.
- **Never measure the DOM**: camera zoom skews `getBoundingClientRect`. Use the kit's maths boxes instead (the `iso()` projection, an iso part's `.box`/`.top`, `card.rowBox`, `character.box`, `panel.screenBox`).
- **Parts list:**
  - `character`, `label`
  - `drawPath`/`arrow`/`connector`/`travel`
  - `ring`, `counter`, `morph`
  - `iso*` dioramas, `card`/`panel`/`statusChip`/`icon`
  - `pop`/`stagger`/`wipe`/`highlight`/`glow`
  - `background`/`grain`
  - `shot`/`EASE`/`BEAT`/`theme`/`rng`
- **Tests:** `core/test/kit`. **Demo:** `project/kit-demo/`, built with its own `build.ts`. It exits 1 under `anim check` on about 10 real `overflow-stage` hits: labels and cards the camera cuts at the frame edge.

## 9. Known gotchas (field lessons, verified against the code)

1. **`text-overflow` reads scroll metrics on HTML elements only.** SVG `<text>` (such as `ring()`'s number) has no scroll box, so it is checked for `overflow-stage` only. SVG text that overflows its own shape is not caught: look at the stills.
2. **`data-audit="clip-ok"` marks an intentional clip window.**
   - Text inside it (the element itself or any descendant) skips `text-overflow`.
   - For `overflow-stage`, only the part of the text inside the window's box counts. A window that itself crosses the frame edge is still flagged.
   - `counter()` sets it on its digit cells and separators, so a counter passes `check`.
   - Put it only on your own deliberate clip windows: it hides real overflow inside them.
3. **A wipe that has not started counts as hidden.** An element, or an ancestor, whose computed `clip-path` is an `inset(...)` with top + bottom ≥ 100% or left + right ≥ 100% is skipped by `overflow-stage`. So label `enter: { kind: "wipe" }` and fx `wipe()` are not flagged before they play.
   - A partly revealed wipe counts as fully visible: a label mid-wipe at the frame edge is still flagged.
   - Other `clip-path` shapes (polygon, circle) count as visible.
4. **The audit only samples at cue, beat-start and caption-midpoint times.** Text clipped mid-camera-move, or between samples, is never caught. After a draft render, extract frames from the MP4 and look.
5. **Never run two jobs on the same sequence selection at once.** They share `<out>/seq-<id>/build`, and `check` deletes `<out>/seq-<id>/check` first.
   - Parallel agents each pass their own `--out` scratch dir.
   - The TTS cache is safe to share: writes are atomic renames.
6. **`addAssets(dir, ids)` always writes into `dir` itself:**
   - `<dir>/assets/...`
   - `<dir>/assets.lock.json`
   - `<dir>/LICENSES-assets.md`
   - `<dir>/cache/assets`

   Pass the project root. Passing a folder under `assets/` (say, one per sequence) nests `assets/<x>/assets/...` and splits the register.
7. **Kit gaps.** The workarounds below are untested suggestions.
   - `isoBlock` can only `rise`: no sink, shrink or recolour, because faces are fixed at creation. Swap in another block, or fade it.
   - `label` has no icon slot: compose an icon element next to it.
   - There is no parallax helper, and the camera pose is private. Don't reach into the runtime camera or parse `world.style.transform`. Tween your own screen-space layer with the same `at`, duration and ease as the camera move.
8. **`travel()` is one trip per call** (one `at`/`dur`; the token pops at both ends). There are no multi-leg trips with stops. Untested options: chain calls with separate token elements, or draw one path through the waypoints (no stops).
9. **A cue at the end of a sequence's last line fires late.** It fires at the sentence end, only the tail before the sequence ends. The tail is the sequence's `tail`, else `meta.timing.sequenceTail` (0.6 s).
   - With `transitionOut: fade`, the last 0.4 s is the fade. On the default tail that leaves ~0.2 s at full opacity.
   - Fix: put the last hero cue mid-line, or give that sequence a longer `tail`.
10. **Adding or moving `{{cue:...}}` markers does not change the spoken text**, so the TTS cache still hits and costs nothing. The exception is adding or removing whitespace next to a marker, which changes the sentence: a new TTS call and new captions.
11. **ElevenLabs 429s.** A heavy parallel build can get 429s. Each job keeps 3 TTS calls in flight (`ANIMTOOL_TTS_CONCURRENCY` changes it). A 429 is retried 7 times, a 5xx or network failure 4 times, waiting the server's Retry-After (max 60 s) or a jittered backoff. If that still runs out: exit 2, after the calls already in flight finish and are cached, so just rerun (stagger parallel builds, or lower the concurrency).
12. **9:16 is untested in production.** Only its size (1080×1920) and tokens are covered by tests. Captions chunk at the same 38 graphemes in both aspects, on a narrower plate. On the first short, check the caption stills and safe areas closely.
