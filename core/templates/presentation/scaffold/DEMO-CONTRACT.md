# Demo contract: {{title}}

For whoever builds the clickable prototype that the demo clips are recorded from. It is issued at outline sign-off
([playbook, stage 6](../../core/templates/presentation/PLAYBOOK.md#8-stage-6-demo-clips-optional)). The deck session
records every case in the table with `tools/demo-recorder` (a scripted Chrome with a drawn cursor, frame by frame)
and plays the clips on the slides the table names. The prototype runs on invented sample data and never talks to
the web.

What each case shows (the signed-in user, the screen it starts on, its wording and figures) comes from `OUTLINE.md`,
which wins over this file on any difference. Here: how the prototype must behave to be recorded, and which cases to
build.

Fixed today: `<YYYY-MM-DD HH:MM, time zone>`

## Rules for the prototype

1. **Fixed view:** build for one view of 1920×1080 CSS pixels at a device pixel ratio of 1, which is what the
   recorder captures. Nothing reflows with the window size, and a recorded screen never needs a scrollbar: the
   recorder does not scroll.
2. **Readable on the stage:** a clip may play smaller than the full stage, and the meeting app compresses what it
   sends. Size the interface like a normal 16 px one zoomed to 150 %: running text 24 px or more, small labels (chips,
   table headers) never below 20 px, key figures and record ids 28 px or more, every line and border 2 px or thicker.
3. **Same frames every time:** the data is seeded from a local file, and the fixed today above is the prototype's
   only clock: no live time, no `Math.random()`, no ids made at run time. Record a case twice and the frames match one
   for one; a count shown on one screen is the same count on every other.
4. **One URL per case, fresh on each load:** `index.html?case=<case>` loads the first screen of that case on fresh
   data, and every load starts from scratch (clear any stored state when the page loads). Everything is local, fonts
   and scripts included: the recorder blocks a request to any other origin, and the case fails. Moving to another
   page of the prototype works; opening a second tab or window does not.
5. **Hooks for the spotlight:** every element that a slide lights up, or that a step clicks or types into, carries a
   `data-demo="<name>"` that never changes. The name is unique among the visible elements of its screen and is set on
   the very element to light (its box is the box the spotlight draws), outside any shadow root (the recorder cannot
   see into one). The table below suggests the
   names: keep them, or tell the deck session which you changed.
6. **Invented data only:** nothing from a real client and nobody's personal data. Companies, sites and products get
   invented names too, all held in a single data file, so renaming one is a single edit.
7. **Marked as a prototype:** each screen carries a small label such as "Prototype · invented data", in the same
   corner on every screen.
8. **The steps of each case:** hand over `demo-cases.json` in the recorder's cases format
   ([its README](../../tools/demo-recorder/README.md#the-cases-file)), with one entry per case, for example
   `{ "case": "add-task", "url": "index.html?case=add-task", "steps": [ { "click": "[data-demo=add-task]" }, { "hold": "task-list" } ] }`.
   Each `hold` step is a stop of the deck, named after the element (its `data-demo`) that the slide lights there.
9. **Still at every stop:** the recorder sets a stop only once the picture has stayed unchanged for half a second.
   So at each `hold` nothing may still be moving: no unfinished transition, no blinking text cursor (set
   `caret-color: transparent` once the typing is over), no spinner, no toast that goes away on a timer, no hover
   effect. Keep transitions to 300 ms or less, and let none of them loop.
10. **No file chooser:** a file chooser cannot be scripted, and a step that opens one fails. To attach a file, use a
    plain button that puts a sample file on the page.
11. **Dates as plain text:** Chrome orders the digits of a native date or time input by the operating system's
    region, so the same keystrokes give one date on one machine and another date elsewhere; a step that types into
    one fails. Type dates into an ordinary text input.
12. **Lists and dropdowns:** a list that the clip should show opening is built from plain elements. A native
    `<select>` is fine when a step types the label of the option it wants
    (`{ "type": "[data-demo=…]", "text": "<option label>" }`): a headless recording never draws the open list of a
    `<select>`, and clicking an `<option>` is not possible.
13. **Previews as HTML or images:** show a PDF or a report as an HTML page or a picture. The headless browser has no
    PDF viewer, and an iframe runs on the real clock instead of the recorder's.
14. **Hidden means not rendered:** take a screen that is not on show out with the `hidden` attribute or
    `display: none`. The recorder ignores what is not rendered, yet it does count a hook that is only scrolled away or
    covered, so a second copy of it leaves the step with two targets and the case fails.
15. **A change on a timer needs a wait:** put a `{ "wait": <ms> }` before the `hold`, as long as the change takes,
    or the clip stops on the earlier state. A status that moves on, a late answer and a "thinking" pause are the
    usual cases.
16. **Quote a hook that starts with a digit:** an unquoted attribute value in a selector must be a CSS identifier,
    which cannot start with a digit. Write `[data-demo="01-start"]`, not `[data-demo=01-start]`.

## Cases, in deck order (their ids and the slide ids do not change)

| # | Slide id | What it shows | `?case=` | Signed-in user | Stops (`hold` names, in order) |
|---|---|---|---|---|---|
| 1 |  |  |  |  |  |

Total stops: `<n>`. Each clip's target length comes from the outline's time table. When time runs short, build the
cases in this order: `<case ids, most important first>`.

An element a step clicks or types into gets a `data-demo` name as well, stop or not.

## How the clips are made (the deck session)

The recorder needs one `bun install` inside `tools/demo-recorder` before its first run. Then, from the animationTool
root, with the fixed today and its time zone:

```sh
bun tools/demo-recorder/src/cli.ts record --cases <demo-cases.json> --base <prototype folder> \
  --out project/{{name}}/media --now <the fixed today, with its offset> --tz <its time zone>
```

[The recorder's README](../../tools/demo-recorder/README.md) has the clip format and the marks;
[DECK.md, Clips from the demo recorder](../../core/skills/animtool/DECK.md#clips-from-the-demo-recorder) has the
wiring.

## What the prototype's builder hands back

- The prototype's folder (or its URL on a local server) and how to open it.
- `demo-cases.json`.
- Every `data-demo` name that differs from the table.
- The fixed today and time zone, if they moved.
- Any rule above that could not be kept, and why.
