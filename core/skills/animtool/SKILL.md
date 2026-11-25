---
name: animtool
description: Use when making a narrated explainer video or an animated scene with the animationTool core - writing video.yaml and GSAP sequence modules, Thai TTS narration and captions, and building, checking or rendering 16:9 / 9:16 MP4s with the anim CLI. Covers the project layout, the spec schema, the sequence contract and determinism rules, Thai text, camera, the self-check loop, asset licensing and known gotchas. Also live decks presented from Chrome (deck.yaml, scene slides, recorded demo clips, anim deck build, serve and check), documented in DECK.md beside this file, and their narration (a voiced script, anim deck narrate and present, the presenter's control room), documented in NARRATION.md.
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
- `core/test/fixtures/e2e/sequences/s01.ts`: small, plain DOM, no kit (a title from beat params, a card on a cue, a camera move between two cues).
- `core/test/kit/`: Explainer Kit usage in the kit's own tests. `core/test/fixtures/deck/gallery/scenes/vignette.ts` is a whole small picture built with the kit (a deck scene; the kit is the same in both engines).

Live decks (a talk presented from Chrome, one key press per hold: `anim deck build`, `anim deck serve`, `anim deck check`) have their own manual, `core/skills/animtool/DECK.md`: deck.yaml and its layouts, scenes, video slides, check and how to present. Read it instead of this file for deck work; the kit and `core/kit/STYLE.md` are shared. A narrated deck, whose holds a voice speaks from clips made ahead of time (`anim deck narrate`, then `anim deck present`), has a manual of its own as well, `core/skills/animtool/NARRATION.md`: setup, the script, the commands in order, the modes and the control room, credentials, cost and the day of the talk.

## 1. Consumer project layout

```
project/<name>/                 (repo root package.json workspaces: ["core", "project/*"])
├─ video.yaml        the clip: meta, sequences, beats, narration. Source of truth.
├─ sequences/        one .ts module per sequence (video.yaml `world:` points here)
├─ lexicon.yaml      optional: on-screen spelling -> what the TTS is sent
├─ dict.txt          optional: extra newmm words for this project, one per line
├─ sfx.yaml          optional sound-effects library: id -> { prompt, duration?, influence?, normalize? } | { path }
├─ media/            footage clips and stills that sequences declare under `media:` (any path relative to video.yaml works)
├─ assets/           icons/emoji fetched by addAssets (+ assets.lock.json, LICENSES-assets.md at project root)
├─ cache/            tts/ (wav+json per sentence, shared by every run), soundbite/ (cut soundbite audio), sfx/ (generated sounds + peak sidecars) and assets/ (HTTP cache). Git-ignored.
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
    voice: <voice-id>              # from the project's own config; a voice id never goes into core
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
  captions:                        # optional, every key optional; a key left empty counts as absent
    maxGraphemes: 32               # caption chunk length (default 38; 12..80). A narrow 9:16 plate with long Thai words may need ~32 to stay within 2 lines
    # breakAt: phrase              # cues follow Thai phrases (a space between two Thai words) instead of filling up to maxGraphemes (§2 Captions). Left out: off
    # plate layout (the tested 9:16 short-chunk layout, with maxGraphemes: 16; §5):
    # align: frame                 # rail (default): centred between --safe-left and --safe-rail-right | frame: centred on the frame, capped clear of the right rail
    # fontPx: 68                   # integer 24..160: replaces --fs-caption for this video
    # bottomPx: 480                # frame bottom -> plate bottom, px (default --safe-bottom); less than the safe bottom inset fails the load
    # maxWidthPx: 560              # optional: replaces --caption-max-w, but can only shrink the room the alignment has (§5)
    # fit: shrink                  # one-line captions: a cue too wide for one line gets a smaller font, just enough (whole px). Left out: off (it wraps)
    # minFontPx: 55                # integer 24..160, at most the effective font (fontPx, else --fs-caption); default ceil(80 %) of it (68 -> 55). Below it, the cue wraps (Gotcha 15)
sequences:
  - id: s01-field                  # unique; used by --sequence and out/seq-<id>/
    world: sequences/s01-field.ts  # relative to video.yaml
    transitionOut: fade            # cut (default) | fade (0.4 s out, and 0.4 s into the next sequence)
    tail: 1.2                      # optional, 0..30 s: overrides meta.timing.sequenceTail for this sequence
    media:                         # optional: footage and stills this sequence draws (§8 footage()), id -> item
      field-pan: { file: media/field.mp4, from: 12.0, to: 16.5 }   # video: seconds in the file, 0 <= from < to
      map: { file: media/map.png }                               # still (.jpg/.jpeg/.png/.webp): no from/to
    beats:
      - id: b01-dry                # unique across the WHOLE video, not just the sequence
        source: "research/soil.md" # required, non-empty: where this beat's facts come from
        params: { plot: "แปลง A", target: 30 }   # optional; arrives as ctx.beats[i].params
        narration: |
          ดินที่แห้งเกินไป{{cue:dry}}ทำให้รากดูดน้ำไม่ได้
          [calm, explaining] เซนเซอร์จะวัดความชื้น{{cue:sensor}}ทุกสิบห้านาที
        sfx:                       # optional: at = a cue of THIS beat (omitted: beat start), offset s, gainDb
          - { sound: pop, at: sensor, offset: -0.1 }
      - id: b02-quote              # a soundbite beat: instead of narration, a window of one of this sequence's videos
        source: "the owner's upload, youtube.com/watch?v=..., 00:12-00:16.5"
        soundbite:
          media: field-pan         # a video id in this sequence's media; its from..to is the sound AND the picture
          subtitle: "[เสียงหัวเราะ] ดินแบบนี้ ปลูกอะไรก็ไม่ขึ้น"   # what the captions show, as written
          gainDb: 0                # optional, dB on top of the loudness match
```

Media (`core/src/media/extract.ts`):
- **Build** extracts each video window to exactly ceil((to − from) × fps) JPEG frames at `meta.fps` (q 2), frame k being the source frame showing at `from + k/fps`, into `<out>/build/media/<sha256>/`, keyed by the file bytes, window and fps: a rerun reuses them, and directories no item uses any more are deleted. Frames bigger than 1920 px on the long side are scaled down to it; smaller ones are never upscaled.
- A still is re-encoded upright: a JPEG to JPEG (q 2), a PNG or WebP to PNG (lossless, alpha kept). An EXIF rotation is baked in, so `w`/`h` are the size the picture shows at. Keep it under ~2× the frame.
- A window whose last frame time is at or past the end of the video fails the build, naming the file and its length.
- The loader rejects unknown keys, a video without `from`/`to` or with `from >= to`, a still with either, and a missing file (selected sequences only, like `world`). Ids are unique per sequence.
- Footage is picture only: its audio is never played. For a clip's sound, use a soundbite beat (below).

Soundbite beats (`core/src/audio/soundbite.ts`):
- **`soundbite:` replaces `narration:`** (exactly one of the two per beat). The beat is one sentence whose captions show `subtitle` (whitespace collapsed, otherwise as written: `[...]` is shown, never parsed as a tag or cue) and whose sound is the media item's `from..to`.
- **Never sent to the TTS**, so no paid call. The sound is cut with ffmpeg (`-ss` after `-i`, mono 24 kHz), exactly `to − from` long (never silence-trimmed), and given one static gain to −21 LUFS (+ `gainDb`): where ElevenLabs v4 sentences sit, measured on two voices (medians −21.0 and −21.7 LUFS). A peaky clip whose gain would pass −1 dBTP is limited under it. Cached in `cache/soundbite/` by the file bytes, window and gain.
- **Timing is audio-first from the clip length**: the beat lasts `to − from`, in the full video and with `--sequence` alike. The music bed ducks under it like under the narration; SFX can sit at its start (it has no cues for `at`).
- **The picture is yours to place**, from the same item, at the beat start: `ctx.beats[i].soundbite.media` names it.

  ```ts
  for (const beat of ctx.beats) {
    if (!beat.soundbite) continue;
    const bite = footage(ctx, beat.soundbite.media, { at: beat.start, w: ctx.size.w, h: ctx.size.h });
    root.parentElement!.append(bite.el);   // screen space: the speaker stays put under camera moves
    place(tl, bite, 0);
  }
  ```
- Captions inside a soundbite split in proportion to the clip length (there are no char times). Keep subtitles to what is said, and short.

Sound effects (`core/docs/sfx.md`): `render` generates missing prompt sounds (ElevenLabs, `.elevenlabs` key) into `cache/sfx/`, peak-normalises every sound to −6 dBFS at mix time (`normalize: false` opts out), and lists the events in `report.json`. A prompt change is a new paid sound; `build` and `check` never generate.

Narration rules (`core/src/spec/cues.ts`):
- **One line is one sentence and one TTS call.** Whitespace collapses. Blank lines and lines holding only markers or tags are dropped, along with their cues.
- **Cue markers.**
  - `{{cue:name}}` marks a moment at that character. It is stripped before TTS and becomes `ctx.cues.name`, in seconds from the sequence start.
  - Cue names must be ASCII letters, digits, `_` or `-` (case-insensitive), with no spaces inside the braces. A Thai name (`{{cue:เริ่ม}}`), `{{ cue:x }}` or `{{cue:my cue}}` fails the load, naming the beat and line, instead of being spoken and captioned.
  - Cue names are unique within a sequence.
  - A marker adds no space: `ดิน{{cue:x}}แห้ง` is spoken as `ดินแห้ง`.
- **Audio tags** (`core/src/tts/spoken.ts`).
  - `[direction]` (free text: `[calm]`, `[dry, a small laugh]`) at the start or in the middle of a line directs the delivery of what follows. It is sent to the TTS and stripped from the display, the captions and the cue offsets.
  - Only the ElevenLabs models `eleven_v3` and `eleven_v4` get the tags (`TAG_MODELS` in `core/src/tts/spoken.ts`, exact ids). Every other model and provider gets the line without them, since it might read them aloud. The display drops them either way.
  - A tag adds no space to the display, and is always sent as `text [tag] text`: `ก[calm]ข` shows `กข`, `ก [calm] ข` shows `ก ข`, and both send `ก [calm] ข`.
  - The tag is part of the spoken text, so adding, editing or moving one is a new paid TTS call. A line without tags keeps its old cache key.
  - `lexicon.yaml` never rewrites inside a tag.
  - One tag per pair of brackets, on one line, with no brackets, braces or cue markers inside.
- **How a cue gets its time.**
  - It uses the vendor's per-character times (ElevenLabs), mapped back onto the display. The tags' own characters (a leading tag takes ~0.07 s) are dropped, so a cue after a tag lands on the display text. Without vendor times (another provider, or audio cached for a text the line no longer produces) the time is estimated in proportion to the character position.
  - A `lexicon.yaml` hit keeps the vendor times too. The chars around it keep their own; the hit's display chars (`Acme`) share the time its respelling (`แอคมี`) took, spread evenly from its first spoken char to its last. Only a cue or caption split inside the replaced word is approximate.
  - A cue at the very end of a line lands at that sentence's end.
- **Captions** (`core/src/captions/chunk.ts`). Each sentence is cut into caption cues of at most 38 graphemes, at newmm word boundaries only.
  - Never before `ๆ`, `%` or closing punctuation, and never after opening punctuation.
  - **Kept together in one cue:** non-Thai tokens inside Thai text, spaced or not (`data center`, `Microsoft 365`, a person's name), and an amount: a number with its unit words `พัน`, `หมื่น`, `แสน`, `ล้าน`, `ดอลลาร์`, `บาท`, `เปอร์เซ็นต์` (`108,000 ล้านดอลลาร์`, `5 พันล้านบาท`). Other units (`ปี`, `วัน`, `คน`) can still split from their number.
  - A kept group is never split. One longer than 38 graphemes makes its cue run past 38 (and may pull short neighbours in), which can wrap to 3 lines in 9:16: keep English runs short. An all-Latin sentence (`lang: en`) still breaks at its spaces.
  - On-screen text from `ctx.text.th` does not keep these groups: it may wrap `ล้าน/ดอลลาร์` or `data/center` inside a box.
  - **Default fill is phrase-blind.** It fills each cue up to the limit, so at short limits a cue often ends on the first word of the next clause (`ข้อมูลทั้งหมด แต่ ‖ ระบบใหม่`).
- **`meta.captions.breakAt: phrase`** (opt-in; the default above is unchanged) chunks by phrases. The breaks and kept-together groups above still apply.
  - **A space with a Thai letter on both sides is a phrase break.** A space next to a Latin, digit or symbol run is only typography (`ระบบ API ใหม่`, `ราว 6%`), so a cue may cross it.
  - **Cues keep to phrases.** Consecutive phrases merge into one cue while the result fits `maxGraphemes`, and a cue never runs into part of the next phrase.
  - **A phrase too long for one cue is split inside itself.** Balanced over its legal breaks, it prefers a space next to a Latin or digit run first, then a newmm word boundary. A cue does not end on a short Thai word that stands between spaces (`… 7% แต่ ‖ …`).
  - **Short words.** A one-word phrase of ≤ 3 graphemes (`แต่`, `โดย`, `ส่วน`, `ถ้า`) opens what follows, so it joins the following phrase. If even the stretch below cannot fit it there, it joins the previous cue, else it stays alone.
  - **Stretch.** A cue may run up to 125 % of `maxGraphemes` (14 → 17), but only to take in a ≤ 3-grapheme word that would otherwise be alone. With `fit: shrink` that cue gets a smaller font: 125 % is exactly the default `minFontPx` ratio (80 %), and a wide 14-grapheme cue already needed 66 px of 68 (§5), so a 17-grapheme one can land under `minFontPx` and wrap (`caption-wraps`, Gotcha 15). Look at the stills.
  - **What it cannot see.**
    - A word left alone inside a phrase stays alone: `หลัง` before a 14-grapheme English name is a 3-grapheme cue, because joining either side would break the rules above.
    - A clause break next to a number or Latin word (`… 9.3% แต่ …`) is a weak space like any other.
    - Inside an unspaced Thai run the split is by length at newmm word boundaries. A wrong segmentation (newmm gives `บอ|กว่า` for `บอกว่า`) is a legal break, so a cue can end on `บอ`: add the word to the project's `dict.txt` (`บอกว่า`), not to the chunker.
  - Timing is unchanged: the vendor char times, else proportional.
- **Params.** Every string leaf in `params` is pre-segmented automatically, so `ctx.text.th` accepts it.
- **Timing is audio-first** (`core/src/timing/build.ts`).
  - Sentence lengths come from the trimmed TTS audio (a soundbite: its clip window).
  - A beat runs from its first sentence's start to its last sentence's end.
  - Sequences abut.
  - `<out>/timing.json` holds the real numbers: sentences, beats, per-sequence cues and captions.
- **Load errors.** The loader fails loudly on:
  - a bad aspect or fps, or a missing voice field
  - duplicate sequence or beat ids, or a duplicate cue in a sequence
  - a narration line still holding `{{` or `}}` after cue markers are stripped (a malformed marker), or `[` or `]` after tags are stripped (an unclosed, empty or nested tag)
  - a missing `world` file, `source` or narration (or soundbite)
  - a beat with both narration and soundbite, a soundbite whose `media` is not a video of its own sequence, or an empty subtitle
  - a bad `media:` item (see Media above)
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
  - `cues` (name → s), `beats` (`{id, start, end, params, soundbite?}`, both relative to the sequence start; `soundbite: {media}` on a soundbite beat)
  - `aspect`, `size` (`{w, h}`)
  - `media`: this sequence's `media:` items by id, every image already fetched and decoded before `mount` (`{kind, frames?, image?, fps?, duration?, w, h}`). Draw them with the kit's `footage()` (§8).
  - `safe`: the safe-area insets in px from each frame edge, `{top, bottom, left, right, railRight, railTop}` (`core/src/runtime/safe-area.ts`, equal to the `--safe-*` tokens). Text and key information stay inside them, and from `y = railTop` down also left of `w - railRight`. Backgrounds and footage may bleed.
  - `text.th`, `camera`, `gsap`
- `root` is the camera-bound world element. Its parent is the sequence's clipped, screen-space root: put static backgrounds and grain there.
- The runtime adds the `cue:<name>` and `beat:<id>` labels to your timeline itself.
- Read cues through a helper that throws (`c()` above). A misspelt cue is `undefined`, and GSAP appends the tween at the end of the timeline. On your main timeline that shows up as a duration-mismatch page error that does not name the cue. Inside a kit part it can simply fire at the wrong time.
- No DOM access at module top level: the CLI imports the module in Bun to read `texts`.
- **Imports.** `.svg` imports as markup text (inline it, recolour it). `.png`, `.webp` and `.jpg` import as relative URLs. Types: `core/src/kit/assets.d.ts`.
- **Tokens and fonts.**
  - Use the tokens in `core/tokens/tokens.css` (colours, `--fs-*` per aspect, the safe-area insets `--safe-top`/`-right`/`-bottom`/`-left` plus the right rail `--safe-rail-right`/`--safe-rail-top`, `--lh-th`). `--safe-x`/`--safe-y` are older symmetric aliases: in 9:16 they are the largest centred safe box (230/480), so prefer the per-side insets.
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
  - The caption plate's bottom edge sits on `--safe-bottom`, centred between `--safe-left` and `--safe-rail-right`.
    - 16:9: bottom edge at y 1026, centred on the frame. Keep labels out of the bottom ~18 % of the frame in screen space.
    - 9:16: bottom edge at y 1440, x 70–850 (780 wide, centred on x 460, clear of the right rail). Two lines at the default 52 px are 192 px tall, so keep content above y 1248.
  - `meta.captions` (§2) moves it per video; the numbers above are the default, so recompute the band from yours.
    - It is written on the plate itself, never on the `--safe-*` tokens, so the audit still judges it against the real safe area.
    - `align: frame` centres it on x = w/2 and caps its width to the room a centred plate has: inside both side insets and clear of the right rail, whatever its `bottomPx` (a plate raised above `--safe-rail-top` is still capped). 9:16: 2 × ((1080 − 230) − 540) = 620, so x 230–850. On 16:9 the 1440 token stays the width (the cap there is 1728). `maxWidthPx` can only shrink the cap, never grow it.
    - The tested 9:16 short-chunk layout (`align: frame`, `fontPx: 68`, `bottomPx: 480`, `maxGraphemes: 16`) gives one line, 132 px tall: the band is y 1308–1440, x 230–850. The test text's plates were 352–606 wide, so a 16-grapheme chunk has little slack: wider glyphs or a Latin run can wrap it to 2 lines (y 1196–1440). Look at the stills.
    - **`fit: shrink` holds that band at one line.** The grapheme limit cannot predict pixel width: at `maxGraphemes: 14` a 14-grapheme chunk of wide Thai glyphs (`หนึ่งในนั้นคือผู้หญิงที่`) and a kept-together amount (`108,000 ล้านดอลลาร์`, 17) both wrap to 2 lines at 68 px. With `fit: shrink` they went to 66 and 60 px, one line each (tested e2e), and every other cue stayed at 68. The band is then y 1308–1440 at most; a shrunk plate is a little shorter (60 px: 119 px tall). Only a cue that does not fit even at `minFontPx` wraps (Gotcha 15).
    - `bottomPx` can only raise the plate: below the safe bottom inset (9:16: 480) the loader refuses it.
  - Check every pose against this.
- **9:16 safe area** (the union of the TikTok, Reels and Shorts **organic** UI, from independent measurements; medium confidence). Text and key information live in an L-shape: x 70–1010 for y 240–840, then x 70–850 for y 840–1440 (the right rail, 230 px wide). Anything right-aligned that reaches y ≥ 840 must stop at x 850. Backgrounds and footage may bleed full-frame. Read the numbers from `ctx.safe`, never hard-code them.
  - It replaced the platforms' **ads**-spec union (top 288, bottom 672, left 120, right 192, rail 300 from y 840), which squeezed every text into y 288–1248.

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
- **Media cost.** Every page that opens the composition (the `check` page, each HyperFrames render worker, a snapshot) fetches and decodes every declared frame before the first frame: about 10.8 ms per 1080p frame (footage spike), so `check` takes ~4 s longer per 375 frames (12.5 s at 30 fps). The page has 45 s to get ready, which runs out near 3,500 frames (~2 min of 30 fps footage per build; extrapolated, not measured past 1,770; see Known gotchas). `build` logs the frame count and the estimate. Memory: every render worker decodes its own copy of every frame; the spike's peak RSS (an upper bound, whole machine) was 7.5 GB for 300 and 9.1 GB for 1,770 frames of 1080p with 6 auto workers (the box has 30 GB). Fewer `--workers` should cut it (not measured). Iterate with `--sequence`, which preloads only that sequence's media.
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
  - `caption-outside-safe-area`: the caption plate outside the safe-area insets, or reaching into the right rail. Only the caption is checked (Gotcha 12).
  - `caption-wraps`: only with `meta.captions.fit: shrink`: a visible caption taller than one line, because `minFontPx` was not small enough for that cue (Gotcha 15).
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

**A new presentation** (a live deck) starts from its template: `bun core/src/cli/anim.ts new presentation <name> [--title <text>] [--lang <code>] [--speech <code>]` writes `project/<name>/` from `core/templates/presentation/scaffold/`, and its method, gate by gate, is `core/templates/presentation/PLAYBOOK.md`.

## 7. Assets and licences (spec §6.6)

Fetch icons and emoji with `addAssets(projectDir, ids)` from `core/src/assets/index.ts`. It has no CLI command: call it from a small script in the project, like `project/<name>/fetch-assets.ts`.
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
  - `footage` (declared `media:` clips and stills, below)
  - `background`/`grain`
  - `shot`/`EASE`/`BEAT`/`theme`/`rng`
- **Footage** (`core/src/kit/footage.ts`). `footage(ctx, id, { at, w, h, x?, y?, fit?, offset? })` returns `{ el: <canvas>, tl }` for the `media:` item `id`.
  - A video plays from sequence time `at` at the composition fps, `offset` seconds into the clip. Before `at` it shows that first frame; after the clip it holds the last frame. Its timeline stops at `ctx.duration`, so a clip longer than the sequence never stretches it. Fade or wipe the canvas yourself.
  - `fit`: `cover` (default) fills the w×h box and crops the centre; `contain` letterboxes with transparent bars.
  - A still is drawn once and its timeline is empty: Ken Burns is your tween on the canvas (or a camera move).
  - World space: append `el` to `root`, and the camera moves it. Screen space (fixed under the camera): append it to `root.parentElement`.

    ```ts
    import { footage, place } from "../../../core/src/kit/index.ts";
    const { w, h } = ctx.size;
    const pan = footage(ctx, "field-pan", { at: ctx.beats[1]!.start, w, h });        // world: full frame, under the camera
    root.append(pan.el);
    place(tl, pan, 0);
    const map = footage(ctx, "map", { at: 0, w: 600, h: 400, x: ctx.safe.left, y: ctx.safe.top, fit: "contain" });
    root.parentElement!.append(map.el);                                              // screen: ignores the camera
    tl.fromTo(map.el, { scale: 1 }, { scale: 1.15, duration: 3, ease: "none", immediateRender: false }, 0); // Ken Burns
    ```
  - Text over footage still has to pass the audit: put a plate or scrim behind it, and keep it inside `ctx.safe`.
- **Tests:** `core/test/kit`. **Example:** `core/test/fixtures/deck/gallery/scenes/vignette.ts`, a small picture built with the kit. Camera framing that cuts the text of a label or a card at the frame edge is flagged by `anim check` as `overflow-stage`.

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
10. **Adding or moving `{{cue:...}}` markers does not change the spoken text**, so the TTS cache still hits and costs nothing. The exception is adding or removing whitespace next to a marker, which changes the sentence: a new TTS call and new captions. Audio tags are the opposite: any tag change is a new TTS call (with an `eleven_v3`/`eleven_v4` voice).
11. **ElevenLabs 429s.** A heavy parallel build can get 429s. Each job keeps 3 TTS calls in flight (`ANIMTOOL_TTS_CONCURRENCY` changes it). A 429 is retried 7 times, a 5xx or network failure 4 times, waiting the server's Retry-After (max 60 s) or a jittered backoff. If that still runs out: exit 2, after the calls already in flight finish and are cached, so just rerun (stagger parallel builds, or lower the concurrency).
12. **9:16 is new in production.** Its safe area and caption plate are tested, and `check` flags a caption outside them. Know the limits:
   - The safe area is the platforms' **organic** UI (expanded post captions, music line, title row, button column) as measured by independent sources and the platforms' product images: no platform publishes organic numbers, so it is medium confidence and phones differ. TikTok sets the bottom (480); the right inset above the button column (70) is the least certain, since some sources draw a full-height strip of 120–184. Check a test upload on a real phone before the first publish.
   - The audit checks **only the caption** against the safe area. A headline, chip or label inside a platform zone or the right rail passes `check`: keep them inside `ctx.safe` and look at the stills.
   - Captions chunk at the same 38 graphemes in both aspects. On the 780 px rail plate that is at most 2 lines on measured Thai text, but a Latin-heavy cue could wrap to 3, and nothing flags it. A frame plate is only 620 wide on 9:16: pair it with short chunks (`maxGraphemes` ~16).
   - A bigger `fontPx` fits fewer graphemes per line: lower `maxGraphemes` with it and look at the stills. At 12–18 (2–4 word chunks), kept-together groups still run past the limit (`108,000 ล้านดอลลาร์` is 17, a three-word English name ~19), and from 12 to 15 a 3-grapheme word (`มาก`, `นาที`) can be left alone as a sentence's last chunk (`breakAt: phrase` folds it into a neighbour, up to 125 %, §2 Captions). For one-line captions, add `fit: shrink` (Gotcha 15).
13. **A comma list of English names is one caption group (known limit).** `Paris, London, Tokyo, Berlin, Madrid, Rome` inside Thai text is one non-Thai run, so it is never split: that cue runs to 42 graphemes at the default 38, and the same at a lower `maxGraphemes`. Keep such lists short, or split the line.
14. **A build over about 3,500 footage frames hits the page's 45 s readiness timeout** (hashing plus preload; ~2 min of 30 fps footage). `build` logs the frame count and the estimate: split the video or shorten clips before that.
15. **`fit: shrink` trades font size for one line** (`core/src/runtime/captions-layer.ts`).
   - **How it sizes.** On each cue it measures the cue's one-line width in the page and compares it with the plate's text width. The 9:16 frame plate has 620 − 2 × 32 = 556 px of text width. If the cue is wider, it takes the largest whole-px font below the full size at which the line fits, measuring every candidate.
   - **Each cue starts again at the full size.** One cue's shrink never carries over to the next. The size depends only on the cue and the bundled fonts, and every page (the `check` page, each render worker) measures it for itself after the fonts load. A draft render of the test text showed the same one-line plates as the `check` stills.
   - **Font sizes vary from cue to cue** (66 and 60 px next to 68 in the test). A wide minimum gap shows: keep `minFontPx` near the default (80 %) and keep chunks short, so that shrinking is the exception.
   - **At `minFontPx` it stops and wraps there**, on a shorter plate than at the full size, and `check` flags the cue as `caption-wraps`. Fix it by shortening the line, lowering `maxGraphemes`, or lowering `minFontPx` if that size still reads.
   - **`minFontPx` without `fit: shrink` is validated but does nothing**, so `fit` can be switched off on its own.
   - **Not `maxGraphemes`.** Shrinking never re-chunks, and it keeps kept-together groups whole. A cue far over the limit (a long English run, Gotcha 13) still wraps.
