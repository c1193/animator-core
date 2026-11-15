# Sound effects (SFX)

One-shot sounds placed on beats, mixed by `anim render` under the narration. Code: `core/src/sfx/` (library, resolve,
generate, elevenlabs) and `core/src/audio/sfx-track.ts`; the mix input is `finalizeAudio`'s `sfx` in `core/src/audio/mix.ts`.

## Library: `sfx.yaml` next to `video.yaml` (or `meta.sfx.library`)

```yaml
whoosh: { prompt: "short soft paper whoosh, clean, no music, no voice", duration: 0.8 }  # generated
chime:  { prompt: "soft glass chime, single hit, no music", influence: 0.6 }
click:  { path: sounds/click.wav }                 # local file, relative to the library
room:   { prompt: "quiet room tone", duration: 5, normalize: false }   # keep its own (quiet) level
```

- `duration`: 0.5–30 s (omit: the provider picks). `influence`: 0–1, default 0.4 (how literally the prompt is followed).
- Exactly one of `prompt` / `path`. Unknown keys are errors. If the library file exists it is validated in full,
  including that every `path` file exists, even when no beat uses it.

## Placement: a beat's `sfx:` list in `video.yaml`

```yaml
meta:
  sfx: { gainDb: -8 }        # optional: bus gain relative to the narration (default -8 dB); library: <path>
...
      - id: b02
        narration: |
          ระบบส่งอีเมล{{cue:mail}}ทันที
        sfx:
          - { sound: whoosh, at: mail, offset: -0.15 }   # at: a cue of THIS beat; omitted: the beat start
          - { sound: click, offset: 1.2, gainDb: -3 }     # offset s (may be negative), gainDb on top of the bus
```

- Time = (cue, or beat start) + offset, clamped to [0, duration − 0.05], from the timing of what is built, so
  `--sequence` just works. `report.json` lists the events as `{ id: "<beat>.sfx[<i>]", sound, t }`.
- Loader errors name the beat and index: unknown sound (lists the library's ids), `at` that is not a cue of that beat
  (lists the beat's cues), bad numbers.

## Generation and cache

- ElevenLabs sound generation (`eleven_text_to_sound_v2`, key from `credential/.elevenlabs`, read only on a cache
  miss), 2 requests at a time, 429/5xx/network retried with backoff (Retry-After honoured, capped at 60 s).
- `cache/sfx/<sha256 of {model, prompt, duration, influence}>.wav`: the raw provider output as 48 kHz stereo s16.
  Change any of those and it is a new sound (and a new paid call). Sounds no beat uses are never generated.
- Only `render` generates; `build` and `check` never call the provider.

## Levels

- Each sound's sample peak is measured once: `cache/sfx/<key>.json`, or `cache/sfx/file-<sha256 of the file>.json`
  for a `path` sound (`{ peakDb, duration }`).
- At mix time every sound is brought to a −6 dBFS peak, then the placement's `gainDb` and the bus gain apply
  (`normalize: false` skips the first step). A silent sound that is to be normalised is an error.
- The SFX bus is summed after the music bed's ducking (SFX never duck the bed) and before the limiter and loudnorm,
  so the final loudness target still holds. Without SFX the mix is bit-for-bit what it was before.
