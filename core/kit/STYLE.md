# Explainer Kit: art direction

Status: v1, 2026-11-15. Owner: the kit (`core/src/kit`). It applies to everything built on the kit: video sequences and the scenes of a deck.
Visual proof: the gallery deck's kit scene, `core/test/fixtures/deck/gallery/scenes/vignette.ts` (`bun core/src/cli/anim.ts deck check core/test/fixtures/deck/gallery/deck.yaml` writes its stills). Tests: `core/test/kit`.

## 0. The look in one sentence

**Paper actors on a concrete diorama, on a cool drafting table.**
- The world is a 2.5D isometric plate made of flat-shaded blocks: no outline, three tones per material, and the light from the upper left.
- The things that *act* sit on top of it: documents with eyes, labels, UI cards, paths. They are warm paper with a crisp ink outline.
- The camera moves over the plate like a documentary crane.
- Every colour that is not paper, concrete or ink *means* something.

Its references are "Kurzgesagt-lite × Manim build-up × @GeoGlobeTales". It is tuned to render fast on software GL: no blur, no filters, no WebGL.

Why this look, and not the defaults:
- **The ground is cool celadon, not cream.** Warm actors on a cool table separate by temperature, not only by value. A cream background with a serif display and a terracotta accent is the generic "AI explainer" look, and we avoid it on purpose.
- **Outline = actor.** Environment blocks have no outline; anything with an outline is something the narration is about. The outline carries information, not decoration.
- **Depth comes from layered flat tones and pre-baked shadows, never from blur or gradients.** It is cheaper to render and it reads as crafted paper, not as a glossy SaaS hero.

## 1. Principles

1. **One hero action per cue.** Background parts move only when the camera reveals them.
2. **Build up, transform, never just appear.** Blocks extrude out of the plate, paths draw themselves, and a document *becomes* a row (morph). A pop needs a reason: a character arriving, or a label naming something.
3. **Colour carries meaning, or it is neutral.** See §2 and §8. Status colours are never decorative.
4. **The camera is a storyteller.** Push in for detail and pull out to reveal (§6.3). Hold long enough to read.
5. **Spend boldness in one place per shot.** If the hero is the ring, the labels around it stay quiet chips.

## 2. Palette (tokens only)

All colours live in `core/tokens/tokens.css`. The kit writes `var(--token)` or `color-mix(in oklab, var(--a), var(--b) N%)` and never a literal hex. A project overrides tokens per sequence with `theme(el, {...})`, and token names are stable so a project storyboard can map to them 1:1.

| token | hex | role |
|---|---|---|
| `--ground` | `#cdd6d1` | The table (stage background, = `--bg`). Never put text straight on it without a plate. |
| `--ground-pool` / `--ground-edge` | `#e2e8e4` / `#aebcb5` | Static radial light pool behind the subject / vignette edge. |
| `--paper`, `--paper-shade`, `--paper-deep` | `#fbf7ee` `#ece5d6` `#d8cfbd` | Actors, documents, cards. The three tones are top, shade and fold. |
| `--concrete`, `--concrete-side`, `--concrete-deep` | `#e7e1d5` `#c9c1b2` `#a69d8e` | Iso plates and buildings: the top, left and right faces. |
| `--ink` | `#1f2633` | Outlines, text, eyes. A **solid ink path = a person did it**. |
| `--ink-soft` | `#5d6677` | Secondary text, skeleton bars, thin rules. |
| `--system` / `--system-soft` | `#2e6db4` / `#cfe0f2` | "Our system": UI rules and the platform boundary / glass, screens, windows. |
| `--auto` | `#e3a92b` | A **dashed amber path = the system did it by itself**. The kit's highlights are the same amber (`highlight()`, a card's or a board's row mark), and so by default is the deck's highlighter `--deck-marker`. The `theirs` side wears it too, and then amber has no other use on that slide (§5.1). |
| `--ok` `--warn` `--bad` | `#3e9e68` `#e9bc3f` `#d5533f` | Status only (traffic light), never decorative. `--warn` is about 0.05 from `--auto` in OKLab (inside a deck's classic layouts both are `--deck-marker`), so beside amber it reads as amber. |
| `--leaf` | `#5f9a72` | Foliage (trees, lawns): a separate, greyer green, so a tree never reads as "ok". |
| `--addon` | `#7b5cc4` | Add-ons, not in the base price. |
| `--night` | `#1b2838` | Night palette (the `background().nightTo` cross-fade). |

Contrast rule (`label.ts`): dark fills (`ink`, `system`, `addon`, `night`) take paper text, and every other fill takes ink text. Shadows are `--ink` at 12–16 % opacity.

Ruling: `--bg` and `--ink` were retuned from the navy placeholder to this light scheme, so captions are now dark ink on a light ground. Captions sit on a token-driven backing plate (`--caption-plate` ink at 0.78 alpha, `--caption-ink` paper text, padding/radius tokens), so they stay readable over night scenes and dark props.

## 3. Shape language

- **Flat and rounded.**
  - Card radius `--radius-card` (18 px); pills and chips are fully round.
  - Iso blocks are crisp, with a 1.6 px paper rim along the two front top edges. The rim is a cheap bevel that makes the blocks read as solid.
  - The radius follows the hierarchy: cards 18, rows 12, chips full. Never one radius for everything.
- **Depth from three flat tones.**
  - Light comes from the upper left: the top face is lightest, the left face (+y) mid, the right face (+x) darkest.
  - `faces(material)` gives the triplet. Hand-tuned for concrete and paper; derived for others as token + paper 30 % / token / token + ink 26 %.
- **Pre-baked shadows only:**
  - characters: a flat offset silhouette (ink, 14 %, offset 4 %/5 % of height) plus a contact ellipse that shrinks when they hop
  - plates: a stepped long shadow, 3 flat polygons at 7/5/3.5 %
  - cards and pills: a zero-blur offset `box-shadow` (`9px 11px 0 0`) or a flat ellipse under a monitor
- **Glow** is a radial-gradient circle (`glow()`), used at most once per sequence, behind the hero, at the release moment.
- **Grain** is a pre-generated seeded PNG (`core/kit/assets/grain-256.png`, made by `core/kit/tools/make-grain.ts`). It is composited with plain alpha in a screen-space static layer. It is never animated and never uses `feTurbulence`.

## 4. Line weights (at 1:1 world scale; the camera scales them, so never counter-scale)

| use | weight |
|---|---|
| Actor sticker outline (`character`) | 4 px silhouette (`outline` option); envelope-size props 3 px |
| People of the cast and their pictures (`cast`) | 3 px silhouette, the width of the paper outline they stand beside |
| Card, pill and badge borders | `--line` 3 px ink |
| Eyes (sclera outline) | max(2 px, 0.2 × eye radius) |
| Connectors and travel paths | `--line-path` 5 px (6 px for a hero path); round caps |
| Row dividers and thin rules | `--line-thin` 2 px ink at 9–18 % |
| Environment | none (tone edges only) |

## 5. Characters (`character(art, opts)`)

- **What gets eyes:**
  - **Gets eyes:** the hero object of the story (a document, a clock, a report, a bell).
  - **Never gets eyes:** Fluent 3D PNG props, brand or product logos, or more than about 3 characters on screen at once.
  - Use one emoji set per clip (Fluent Emoji **flat**) and recolour it to tokens with the `colors` map. `colorsOf(svg)` lists what to map.
- **Eyes:**
  - Two paper ovals with an ink pupil and a paper glint.
  - Put them in the upper third, *above* any printed lines on the art. If they sit on the lines they read as glasses: the page emoji takes `eyes: { y: 0.3 }`.
  - Size about 0.1 × the art height.
- **Moods:**

  | mood | eyes | brows | extras | use |
  |---|---|---|---|---|
  | `neutral` | open | none | none | default |
  | `happy` | ^ ^ arcs | none | none | relief, resolution |
  | `worried` | 90 % open, small pupils, looking down | inner ends raised 17° | sweat drop | trouble coming |
  | `alarmed` | 116 % open, tiny pupils | high | pair with `shakes` | the hit |
  | `sleepy` | 30 % open, pupils low | none | none | retired or idle |

  Mood changes take 0.28 s (`alarmed` snaps with `back.out(2.2)`).
- **Blink** every 1.5–4 s, never in sync with another character, and always once right after an entrance. A blink is 0.06 s closed plus 0.1 s open.
- **Look** at what the narration points to (`looks`, 0.18 s `power3.out`). Eyes lead and the camera follows.
- **Pop-in** is squash-stretch: (0.8, 1.24) → (1.14, 0.86) → `back.out(2.4)` settle, 0.56 s. `drop` falls in and squashes on landing.
- **Idle bob:**
  - Seeded (`idle.seed`), only during holds, faded in and out over 0.4 s, amplitude about 2.5 % of height.
  - Nothing idles forever: give it `from` and `to`.

### 5.1 People in side colours (`cast`, §12)

- **The figures.** Three Fluent flat office workers (`person`, `woman`, `man`, medium skin tone) in `pieces/figures.ts`, each the markup the Iconify API serves for its icon. They have faces of their own and never get the kit's eyes. `cast.suit` recolours them as they are drawn:
  - jacket and lapels: the side's colour and its paler tone; shirt and collar: paper; tie: ink, on every side;
  - mouth: a dark ink (upstream draws it crimson, too near the status red);
  - skin, ears, neck, nose and eyes: the colours they are drawn in;
  - hair and eyebrows: `brown` as drawn, `black` or `grey`, chosen per person, so the three figures make nine different people. `grey` lies about 0.06 from the neutral jacket in OKLab: on a neutral person, brown or black hair stands apart from the jacket and grey does not.
- **The jacket says the side.** The three sides run dark, middle, light, so they stay apart in greyscale too:
  - `ours` wears `--system`, the blue of our system (§2): our people and the system they bring share one colour. The darkest.
  - `neutral` wears soft ink lifted toward paper (`--ink-soft` with 28 % `--paper`), with ink text on it: a person who stands for no side.
  - `theirs` wears `--auto` amber: the other party. The lightest.
  - A note or a roster of a side takes the side's `key` as its bar (`bar: cast.SIDE.ours.key`). A `paper.banner` takes a tone name instead: `system` for ours, `auto` for theirs; neutral has no banner tone.
- **One meaning per colour on a slide.**
  - Amber already means "the system did it by itself" (§2, §7), and the deck's highlighter `--deck-marker` (a `mark`, the current agenda row) is the same amber by default. On a slide where a side wears amber, amber means that side and nothing else: no dashed amber path, no `--auto` or `--deck-marker` highlight, and no `--warn` either, which beside the jacket reads as the same colour (§2).
  - A slide that needs the dashed amber path dresses its people as `ours` or `neutral`.
  - Status colours (`--ok`, `--warn`, `--bad`) never dress a person.
- **How many people.**
  - Count roles, not figures: a figure with its mate is one role, and a group is never more than that.
  - A slide carries the roles it needs and no extras. One step brings in about four at most, so each pop can still be followed.
  - Past about a dozen roles on the stage the faces stop reading as people. List the roles in a `paper.roster` instead, with a `bust` or a `picture` in each entry.
  - §5's limit of about three is for characters that act with the kit's eyes; the cast's figures stand for roles and act one at a time (below), so a slide may hold more of them.
  - Below about 50 px a figure's face no longer reads. In a row of paper, a `bust` one line box tall (42 px) shows a face larger than the whole figure would.
- **One face acts per hold.** A step may bring several people in, their pops staggered, but in any one hold only one of them then hops or otherwise reacts. The eye follows one face at a time.
- **Entrances and the hop.**
  - A person enters with the squash and stretch above. Its prop's pop starts 0.22 s after the figure's, its mate's a stagger after the figure's.
  - Each part stays hidden by visibility until its own pop begins, so nothing at scale 0 is drawn or checked.
  - `hop` lifts the figure and its prop on a group of their own, with a channel of its own, apart from the pop: it may start before the pop, during it, in the step that brings the person in or in a later one. The mate does not hop.

## 6. Typography and motion

### 6.1 Type (Thai first, Latin second)

- **Display** (labels, banners, titles, numbers): Anuphan 600/700, `--font-display`. It is loopless modern Thai and reads at small sizes.
- **UI and body** (rows, chips, sticky notes, captions): IBM Plex Sans Thai 400/600, `--font-body`.
- **Every on-screen string goes through `ctx.text.th`.**
  - It renders pre-segmented newmm words as nowrap spans and throws if the string was not segmented.
  - List every string in the sequence's `texts` export, including `"+"` and `"1"`.
- Line height is `--lh-th` (1.65) and never lower for Thai.
- **The deck face is Kanit** (400–700, Thai and Latin in one tone). `core/tokens/deck.css` sets both `--font-display` and `--font-body` to it, so on a deck the kit's parts are set in Kanit too.
  - Its glyph box (ascent plus descent, the room Thai marks take above and below a line) is 1.495 em. `GLYPH_EM` in `type.ts` holds it, with Plex's 1.65 and Anuphan's 1.3.
  - Text a scene sets in px takes `lineBox(px)` as its line height: the glyph box rounded up to a whole px (28 → 42, 30 → 45, 36 → 54, 40 → 60). The `TEXT` presets carry these boxes; `textLine(ctx, text, TEXT.body)` sets one line with one. A tighter line lets the marks hang into the next line, and the deck's check reports it.
  - Never theme `--lh-th` below the face's glyph box (1.495 on a deck), not even on a slide with no Thai.
- Labels are 1–4 words on one line. Sticky notes may wrap, and they wrap by words.
- **Numbers** use Anuphan 700. Counters roll as an odometer with fixed digit cells, so there is no dependency on tabular figures.
- Latin inside Thai uses the same face. No all-caps Latin labels and no tracked-out eyebrows.

### 6.2 Motion vocabulary (`EASE`, `BEAT` in `util.ts`)

| name | ease | use |
|---|---|---|
| `enter` | `power3.out` | Things arriving (cards, slides, chips). 0.45 s. |
| `exit` | `power2.in` | Things leaving. 0.3 s. Exits are faster than entrances. |
| `pop` | `back.out(1.6–2.4)` | **Only** for characters, labels and badges. |
| `move` / `draw` | `power2.inOut` | Shape travel, path drawing (0.6–0.9 s). |
| `roll` | `power3.inOut` | Counters (1.5 s). |
| `linear` | `none` | Clock ticks, smoke, travelling time. Nothing else. |

- **Stagger** 0.06–0.1 s (`BEAT.stagger` = 0.08). Rows and lists go top to bottom; a radial reveal goes `from: "center"`.
- **Holds.** After a big camera move, rest ≥ 0.6 s (`BEAT.hold`) before the next hero action, so the caption can be read.
- **Loops.** Only clock ticks, smoke, gears and server LEDs loop, and all at low amplitude, seeded and bounded in time.
- **Anticipation.** Before a big transform, a small counter-move (0.1–0.4 s): the morph lifts and shrinks its copy before it flies.

### 6.3 Camera grammar (`shot(ctx.camera, tl, at, pose, kind)`)

| kind | default | rule |
|---|---|---|
| `push` | 1.6 s `power2.inOut` | Detail. Land on the eyes or the number, not on the geometric centre. |
| `pull` | 2.0 s `power2.inOut` | Reveal. Slower than a push, because the eye takes in more. |
| `truck` | 1.4 s `sine.inOut` | Follow the action sideways (a path, a token). |
| `whip` | 0.5 s `expo.inOut` | Re-target between two subjects. Use it as a cut you can follow. |
| `snap` | 0.35 s `power3.out` | One accent on the hit (an alarm, a red ring). At most once per beat. |
| `drift` | 3 s `none` | Imperceptible creep during a hold, so a still frame stays alive. |

- Zoom 1.0 frames the whole plate. Detail shots use 1.8–2.3; anything above 2.5 shows raster softness.
- Keep labels out of the bottom 18 % of the frame in screen space, where captions sit. Check every shot's pose against this.

## 7. Visual grammar (meanings that must stay stable across clips)

- **Paths.** A solid ink path means a person moved it; a dashed amber path means the system did (`travel()` defaults to amber dashes).
- **Ring colour = time left.** It runs ok → warn → bad through narrow token-mix bands. Ticks hold each integer, then snap with a number bump.
- **Dashed outline on a pill = a possibility, not a fact.** Example: the pieces deck's dashed "Only if you ask" pill over a dashed bill, an extra that may never be bought.
- **`--system` blue rule on a card = our system's screen.**
- **The sticky note** is used for the takeaway, once per sequence.

## 8. Do / don't (the anti-slop list)

Do:
- Build every world from the kit's iso blocks and props. Two islands of the same material beat one big busy plate.
- Give the hero a body, eyes and a reaction to every narration beat. Personality is the moat.
- Make scale deliberate. The hero may be oversized (it is the actor), but the props around it keep their mutual scale. Never let the hero hide the prop that explains it: a bare `isoDesk({ monitor: false })` makes a pedestal.
- Let one transform per sequence carry the idea (document → row, gears → boxes) and give it room: 1.3–1.6 s and a camera follow.
- Write chips and labels from the viewer's side in plain Thai: `เหลือ 14 วัน`, not `status=warn`.

Don't:
- Floating particles, lens flares, glow orbs as decoration, neon "tech" grids, gradient washes on cards.
- `filter: blur`, `backdrop-filter`, `drop-shadow`, `feTurbulence`, big soft `box-shadow`s, or animated noise.
- Mix icon sets: one UI set (Fluent UI System Icons) plus one emoji set (Fluent flat) per clip. 3D PNGs are environment props only.
- Use the same radius and the same grey shadow on every element (the "SaaS card kit"), or identical cards in a grid as the whole message.
- Use fade-and-slide-up on everything. Pick the entrance by role: a character pops, UI rises, a path draws, a block extrudes.
- Use all-caps eyebrows, meta strings joined with middle dots, emoji in labels, or a `→` appended to text.
- Pop more than one thing per cue without a stagger.
- Introduce new text at the start of a camera move. Text lands on a held frame, or in the final third of a pull or truck, while the eye is already settling.
- Put Thai text in `split('')` or per-character tweens. Words are the smallest animated unit of Thai.

## 9. Engineering rules (determinism and render speed)

- **Every `at` option is a sequence time.** Create a part, append its `el` to a layer, and `place(tl, part, 0)`.
- **Timelines.** Each component returns a **paused** timeline that is exactly as long as its last scheduled action (or `duration`). Methods like `blink`, `status` and `highlight` add to the timeline you pass, at the time you pass.
- **State is written by accessor setters on channels** (`channel`, `xform`): rings, counters, moods, dash progress, iso extrusion, smoke and morph progress. The DOM is a pure function of timeline time, with or without events, in any seek order. Never use `onUpdate`, `call()`, timers, rAF, `Date`, CSS transitions or unseeded `Math.random`. Use `rng(seed)`.
- **GSAP owns every property it will tween, from mount.** The kit does this with baseline `gsap.set`s. Every component ends with `preroll(tl)`, and so should a sequence's `mount`.
- **Never measure the DOM.** Boxes come from the kit's maths: `card.rowBox`, `character.box`, `iso()`, `panel.screenBox`. `getBoundingClientRect` includes camera zoom, and happy-dom has no layout.
- **Paths draw with `pathLength="1"`**; dashed paths draw through a mask with an explicit large region. Arrowheads are separate elements riding the tip, not `<marker>`s.
- **Morphs.** MorphSVGPlugin normalises shape pairs; the kit interpolates them from one progress channel, so no representation flips between steps.
- **Layers.** The background is screen-space (`root.parentElement`) and static. Paint order is `world` SVG → `ui` HTML (cards) → `fx` SVG (paths, morphs, tokens) → `labels` HTML.
- **Assets** come in through `addAssets(projectDir, ids)` (§10) and are imported by the sequence:
  - `.svg` is inlined as text (recolourable).
  - `.png`/`.webp`/`.jpg` use the build's file loader, which copies them as relative `./name-hash.ext`.
  - Fluent 3D PNGs are 256 px. Keep them ≤ ~110 px on screen at the widest zoom they appear in.

## 10. Asset sources (spec §6.6)

- `addAssets(projectDir, ["fluent-emoji-flat:bell", "fluent:alert-24-regular", "fluent-3d:potted-plant"])` writes:
  - `assets/icons/<prefix>/<name>.svg` or `assets/fluent-3d/<slug>.png`
  - `assets.lock.json` (source URL, set, license, author, fetched date, sha256)
  - one row per asset in `LICENSES-assets.md`
- **Caching.** The HTTP cache lives in `<project>/cache/assets` (git-ignored), and the lock makes re-runs free.
- **Licence allowlist:** MIT, ISC, Apache-2.0, CC0, CC-BY, OFL, BSD. Anything else is refused unless you opt in with `allowLicenses`.
- **Fluent 3D.** The repo LICENSE is fetched and verified as MIT before the first download. The result is recorded in the lock under `licenseChecks`.
- **A deck's icons.** `anim deck icons <deck.yaml>` fetches the deck's Fluent Emoji flat icons through the same cache and writes them with every colour replaced by a palette colour, as the deck's `icons.yaml` maps it (a token, a hex or an OKLab mix). Its lock entries and register rows mark the files as modified, and it puts the licence file beside them. See "Icons" in `core/skills/animtool/DECK.md`.
- **Fluent Emoji licence check (2026-11-15).** `microsoft/fluentui-emoji/main/LICENSE` is the MIT License, "Copyright (c) Microsoft Corporation". The GitHub API reports `spdx_id: MIT`, and the README adds no extra terms. Both the flat SVGs (via Iconify, whose metadata also says MIT) and the 3D PNGs are therefore MIT. Keep the copyright notice in `LICENSES-assets.md`.

## 11. Component index (`core/src/kit`)

| part | file | notes |
|---|---|---|
| `character(art, opts)` | character.ts | Sticker build; eyes, blink, look, 5 moods, pop/drop, hop, shake, seeded idle. |
| `label(ctx, text, opts)` | label.ts | pill · banner · sticky · badge · chip · stamp; tails; pop/slide/wipe/thunk entrances. |
| `drawPath` · `arrow` · `connector` · `travel` | path.ts | Self-drawing strokes, riding heads, box-to-box cubic connectors, a MotionPath token on a dashed trail. |
| `elbow` · `elbowPath` · `ElbowOpts` · `BoxSide` | path.ts | Square lines between two boxes for flat diagrams: legs only across and down, at most two bends rounded at 18 px (smaller beside a leg under 36 px). A routed line ends `gap` (14 px) off the middle of a side; a jog too small for two bends becomes one straight line through the middle of the span the boxes share. Left to itself it picks the facing sides on the axis with more room between the boxes; `from`, `to` and `via` (where the middle leg runs, kept at least 36 px from either end) steer it. Pick sides that face each other and keep the boxes apart: what cannot be joined in two bends gets a plain straight line between the sides, which may slant, cross a box or point away from `b`, and boxes that touch give a line of no length, drawn without a head. `elbowPath` is the path data alone (arithmetic, testable); `elbow` draws it with `drawPath`, head on. |
| `ring(opts)` | ring.ts | Countdown/progress, ticks with bump, ok→warn→bad token mixes. |
| `counter(ctx, opts)` | counter.ts | Odometer roll, suffix pop, caption. |
| `morph(d, opts)` · `shapes` | morph.ts | Multi-step shape morph with fill cross-fade. |
| `iso` · `isoBlock` · `isoTile` · `isoScene` · `isoBuilding` · `isoServer` · `isoDesk` · `isoFactory` · `isoSmoke` · `isoTree` · `ptsAttr` · `flatPoly` · `PLATE_SHADOW` | iso.ts | 2:1 dimetric dioramas that extrude in. `ptsAttr(points)` writes screen points as a `points` attribute (3 decimals); `flatPoly(fill, cls)` is the empty polygon every face is drawn with, its outline a 0.6 px seam in its own fill (not a line to the deck's check). Both are what the blocks themselves use, for a shape of a scene's own on the same grid. `PLATE_SHADOW` is the stepped shadow `isoTile` draws, in grid units: one opacity per band, the `step` and `slant` from one band to the next, and `down` (0.66) and `right` (0.363), how far the last band reaches past the plate's front corners. A scene that sizes a picture holding a plate adds those two to its extent (`vignette.fit`). |
| `card(ctx, opts)` · `panel(opts)` · `statusChip` · `icon` | card.ts | UI mockups with fixed-height rows (world boxes known). |
| `pop` · `stagger` · `wipe` · `highlight` · `glow` | fx.ts | Entrance and emphasis helpers. |
| `background` · `grain` | ground.ts | Static screen-space ground, grain PNG, night cross-fade. |
| `shot` · `SHOT` · `EASE` · `BEAT` · `place` · `preroll` · `theme` · `rng` | util.ts | Camera grammar, vocabulary, plumbing. |
| `GLYPH_EM` · `lineBox` · `TEXT` · `textLine` | type.ts | Glyph boxes of the bundled faces, px line boxes from them (§6.1), Kanit text presets, one nowrap line through `ctx.text.th`. |
| `RISE` · `rises` · `riser` · `rowsIn` · `hideRows` · `fader` · `hiddenUntil` · `SHADOW` · `hard` | show.ts | The one entrance of paper and UI: hidden from mount, then it fades in while climbing 24 px, in 0.45 s; rows start 0.08 s apart (`RISE`; the deck's `MOTION` reads it). An opacity channel, a switch that keeps a popping part undrawn until its pop, the hard shadow. |
| `steps` · `schedule` · `TAIL` | steps.ts | One step per press, a hold at the end of each. `schedule(ids)` names the steps first and fills them in any order (`on`, `put`), each ending with a 0.06 s tail; an unknown id throws. |

## 12. Pieces (`core/src/kit/pieces`)

Ready-made parts of a scene, built on the line boxes of §6.1 and the one entrance of `show.ts`. Each family is a namespace (`paper.note(ctx, {…})`), so its short names never meet the kit's flat exports; a scene reaches it through the deck entry like the rest of the kit. Classes start with `kp-`, colours are tokens. Proof: `core/test/fixtures/deck/pieces/deck.yaml` (`bun core/src/cli/anim.ts deck check core/test/fixtures/deck/pieces/deck.yaml` writes its stills).

| family | file | pieces | notes |
|---|---|---|---|
| `paper` | pieces/paper.ts | `card` · `note` · `noteH` · `pill` · `banner` · `bill` · `billH` · `row` · `rule` · `roster` · `rosterH` · `SHEET_SHADOW` | Paper in an ink outline with a hard shadow; text on `lineBox` lines, so every height is arithmetic (`noteH`, `rosterH`, `billH`, each piece's `h`, a pill's tail `reach`) and a scene stacks pieces in stage px without measuring. A bill takes the px its rows need (`content`) and sizes itself. A bar or a fill takes a token name or a CSS colour; pill and banner tones pair fill and text as `label()` does. Card, note, roster, bill and pill rise in on `show(tl, at)`; a banner's `show` wipes it in from the left; a rule is drawn by `draw(tl, at)`; rows have no entrance of their own (`hideRows`, `rowsIn`). A dashed pill or bill is a possibility (§7). `roster` takes pictures already built (at most one line box tall per line), so paper needs no figure code. The line boxes are the deck face's (Kanit): on the video path's body face a 28 px line needs 47 px, not 42, and the pieces take no other line box, so a video sequence that uses them first sets `--font-body` and `--font-display` to the deck's face on its root. |
| `diagram` | pieces/diagram.ts | `node` · `pad` · `reveal` | The flat diagram form: nodes on the table joined by `elbow` lines. A `node` is a `paper.card` whose `inner` lays its content in one row, centred; its tone is paper or system (the system blue, with paper text: `ink` is the colour to give text on it), and a dashed node may not be there (§7). Its `box` is the bare card, as every `box` in the kit, for placing, stacking and highlighting; its `link` adds the card's hard shadow (`paper.SHEET_SHADOW`) and is the box `elbow` and `connector` join, so the air at either end of a line looks the same. Lines join `link`; everything else uses `box`. A `pad` is a low iso slab whose top face is centred on a stage point, for a figure that stands in for a node; it rises on `show` from opacity 0 (an iso block sets its own visibility, so only opacity hides it), and what stands on it is appended to its group. `reveal(tl, link, node, at)` is the order of the form: the line draws, then the node rises as it arrives; it returns the time that entrance ends, so reveals chain. Line meanings as §7: solid ink for what a person does, dashed `--auto` amber for what the system does by itself. |
| `prints` | pieces/prints.ts | `lay` · `fit` · `PHONE` · `GAP` · `PHONE_SHARE` · `TURN` · `MIN_SHOWN` | Real screenshots as prints on the table, 1 to 4 per call, in a box the scene gives. A desktop shot sits in the kit's `browserFrame`, a phone shot in a phone body of shaded paper (rounded, a slot in its top band, an ink edge round the glass); both have the 3 px ink outline and cast the sheet shadow of the paper beside them. By default each print lies slightly turned, as if put down by hand: `TURN` gives a fixed angle under 2 degrees by its place in reading order, the lean alternating, never animated; `{ turn: false }` (to `lay` and `fit` alike) lays them straight. A shot is `{ src, w, h, kind? }`: `src` is a URL (a `.png` import gives one), `w` × `h` its own pixels, typed by the scene, since nothing is measured; `kind` is `desktop` (the default) or `phone`. A picture is drawn at one scale, at most 1 (enlarged pixels would blur the proof); its sides are never cut, only its corners are rounded by the frame (on a phone 8 % of the picture's width, at most 18 px). No placeholder stands in for a missing picture, and a box that would shrink one under `MIN_SHOWN` (48) px on its short side throws. Layout: the shots lie in one row, or in two (first half on top) when two rows show the smallest print larger (the total breaks a tie; a full tie stays one row); a row is cut into cells across, a phone's cell `PHONE_SHARE` times as wide as a desktop's; each picture fits its cell, then the row is packed `GAP` apart and centred, and the prints and their shadows stay inside the box. A turned print is fitted by the box its turned frame covers (w·cos + h·sin across, w·sin + h·cos down) and its shadow's turned offset, so turned corners also stay inside and apart. The browser bar keeps its 56 px on a small print: three or four desktop shots need the full content width, since in a half-width box the bar takes about a fifth of each print. `fit` is that arithmetic alone; `lay` builds it and reports each print's `box`, `link` (with the shadow, for a connector), `screen`, `scale` and `angle`; `box`, `link` and `screen` are unturned rectangles about the print's middle, so a line or a highlight aimed at a turned print misses a corner by up to about 13 px on a print that fills the content box (about 17 px without the page frame). Its `show` brings the prints in one after another, `RISE.each` apart; each print also has a `show` of its own. What the deck's check does not see: a wrong `w`/`h` stretches the picture and nothing is reported (read the size from the file); a file that loads but does not decode shows as an empty dark screen and checks clean (a missing import fails the build, a 404 fails the check); the check reads text, so a print laid over other content is not reported (give the prints their own box and look at the stills). |
| `cast` | pieces/cast.ts, pieces/figures.ts | `SIDE` · `HAIR` · `suit` · `figure` · `person` · `picture` · `bust` | People in side colours (§5.1). `SIDE` holds `ours`, `theirs` and `neutral`, each a `key` colour, the `ink` for text on it and a paler `soft`; the three keys run dark, middle, light. `suit(side, hair)` maps every colour the figures are drawn in to the colour it takes on that side; `figure(side, fig, hair?)` is a figure dressed by it, as an `Emoji`. `person({ x, y, size, side, fig, hair?, prop?, propSide?, mate?, at })` stands one of the three figures (`person`, `woman`, `man`) on the stage: (x, y) is the middle of the bottom edge of its 32-unit view box, `size` that box's height; the painted figure is centred on x, its lower edge `size` / 16 above y, and its contact shadow is centred on (x, y). Its pop starts at `at`. A `prop`, an `Emoji` (markup and the caller's recolour map), is held at the hip (`propSide` 1 or -1) and starts its pop 0.22 s after the figure; a `mate` starts a stagger after the figure, half behind it on the side away from the prop. Each part is hidden by visibility until its own pop. A person is a part: `el` and a paused `tl`, placed at 0 as `schedule().put` does. Its `box` is the painted figure, mate and prop with their 3 px outlines (the figures by their art as measured in Chrome, `FIGURE_ART` in figures.ts; the prop by its view box), contact shadows left out. `hop(tl, at)` is a 0.61 s hop of the figure and its prop on a group and a channel of their own, so it may go anywhere on any timeline, even across the pop, and hops add up. Outlines are 3 px, the paper's. `picture(emoji, h, outline?)` is a still `<svg>` exactly `h` px tall, outline included, as wide as the art. `bust(side, fig, hair, h)` is an `h` px square of a figure's head and shoulders, cut flat under the shoulders, its face 32/22 times as large as in `picture(figure(side, fig, hair), h)`. A picture and a bust 42 px tall (`lineBox(28)`) are 42 px wide: a one-line `paper.roster` entry and its picture column. The figures are Fluent Emoji (MIT, © Microsoft Corporation): each string is the markup the Iconify API serves for its icon; the licence text is `core/kit/assets/LICENSE-fluent-emoji.txt` and `core/LICENSES.md` registers them. A test pins each string's sha256, and that `suit` covers every colour in them. |
| `props` | pieces/props.ts | `frames` · `island` · `board` · `boardH` | Iso props on the kit's grid (`iso.ts`), in grid units. A scene that wants a w × d plate centred on stage point (cx, cy) calls `frames(cx, cy, u, w, d, h?)` and draws `isoScene(F, { plate: { ...plate, at }, items })` with its items built on `Fi`; `Fi` differs from `F` only in oy, by the plate's thickness (h, default 0.35, isoTile's own). `island(f, { x, y, w, d, h, drop?, material?, at })` is a slab standing on z = 0 of `f` (`drop` sinks it), drawn by `isoTile` with its stepped shadow and its settle-in at `at`. It hands back `f`, the grid of its own top face, and `P(x, y, z?)`, a point on that face: a board, a block or a person drawn on that grid stands on it. It means only what its material says. The default, `system`, has `--system-soft` on top and the blue down its sides; another colour name puts the colour on the sides and a pale mix of it and paper on top, so a person dressed in that colour still reads against it; concrete, paper, ground and triplets look as on any block. Until `at` it sits at opacity 0, which also hides the blocks inside (they set their own visibility, so a hidden ancestor would not). `board(ctx, f, { x, y, w, leg, rows, title, at })` draws a status board: an ink panel on two posts running along x, as tall as its entries need. What shows on it is an HTML page laid out flat and mapped onto the panel with `matrix(1, 0.5, 0, 1, 0, 0)` (determinant 1), so the 30 px heading is measured at 30 px by the deck's check; each entry of `rows` becomes a row holding a status dot in that colour and one ink bar at 26 %, the bars of neighbouring rows of different lengths. `boardH(rows)` is that page's height in px for a number of rows: it does not change with the grid unit and needs no board, so a scene can take it off a box before sizing the rest (`vignette.fit`). The board does not mount itself: the scene appends `body` (`g.kp-board`, SVG) and `face` (`div.kp-board-face`, HTML) to layers of its choosing, with `face`'s layer painted after `body`'s. `tl`, `box`, and for aiming paths and pills `at(u, v)` (page fractions to stage px), `rowV(i)` and `dot(i)` complete it. A row changes by calls that add channel tweens to any timeline: `notice(tl, i, at)` grows the row's amber mark (the system's own attention, §2) from its left edge over RISE.dur, and `settle(tl, i, at, to)` mixes the dot to `to` over RISE.dur, then takes the mark's opacity to 0 over BEAT.exit. Every redraw replays all of a row's calls in order of their start on the outermost timeline, to the microsecond, equal starts in call order; a notice that starts while a mark is still showing keeps its extent and brings its opacity back to 1. So the calls may sit on any step or nested timeline, before the board has come on too, and the row is a pure function of the seek. A title too long for the screen overflows its own box, where the check reports it. |
| `vignette` | pieces/vignette.ts | `fit` · `stage` · `finished` · `group` · `wrap` · `riseIn` · `EACH` | A picture shown complete that only comes on: most often the `art` scene beside a classic layout's text, or a scene that carries on a picture under `transition: cut`. `fit(box, span, max?)` is the frame `{ ox, oy, u }` at which a picture of extent `span` (grid units as the screen shows them: `w` the spread of x − y, `h` that of (x + y) / 2 − 1.15 z, `left` and `up` its reach left of and above the origin) is as large as `box` allows, centred, with u at most `max`. Only grid units scale with u: size people in units of u, and take px that do not scale (a board's panel, which carries its page, stands `props.boardH(rows)` px above the top of its posts) off the box before the call; a plate's shadow is part of the span (`PLATE_SHADOW`). `stage(root, size, cls)` appends four full-stage layers in paint order, `world` (SVG), `faces` (HTML), `actors` (SVG), `ui` (HTML), each with the class `kp-<layer>` and `<cls>-<layer>`. `finished(part)` takes a part with a paused, unplaced `tl` of its own (an island, a board, a person, a label, or a part made of several whose `tl` holds theirs) to the end of that timeline with events off, takes every tween out of it at any depth while the timelines nested in it stay attached, and gives the part a new empty `tl`, so placing it afterwards changes nothing; neither timeline is left on GSAP's root. It throws on a part whose timeline is already placed or repeats forever. What is added later on other timelines still plays from the finished state: a person's `hop`, a board's `notice` and `settle`. The emptied timeline's start moves to −end, so it ends at 0 on the clock a board orders by, and a row call made before finishing, on the part's timeline or on one nested in it, comes before every call on the slide, wherever at or after 0 on GSAP's root the slide's root starts. Four limits: a timeline from inside the part that the caller kept and places afterwards (the old `tl`, or a board's inside a part made of several) replays nothing, but its earlier row calls then start on the slide's clock and may come after the slide's own; a call made after finishing on such a timeline, left unplaced, is never played (after finishing, calls go on the slide's timelines); calls from two finishes of one board are not ordered among themselves, so a part is finished once; and a slide's root that starts below 0 on GSAP's root breaks the ordering, which a root seeked while it plays does and the deck's paused roots do not. Paper pieces have no `tl` and are not finished: they go into `riseIn` and enter by their own `show`. `group(layer, cls, ...els)` (SVG elements on an SVG layer) and `wrap(layer, cls, ...els)` (HTML elements or `<svg>` roots on an HTML layer, in a sizeless div at the layer's origin) put parts in a new container with the kit's entrance (`riser`, `rises`), hidden from that moment; only the container moves, and nothing is written on the parts. A piece with an entrance of its own (a paper piece, `diagram.pad`, `prints.lay`) never goes inside one, where it would stay hidden with no error: it goes to `riseIn` as it is. `riseIn(groups)` is one step and one hold: group i, one `Shown` or a list that starts together, is shown at 0.05 + i × `EACH` (0.14 s, wider than `RISE.each` because each group is a whole part of the picture, not a row), and the step ends `TAIL` after the last tween; it returns what `steps().done()` returns. Arithmetic only; the pieces deck's art scene, `core/test/fixtures/deck/pieces/scenes/vignette.ts`, is held inside its box at every art size. |
