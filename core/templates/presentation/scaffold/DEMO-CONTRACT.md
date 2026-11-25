# Demo contract: {{title}}

For whoever builds the clickable prototype that the demo clips are recorded from. It is issued at outline sign-off
([playbook, stage 6](../../core/templates/presentation/PLAYBOOK.md#8-stage-6-demo-clips-optional)). The deck session
records each case below with `tools/demo-recorder` (a scripted Chrome with a drawn cursor, frame by frame) and plays
the clips on the slides named in the table. Sample data only: nothing in the prototype goes to the web.

The content of each case (who is signed in, the start state, the wording, the figures) is in `OUTLINE.md`; where the
two disagree, the outline wins. This file holds the technical rules and the case table.

Fixed today: `<YYYY-MM-DD HH:MM, time zone>`

## Rules for the prototype

1. **Viewport:** exactly 1920×1080 CSS px at a device pixel ratio of 1. No layout that depends on the window size, and
   no scrollbar or scrolling in a recorded view.
2. **Readable on the stage:** the clip may be shown smaller than full screen, and the meeting app compresses it.
   Body text at least 24 px, nothing under 20 px (labels, chips, table headers), key numbers and record ids at least
   28 px: a normal 16 px interface at 150 % zoom. Lines and borders at least 2 px.
3. **Deterministic:** seeded sample data in a local file, and the fixed today above as the only "now": no live clock,
   no `Math.random()`, no generated ids. Two recordings of a case are the same frame for frame, and every count agrees
   across screens.
4. **One URL per case, a clean start:** `index.html?case=<case>` opens that case's first screen with fresh data. No
   state carried over between loads (clear any storage on load). It works offline: fonts and scripts are local files,
   since a request to another origin is blocked and fails the case. One page at a time: a link to another page of the
   prototype is fine, a second tab or window is not.
5. **Spotlight hooks:** a stable `data-demo="<name>"` on every element a slide spotlights or a step clicks or types
   into. Unique among the visible elements of its screen, on the element whose box is the box to light, and not
   inside a shadow root. The table proposes the names: keep them, or say which changed.
6. **Invented people, records and figures:** no real client or personal data. Company, site and product names are
   invented too, and kept in one data file so a name changes in one place.
7. **A visible "Prototype" label** on every screen, always in the same place (for example "Prototype, sample data" at
   the top right).
8. **Scripted steps per case:** deliver `demo-cases.json` in the recorder's cases format
   ([its README](../../tools/demo-recorder/README.md#the-cases-file)), one entry per case, for example
   `{ "case": "add-task", "url": "index.html?case=add-task", "steps": [ { "click": "[data-demo=add-task]" }, { "hold": "task-list" } ] }`.
   A `hold` names the `data-demo` element the deck spotlights at that stop.
9. **Stillness at every stop:** at least half a second with nothing moving at each `hold`: no transition still
   running, no blinking caret (`caret-color: transparent` once typing ends), no spinner, no toast that times out, no
   hover effect. Transitions 300 ms or shorter, never looping.
10. **No file pickers:** attaching a file is a plain button that adds a sample file to the page. A step that opens a
    file chooser fails.
11. **Dates go into plain text inputs,** never a native date or time input: its digit order follows the recording
    machine's region, so the same keys give another date on another machine.
12. **Dropdowns:** a list built from plain elements (the clip then shows it opening), or a native `<select>` driven by
    typing its option's label (`{ "type": "[data-demo=…]", "text": "<option label>" }`). A native option list never
    shows in a recording, and an `<option>` cannot be clicked.
13. **Document previews** (a PDF, a report) are HTML or images, never a PDF viewer or an iframe.
14. **Screens that are not shown are hidden** with `display: none` or the `hidden` attribute. Only visible elements
    count, but a copy of a hook that is merely off-screen or covered still counts and makes the step ambiguous.
15. **What changes on its own needs a wait:** a status that moves on, a delayed answer, a "thinking" pause. Put a
    `{ "wait": <ms> }` that covers the delay before the `hold`, or the clip stops on the earlier state.
16. **Quote a hook that starts with a digit** in a selector: `[data-demo="01-start"]`, not `[data-demo=01-start]`.

## Cases (in deck order; the case ids and slide ids are fixed)

| Order | Slide id | Case | `?case=` | Signed in as | Stops (`hold`, in order) |
|---|---|---|---|---|---|
| 1 |  |  |  |  |  |

Stops in all: <n>. The target length of each clip is in the outline's time table. If not every case can be built in
time, build them in this order: <case ids, most important first>.

Hooks that a step clicks or types into need their `data-demo` name even when they are not a stop.

## How the clips are made (the deck session)

From the animationTool root, with the fixed today and its time zone:

```sh
bun tools/demo-recorder/src/cli.ts record --cases <demo-cases.json> --base <prototype folder> \
  --out project/{{name}}/media --now <the fixed today, with its offset> --tz <its time zone>
```

The recorder's README has the clip format and the marks; DECK.md, Clips from the demo recorder, has the wiring.

## Hand back to the deck session

- The prototype's folder (or its URL on a local server) and how to open it.
- `demo-cases.json`.
- Every `data-demo` name that differs from the table.
- The fixed today and time zone, if they moved.
- Any rule above that could not be kept, and why.
