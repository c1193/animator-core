# animator-core

A code-first animation engine with two outputs that share one look and one kit:

- **Narrated explainer videos.** Thai-first, 16:9 long-form and 9:16 shorts, rendered to MP4.
- **Live decks.** Presentations that run in the browser: classic slides as data, animated scenes as code, recorded demo clips. See [Start a presentation](#start-a-presentation).

## The video pipeline

You write scenes as HTML/SVG plus GSAP, and the engine runs them in this order:
1. **Timing:** audio-first. Timing comes from per-sentence TTS, and `{{cue:name}}` markers in the narration drive the animation.
2. **Captions:** Thai word-safe captions, plus an `.srt`.
3. **Sound:** an SFX layer and a music bed.
4. **Self-check:** an audit for overflow, broken Thai words, safe area and fonts.
5. **Render:** to MP4 via [HyperFrames](https://github.com/heygen-com/hyperframes) (headless Chrome).

This repo holds the engine (`core/`) and generic tools built on it (`tools/`). Consumer projects (`project/<name>/`, with a `video.yaml` + `sequences/` or a `deck.yaml` + `scenes/`) live beside it locally and are not published here. Repo rules (what goes to `main`, what is published): `CLAUDE.md`.

## Layout

```
core/
  src/          engine (spec, tts, timing, captions, audio, sfx, runtime, render, check, cli, kit, assets, deck)
  kit/          Explainer Kit style guide + assets (STYLE.md)
  skills/       agent skill: core/skills/animtool/SKILL.md  ← start here (DECK.md beside it is the deck manual)
  templates/    one folder per kind of production: a playbook (the method, stage by stage) and a scaffold
                (the files a new project starts with); stages/ holds stage docs that templates share
  docs/         seam notes (HyperFrames, SFX)
  python/       PyThaiNLP newmm segmenter (uv project)
  fonts/ tokens/ thai/   bundled OFL fonts, design tokens, core Thai dictionary
  test/         bun test suite + fixtures
tools/
  sfx-mcp/      evidence-based SFX picker: Freesound search, ElevenLabs generation, measurements,
                a Gemini "proxy ear", in-context checks, ranking (MCP server + CLI; README.md; bun install inside)
  demo-recorder/  records a web prototype into the clips and marks a deck's video slides play
                (README.md; bun install inside)
```

## Requirements

- macOS or Linux. On Windows, use WSL (it renders with software GL there).
- Bun ≥ 1.3, ffmpeg 6 or newer (with ffprobe), and [uv](https://docs.astral.sh/uv/) (Python 3.12 is pulled in for PyThaiNLP). On macOS: `brew install oven-sh/bun/bun ffmpeg uv`.
- Chrome for HyperFrames: the first render fetches a headless one (or run `core/node_modules/.bin/hyperframes browser ensure`).
- API keys, needed only for real TTS or SFX:
  - Put them in `credential/.elevenlabs` and `credential/.gemini-key`, one `API_KEY=...` per file. That folder is git-ignored.
  - Or set `ANIMTOOL_CREDENTIAL_DIR` to another folder.
  - Tests never call the APIs.

## Quick start

1. Install, then render the example clip. It uses the `fake` voice (a tone instead of speech), so it needs no key and costs nothing:
   ```bash
   git clone <this repo's URL> animator-core && cd animator-core
   bun install                     # also installs tools/sfx-mcp, which .mcp.json starts
   bun core/src/cli/anim.ts render core/test/fixtures/e2e/video.yaml --quality draft --out out/try
   ```
   The MP4 and its `.srt` land in `out/try/`.
2. Make your own with Claude Code. Open it at the repo root and have it read `core/skills/animtool/SKILL.md` first (the manual for `video.yaml`, scenes, Thai text and the check loop). Your project goes in `project/<name>/`, which this repo ignores, so it can be a private repo of its own.
3. For a real voice, put an [ElevenLabs](https://elevenlabs.io) key in `credential/.elevenlabs`, and set `meta.voice` in `video.yaml` to `provider: elevenlabs`, a model (`eleven_v4`) and a voice id from your ElevenLabs voice library. Each sentence is voiced once and cached in the project's `cache/tts/`, so rebuilding costs nothing until the words change.

## Use

```bash
bun core/src/cli/anim.ts check  project/<name>/video.yaml            # build + audit + stills (exit 1 = issues)
bun core/src/cli/anim.ts render project/<name>/video.yaml --quality draft|looks|delivery
bun core/src/cli/anim.ts render project/<name>/video.yaml --sequence s01-hook   # iterate on one sequence
```

`bun core/src/cli/anim.ts --help` lists every option.

## Start a presentation

```bash
bun core/src/cli/anim.ts new presentation <name> --title "<title>"   # scaffolds project/<name>/ from the template
bun core/src/cli/anim.ts deck check project/<name>/deck.yaml         # build + audit + stills (exit 1 = issues)
bun core/src/cli/anim.ts deck serve project/<name>/deck.yaml         # preview, rebuilds on every change
bun core/src/cli/anim.ts deck build project/<name>/deck.yaml         # the static folder to present from
```

The method, from the brief to the day of the talk, is `core/templates/presentation/PLAYBOOK.md`: which stage comes when, and where the owner says yes before the next one starts. The deck format is `core/skills/animtool/DECK.md`.

## Test

```bash
cd core && bun test
```

The live API tests are opt-in and skip by default.

## Licences

See `core/LICENSES.md`. In short:
- **Fonts:** OFL.
- **GSAP:** its own licence (free, with a no-code-builder restriction).
- **HyperFrames:** Apache-2.0.
- **Iconify / Fluent assets:** fetched per project through `addAssets`, which writes a licence register.
