# sfx-mcp: choose sound effects with evidence

Claude has no ears, so a sound effect picked from a text prompt plus a couple of numbers is still a guess. This tool
gives the chooser three kinds of evidence:

- **context**: real library metadata (Freesound: license, ratings, downloads, tags, audio descriptors);
- **measurements**: objective DSP numbers, plus hard gates for known failure shapes;
- **a proxy ear**: Gemini listens, alone and inside the real mix, and answers in strict JSON. It runs twice, and the
  two runs' agreement is reported.

It is one tool table (`src/tools.ts`) exposed two ways:

- **MCP server** (stdio): `server.ts`, registered for this repo in `/.mcp.json` as `sfx`.
- **CLI**: `bun tools/sfx-mcp/cli.ts <tool> --json '<args>'` (`--json -` reads stdin; `list` prints every tool and its
  arguments). Tool names work with or without the `sfx_` prefix.

## Setup

```sh
cd tools/sfx-mcp && bun install     # its own package.json: @modelcontextprotocol/sdk, zod
```

Keys are read by core's `readCredential` from `credential/` (or `$ANIMTOOL_CREDENTIAL_DIR`), one `API_KEY=...` line
per file. They are never printed, and they are only sent in request headers.

| file | used by | how to get it |
|---|---|---|
| `.gemini-key` | `sfx_listen`, `sfx_in_context`, `sfx_rank` | Google AI Studio |
| `.elevenlabs` | `sfx_generate` (cache misses only) | ElevenLabs dashboard |
| `.freesound` | `sfx_search_freesound`, `sfx_fetch_freesound` | register at https://freesound.org/home/register/, then apply at https://freesound.org/apiv2/apply and copy the "Client secret/Api key" |

Without a Freesound key, the Freesound tools return an error that says exactly this.

## Tools

| tool | what it is for |
|---|---|
| `sfx_search_freesound` `{query, maxDuration=1.5, license="commercial"\|"cc0"\|"any", sort="score"\|"rating_desc"\|"downloads_desc", pageSize=15}` | Find real recorded candidates. Per sound: id, name, tags, description (truncated), license (+ `licenseClass`, `commercialOk`, a ready-made `attribution` line), duration, avg_rating, num_ratings, num_downloads, username, url, `previewHqMp3`, and `descriptors`. The descriptors are Freesound's analysis, flat field names per the current API docs: brightness, hardness, depth, roughness, warmth, sharpness, boominess (0-100), loudness, single_event, reverbness, pitch, pitch_salience, pitch_confidence, pitch_min/max, spectral_centroid, spectral_flatness, log_attack_time, duration_effective, tonality. Use them to pre-filter before downloading: a large pitch_max/pitch_min ratio with high pitch_salience hints at a glide; single_event=false means several hits. |
| `sfx_fetch_freesound` `{id, dir}` | Downloads the **HQ mp3 preview** (~128 kbps) as `freesound-<id>-<name>.mp3`, and writes `<file>.json` with license, author, URL and the attribution line. Original files need OAuth2, so previews are what we use; for short SFX under a voice that is fine. |
| `sfx_generate` `{prompt, duration, influence=0.4, dir}` | ElevenLabs sound generation through **core's own generator and cache** (`core/src/sfx`, `core/docs/sfx.md`): `<dir>/<sha256 of the request>.wav`. A repeat request is free; a cache miss is a paid call. Writes `<file>.json` provenance. |
| `sfx_measure` `{path}` | The numbers (below). Also returns `notes`, e.g. "pitched and gliding −13.6 semitones (264 → 120 Hz): a falling pitched glide can read as a gulp". |
| `sfx_listen` `{path, brief, negatives?, model?}` | The proxy ear on the sound alone. It returns a literal description, the closest everyday sources, and scores from 1 to 10: `fit` against the brief, `annoyance`, `vocalLike` (gulp, voice, mouth noise) and `tonal`. It also returns `matchesNegative`. The ear runs twice; the result has the means, per-score deltas, `agree` (every delta ≤ 2 and the same negatives), and which negatives both runs or either run heard. |
| `sfx_in_context` `{mixWav, at, candidate, gainDb \| matchRelativeDb, normalizePeakDb?, brief, negatives?, windowS=6}` | Mixes the candidate into a background (narration + music, or narration alone) at `at`. It writes a ~6 s `with.wav`/`without.wav` pair, measures the effect against the speech (`relativeDb` = the effect's max momentary loudness minus the background's gated loudness), and asks the ear about the pair: `masksSpeech`, `sticksOut`, `contextFit`, `heard`, plus the usual scores. `gainDb` is applied to the file as it is, after `normalizePeakDb` if you give it (the core engine normalises to −6 dBFS, then adds the bus gain and the placement gain). `matchRelativeDb` places the effect at that level instead, and reports the gain that took. |
| `sfx_rank` `{role: {name, brief, negatives, maxDuration, targetLevelDb}, candidates: [path | {path, label}], reportPath, context?: {mixWav, at, gainDb?, normalizePeakDb?}}` | Runs everything above on each candidate, applies the gates and the score, and returns a ranked list (`pick` / `ok` / `reject`) with a one-line rationale each. It writes a markdown report to `reportPath` with every number and every ear description. If `context` has no `gainDb`, each candidate is level-matched to `targetLevelDb`, so the ear compares sounds, not gains. |

### Measurements (`sfx_measure`)

All of these are computed on a 48 kHz stereo decode, the way the engine mixes the sound. The DSP is in `src/dsp.ts`;
ffmpeg only decodes.

- `duration`: the file length.
- `onset`: the first 5 ms block within 20 dB of the loudest block.
- `end`: the last block within 40 dB of the loudest block.
- `tail` = end − peak time.
- `audible` = end − onset. This is the effective length, and the gates use it, so silent padding is harmless.
- `peakDb` (sample peak), `rmsDb` over [onset, end], and `crestDb`.
- `integratedLufs` and `momentaryMaxLufs`: ITU-R BS.1770 K-weighting, cross-checked against ffmpeg `ebur128`. A sound
  shorter than 400 ms is measured as one zero-padded block.
- `centroidHz`, and `shareAbove300Hz` / `above300HzDb`, from the average power spectrum over [onset, end]. A phone
  speaker plays little below ~300 Hz.
- `pitch`: YIN (60 Hz to 6 kHz, 21 ms window, 5 ms hop) on the frames within 30 dB of the loudest.
  - A frame is voiced when its aperiodicity is ≤ 0.25, which is roughly when the periodic part dominates by about 8 dB.
  - The `contourTime` is the longest continuous f0 contour: frames with aperiodicity ≤ 0.5, a 3-frame median of f0
    moving ≤ 1.5 st per frame, gaps of up to 2 frames bridged. Noise makes f0 jump at random; a tone under noise does
    not.
  - The sound is `pitched` when it is a clean tone (≥ 50 ms voiced and ≥ 25% of the loud frames) or a noisy tone (a
    contour ≥ 80 ms).
  - When it is pitched, it also reports `f0Start`/`f0End` and `glideSemitones` = 12·log2(f0End/f0Start), measured on
    that contour. A line through its first and last 5 frames, evaluated at the contour's edges, keeps the half-window
    from shortening the glide.
  - A lag picked at the edge of the search range counts as no measurement.
  - Calibration on synthetic signals:
    - a clean 264 → 120 Hz glide (true −13.65 st) reads −13.3 st;
    - the same glide in pink noise at 6 dB and 3 dB SNR is caught (−6 to −10 st: on noisy tones the magnitude is a
      lower bound);
    - at 0 dB SNR it is missed;
    - pink noise, noise bursts and low-passed noise read as unpitched.

### Gates and score (`sfx_rank`, `src/rank.ts`)

Hard gates. A candidate that fails any of these is rejected, whatever its score:

- it is pitched and |glide| > 3 semitones. A falling pitched glide reads as a gulp; a rising one reads as a "piew";
- the mean isolated `vocalLike` is ≥ 6;
- the license is not cleared for commercial use: NC, Sampling+, or anything else that is not CC0 or CC BY (read
  from the `<file>.json` sidecar). A file with no sidecar (local or generated) passes, and the report marks its
  license as unknown;
- `audible` is greater than `role.maxDuration`.

Score:

```
fit = isolated ear fit (1-10, mean of 2 runs); calm = 11 - annoyance
inContext = (contextFit + (11 - masksSpeech) + (11 - sticksOut)) / 3
measure = 10 - penalties: level miss beyond ±2 dB of targetLevelDb (1/dB, max 5; in context only),
          little energy above 300 Hz (6 × (0.5 - share) when share < 0.5, max 3), a pitched glide of 1.5-3 st (2)
negatives: -1.5 for each negative both ear runs hear, -0.75 when only one does
total (with a background mix) = 0.35·fit + 0.15·calm + 0.30·inContext + 0.20·measure - negatives
total (isolated)              = 0.5·fit + 0.2·calm + 0.3·measure - negatives
```

## How Claude should use it: the selection loop

1. **Brief.** Write the role: what the sound is for, its feel, and where it sits (under a voice?). Add `negatives`:
   the failure sounds you already know about, in plain words (e.g. "a gulp or swallowing sound"). Set `maxDuration`
   and `targetLevelDb` (how far under the speech, e.g. −12).
2. **Gather candidates.** Use `sfx_search_freesound`, with license `cc0` first and then `commercial`, sorted by
   `rating_desc` or `downloads_desc` for proven sounds. Read the descriptors and drop obvious misfits before you
   fetch. Then `sfx_fetch_freesound` the best 3-6. Add `sfx_generate` variants if the library is thin. Aim for 5-10
   candidates of different kinds, not 5 versions of the same idea.
3. **Measure.** Run `sfx_measure` on each. Drop anything the gates will reject, and read the `notes`.
4. **Listen.** Run `sfx_listen` with the brief and the negatives. Read the descriptions, not only the scores. If the
   two runs disagree (`agree: false`), treat that score as weak evidence.
5. **In context.** Run `sfx_in_context` at a real cue in a real background mix (narration + music). Check
   `relativeDb`, `masksSpeech` and `sticksOut`.
6. **Rank.** `sfx_rank` does steps 3-5 for every candidate and writes the report. Use it as the default once the
   candidate set exists.
7. **Pick and record.** Take the pick (or overrule it, and say why). Then write down in the project, next to the
   sound library entry:
   - the chosen file and its source;
   - its license and the credit line, if it is CC BY;
   - the role brief;
   - the decisive evidence: gates, the ear's words, the level;
   - the path to the rank report.
8. **A human hears it last.** The ear is a proxy. Present the top two or three to the owner. When the owner rejects
   something by ear, turn the reason into a new negative (and a gate, if it is measurable), so the next pass catches
   it.

## Licensing

- **Prefer CC0**: no credit needed and no conditions.
- **CC BY** needs a credit. Put the `attribution` line (title, author, URL, license) on screen or in the video
  description, and keep the `<file>.json` sidecar with the file.
- **Never use NC (non-commercial) for monetised content.** That includes YouTube with ads, sponsored posts and client
  work. Sampling+ is also out. `sfx_rank` rejects both, and the default search excludes them (allow-list
  `license:("Creative Commons 0" OR "Attribution")`).
- The live API returns the license as a Creative Commons URL (e.g. `http://creativecommons.org/licenses/by/4.0/`),
  while the docs list names ("Attribution"). The classifier and the labels handle both.
- ElevenLabs output: commercial use per your ElevenLabs plan terms.

## Limits and caveats (measured, not guessed)

- **The ear model matters.** On a 0.25 s 264 → 120 Hz sine glide:
  - `gemini-3.8-flash` (the repo's ASR model) heard "a muted wooden tap", with vocalLike 1.5, below a noise burst's 2.5.
  - `gemini-3.1-pro-preview` heard "a soft low bloop, resembling a subtle gulp", with vocalLike 8, and matched the
    gulp negative in both runs.

  So the default is pro (override with `model`). A 4× slowed copy helped neither model.
- **The ear's runs vary.** One score can move 3-4 points between runs, which is why there are two runs and an
  agreement field. Weigh a negative only when both runs hear it: in a real trial, single-run "gulp" matches came up
  on sounds the owner never called gulps.
- **The in-context ear is a level and masking witness, not a character witness.** In the same trial it gave a sound
  the owner rejected as a gulp contextFit 9.5 ("paper sliding") inside the mix. Judge character with `sfx_listen` on
  the sound alone.
- **The measurement gates don't catch everything.** The glide gate catches clean or moderately noisy pitched glides.
  A short glide buried in a noisy swipe, with the tone at or below the noise, can be missed. One owner-rejected
  "gulp" was caught only by the isolated ear (vocalLike 6.5 against the gate of 6). So the two witnesses back each
  other up, and neither is complete. Keep the owner's ear as the last check.
- Gemini hears audio downsampled (to ~16 kHz), so detail above ~8 kHz is invisible to it. `shareAbove300Hz`,
  `centroidHz` and the level numbers cover the spectrum.
- Short sounds (audible < 1.5 s) are played twice with 0.8 s of silence between them, at a −6 dBFS peak. The prompt
  says so.
- **In context:**
  - If the with-effect sum would pass full scale, both clips are turned down together (to −1 dBFS), so the ear never
    hears hard clipping. `levels.clipped` and `pairGainDb` say so.
  - The real render limits such peaks instead.
  - `relativeDb` is computed before that turn-down, so it is unaffected.
- Freesound gives previews only (~128 kbps mp3); the original needs OAuth2. To use the original, download it by hand
  from the sound's page.

## Caches

`tools/sfx-mcp/cache/` (or `$SFX_MCP_CACHE`) holds:

- `listen/<sha256>.json`: one per ear run, keyed by the file hash, prompt, model, schema, temperature and run index.
- `context/<hash>/with.wav|without.wav`.

Re-running never re-bills. Delete the folder to force fresh runs.

## Tests

```sh
cd tools/sfx-mcp
bun test                          # offline: DSP on synthetic signals, gates/score, mocked Freesound + Gemini, MCP stdio handshake
SFX_LIVE=1 bun test test/live.test.ts   # live: Gemini ear (glide vs noise burst), Freesound search + fetch
bun run typecheck
```

## Note for the repo

The root `.gitignore` is a whitelist (`/*` plus exceptions), so `tools/` and `/.mcp.json` are not tracked until someone
adds `!/tools/` and `!/.mcp.json` there.
