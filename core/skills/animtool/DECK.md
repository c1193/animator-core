# animtool: live decks

A deck is a talk presented live from Chrome, one key press per hold: classic slides written as data in `deck.yaml`,
scene slides written as TypeScript on the Explainer Kit, and recorded demo clips that stop on exact frames. Use it
when a person presents and the audience must see the same illustrated world as the videos. For a narrated MP4, use
`video.yaml` and SKILL.md instead.

Truth lives in code; when this file and the code disagree, the code wins:
- loader (every field, every error message): `core/src/deck/spec.ts`
- slide contract (SlideCtx, SlideModule): `core/src/deck/runtime/types.ts`
- CLI: `core/src/deck/cli.ts` (`anim deck build --help` prints the same text)
- reference deck, every layout and illustration field, checks clean: `core/test/fixtures/deck/gallery/deck.yaml`

## Commands

Run from the animationTool root. `anim deck build` is short for `bun core/src/cli/anim.ts deck build`.

```
bun core/src/cli/anim.ts deck build project/<name>/deck.yaml [--out <dir>]
bun core/src/cli/anim.ts deck serve project/<name>/deck.yaml [--port N] [--no-watch]
bun core/src/cli/anim.ts deck check project/<name>/deck.yaml [--out <dir>] [--slide <id>]
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml [--dry-run] [--slide <id>,<id>... | --all] [--quota] [--force]
bun core/src/cli/anim.ts deck present project/<name>/deck.yaml [--port N] [--no-build]
bun core/src/cli/anim.ts deck script-check project/<name>/deck.yaml [--times] [--slide <id>,<id>...]
bun core/src/cli/anim.ts deck script-edit project/<name>/deck.yaml [--port N]
bun core/src/cli/anim.ts deck icons project/<name>/deck.yaml
```

| command | does |
|---|---|
| `anim deck build` | one static folder (default `<deck dir>/out/deck`): index.html, bundle.js, fonts, css, media/. Opens from `file://`; nothing is fetched at run time. Replaces a folder only when it is empty or an earlier deck build |
| `anim deck serve` | for editing: builds into `<deck dir>/out/deck`, serves it on 127.0.0.1 and prints the URL. A change in the deck folder rebuilds and reloads the page on the same slide; a failed rebuild keeps the last good build and shows the error over it. `--no-watch`: build once, serve, no reload. A narrated deck's audio folder is served at `voice/` too (see "Narration") |
| `anim deck check` | builds into a temp folder, opens it in Chrome, writes a still and audits the frame at every hold of every slide (below) |
| `anim deck narrate` | voices the narration script of a deck with `meta.narration` into clips, a manifest and a listen page (see "Narration") |
| `anim deck present` | for the talk: builds into `<deck dir>/out/deck` and serves it on 127.0.0.1 with a narrated deck's clips at `voice/`, then prints `http://localhost:<port>/` (see "Narration") |
| `anim deck script-check` | checks the narration script against the deck and the deck's rules, and prints the speech time; writes nothing (see "The script check" under "Narration") |
| `anim deck script-edit` | a page on 127.0.0.1 where the owner rewrites the script slide by slide, each save written straight into the script file; prints `http://localhost:<port>/` (see "The script page" under "Narration") |
| `anim deck icons` | bakes the icons that `icons.yaml` lists into the deck palette, with their licence file, lock entries and register rows (see "Icons") |

Exit codes: 0 ok, 1 check found issues (script-check: errors in the script; narrate: the script check found errors,
no owner-rewrite line for a voice other than fake, clips failed their checks, or an mp3 with no manifest entry could
not be read), 2 error (a loader error names the slide and the field; narrate and script-check: also an unknown slide
or a rules file that is not valid; narrate: a manifest that is not a JSON object, a missing key, a run stopped by the
voice; present: a port in use, or `--no-build` with no build; script-edit: a port in use; icons: anything in
`icons.yaml` that cannot be baked: the first mistake in the file's shape, or every colour and fetch problem).
Build, serve, check and present print their video
clip lines and warnings on stderr; narrate prints its report, one line per clip, on stdout, and its notices,
warnings and errors on stderr; script-check prints its findings and totals on stdout; script-edit prints its URL on
stdout and a line per save on stderr; icons prints a line per icon on stdout. A deck with Thai text needs `uv`
(PyThaiNLP segments every Thai string at build); a deck with video slides, or narration, needs ffmpeg.

## The deck folder

```
project/<name>/
├─ deck.yaml        meta, slides, appendix
├─ theme.css        optional token overrides (meta.theme)
├─ runtime.ts       optional browser code of the deck's own (meta.runtime)
├─ scenes/          scene modules and art scenes (.ts)
├─ icons.yaml       the deck's icons and their colours (see "Icons")
├─ assets/          icons, pictures, the logo (svg, png, webp, jpg)
├─ assets.lock.json  where each fetched icon came from and what was changed (anim deck icons writes it)
├─ LICENSES-assets.md  a licence row per fetched icon
├─ media/           recorded clips and their marks files
├─ narration/<lang>/  voiced clips, manifest.json, listen.html (meta.narration, see "Narration")
├─ cache/           ignored by git: media/ (clip encodes), tts/ (speech), narration-old/ (clips no longer used),
│                   assets/ (icon downloads)
└─ out/             deck/ (the build), check/ (stills, contact.png, deck.pdf)
```

## deck.yaml

```yaml
meta:
  title: Pump watch for Harbour Court    # the browser tab and the presenter window
  aspect: "16:9"                         # the only stage: 1920×1080
  lang: en                               # the page's lang
  theme: theme.css                       # optional, see "Look and type"
  brand:
    logo: assets/brand-mark.svg          # footer right; top left on title and end
    footer: Brimble pump watch | Proposal for Harbour Court
slides:
  - id: title
    layout: title
    title: Know before the water stops
    kicker: Brimble pump watch
    subtitle: A proposal for Harbour Court
    art: { scene: scenes/vignette.ts, size: 0.5 }
    budget: 1
  - id: flow
    scene: scenes/flow.ts                # a scene slide, see "Scenes"
    tag: How it works
    title: The pump tells the caretaker by itself
    budget: 3
    notes: |
      Hold 1: A pump that runs hot is the first sign.

      Hold 2: Nobody has to look: the caretaker gets one message.

      Do not say: that it never fails.
appendix:
  - id: faq
    layout: statement
    title: If the network is down
    text: Each sensor keeps a week of readings and sends them when it is back.
```

Every slide takes: `id` (lowercase letters, digits and `-`; unique; the URL is `#<id>/<hold>`), `layout` or
`scene` (one of them), and:

| field | |
|---|---|
| `title`, `tag` | drawn by the page frame: the tag as a chip above, the title in a slot that holds two lines (a third is reported). Required on `title` and `end`, which draw their own |
| `notes` | speaker notes, see "Present" |
| `footnote` | one line above the footer, at most 140 characters. It takes 68 px off the content height, and needs the page frame |
| `transition` | `swap` (default) or `cut`. **The incoming slide's** decides how → plays into it: `swap` fades the old slide out over 0.25 s, then the new one appears and plays its build; `cut` shows the new one at once (a scene that continues the picture of the slide before). Jumps never animate |
| `budget` | minutes for this slide; the presenter shows the slide and the talk against it |
| `chrome` | the page frame (tag, title, footnote, footer, page number). Default true; false on `title`, `end` and `frame: bleed` videos |

`appendix:` slides come after the main ones. → stops at the last main slide; an appendix slide is reached by its
number or the overview, and shows no page number.

## Layouts

All copied from the gallery. Holds: one per slide unless the table says otherwise.

```yaml
  - id: problem
    layout: statement                     # one sentence on a sheet; sub = a sticky note
    tag: The problem
    title: A pump warns you for weeks before it stops
    text: Every pump that failed last year had been running hot for three weeks. Nobody was listening.
    mark: Nobody was listening            # the highlighter on an exact phrase of text (case included)
    sub: 14 breakdowns in a year, 9 of them at night
    art: { src: assets/running-hot.svg, size: 0.3 }
  - id: how
    layout: bullets                       # 1 to 8 items: text, or { text, sub, icon, mark }
    title: Three things happen before anyone climbs down to the pump room
    build: each                           # all (default) | each: one item per press
    items:
      - text: A sensor on each pump reads heat and vibration
        icon: assets/icons/satellite-antenna.svg
        sub: ["Every ten minutes, on its own battery"]    # quoted: a flow list splits on commas
      - text: Brimble learns what normal sounds like for that pump
        icon: assets/icons/control-knobs.svg
        mark: what normal sounds like
      - text: The caretaker on duty gets one message
        icon: assets/icons/bell.svg
  - id: agenda
    layout: agenda                        # 2 to 12 rows: { label, tag, minutes, icon }
    title: What we will cover
    current: 2                            # optional: marks row 2 (a section divider)
    items:
      - { label: What goes wrong today, icon: assets/icons/magnifying-glass-tilted-left.svg, minutes: 4 }
      - { label: How Brimble listens to a pump, icon: assets/icons/control-knobs.svg, tag: Live demo, minutes: 10 }
      - { label: Your questions, icon: assets/icons/speech-balloon.svg, minutes: 3 }
  - id: end
    layout: end                           # the headline, then each line as a pill
    title: Thank you
    lines: [We welcome your questions, hello@brimble.example]
    art: { src: assets/icons/handshake.svg, size: 0.3 }
```

```yaml
  - id: change
    layout: columns                       # 2 to 4 columns: { heading, text, points, icon }
    title: From a logbook to a pump that reports itself
    arrows: true                          # an ink arrow in each gap
    build: each                           # all | each: one column per press
    items:
      - { heading: Today, icon: assets/icons/clipboard.svg, text: A caretaker walks to every pump room, points: ["Once a week, by hand"] }
      - { heading: With Brimble, icon: assets/icons/mobile-phone.svg, text: Each pump reports every ten minutes, points: [One message per fault] }
  - id: pilot
    layout: stats                         # 1 to 4 cards: { value, label, prefix, suffix, decimals, note, icon }
    title: Six months in two buildings
    items:                                # a number rolls up from 0; a text value rises as it is
      - { value: 21, suffix: " days", label: Warning before a breakdown, note: Median of five alerts, icon: assets/icons/alarm-clock.svg }
      - { value: 38, suffix: "%", label: Lower repair cost, icon: assets/icons/wrench.svg }
      - { value: 24/7, label: On watch }
  - id: plans
    layout: table                         # 2 to 6 columns; "" is an empty cell
    title: One price per pump, and the sensor is included
    build: rows                           # all | rows: the header and row 1, then one row per press
    emphasis: 2                           # tints that column (0-based)
    widths: [1.3, 1, 1, 1]                # relative
    footnote: Prices are per pump and month, in an invented currency.
    columns: [What you get, Watch, Watch and repair, Full care]
    rows:
      - [Sensor and alerts, Included, Included, Included]
      - [Yearly pump check, "", Included, Included]
      - [Price per pump, "40", "65", "110"]
  - id: rollout
    layout: timeline                      # 2 to 8 phases: { label, from, to, note, icon }
    title: Twelve weeks from the first sensor to all six buildings
    total: 12                             # with from/to: a chart on a scale of total (then every phase needs both)
    unit: W                               # tick labels W1, W4, …
    build: each                           # all | each: one phase per press, a milestone with its phase
    phases:
      - { label: Survey, from: 0, to: 2, note: Every pump room, icon: assets/icons/magnifying-glass-tilted-left.svg }
      - { label: Install, from: 2, to: 8, note: One building a week, icon: assets/icons/toolbox.svg }
      - { label: Hand over, from: 8, to: 12, note: Your caretakers take over, icon: assets/icons/chequered-flag.svg }
    milestones:
      - { label: First alert live, at: 4 }
  - id: alert-path
    layout: timeline                      # without from/to: numbered blocks joined by arrows
    title: How an alert travels
    phases:
      - { label: Sense, note: Heat and vibration, icon: assets/icons/satellite-antenna.svg }
      - { label: Alert, note: One message to the phone, icon: assets/icons/bell.svg }
  - id: screen
    layout: figure                        # a picture in a paper frame; spots in the picture's own pixels
    title: One screen for the caretaker on duty
    src: assets/screen.svg
    caption: The pump list, with the pump that needs attention first at the top
    spots:                                # hold 1 = the whole picture, then one press per spot
      - { x: 328, y: 226, w: 844, h: 102, label: The pump that runs hot }
      - { x: 1216, y: 688, w: 328, h: 108, label: One tap sends the repair order }
```

| layout | holds | fits (measured in Chrome, one-line items; longer text wraps and costs rows) |
|---|---|---|
| bullets | 1, or one per item | 6 plain items at 40 px, 7 to 8 compact (36 px). With one sub line each: 3 full, 4 to 5 compact, 6 to 7 tight (30 px); 8 is reported |
| agenda | 1 | 7 rows on one sheet; 8 to 12 split onto two sheets at 36 px |
| table | 1, or one per row | 8 rows plus header at 36 px, 9 at 32, 10 at 28 (the floor); 11 is reported. With a footnote one row fewer at each size |
| timeline | 1, or one per phase | chart: 7 phases full size, 8 compact (with a footnote 6 and 7 to 8). Blocks: 2 to 8 |
| columns, stats | 1, or one per item | columns 2 to 4 (three points each fit); stats 1 to 4, the number steps from 128 px down to 56 px to fit |
| figure | 1 + one per spot | a long spot label is set so it never reaches the caption |

The steps (compact, tight, split, table sizes) are taken on their own. What still does not fit is reported by
`anim deck check` as `text-overflow … runs past the slide's content box`: cut the text, never shrink it by theme.

## Illustration on classic slides

- `icon:` on bullets items (object form), columns items, stats items, agenda items and timeline phases. An `.svg` is
  inlined and drawn in its own colours as a sticker; a `.png`, `.webp` or `.jpg` is shown on a paper tile.
- `art:` an illustration column beside the text, on `title`, `statement`, `bullets`, `stats`, `agenda`, `end`.
  `{ src: <picture> }` or `{ scene: <module> }`, `side: right | left` (default right), `size` 0.25 to 0.5 of the
  content width (default 0.36). An art scene is a scene module (below) whose `ctx.content` is the art box: it lays
  itself out from that box, its whole timeline plays inside the slide's first step and adds no hold, and it exports
  `texts`. Example: `core/test/fixtures/deck/gallery/scenes/vignette.ts`.
- A picture that is shown already complete and simply rises in beside the text is quickest to write with the
  `vignette` helpers (`core/src/kit/pieces/vignette.ts`), called in this order. The frame comes first, because
  every part is built on it: `vignette.fit(box, span, max)` gives the largest grid frame that keeps the picture
  inside the art box, centred in it. `span` is the picture's extent in grid units as the screen shows it (across:
  the spread of x − y; down: the spread of (x + y) / 2 − 1.15 z) and how far it reaches left of and above the
  grid's origin. A plate's stepped shadow counts: it reaches `PLATE_SHADOW.right` and `PLATE_SHADOW.down` past the
  plate's front corners. Only grid units grow with the frame: size people as a multiple of `u`, and take what is
  fixed in px off the box first (a board's panel, with its page on it, stands `props.boardH(rows)` px above the
  top of its posts). Then
  `vignette.stage(root, ctx.size, "<name>")` adds the layers (`world`, `faces`, `actors`, `ui`). Build each part
  with `at: 0` and pass it to `vignette.finished(part)`: it is drawn as its build leaves it, and nothing replays
  that build. Collect the parts in groups on their layers, `vignette.group(layer, cls, ...els)` for SVG and
  `vignette.wrap(layer, cls, ...els)` for HTML, and return `vignette.riseIn([...])`: one entry after another,
  0.14 s apart. An entry that is a list comes on together: a board is two elements, `board.body` in a group on
  `world` and `board.face` in a wrap on `faces`. A piece with an entrance of its own (a paper piece,
  `diagram.pad`, `prints.lay`) is an entry as it is; inside a group or a wrap it would stay hidden. Example,
  checked at every art size: `core/test/fixtures/deck/pieces/scenes/vignette.ts`.
- `mark:` on `statement` and on bullets items: the exact phrase (case included), widened to whole words, swiped by
  the highlighter as the text lands. A phrase not in the text is a loader error.
- Stat values are meant to be numbers. A Thai text value on a card with an icon pushes every card's value lower on
  that slide.

## Icons

A deck takes every icon from one set, Fluent Emoji flat, in the deck's own colours. A layout inlines an `.svg` icon
with the fills it was saved with, so the recolour happens before the build: `icons.yaml` beside `deck.yaml` lists
each icon and gives every colour it paints with a colour of the palette, and `anim deck icons` writes the files. An
example in the gallery's pump world, its alarm bell and a weekly report:

```
# icons.yaml
icons:
  - name: bell                   # assets/icons/bell.svg, from the set's icon "bell"
    colors:
      "#f9c23c": --deck-marker
      "#ffb02e": { mix: [--deck-marker, --deck-ink, 0.15] }
      "#ff822d": { mix: [--deck-marker, --deck-ink, 0.3] }
  - name: report                 # fetches page-facing-up, writes assets/icons/report.svg
    from: page-facing-up
    colors: { "#f3eef8": --deck-plate, "#cdc4d6": --deck-plate-shade, "#b4acbc": --deck-rule, "#998ea4": --deck-ink-soft }
```

```
$ bun core/src/cli/anim.ts deck icons project/<name>/deck.yaml
assets/icons/bell.svg written
assets/icons/report.svg written
```

- **The file:** `icons` (required), each `{ name, from, colors }`; `out` (default `assets/icons`, a folder inside the
  deck folder); `auto` (default false); `set` (only `fluent-emoji-flat`). Each icon is written to `<out>/<name>.svg`;
  `from` says which icon of the set to fetch when it is not `name` (the set's names are listed at
  https://icon-sets.iconify.design/fluent-emoji-flat/).
- **Colours:** each key is a colour the icon paints with, in quotes (unquoted, `#` starts a yaml comment). Each value
  is a token (`--deck-accent`), a hex in quotes, or `{ mix: [a, b, t] }`, t of the way from a to b in OKLab, as the
  kit's `mixVar` mixes. The palette is `core/tokens/tokens.css`, then `core/tokens/deck.css`, then `meta.theme`,
  a later file overriding an earlier one, and only literal hex values count: a token set to `var()` or
  `color-mix()` is an error when an icon names it. Prefer the deck tokens: they are the ones a theme changes.
- **Every colour, exactly:** a colour the icon paints with that `colors` leaves out is an error that lists them all,
  and so is a key the icon does not paint with (a typo, or the set changed its art). The first run with a new icon
  can use `auto: true`: each colour left out takes the nearest palette colour (OKLab), and the command prints the
  icon's entry with every colour written out. Paste it over the entry, adjust, and turn `auto` off.
- **What it writes:** `<out>/<name>.svg`; `LICENSE-fluent-emoji.txt` in `<out>` when it is missing (the set's MIT
  licence); `assets.lock.json` (source, licence, the fetched file's hash, the colour map) and a row per file in
  `LICENSES-assets.md`, marked modified. Nothing is written unless every icon can be baked, and then only the
  files whose bytes change. It refuses to overwrite a file in `<out>` that it did not write, or that was changed
  by hand since. An icon taken out of `icons.yaml` keeps its file, lock entry and row: delete them by hand.
- **Re-runs:** downloads are kept in `<deck dir>/cache/assets`, so after a theme change the next run bakes again
  with no network and rewrites only the icons whose colours changed. Run it after every change to the theme or to
  `icons.yaml`; `anim deck build` does not run it.
- Only `meta.theme` is read from `deck.yaml`, so the slides may name icons that the first run will write.

## Look and type

The deck lives in the Explainer Kit's illustrated world (`core/kit/STYLE.md`; its type section is the video path's):
1. The stage is a cool table (`--deck-bg`). Words sit on paper (`--deck-plate`) with a 3 px ink outline and a hard offset shadow. No gradients, blur, glow or soft shadows.
2. Colour means something: blue (`--deck-accent`) is the system and the one accent, amber (`--deck-marker`) is the highlighter; the kit's status colours (ok, warn, bad) mean status only.
3. A solid ink path is what a person did, a dashed amber path what the system did by itself. An ink outline marks an actor; iso ground has none.
4. One icon set per deck: Fluent Emoji flat, recoloured to the palette by `anim deck icons` (see "Icons"), which also puts the set's licence file beside them; never mix sets or put emoji in text.
5. Things build, never just appear: text rises (fade + 24 px, 0.45 s, 0.08 s apart), paths draw, blocks extrude, characters pop. No bounce, spin or full-frame crossfade; one hero action per step.
6. A claim about a real product needs a real screenshot. Drawings on their own look invented, so when a slide says a product exists, is in use or does something, show its screen beside the drawing. In a scene, `prints.lay(shots, box)` (`core/src/kit/pieces/prints.ts`) frames 1 to 4 screenshots and lays them in a box like photos put down on the table, desktop screens in the kit's browser window and phone screens in a phone body. A shot is `{ src, w, h, kind? }`: import each `.png` (the import is its URL), give its pixel size as `w` and `h` exactly as the file has it, since nothing is measured, and set `kind` to `phone` for a phone screen (the default is `desktop`). Append the result's `el` to the scene and call its `show(tl, at)` in the step that brings the proof; example: `core/test/fixtures/deck/pieces/scenes/proof.ts`. A shot is never enlarged and its sides are never cut (the frames only round its corners): capture it at least as large as it will be shown, and cut away what the audience must not see before the file goes into the deck. Give the prints a box of their own, large enough: the browser bar keeps its height, so three or four desktop shots need the full content width (in half of it the bar takes about a fifth of each print), and a box that would show a picture under 48 px on its short side is an error. The prints lie slightly turned by default, each at its own small fixed angle, so they read as paper on the table; pass `{ turn: false }` as the third argument to lay them straight. `anim deck check` does not see three things here: a wrong `w`/`h` stretches the picture and nothing is reported (read the size from the file); a file that loads but does not decode shows as an empty dark screen and checks clean (a missing import fails the build, a 404 fails the check); and the check reads text, so a print laid over other content is not reported: look at the stills.

The face is **Kanit** (400 to 700, Thai and Latin in one tone), bundled in `core/fonts/` (licence
`core/fonts/OFL-Kanit.txt`, row in `core/LICENSES.md`). `core/tokens/deck.css` sets `--font-display` and
`--font-body` to it and both deck line-heights to 1.5 (Kanit's glyph box is 1.495 em: never go below). Sizes there:
title 60 px, body 36, lead 40, sub 30, statement 68, hero 112, small and chip 28. Floors: no text below 28 px, no rule
below 2 px. Only bundled faces; no web fonts, no network. A theme overrides deck tokens with plain literals under the
same selector, or the loader refuses it:

```css
:root[data-aspect="16:9"] {
  --deck-accent: #2e6db4;
  --deck-marker: #e3a92b;
}
```

## Scenes

A scene slide (`scene: scenes/<file>.ts`, optional `params:` mapping) is a module that builds the whole slide from
`ctx`. With the page frame (the default) `ctx.content` is the box under the title, 1728×672 at (96, 288); with
`chrome: false` it is the safe area, 1728×972 at (96, 54).

```ts
// project/<name>/scenes/flow.ts: one step per key press, everything laid out from ctx.content.
import { arrow, label, place, steps, svgLayer, type SlideCtx } from "../../../core/src/deck/index.ts";

const T = { hot: "A pump runs hot", told: "The caretaker knows" };
export const texts = Object.values(T); // every string the scene draws

export function mount(root: HTMLElement, ctx: SlideCtx) {
  const B = ctx.content;
  const y = B.y + B.h / 2;
  const a = { x: B.x + B.w * 0.25, y };
  const b = { x: B.x + B.w * 0.75, y };
  const paths = svgLayer(root, ctx.size, "k-layer flow-paths");
  const hot = label(ctx, T.hot, { ...a, variant: "pill", tone: "warn", enter: { at: 0.1 } });
  const told = label(ctx, T.told, { ...b, variant: "pill", tone: "system", enter: { at: 0.6 } });
  const link = arrow({ x: a.x + 230, y }, { x: b.x - 250, y }, { dashed: true, color: "--auto", bend: 0 });
  paths.append(link.el);
  root.append(hot.el, told.el);

  const s = steps();
  s.step("hot", (tl) => place(tl, hot, 0));
  s.step("told", (tl) => {
    link.draw(tl, 0, 0.6); // amber dashes: the system told the caretaker by itself
    place(tl, told, 0);
  });
  return s.done(); // { tl, holds }: a hold at the end of each step
}
```

- **Imports:** only `core/src/deck/index.ts` (the whole kit, the slide types, `MOTION`, `FRAME`), by relative path.
  A project made from a template goes through its `scenes/core.ts`, a one-line re-export of the same entry: its
  scenes import `./core.ts`, so moving the deck changes one line. gsap comes from `ctx.gsap` or the kit, never from
  `"gsap"`. Pictures: `import bell from "../assets/icons/bell.svg"` gives the markup; a `.png`, `.webp` or `.jpg`
  import gives a URL, copied beside the bundle.
- **Pure:** the DOM is a function of timeline time. No `onUpdate`, timers, `requestAnimationFrame`, `Date` or
  `Math.random` (use the kit's `rng(seed)`), no DOM work at module top level (the build imports the module to read
  `texts`), no measuring the DOM: positions come from `ctx.content` and the kit's maths.
- **Steps:** every step needs a tween. A step starts exactly at the hold before it, so a `tl.set` at step time 0
  already shows during that hold: reveal with a tween. Returning a bare paused timeline gives one hold at its end.
- **Many parts per step:** `schedule(["hot", "told"])` names the steps up front, so each part is scheduled where it
  is drawn: `on(step, (tl) => …)` adds a build to a step, `put(step, layer, part)` appends a part and starts its
  timeline with the step. `done()` builds the steps in that order and pads each with `TAIL` (0.06 s) of empty time,
  so the deck stops just after a step's motion has ended. An unknown step id, or a step with nothing on it, throws.
- **Entrances:** paper and UI enter with the kit's one entrance (`RISE`: it fades in while climbing 24 px, in
  0.45 s; rows start 0.08 s apart); never hand-type those numbers in a scene. `rises(el)` for an HTML piece, `riser(cls, ...parts)` for
  SVG parts, `hideRows` and `rowsIn` for rows; `show(tl, at)` puts the entrance on a timeline. `hiddenUntil(el, tl,
  at)` keeps a part that pops in from scale 0 undrawn until its pop. A hard shadow is `hard(dx, dy)`.
- **Line boxes:** text a scene sets in px takes `lineBox(px)` as its line height (Kanit's glyph box rounded up: 28 px
  text on a 42 px line), or a `TEXT` preset through `textLine(ctx, text, TEXT.body)`. Never theme `--lh-th` lower to
  fit a pill or a note.
- **Pieces:** `paper`, `diagram`, `prints`, `cast`, `props` and `vignette` (`core/src/kit/pieces/`, STYLE.md §12) come
  through the same entry, one namespace each: `paper.note(ctx, { … })`, `cast.person({ … })`. Their line boxes are
  Kanit's, so on a deck they need nothing more; a video sequence that uses them first sets `--font-body` and
  `--font-display` to Kanit on its root. "Three forms" below says which to reach for.
- **Text:** every string goes through the kit (`label`) or `ctx.text.th`. Every Thai string must be in `texts` (an
  array, or a function of `params`), or the deck fails to start with `text not pre-segmented`; list Latin ones too.
- Read `core/kit/STYLE.md` before designing a scene; build worlds from the kit's iso parts and characters.

## Three forms

A scene's picture takes one of three forms. Each has a slide in the pieces deck,
`core/test/fixtures/deck/pieces/deck.yaml` (invented content, checks clean): read the scene beside its stills.

| form | good for | built with | slide |
|---|---|---|---|
| iso scene | a place with people in it, and something that travels between them over several presses | `props.frames` and `isoScene` (the plate), `props.island`, `props.board`, `cast.person`, `travel` | `world`; small and complete beside a classic layout's text: `vignette` (see "Illustration on classic slides") |
| paper | words and figures side by side or adding up: before and after, what a plan holds, a price | `paper.banner`, `note`, `pill`, `bill`, `roster`, `card` | `paper`; with screenshots as proof: `proof` |
| flat diagram | who hands what to whom, read left to right, where the place does not matter | `diagram.node`, `diagram.pad`, `elbow`, `diagram.reveal` | `flow` |

A classic layout comes first when one fits: it is data, and the check measures its fit. Paper pieces are for a mix
no layout has (a note beside a bill, a roster); an iso scene for when where people stand is part of the point; a flat
diagram for when only the order of the hand-offs is.

### Scene rules

- **A hold for each state to be read.** The deck stops only where a step ends (`schedule` closes each step `TAIL`
  after its last tween), and `anim deck check` audits only those frames: a state that a step passes through is never
  held or checked. `world` gives the alert and the fix a press each, so its marked row rests at a hold.
- **Text early in a step.** Put a step's first new text on its timeline before 0.8 s: the audience starts reading
  while the drawing goes on. Every step of the pieces deck does so by 0.7 s, and that text has risen 0.45 s later.
- **Short steps.** The presenter waits through each step (a press during a play lands it at once). The pieces deck's
  scene steps last 0.8 to 2.6 s, the longest where a whole picture or a priced bill builds.
- **The line, then the node.** `diagram.reveal(tl, link, node, at)` draws the line that leads to a node, starts
  the node's rise as the line lands, and returns when that rise ends, so reveals chain (`flow`).
- **One face acts per hold.** A step may bring several people in, but in a hold only one of them hops or reacts
  (STYLE.md §5.1). In `world` both people arrive on the first press, and only the caretaker hops, on the third.
- **No bounce in paper or diagrams.** The `paper`, `diagram` and `prints` pieces rise or draw and never overshoot;
  the overshooting pop is the entrance of what acts (a `character`, a `label`, the cast's people). A sticker or a
  figure on such a slide stays still, and the pad, node or row it sits in brings it on (`flow`, `paper`).
- **Proof beside the drawing.** A slide that says a real product exists or works shows its screen too (rule 6 under
  "Look and type"): `proof` makes the claim in a note, then lays two prints on the next press.
- **A picture carried across a cut.** `transition: cut` shows the next slide at once, so a slide that continues the
  picture before it draws the same parts in the same places, complete. Build both from one module of builders, on
  the same `ctx.content` (the same `chrome`, a `footnote` on both or on neither). Pass each part through
  `vignette.finished` and append it to a layer directly: its `el`, or a board's `body` and `face`; a `group` or a
  `wrap` would hide it until it rises. The new steps add only what changes: a person's `hop` and a board's `notice`
  and `settle` play from the finished state. Finish a part once, before anything places it; `finished` in
  `core/src/kit/pieces/vignette.ts` lists its limits. A paper piece has no timeline to finish: it stays hidden until
  its `show`, which rises it again. No fixture slide uses `cut` yet; `core/test/kit/pieces-vignette.test.ts` holds a
  finished part to the end state of its build.
- **One colour grammar per deck.** STYLE.md §2 and §5.1 give each colour its meanings. Before the first scene, write
  down which this deck uses, and hold every slide to it:

```text
colour grammar: <deck>
solid ink path    a person did it
blue              our system and our people: <here: …>
amber             <one per slide: the system by itself (dashed path, board mark) | highlighter | their side>
neutral jacket    <who stands for no side here>
ok / warn / bad   status only, never a jacket: <what each state means here>
```

A theme that changes `--deck-accent` must set `--system` to the same value, and one that changes `--deck-marker`,
`--auto`: classic layouts read the deck tokens, scenes the kit's.

## Video slides (`layout: video`)

A video slide plays a recorded clip between holds, one key press per hold. The clip is the slide's clock: the deck
plays the `<video>` element and stops it on the exact frame of each hold, and the spotlight and the caption follow
the clip's time.

```yaml
  - id: demo-add
    layout: video
    title: Add a task
    src: media/add-task.mp4             # MP4 or WebM, relative to the deck folder
    marks: media/add-task.marks.json    # a list, or a .json file holding one (relative to the deck folder)
    frame: browser                      # plain (default) | browser | bleed
    url: https://app.example/tasks      # the text in the browser bar (frame: browser only)
```

The same kind of slide with its marks written in the yaml, a cut and a fast stretch:

```yaml
  - id: demo-report
    layout: video
    title: One report for the month
    src: media/long-take.mp4
    from: 12                            # seconds of the source; the clip starts at the first frame at or after it
    to: 64.5
    marks:
      - { t: 0, caption: "The month's alerts, newest first" }   # quoted: a flow mapping splits on commas
      - { t: 12.5, hold: true, spot: { x: 420, y: 310, w: 520, h: 64 }, caption: Pump 3 ran hot on four days }
      - { t: 12.6, spot: null }
      - { t: 30, rate: 2 }
      - { t: 44, rate: 1, hold: true }
```

A full-stage clip that opens on a card saying what is about to play, with its captions at the top:

```yaml
  - id: demo-close
    layout: video
    title: Close a task                 # not drawn on bleed; the overview and the presenter list it
    src: media/add-task.mp4
    frame: bleed
    captionAt: top                      # bottom (default) | top; frame: bleed only
    intro:
      kicker: Live demo
      title: Close a task that is still open
      sub: A team lead, on the task's page in the tasks app
      icon: assets/icons/clipboard.svg
    marks:
      - { t: 0, hold: true }            # the card is shown on this hold
      - { t: 0.1, spot: { x: 40, y: 320, w: 1840, h: 240 }, caption: The open task and its two steps }
      - { t: 4.9, hold: true, caption: The task stays open until both steps are done }
```

| Field | |
|---|---|
| `src` | the clip (required). Any size and length; it is cut and encoded at build (below) |
| `marks` | required: a list of marks, or the path of a `.json` file holding the list |
| `from`, `to` | optional cut, in seconds of the source. `from` must come before `to`, and `to` may not pass the end |
| `frame` | `plain`: the clip on a paper sheet under the title. `browser`: inside a browser window, `url` in its bar. `bleed`: across the whole stage, with no page frame (no title, no footer; a `footnote` is an error) |
| `url` | the address shown in the `browser` frame's bar |
| `captionAt` | `bottom` (default) or `top`: where a `bleed` clip's captions sit. On `plain` and `browser` it is an error |
| `intro` | a card on the clip's first frame: `{ title, kicker?, sub?, icon? }`. Needs a hold on frame 0 |

**Captions at the top.** On `bleed` a caption sits over the clip, 72 px above the stage's bottom edge, where it can
cover what the spotlight points at. `captionAt: top` sets the same sheet 72 px below the stage's top edge instead
(the sheet spans y 72 to 142 of the stage). Pick the edge the spots stay clear of, for the whole slide.

**Intro card.** `intro` puts a paper card in the middle of the clip while the clip waits on its first frame, over the
frame dimmed as the spotlight dims: the audience sees what is about to play and where it happens. `title` is
required; `kicker` is a small label above it (for example `Live demo`), `sub` a line under it (who, and
which app and screen), `icon` a picture as an agenda item's icon (`.svg`, `.png`, `.webp`, `.jpg`, relative to the
deck folder), drawn left of the text. No other key is accepted. The card is at most 1180 px wide, and 48 px clear of
the clip's sides. The slide needs a hold mark on frame 0 (`{ t: 0, hold: true }`; any `t` below 1/30 s): the loader
refuses `intro` without one. It adds no key press: the card is on at that hold, however the deck gets there (→ from the
slide before, ← back, a jump, a reload; and in the check's still), and fades out over 0.3 s while a → press plays the
clip on (by the next hold at the latest). At any later hold it is off from the first frame on screen, also after a
jump or a reload there. A spot that starts right after frame 0 moves in while the card fades. The kicker is one
line, the title and the sub at most two each: a longer one runs onto the text under it and `anim deck check` reports
it (`text-overflow`, `overlap`) on every hold of the slide.

### Marks

Each mark is `{ t, hold?, spot?, caption?, rate? }`, in order of `t` (equal times are allowed). No other key is
accepted. Each setting lasts until a later mark changes it.

- `t`: seconds of the clip, **counted from `from`** (from the clip's start when there is no `from`). It may be at
  most one frame past the clip's end.
- `hold: true`: the deck stops on this frame and waits for a key. The build moves every mark to the centre of its
  frame, `(round(t × 30 − 0.5) + 0.5) / 30`, so a hold is always on one exact frame. One hold per frame.
- `spot: { x, y, w, h }`: the spotlight dims everything outside the box and outlines it. The box is in **pixels of
  the source clip** and must lie inside the source frame. `spot: null` takes the spotlight away; a mark without
  `spot` leaves it as it is.
- `caption: "…"`: one line under the clip (over it on `bleed`, at the edge `captionAt` names), at 36 px on a paper
  sheet. `caption: null` takes it
  away; a mark without `caption` leaves it as it is. Keep a caption to one line: a longer one wraps, and
  `anim deck check` does not look for the wrap. It catches one only as a side effect: a caption on screen at a hold,
  under a 16:9 clip on `plain` or `browser`, runs past the slide's content box with its second line
  (`text-overflow`). On `bleed` nothing reports it, so look at the hold's still.
- `rate`: the playback speed from this mark on, above 0 and at most 4 (`rate: 1` goes back to real time).

**Holds and key presses.** The slide's holds are its hold marks in order, then the clip's end: the last frame is
always a hold. When no hold is on the last frame, the build adds one there (a last mark on that frame becomes the
hold, keeping its spot and caption), so a clip that ends on its last hold mark gets no extra key press. → plays the
clip, at its rates, to the next hold's frame; a press while it plays lands there at once; ← goes back to the hold
before; a slide number, a `#<slide id>/<hold>` link and a reload show the hold's frame, paused; K pauses and resumes;
leaving the slide pauses the clip.

**Callouts land by their hold.** A spot or a caption set on a hold mark is complete on that hold's frame: the
spotlight moves in over the 0.45 s before it, a caption changes over 0.3 s. A change between two holds starts at its
mark (earlier only when the next hold is too close) and never before the hold before it. Two holds that change the
spot and are closer than 0.45 s make the spotlight move faster on the whole slide.

**Size on screen** of a 16:9 clip: `plain` 1141×642 (964×542 with captions), `browser` screen 1084×610 (913×514),
`bleed` 1920×1080 (the caption sits over the clip, 72 px above the bottom, or 72 px below the top with
`captionAt: top`). So a 1920×1080 recording on `plain` or
`browser` shows its UI at about half to 0.6 of its size: use `bleed`, or record at a browser zoom of 125 to 150%.

**Recording rules.** A window of 1920×1080 or larger, UI text large enough for the sizes above, and **stillness for
at least half a second wherever the deck is to stop**: if the frames 0.3 s before and after a hold differ, the build
warns.

**Build.** Each clip is cut (`from`/`to`) and encoded for the browser: H.264 High, 30 fps, a keyframe every 0.5 s, at
most 2560×1440, no sound. The encode is cached in `<deck dir>/cache/media/`, keyed by the source's bytes, the encoder
settings and the cut, so a rebuild, a moved deck folder or an identical re-recording reuses it. The first encode takes
seconds to tens of seconds per minute of 1080p. `anim deck build`, `serve` and `check` print on stderr:

```
anim deck build: demo-add: 0.3 MB, 0.6 Mbps, 4.7 s
anim deck build: warning: demo-add: mark #3 at 12.5 s holds on a moving picture
anim deck build: warning: demo-add: the clip is 182.0 MB, above 150 MB: cut it shorter (from/to) or record a smaller window
```

A mark is numbered from 1 as written; a hold the build added is named `the end of the clip at <t> s`.

### Clips from the demo recorder

`tools/demo-recorder` records an HTML prototype case by case (its `tools/demo-recorder/README.md` has the cases
format). Record straight into the deck folder:

```sh
bun tools/demo-recorder/src/cli.ts record --cases <demo-cases.json> --base <prototype folder> \
  --out <deck dir>/media --now <the prototype's today, e.g. 2026-03-03T09:00:00+07:00> --tz <its time zone>
```

Each case gives `<case>.mp4` (lossless; the build re-encodes it) and `<case>.marks.json` (only `t`, `hold` and
`spot`), plus one `summary.json` for the run. One slide per case, as `demo-add` above.

- Use a recorder clip whole: no `from`/`to`. Its marks count from the clip's frame 0, so a cut would need every `t`
  shifted by `-from`. Slow or speed a stretch with `rate` instead.
- Hold N of the slide is the Nth entry of the case's `holds` in `summary.json` (the stop names are only there). A case
  whose last step is a hold ends on that frame; any other case ends after half a second of stillness, and the build
  adds the end hold there. Speaker notes need one `Hold N:` paragraph per hold, that end hold included.
- The marks file carries a release mark, `{ "t": …, "spot": null }`, one frame after a hold that is followed by an
  action: the spotlight goes as the cursor starts to move.
- A marks file cannot be combined with marks in the yaml. To add captions or rates, copy its marks into the yaml as a
  list and add them there (a re-recording then needs the copy updated by hand). The same goes for an `intro`: its
  hold on frame 0 is a mark the recorder does not write.

## Check

`anim deck check` writes `<out>/stills/<NN>-<id>-h<k>.png` for every hold (NN the slide's number, k the hold), then
`contact.png` (the last hold of each slide, 5 per row) and `deck.pdf` (one page per slide). Default `<out>` is
`<deck dir>/out/check`. Each issue is one line on stdout, `<slide id> h<k> <kind>: <detail>`:

- `text-overflow`: text past its box, or a classic layout's text past the slide's content box (scenes and art scenes
  are not held to the content box);
- `overflow-stage`: past the stage; `text-too-small`: below 28 px on screen; `line-too-thin`: a border or stroke below
  2 px; `overlap`: text on text, the page frame included; `font-not-loaded`, `thai-word-broken`.

Opt-outs for scene parts that mean it: `data-audit="small-ok"` (a picture's own pixels: size and stroke rules),
`"overlap-ok"`, `"clip-ok"` (an intentional clip window). Warnings (stderr, not issues): clip sizes, a hold on a moving
picture, and notes that do not match the holds (`<id>: notes have Hold 7, but the slide has 6 holds`, `<id>: notes
have no Hold 2 paragraph`), notes in a second language too (`<id> (th): …`, plus one when they are not split by hold
and the slide's own notes are).

The loop: check, read `contact.png`, open the stills of the slides you changed, fix, `--slide <id>` to re-check one
slide (its stills only; the sheet and the PDF stay from the last full run). A deck is done when check exits 0 and the
stills look right: check cannot see a picture that is merely ugly. A video slide's first hold waits 1.5 s more.

## Present

Present from the built folder: build, then open `<deck dir>/out/deck/index.html` in Chrome (`file://` works:
everything is in the folder). A narrated deck is presented with `anim deck present` instead, as its clips play only
over http (see "Presenting a narrated deck" under [Narration](#narration)). A deck its presenter speaks is presented
from the built folder even when it keeps `meta.narration` for the script check. `anim deck serve` is for editing, not
for presenting. **From a second machine** (the one that presents): either copy the built folder there and open its
`index.html` (it needs Chrome only), or have the repo there and run `anim deck build <deck.yaml>` on it (that needs
bun, uv for Thai, ffmpeg for clips; the clip cache is not in git, so the first build there encodes again). serve and
present listen on 127.0.0.1 only: never point another machine at them.

The deck window goes on the shared screen; **P** opens the presenter popup (allow pop-ups for the page). Press P
before F, never let the presenter cover the deck window, and share the deck window, never the one titled
`Presenter (do not share)`. Keys work the same typed in either window:

| key | does |
|---|---|
| → Space PgDn | next hold, played. A press during the play lands on the hold at once. From a slide's last hold it plays into the next slide (that slide's `transition`). Presses under 0.4 s apart jump hold to hold and never leave the slide |
| Enter | as →; after typed digits, goes to that slide (main slides 1 to n, the appendix numbered on; digits expire after 2 s) |
| ← PgUp | previous hold at once; from a slide's first hold, the last hold of the slide before; during a play, back to where it started |
| Shift+→ / Shift+← | next slide's first hold / previous slide's last hold, at once |
| Home / End | first slide / last main slide's last hold |
| Backspace | back to where the last jump by number or overview came from |
| O | overview in the deck window (the audience sees it): arrows, PgUp/PgDn, Home/End move, Enter goes, Esc or O closes, a click goes |
| B or . | black screen; again to return. Navigation is ignored while it is black (the presenter says so) |
| K | pause or resume a playing video step |
| F | fullscreen (deck window only) |
| P | open the presenter, or bring it to the front (deck window only) |
| L | the presenter's notes in the next language, in a deck with `meta.notes` (nothing in other decks) |
| N A X R | the narration's modes and takeover, in a deck with `meta.narration` (see "In the deck" under [Narration](#narration)) |

F5 and Ctrl/Cmd+R are blocked; a reload shows the same hold (the URL hash). After a reload, P reconnects the
presenter (over http the same popup; from `file://` a fresh one replaces it). The presenter is set in the system UI
face, not the deck's (notes in a second language: the deck's Kanit); under 900 px wide it is one column that scrolls,
so a 640 to 770 px window beside the deck still shows the hold's notes in full. `?click=1` on the URL makes a click
on the right half go next and on the left half back.

**Notes.** Paragraphs are separated by a blank line. One that starts `Hold N:` or `Hold N (label):` is what to say at
hold N (1-based, as in the URL); any other paragraph is about the whole slide and shows at every hold in a "Whole
slide" box (`Do not say: …` in red, the bold lead of `If asked "…": …`). Notes without any `Hold N` paragraph show
whole at every hold. The presenter shows the hold's notes large, the next hold's below, the next slide's title, the
wall clock, the time since the first next press, the time on this slide against its `budget`, the talk ahead or
behind the summed budgets, a typed number's target, and a red banner when neither window has the keyboard. In a
deck with `meta.notes` or `meta.narration` the notes are a narration script, and their `[tags]` are hidden (below);
in any other deck the notes show as written.

**Notes in a second language.** `meta.notes: { th: notes.th.yaml }` names a file per language (any but `meta.lang`),
relative to the deck folder, that maps slide ids to notes in the format above (`<id>: |` then the notes). An id that is
not a slide is an error; a slide without an entry shows its own notes, marked with their language (`Now · Hold 1
(English)`). L, in either window, goes through the languages, the deck's own first; a chip in the presenter's top bar
says which is shown, and a reconnected presenter keeps it. Such notes are also a narration script, in every language:
`[a tag]` (lower-case English in square brackets: how a voice should say the sentence) is never shown; in a second
language a line wholly in round brackets (a stage direction) and a line `(▸ caption)` (a cue: on a video slide, the
lines after it go with the spotlight of that caption) show dimmed and smaller. A whole-slide paragraph that starts with
`ห้ามพูด` is red, as `Do not say` is. A deck with `meta.narration` and no `meta.notes` hides its tags the same way,
in its one language; its stage and cue lines stay plain text there.

**Rehearse on the presenting machine:** every slide once at full speed; P and F there; a share of the deck window in
the real call; and after a demo slide, open the next slide by link, reload (the browser's reload button), press ← and
confirm the demo's last hold frame shows, not the clip's first frame.

## Narration

A deck can be voiced: a voice reads each hold's script in one language, from clips made ahead of time by
`anim deck narrate`. This section is the reference. The manual is [NARRATION.md](NARRATION.md): it takes a deck from
setup to the talk, with the commands in order, the modes and keys, the control room, credentials, cost and the day
of the talk. `meta.narration` turns it on:

```yaml
meta:
  title: Garden water
  aspect: "16:9"
  lang: en
  narration:
    lang: en                       # the script: meta.lang (the slides' own notes) or a language of meta.notes
    voice: { provider: fake, model: fake-tone, voice: tone }   # or a voice file; absent: this test tone, with a notice
slides:
  - id: welcome
    layout: statement
    text: One tap for 40 plots
    notes: |-
      Hold 1: [warm] Welcome. Our 40 plots share one tap.
      [calm] This is how we take turns.
```

| field | |
|---|---|
| `lang` | required. `meta.lang`: the script is the slides' own `notes`. A language of `meta.notes`: the script is that file, and the slides' own notes hold the facts it carries |
| `voice` | a yaml file (`provider`, `model`, `voice`, optional `style` and `options`), or the same mapping inline. Providers: `elevenlabs`, `gemini`, `fake` (a test tone: no key, no cost). A real voice's file belongs to the project, never to core |
| `lexicon` | a yaml file: written term → `{ say, why, try }`. The voice gets `say` wherever the term stands as a whole word; the screen and the notes keep the term. Not the video pipeline's `lexicon.yaml` |
| `rules` | the deck's rules for its script (yaml), read by the script check: see "The script check" below |
| `audio` | the clips' folder (default `narration/<lang>`). It belongs to `anim deck narrate` alone: any mp3 in it named like a clip (ending in `-` and 8 hex digits) that the manifest does not name is moved to `<deck dir>/cache/narration-old/` |
| `processing` | `{ lufs, peak, head }` of every clip (default: -16 LUFS, peaks capped at -1.5 dBFS, a 0.06 s lead-in). A change renames every clip, so each is made again when its slide is voiced (sent to the voice again when the speech cache no longer has it) |
| `charsPerSec` | speech rate for timing a script before a real voice has made its clips (default: the language's estimate; measure the deck's voice and set it) |
| `port` | the port `anim deck present` listens on (default 4173; its `--port` wins) |

**The script** is the notes format of "Present": a `Hold N` paragraph is what the voice says at hold N. Every spoken
line starts with a `[tag]`, which is sent to the voice; the presenter hides tags in a deck with `meta.notes` or
`meta.narration` (see "Notes in a second language" under [Present](#present)), and shows them in any other deck. A
line wholly in round brackets is never spoken. On a video slide a cue line `(▸ caption)` cuts the hold: the speech
from it to the next cue line (or the hold's end) becomes a separate clip, which waits for that caption. A paragraph
that is not `Hold N` is about the whole slide and is never voiced. A spoken line without a tag stops every run,
because that is what a note about the whole slide turns into when the empty line that kept it apart from the hold
goes missing.

**The script check.** `anim deck script-check` holds the script to the deck and prints one line per finding, then
the totals (the script's Hold paragraphs, clips, minutes of speech, characters to the voice) and the owner-rewrite
line; `--times` adds a table per slide, and `--slide` checks only the slides named. It needs `meta.narration` and
exits 2 without it, so a deck that its presenter speaks, with no voice, turns narration on with the fake voice and
keeps it on to the end, though the check is its only use: the deck's spoken lines then carry tags like any script's,
and with no `meta.notes` the presenter hides them only while `meta.narration` is set. The build carries the narration
too: the presenter popup shows the control room, every load starts in MANUAL, and from its built folder the deck
asks for no clip, so n or a only shows a note (see "In the deck" below).
`anim deck narrate` runs the same check before every run, `--dry-run` included: an error stops it, a warning is
printed and stops nothing. A narrate run treats one error as a warning: a slide with no script yet that the run
leaves out has no clips to make, and that run takes away any it had (their mp3s move to
`<deck dir>/cache/narration-old/` and their entries leave the manifest).

- **Errors** (exit 1): a slide with no script, or with no `Hold N` paragraph; a hold of the slide with no paragraph,
  or a paragraph past its holds; a hold where nothing is said; a hold label that differs from the one in the slide's
  own notes (a script in a language of `meta.notes`); a spoken line with no tag; a square bracket that is not a tag;
  a placeholder in angle brackets (`<…>`, as the starter script has them) left in a spoken line; digits of the
  language's own script (the voice is sent 0-9); cue lines anywhere but on a video slide, or, on one, cue lines that
  are not its marks' captions in order (in whichever holds they stand); a pattern the rules file forbids.
- **Warnings**: figures and record ids that differ from the slide's own notes (a figure rounded on purpose keeps its
  warning and is voiced as written); own notes that do not follow the slide's holds; the filler rules; speech over a
  slide's `budget`; a tag in a paragraph about the whole slide; round brackets inside a spoken line (they are read
  out).
- **Holds** come from deck.yaml where it sets them (the table under [Layouts](#layouts)). A video slide has as many as
  its hold marks, or one more for the clip's end: one more for sure when the last hold mark is a second or more before
  the end. A scene's holds are known only in the browser: there the script is held to the slide's own notes when
  those are its source, and `anim deck check` compares every slide's notes with the holds it counts.
- **Speech time** is each clip's length in the manifest when its audio was voiced from today's words by a voice other
  than fake, else an estimate at `charsPerSec`. A test tone's length is not speech time, so with the fake voice every
  slide stays an estimate, marked as one.
- **A language with no plug-in** (core has `en` and `th`) gets the generic rules, with a one-line notice.

The rules file holds the deck's own style, which is not the language's. Every key is optional; an unknown key is an
error that names it, so a misspelt key never switches its rule off unnoticed:

```text
forbidden:                                    # patterns spoken text must not match; why is the message
  - { re: "\\bTODO\\b", why: a placeholder left in }
  - { re: "colour", why: the deck spells it color, flags: i }   # flags: any of i m s u
ids: ["\\b[A-Z]-\\d{2}\\b"]                   # record ids, compared like figures with the slide's own notes
parity:
  skipSource: ["^(Reference only|If asked)\\b"]   # lines of the slide's own notes that are not speech
  skip: ["2026"]                                  # figures of those notes the script may leave out
  sayAs: { "06:30": half past six }               # a written form in those notes, and how the script says it
filler:                                       # the deck's filler word; each rule is checked only when given
  word: um
  perSentence: 1                              # at most this many in one sentence (from one tag to the next)
  spaced: true                                # a space on each side, never opening or closing a sentence
  awayFromFacts: [10, 30]                     # no figure or id within 10 characters before it or 30 after
  minSeconds: 20                              # a slide's speech has at least 20 s for each one
```

The filler word counts only where it stands whole (`um` is not found in `number`), except in a language written
without spaces between its words (`th`), where it counts anywhere in a line. A language with no plug-in counts as
spaced.

**The owner's rewrite comes before any real audio.** The script is drafted for the owner, who rewrites it in their
own words before any real audio is made. The script file records the day that rewrite was done, in its header (the
comment lines above its first entry; deck.yaml's own header when the script is the slides' own notes):

```text
# owner-rewrite: 2026-03-14
```

With a voice other than `fake`, `anim deck narrate` refuses (exit 1) until that line is there, before it reads a key
or sends anything; `--force` lifts this one gate, never the script check. `--dry-run` says a real run would refuse,
and still counts. The fake voice needs no such line: its test tone tries the mechanics and times nothing, as it is
not audio of the script. The script is timed with `anim deck script-check <deck.yaml> --times`.

**The script page.** `anim deck script-edit` serves a page where the owner rewrites the script, with no audio needed.
Open the URL it prints, `http://localhost:<port>/` (port 4175 unless `--port` gives another), in Chrome on the same
machine:

```
bun core/src/cli/anim.ts deck script-edit project/<name>/deck.yaml
```

- **A box per slide** holds the slide's whole script as the script file has it: the `Hold N` paragraphs with their
  tags, the stage and cue lines, the paragraphs about the whole slide. Beside it are the slide's own notes when the
  script is a language of `meta.notes` (the facts to carry); under it, the slide's clips once narrate has made them,
  and what the script check finds on the slide.
- **Save** writes that slide's text into the script file at once (the `meta.notes` file, or the slide's `notes` in
  deck.yaml when the script is the slides' own notes), changes no other byte of the file, its comments and the
  entry's `|` or `|-` header included, and checks the slide again. A save that changes nothing writes nothing. When
  the save changed words the voice says on a slide that had clips voiced, the page says in one line that those clips
  are stale: voice that slide again (narrate with `--slide`), then restart present if it is running. A box not saved
  yet stays as a draft in the browser.
- **Two writers.** A save carries the text the page showed. When the file's text for the slide has changed since
  (the AI edited it), nothing is written: the page shows the file's text under the box, which keeps the owner's,
  and offers to put the file's text in the box or to keep the owner's text for the next save.
- **Read-only boxes.** A slide with no entry in the script file yet (its first draft goes into the file), an entry
  the page would not write back exactly as it is laid out (indented other than two spaces per level, for instance),
  and the last entry of a file that does not end with a newline are shown but not saved: edit them in the file, or
  add the newline and reload. A save of an editable box can still be refused, with the reason shown, and then
  nothing is written: one that would change another slide's script too (an anchored entry that another slide's
  notes repeat), for instance.
- **Rewrite done.** No save writes the owner-rewrite line. The page's Rewrite done button, once every box is saved,
  records today's date in the script file's header, and only while the script on disk is the one the page shows.
  When the page cannot write some entry of the file, it refuses this as well: add the line by hand. It also refuses
  while a spoken line still holds a placeholder of the starter script, which is not the owner's wording.
- Only `localhost` or `127.0.0.1` at its own port is answered as the Host, and a save is taken only from the page
  itself. It reads no key and sends nothing to a voice.

From script to audio, in order:

```
bun core/src/cli/anim.ts deck script-check project/<name>/deck.yaml --times
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml --dry-run
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml --slide welcome,rota
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml --all
```

`anim deck narrate` writes one mp3 per clip, `<slide>-h<hold>[-<block>]-<hash>.mp3`, whose hash changes whenever the
words sent, the voice or the processing change. Beside them it writes `manifest.json` (each clip's length, caption and
sentence starts) and `listen.html` (a page that plays them all, slide by slide, for the ear check), in the audio
folder. With no `--slide` or `--all` it voices the main slides.

- **Cost.** `--dry-run` first, always: it sends and writes nothing, and shows per clip whether a run would send it to
  the voice, take it from the speech cache (`<deck dir>/cache/tts`), keep it or rebuild its entry, with the totals and
  the count of old mp3s that would move. A clip whose mp3 and manifest entry match its text is an approved take: it is
  kept and never sent again, cache or no cache. `--quota` prints the characters used this period on an ElevenLabs
  account.
- **An mp3 with no entry.** When the manifest has no entry for an mp3 named for a clip's words today (the manifest was
  lost, merged badly or moved aside, or a run was cut short), that mp3 is still the clip's take: a run keeps it, sends
  nothing for it and rebuilds its entry, on every slide, in the run or not. The sentence starts come from the speech
  cache when it holds that take; otherwise they are estimated from the mp3's length, and the run says so: restoring
  `manifest.json` from git brings the measured ones back. To voice such a clip again, move its mp3 out of the folder.
- **Changed words.** A manifest entry stands only for the text it was made from. When a hold's words change, a run
  that voices its slide makes the clip again from the new words; a run of other slides drops its entry and names it,
  and the hold is silent until it is voiced. Either way old audio never plays for new words. An entry whose mp3 is
  gone from the folder is dropped and named the same way. mp3s the manifest no longer names move to
  `<deck dir>/cache/narration-old/`, so the project's repo does not grow with every re-voice.
- **Changed voice or processing.** A new voice, new voice settings or new processing renames every clip. The slides a
  run voices get clips in today's voice and processing. On the other slides, a clip whose words are unchanged keeps
  its mp3 and entry from the earlier settings (each entry records a hash of the words sent, `sent`, to tell); the run
  lists these clips, as does `--dry-run`, and the listen page marks them. They stay that way until their slides are
  voiced: by `--slide`, by a run without it (the main slides) or by `--all`. An entry with no `sent` (made before
  narrate recorded it) cannot show its words are unchanged, so a run of other slides drops it like changed words.
  Such a manifest gains `sent` on any run under the voice and processing it was made with, whichever slides the run
  voices (a dry run writes nothing): do one such run before changing either.
  Going back to the earlier voice or processing remakes clips without sending anything to the voice only while
  `<deck dir>/cache/tts` still holds that speech.
- **Keys.** An `elevenlabs` or `gemini` voice reads its key from `credential/` (or `ANIMTOOL_CREDENTIAL_DIR`) only when
  a run has something to send, and for `--quota`; without one the run stops before anything is made and names the
  missing file.
- **Sentence times.** An ElevenLabs voice times each character; `gemini` and `fake` do not, so their sentence starts are
  estimates from character counts, marked `timing: "estimated"` in the manifest, with a warning.
- **Git.** The audio folder (the approved takes) goes in the project's own repo; `cache/` stays out.

**In the deck.** The build of a narrated deck carries the narration. Its keys work in either window: n (NARRATE: the
presenter presses, and each hold the deck lands on is spoken), a (AUTO: each hold is spoken, then the deck moves on by
itself, back to NARRATE on the last main slide, an appendix slide or a press of yours), x or Esc (take over: back to
MANUAL, the voice stops and the sentence it was in is marked) and r (resume from that sentence); n or a again speaks
the hold on screen. The presenter popup gets a control room above the whole-slide notes: the modes, a line for what
needs attention, the volume, and one row per sentence of the clip that plays (NARRATION.md has the modes, the keys and
the control room in full). Clips play only in a page served over http with the audio folder at `voice/` beside it,
as `anim deck present` and `anim deck serve` serve it. A page opened from its folder (`file://`) asks for nothing:
n or a only shows a note that narration needs `anim deck present`. A page served with no clips at `voice/` (a deck
not narrated yet) makes one request for `voice/manifest.json` at every n or a, gets nothing and shows another note:
there are no clips yet, and `anim deck narrate` makes them. Before the first n or a it requests nothing. The build
gives the page a hash of each clip's words in the script as built (the narration lexicon applied), and a clip plays
only when its manifest entry was voiced from those same words. So an mp3 voiced from older words is never played,
nor one voiced from words newer than the build: its hold stays silent, marked stale in the control room, until the two
agree again (voice the slide again, or build the deck again). A slide whose script does not parse is built without
clips, with a warning.

**Presenting a narrated deck.** Run the line below and open the URL it prints, `http://localhost:<port>/`, in Chrome
on the same machine:

```
bun core/src/cli/anim.ts deck present project/<name>/deck.yaml
```

It builds the deck into `<deck dir>/out/deck` first, each time it starts, so the page carries the script as it stands
then, and serves the build with the audio folder at `voice/`. The port is `--port`, else `meta.narration.port`, else
4173. `--no-build` serves the last build as it is (an error when there is none). There is no live reload. It reads no
key and sends nothing to a voice: the clips are narrate's, and a deck with none yet is presented silent (stderr says
so).

**After a narrate run while it serves.** `voice/manifest.json` is never cached, but an open page keeps the manifest it
read at the first n or a that found one, and the words it plays clips for are those of the build present made when it
started. So:

- **The run voiced changed words** (the script or the narration lexicon was edited since present started): stop
  `anim deck present` and start it again, without `--no-build`, so the page is built with the new script. A reload
  alone leaves those holds silent and marked stale.
- **The run changed no words** (first clips, a missing clip, a new voice or new processing): reload the deck page
  with the browser's reload button (F5 and Ctrl/Cmd+R are blocked, see [Present](#present)). It comes back on the
  same hold, with the new clips.

Only `localhost` or `127.0.0.1` at its own port is answered as the Host, so a page of another site cannot read the deck
through a name pointed at this machine; and only GET and HEAD. A deck without `meta.narration` is served the same way,
with nothing at `voice/`.

`anim deck serve` serves the audio folder at `voice/` too, so the narration can be tried while editing. It mounts the
folder `meta.narration` named when serve started: restart serve after adding `meta.narration` or moving `audio`. What
narrate writes there rebuilds nothing, except that the run that first creates the folder may set off one rebuild. An
edit of the script or the lexicon in the deck folder rebuilds and reloads the page like any other edit, so the page
has the new words before narrate voices them; but a page that has read the manifest (n or a since it last loaded)
keeps it, so reload the deck page (the browser's reload button) after a narrate run to hear the new clips. Under
`--no-watch` nothing is rebuilt: after changed words, restart serve, as for present.

## A deck's own code (`meta.runtime`)

`meta.runtime: runtime.ts` (relative to the deck folder; the file must exist) names a browser module of the deck's own,
such as a panel in the presenter or keys of its own (narration needs none: `meta.narration` brings core's). The build
bundles it into `bundle.js`, so it runs from `file://` too (where Chrome fetches no local file: import data instead,
JSON is inlined), and never imports it in Bun. It must export `attach`; a module without one fails the build. It takes
its types from `core/src/deck/index.ts` (`DeckHandle`, `DeckData`, `DeckEvent`, `PresenterPanel`, `Pos`) and its own
files by relative path.

```ts
// project/<name>/runtime.ts: where the deck is, in a panel of the presenter, and N as a next press of its own.
import type { DeckData, DeckHandle } from "../../core/src/deck/index.ts";

export function attach(h: DeckHandle, data: DeckData) {
  let line: HTMLElement | null = null;
  const show = () => {
    if (line) line.textContent = `${h.state().id}: slide ${h.state().slide + 1} of ${data.slides.length}`;
  };
  const offPanel = h.presenterPanel((slot, { doc }) => {
    line = slot.appendChild(doc.createElement("div")); // the popup's document, not this window's
    show();
    return () => { line = null; };
  });
  const offEvents = h.on((e) => {
    if (e.type === "settled") show();
  });
  const offKeys = h.keys((key, e) => {
    if (key !== "n") return false;
    if (!e.repeat) void h.advance(); // a held key repeats: one press is one step
    return true;
  });
  return () => { offPanel(); offEvents(); offKeys(); };
}
```

**When.** `attach(h, data)` runs once per page load, after the deck has started (`h.ready` has resolved: the first
frame is on screen): in the built deck, under `anim deck serve`, and in `anim deck check`, which runs the same bundle,
so anything the module throws or logs with `console.error` is a check error. An `attach` that throws is reported in
the console (`deck: runtime: …`) and the deck runs on without it. The function it returns runs at `pagehide` (the deck
window reloads or closes); nothing else calls it. In a narrated deck core's narration attaches first, so its keys
come before the module's: n and a always, x and Esc while NARRATE or AUTO is on (Esc not while the overview or the
black screen is up), r while a takeover can be resumed. The example above never sees an n there.

**The handle** (`DeckHandle`, also `window.__deck`). Positions are 0-based; `Hold N` in notes and the URL is 1-based.

| member | |
|---|---|
| `ready`, `slides` | the first frame is on screen; `{ id, holds, appendix }` per slide |
| `state()` | `{ slide, hold, playing, id, paused }`; during a play, its target. `paused`: the play in flight is held still (K or `pause`) |
| `goto(slide or id, hold)`, `next()`, `prev()` | presses from code. The promise resolves when the step settles or a later step supersedes it, so it is no proof the deck landed: `settled` is |
| `advance()` | a `next()` that is never a rapid second press (presses under 0.4 s apart jump instead of playing): for code that presses next itself |
| `dispatch(e)`, `now()`, `talk()`, `audit()` | a press as the keys send it; the deck clock (ms); `{ started, slideSince, typed, blank, overview }`; the audit of the frame on screen |
| `on(fn)`, `keys(fn)`, `presenterPanel(fn)` | events, key claims and presenter panels, below. Each returns its removal |
| `time()` | seconds on the current slide's timeline; on a video slide, the clip's |
| `pause(on)` | holds a play in flight on a video slide still, or lets it go. Idempotent; nothing on other slides |

**Events** (`on`; a listener that throws is reported and the others still hear the event):
- `move { from, to, action, source }`: a navigation request (next, previous, Shift+arrows, Home, End, Enter, Backspace,
  `goto`), sent before its action starts; never a digit, B, O, K or a key's auto-repeat. `action`: `play`, `jump` (no
  animation), `finish` (a press during a play lands it at once) or `none` (nothing moved: at an end, or swallowed by the
  black screen or the overview). `source`: `key` for a person's press (a key in either window, a click, an overview row,
  `dispatch`), `api` for `goto`, `next`, `prev` and `advance`, so the module tells its own presses from the presenter's.
- `play { to }`: a play starts now, after the slide-change fade; on a video slide the clip starts.
- `settled { pos }`: that frame is on screen. Never sent for a step that a later one superseded: the one reliable end
  of a play or a jump.

**Keys** (`keys(fn)`): `fn(key, e, fromPresenter)` runs before the deck's own handling of a key from either window;
true claims it (it is `preventDefault`ed and goes no further). `key` is layout-proof: a letter is its physical key in
lower case, under a Thai layout too; other keys are `e.key` (`Escape`, `ArrowRight`, `" "`). Never asked: F5 and
Ctrl/Cmd+R, a key typed in a text field (an `input` of a text-entry type, `textarea`, `select`, contenteditable, in
either window, so a field in a panel handles its own Enter and Esc; a checkbox, radio, range, color, file or button
`input` is no text field), an IME composition, a Ctrl/Cmd/Alt chord. Asked also while the overview is
open, while the screen is black and on every auto-repeat (`e.repeat`): a claim on Escape must let the overview's Esc
through (check `h.talk().overview`), and a claim should ignore a repeat unless it means a held key. Free keys: the
letters a c d e g h i j m n q r s t u v w x y z, L in a deck without `meta.notes`, Esc outside the overview.

**Pause** (`pause(on)`): a hold of its own beside K's. `pause(false)` never resumes what K paused, and K resumes a held
clip whoever held it, so K releases a `pause(true)`. Both holds end with the play. It does nothing before the play's
flight exists: in a `play` listener it is too early (watch `time()` instead).

**Panels** (`presenterPanel(fn)`): `fn(slot, { doc, win })` draws into `slot`, a section of its own at the top of the
presenter's side panel (one per panel, in the order added), with the popup's `doc` and `win`: an element made with the
deck window's `document` belongs to the wrong window. It runs once per render of the popup (P opens it, or reconnects it
after a reload) and at once when added with the popup open, never on a key or a settle: what it drew, a field with its
focus and text, stays until the panel redraws it from its own `on` listener. The function it returns runs before the
next render, when the popup closes, when the deck window goes away, and on removal; listeners it put on `doc` or `win`
come off there, or they outlive the deck window. One that throws is reported and the rest of the popup is drawn. A deck
without panels has the presenter as it always was. A control in a panel is a `<button>`, pressed by a click: with it
focused the deck's keys still reach the deck (Space and Enter move the deck, they never press the button), while a
text field keeps the keys typed into it (see Keys).
