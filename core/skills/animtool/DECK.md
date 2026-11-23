# animtool: live decks (manual to come)

The rest of this manual (layouts, scenes, keys, check) is still to be written. This section covers video slides.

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

The same slide with its marks written in the yaml, a cut and a fast stretch:

```yaml
  - id: demo-report
    layout: video
    title: One report for the month
    src: media/long-take.mp4
    from: 12                            # seconds of the source; the clip starts at the first frame at or after it
    to: 64.5
    marks:
      - { t: 0, caption: "The register, sorted by expiry" }   # quoted: a flow mapping splits on commas
      - { t: 12.5, hold: true, spot: { x: 420, y: 310, w: 520, h: 64 }, caption: A reminder 60 days ahead }
      - { t: 12.6, spot: null }
      - { t: 30, rate: 2 }
      - { t: 44, rate: 1, hold: true }
```

| Field | |
|---|---|
| `src` | the clip (required). Any size and length; it is cut and encoded at build (below) |
| `marks` | required: a list of marks, or the path of a `.json` file holding the list |
| `from`, `to` | optional cut, in seconds of the source. `from` must come before `to`, and `to` may not pass the end |
| `frame` | `plain`: the clip on a paper sheet under the title. `browser`: inside a browser window, `url` in its bar. `bleed`: across the whole stage, with no page frame (no title, no footer; a `footnote` is an error) |
| `url` | the address shown in the `browser` frame's bar |

The fields every slide takes (`title`, `tag`, `notes`, `footnote`, `transition`, `budget`, `chrome`) work as usual,
except that `frame: bleed` always has no page frame.

### Marks

Each mark is `{ t, hold?, spot?, caption?, rate? }`, in order of `t` (equal times are allowed). No other key is
accepted.

- `t`: seconds of the clip, **counted from `from`** (from the clip's start when there is no `from`). It may be at
  most one frame past the clip's end.
- `hold: true`: the deck stops on this frame and waits for a key. The build moves every mark to the centre of its
  frame, `(round(t × 30 − 0.5) + 0.5) / 30`, so a hold is always on one exact frame. One hold per frame.
- `spot: { x, y, w, h }`: the spotlight dims everything outside the box and outlines it. The box is in **pixels of
  the source clip** (the deck maps it to the clip's box on screen) and must lie inside the source frame.
  `spot: null` takes the spotlight away; a mark without `spot` leaves it as it is.
- `caption: "…"`: one line under the clip (over it on `bleed`), at 36 px on a paper sheet. `caption: null` takes it
  away; a mark without `caption` leaves it as it is. Keep a caption to one line: a longer one wraps, and
  `anim deck check` does not look for the wrap. It catches one only as a side effect: a caption on screen at a hold,
  under a 16:9 clip on `plain` or `browser`, runs past the slide's content box with its second line
  (`text-overflow`). On `bleed` nothing reports it, so look at the hold's still.
- `rate`: the playback speed from this mark on, above 0 and at most 4 (`rate: 1` goes back to real time).

Each setting lasts until a later mark changes it.

**Holds and key presses.** The slide's holds are its hold marks in order, then the clip's end: the last frame is
always a hold. When no hold is on the last frame, the build adds one there (a last mark on that frame becomes the
hold, keeping its spot and caption), so a clip that ends on its last hold mark gets no extra key press.

- → plays the clip, at the rates of its marks, to the next hold and stops on that hold's frame.
- A press while it plays lands on the next hold's frame at once. ← goes back to the hold before (during play: the
  hold the step started from). A slide number, a link with `#<slide id>/<hold>` and a reload all show the hold's
  frame, paused.
- K pauses the clip mid-step; K again resumes it to the same hold.
- Leaving the slide pauses the clip.

**Callouts land by their hold.** A spot or a caption set on a hold mark is complete on that hold's frame: the
spotlight moves in over the 0.45 s before it, a caption changes over 0.3 s (the old one fades out in the first half,
the new one in during the second). A change between two holds starts at its mark (earlier only when the next hold
is too close) and never before the hold before it. Two holds that change the spot and are closer than 0.45 s make
the spotlight move faster on the whole slide. Setting the same spot or caption again is no change.

### Size on screen

The clip is drawn as large as it fits. A 16:9 clip appears at about:

| `frame` | without captions | with captions |
|---|---|---|
| `plain` | 1141×642 | 964×542 |
| `browser` (the screen inside it) | 1084×610 | 913×514 |
| `bleed` | 1920×1080 | 1920×1080 (the caption sits over the clip, 72 px above the bottom) |

Any caption on a `plain` or `browser` slide keeps 96 px under the clip for it. So a 1920×1080 recording on `plain` or
`browser` shows its UI at about half to 0.6 of its size: use `bleed`, or record at a browser zoom of 125 to 150%.

### Recording rules

Nobody needs to set an encoder. A recording only needs:

- a window of 1920×1080 or larger;
- UI text large enough to read at the sizes above (browser zoom 125 to 150%);
- **stillness for at least half a second wherever the deck is to stop.** The deck checks every hold: if the frames
  0.3 s before and after it differ (the clip stops in the middle of a movement), the build warns.

### Build

At build each video slide's clip is cut (`from`/`to`) and encoded for the browser: H.264 High, 30 fps, a keyframe
every 0.5 s, at most 2560×1440, no sound. The encode is cached in `<deck dir>/cache/media/`, keyed by the source's
bytes, the encoder settings and the cut, so a rebuild, a moved deck folder or an identical re-recording reuses it.
The first encode takes a few seconds to tens of seconds per minute of 1080p. The built folder holds the clip as
`media/<key>-<source name>.mp4`.

`anim deck build`, `serve` and `check` print on stderr one line per clip and any warnings:

```
anim deck build: demo-add: 0.3 MB, 0.6 Mbps, 4.7 s
anim deck build: warning: demo-add: mark #3 at 12.5 s holds on a moving picture
anim deck build: warning: demo-add: the clip is 182.0 MB, above 150 MB: cut it shorter (from/to) or record a smaller window
```

A mark is numbered from 1 as written; a hold the build added is named `the end of the clip at <t> s`.
`anim deck check` writes one still per hold: on a video slide, the hold's own frame, the same picture on every run.

### Clips from the demo recorder

`tools/demo-recorder` records an HTML prototype case by case (its README has the cases format). Record straight into
the deck folder:

```sh
bun tools/demo-recorder/src/cli.ts record --cases <demo-cases.json> --base <prototype folder> \
  --out <deck dir>/media --now <the prototype's today, e.g. 2026-03-03T09:00:00+07:00> --tz <its time zone>
```

Each case gives `<case>.mp4` (lossless; browsers cannot play it, the build re-encodes it) and `<case>.marks.json`
(only `t`, `hold` and `spot`), plus one `summary.json` for the run. One slide per case:

```yaml
  - id: demo-add
    layout: video
    title: Add a task
    src: media/add-task.mp4
    marks: media/add-task.marks.json
    frame: browser
    url: https://app.example/tasks
```

- Use a recorder clip whole: no `from`/`to`. Its marks count seconds from the clip's frame 0, so a cut would need
  every `t` shifted by `-from`. Slow or speed a stretch with `rate` instead.
- Hold N of the slide is the Nth entry of the case's `holds` in `summary.json` (the names of the stops are there,
  not in the marks file). A case whose last step is a hold ends on that frame, and that is the slide's last hold; any
  other case ends after half a second of stillness, and the build adds the end hold there.
- The marks file carries a release mark, `{ "t": …, "spot": null }`, one frame after a hold that is followed by an
  action: the spotlight goes as the cursor starts to move.
- A marks file cannot be combined with marks in the yaml. To add captions or rates to a recorder clip, copy its marks
  into the yaml and add them there (a re-recording then needs the copy updated by hand).
