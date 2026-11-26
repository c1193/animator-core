# Presentation playbook: from a brief to a presented deck

The method for a presentation made as a live deck: a pitch, a proposal defence, a talk. It says what to do in which
order, and where the owner says yes before the next stage starts. It is not the format manual: the deck format,
layouts, scenes, check and keys are in [DECK.md](../../skills/animtool/DECK.md) (its gallery deck shows every layout),
narration in [NARRATION.md](../../skills/animtool/NARRATION.md), the look in [STYLE.md](../../kit/STYLE.md), and the
script and voice method is the shared [voice stage](../stages/voice.md).

Reader: the next session, or an agent with a fresh context. Goal: the first pass reaches a quality the owner accepts,
and the changes after each gate stay small.

## Where things live

A project is its own private git repo at `project/<name>/`, ignored by core. Ask the owner the title and the slide
and speech languages first (many files carry them), then run, from the repo root like every command here,
`anim new presentation <name> --title <text> --lang <code> --speech <code>` (`--speech` only when it differs from the
slides'). It never runs git: `git init` there, then add the private remote named on `BRIEF.md`'s Project repo line.
Scenes import core only through the project's `scenes/core.ts`, a one-line re-export of the deck entry, so moving a
deck changes that line. Here, `anim <command>` is short for `bun core/src/cli/anim.ts <command>`.

| File | What it holds | Languages (labels, ids, section and form names, fixed values and tags are English in every file) |
|---|---|---|
| `BRIEF.md` | the brief's ranked must-answer questions, with the owner's answers | the question table in the owner's working language, in the register the brief records; section notes in English |
| `OUTLINE.md` | the content, slide by slide: the source of record (where it and deck.yaml disagree, the outline wins) | quoted screen text (Title, On screen) in the slide language; Say in the speech language; a picture or a move described, and the rest (Q&A prep, the coverage map, the change log), in the working language; the content rules as `BRIEF.md` has them; the notes to the builder in English |
| `STORYBOARD.md` | one text card per slide, backup slides too: what each key press shows | the "For the owner" note, the owner's part of each card (a picture or a move described), the proof points and the change log in the working language; quoted screen text in the slide language; the `Say now:` lines in the speech language; the Builder block and the notes to the builder in English |
| `RULINGS.md` | every decision, dated: the owner's, and the AI's on the owner's behalf | the owner's words as said; the rest in English |
| `PROGRESS.md` | the stage table, RESUME HERE, the WAKE-UP SUMMARY, open questions, core requests, a dated log | "Open with the owner" and the WAKE-UP SUMMARY in the working language; the rest in English |
| `DEMO-CONTRACT.md` | the rules for whoever builds the prototype a demo is recorded from (with no demo, delete it) | the language its builder reads |
| `deck.yaml` | the deck, owned by the lead: the session that dispatches the agents | slide text and notes in the slide language |
| `scenes/`, `dev-<scene>.yaml` | scene modules, and one dev deck per scene; `dev-look.yaml` is the look reference | as `deck.yaml` |
| `notes.<speech>.yaml` | the script in the speech language, when it differs from the slide language | the speech language, whole-slide notes included |
| `media/`, `out/` | demo clips and their marks; build and check output (ignored by git) | |

A private house pack (by convention `.workspace/house/`), when present, holds what stays the same across one owner's
decks: brand, voice, speaker note, script rules, lexicon. When one exists, its README is read at intake: it is the one
thing outside core and the project that a session is expected to read, and it is private, so nothing of it is copied
into core. Copy into the project only what the brief's House pack answers cover. A reference deck it names may be read
in place for look, composition and script quality; nothing from it or a client project goes into core, tools or the
deck. Core's own reference: `core/test/fixtures/deck/gallery/deck.yaml`.

**Two kinds of work.** A repeat (a new deck in a style that has a template) follows this playbook stage by stage. A
new style is R&D: build, test and fix until the owner accepts it, then graduate it into a template (generic code into
core). A lesson for every deck becomes a rule here, as a core change; a lesson for one deck stays in its `RULINGS.md`.

## 0. Pipeline at a glance

| # | Stage | Who | Output | Gate | Must not start before this gate | Rework it prevents |
|---|---|---|---|---|---|---|
| 1 | Brief intake | AI asks, owner answers | `BRIEF.md` (ranked, with what each answer affects), `RULINGS.md` opened, `PROGRESS.md` | every "before outline" question answered, Q0 included | outline | questions came in five batches over four days and reshaped slides already built; real screenshots asked for late were swapped in the night before |
| 2 | Outline | AI drafts; a read-only multi-angle check against the sources, then a recheck; owner reads slide by slide | `OUTLINE.md` "signed vN"; `DEMO-CONTRACT.md` issued at sign-off when there is a demo | slide-by-slide sign-off | storyboard, scenes, deck.yaml content | scenes and a full deck.yaml built from an unread outline were re-fitted from scratch; a misread answer became a rule that was withdrawn later |
| 3 | Look reference | AI: 2 to 4 sample slides (a scene, a data slide, a diagram) in the candidate look and face; the default look gets one sheet | `dev-look.yaml`, `out/check-look/contact.png`, a look ruling in `RULINGS.md` | owner verdict on pixels (may run alongside the outline with neutral content) | storyboard | a whole deck of plain slides was rejected on first sight; a face change after four scenes meant re-shooting them and retuning line heights |
| 4 | Storyboard | AI writes text cards, owner comments | `STORYBOARD.md` ok per card, the form that shows each proof point settled | owner ok | any scene code or deck.yaml content | scenes gained presses after they were built; a split slide took three agent runs because its picture rulings came mid-run |
| 5 | Build | the lead owns `deck.yaml`; one agent per scene on its own `dev-<scene>.yaml` | `deck.yaml`, `scenes/`, notes per hold, check 0 issues, `out/check/contact.png`, `out/check/deck.pdf` | check exits 0; the critic's pass on the stills, or the lead's own read after the owner's second no to a critic agent, named in the gate row; the owner's ok on the sheet; hold counts frozen | script | titles overlapped mid-transition; text was shrunk instead of cut; layout gaps were patched in the project instead of asked of core |
| 6 | Demo clips (optional) | prototype builder per `DEMO-CONTRACT.md`; AI records with `tools/demo-recorder` | clips and marks in `media/`, video slides | playback model agreed with the presenter before wiring; check clean | script lines for video slides | dozens of stop holds were replaced by play-through; clips had no lead-in; prototype text came out about 13 px on stage, so the clips went full bleed; a recording made on another OS was redone |
| 7 | Script | AI drafts the structure per hold; the owner rewrites it in their own speech | `notes.<speech>.yaml` (or the slides' notes), owner-rewritten | the owner's rewrite is done | any audio | the owner reworded holds after the full voice run: each was voiced twice and the edits landed the day before |
| 8 | Voice (narrated decks) | AI generates, owner listens | project voice settings, lexicon, clips | ear gate on about 4 slides, then the full run, then a full listen before the rehearsal (so by D-2) | rehearsal | approved clips were re-voiced after late word fixes; full-listen fixes landed on the last day |
| 9 | Rehearsal and freeze | owner on the presenting machine, through the real meeting app, with a second viewer; mode picked | result in `PROGRESS.md`, the built folder plus `out/check/deck.pdf` as fallback | rehearsal passed by D-2; freeze D-1 18:00; no code on the day | presenting | the freeze slipped to late commits on D-1; the rehearsal result was never written down |

- A gate is the owner's explicit yes, recorded in `RULINGS.md` with its date and the owner's words. Silence is not a
  yes. The owner answers in chat or in the file, and the AI writes the row, quoting the reply (stage 1's yes is the
  answers themselves). `PROGRESS.md` tracks each stage: its state, the date its gate passed, the path of the evidence.
- Only the look reference may run beside an earlier stage (the outline), with neutral content. Its sample scenes live
  in `dev-look.yaml` alone: the one exception to "no scene code before the storyboard".
- Stage 6 is skipped without a demo, and stage 8 is skipped for a deck the owner speaks (the script gate still holds).

## 1. Locked layer: do not re-decide per deck

- **The illustrated world:** paper on a cool table, ink outlines, hard offset shadows, one accent, characters and iso
  parts from the kit. The rules are [DECK.md, Look and type](../../skills/animtool/DECK.md#look-and-type) and
  [STYLE.md](../../kit/STYLE.md); this playbook does not repeat them.
- **The face:** the bundled one, with floors of 28 px for text and 2 px for rules, which hold over a screen share.
  Text that does not fit is cut, never shrunk.
- **Motion:** things build, one hero action per step; a camera move ends still; no bounce, spin or full-frame crossfade.
- **Form follows content.** The legend of outline and storyboard: scene (a picture telling a story across presses);
  `layout <name>` (any classic layout of DECK.md but video: title, statement, bullets, agenda, columns, stats, table,
  timeline, figure, end; bullets on at most 3 slides); diagram (a structure or a flow, drawn flat: paper cards as
  nodes, ink and amber connectors); clip (a recorded demo, `layout: video`); screenshot (real proof in a paper frame,
  as `layout: figure` or a framed print in a scene). Each slide has one form; a figure of real proof is a screenshot.
- **One icon set per deck,** with its licence file in the project.
- **Decided per deck,** not here: the outline, the theme tokens (brand colours), the slide and speech languages, the
  demo cases, the delivery mode, the voice.

## 2. Working rules

- **Gates and calls.** An ok on the whole covers what the owner saw, not your own calls. A call made for the owner,
  handed over or not, is one provisional row of `RULINGS.md`, with its cost if wrong. List those calls by name, each
  with the choice made, once per stage: in the first message that puts the stage's work before the owner, and a call
  made later in the next one, so no gate's yes comes before its list; `RULINGS.md` says when one becomes firm.
- **Quote back.** Before an ambiguous answer becomes a ruling, say in one line how you read it, and wait for the yes.
- **State of record:** git log plus `PROGRESS.md`, whose RESUME HERE (every repo, what is uncommitted, what runs in
  the background) lets a fresh session resume from the file alone. Dates and times come from the system clock.
- **One commit per task** in the project repo; commit or snapshot an approved piece before a risky change to it.
- **One writer per file:** the lead owns `deck.yaml`, a scene agent its scene file and `dev-<scene>.yaml`. Reference
  piece first, then fan out: the strongest model for composition and design, a cheaper one for listed fixes.
- **A critic reads pictures, not code:** a fresh agent ranks the stills, weakest first, and checks every crop for
  names, logos and faces. One fix round, then check again.
- **Paid calls** (voice, generation, agents): counts first, trial runs capped, nothing paid without the owner's yes.
- **Other repos are read-only** (a prototype's, a client's): requests go to their owner. Outputs stay in the project.
- **An unattended run** ends with a short WAKE-UP SUMMARY in `PROGRESS.md`: done, needs the owner's eyes or ears,
  needs a decision, not done.

## 3. Stage 1: Brief intake

Purpose: every answer that shapes the outline is known before the outline is written.

1. Read everything that came with the brief (the request, the tender or invitation, the sources), and the owner's
   past decks as "what I used before": a reference, not a look to match. `BRIEF.md` lists what came.
2. Write `BRIEF.md`: a ranked must-answer table (rank by the work a late answer would undo; each question "before
   outline" or "by stage N") that covers at least every section of the scaffold: the title, the occasion and
   presenting machine, the audience and its decision, the three languages and the owner's register, the delivery mode,
   the hard content rules, the sources of record, the real assets, paid calls (agents), the demo, the look, the house
   pack, the schedule, the project repo.
3. Ask in one round, in the owner's working language (the one the owner reads and answers in; until it is known, the
   language of the brief): every "before outline" question at once, most important first, each with a proposed
   default the owner can accept in one word. Ask for real assets now: original screenshots, not brochure crops.
4. Open `RULINGS.md` and `PROGRESS.md`. Once the brief rules out a demo, delete `DEMO-CONTRACT.md`; stage 6 is skipped.

Gate: every "before outline" question answered, Q0 included. The answers are the yes (a default once the owner accepts
it, an answer read from the sources once the owner confirms it); one `RULINGS.md` row dates the last. A question the
owner hands over counts as answered: the AI's choice is a provisional `RULINGS.md` row, and the gate row lists those
rows. Before it: no outline.

**Why this gate.** On an earlier deck the questions went out in five batches over four days. Each batch of answers
reshaped slides that were already built, and the real screenshots, asked for late, were swapped in the night before.

## 4. Stage 2: Outline

Purpose: the content, slide by slide, signed off before anything is drawn.

1. Draft `OUTLINE.md`: a status banner (version, signed off by whom and when); who reads what; the content rules
   ([§12](#12-content-rules)) and the brief's hard rules; a time table with a running clock against the slot. Then one
   block per slide, `### NN · id · m:ss · form`: title, on screen and say (one line per hold each), don't say, source,
   changed from. Then the backup slides, a coverage map (never on screen), the check findings and a change log.
2. Optional, offline: Q&A prep from the sources (★: an answer in no source); never on screen or in the presenter.
3. Verify before the owner reads it, read-only, one angle at a time: every requirement covered; every figure, date and
   name against its source; claims that overreach ([§12](#12-content-rules)); names that must not appear; how the
   audience will read it. Each finding ({slide, severity, claim, evidence, suggestion}) goes in Check findings and is
   rechecked before it is applied. With the owner's yes to agents, one agent runs each angle and a second agent
   rechecks its findings. Without that yes, the lead runs every angle and the recheck itself, one after the other, and
   writes so under the version. Findings that need the owner make one decision list in `PROGRESS.md`.
4. The owner reads slide by slide. Each change goes into the outline with a new version and a change-log line.
5. At sign-off, when there is a demo, issue `DEMO-CONTRACT.md` to whoever builds the prototype (stage 6).

Gate: the owner's sign-off, slide by slide, backup slides included (`signed vN <date>: 01 ok, …`), in the banner and
one `RULINGS.md` row. The banner's version line is copied as it stands into the storyboard header and `PROGRESS.md`.
Before it: no storyboard, no scenes, no deck.yaml content (look samples and core requests aside).

**Why this gate.** On an earlier deck, scenes and a full deck.yaml built from an outline the owner had not read were
re-fitted from scratch after sign-off. And a misread answer became a content rule, later withdrawn: quote back.

## 5. Stage 3: Look reference

Purpose: the owner judges the look on real pixels before it is applied to a whole deck.

1. Build 2 to 4 sample slides in `dev-look.yaml`: one scene, one data slide, one diagram, in the candidate look, face
   and theme. With the default world and no brand, one sheet is enough: the starter `dev-look.yaml`, checked as is.
2. Brand colours go into a theme of deck tokens ([DECK.md, Look and type](../../skills/animtool/DECK.md#look-and-type));
   take them from the house pack when the deck is in its name.
3. `anim deck check project/<name>/dev-look.yaml --out project/<name>/out/check-look` until it exits 0 (its own
   folder, so a full check never overwrites the look sheet). Read `out/check-look/contact.png` and the stills
   yourself first, then show the owner the sheet and two or three stills.
4. Record the verdict as one line in `RULINGS.md`. The storyboard cites `dev-look.yaml` as its look reference.
5. An owner who declines samples still gets the sheet: check the starter `dev-look.yaml` as it is (no build work) and
   send its sheet with the outline. The decline in words is a choice row in `RULINGS.md`, not the verdict.

Gate: the owner's verdict on the pixels, the default look's sheet included; it passes on the owner's yes in reply
to the sheet. A reply given without seeing it is no verdict, and the stage waits. Before it: no storyboard. After it,
a new face or look re-shoots every scene.

**Why this gate.** On an earlier deck a full deck of plain classic slides was built before the owner saw any of it,
and it was rejected at first sight as an ordinary slide template. Later the face changed when four scenes existed:
every scene was shot again and its line heights retuned, because a face changes every text measurement.

## 6. Stage 4: Storyboard

Purpose: the owner sees, in words, what every key press will show, before any scene is built.

`STORYBOARD.md` holds text cards only, one per slide (backup slides too, their `m:ss` written `backup`), no pictures.
Its header copies the outline's version line, and names the look reference, the form counts (scene, layout, diagram,
clip, screenshot; bullets on at most 3 slides) and the status (draft, or signed with a date). Each card has two parts:

- **For the owner,** in the owner's working language (a hold that describes a picture or a move describes it in that
  language too; quoted on-screen text stays in the slide language; ids, form names and labels stay in English): the
  slide (number, id, minutes, form), the idea in one line, one plain line per hold (what the audience sees after that
  press), any open question and its answer, and `Owner: [ ] ok [ ] change: …`.
- **For the builder, under it, in English:** the moves per hold (a camera move ends still), the assets (which real
  screenshot and what to crop, icons, or a stand-in named in a manifest), what it reuses (slide X's picture, with
  `transition: cut`, or new) and the cost (S, M, L).

Write every card from the signed outline, settle for each proof point the form that shows it (the form on its slide's
card) and ask for missing originals now. Revise on the owner's comments until every card is ticked: the AI ticks for
the owner and writes one `RULINGS.md` row per review, quoting the reply and naming the cards. A change to screen text or
say makes a new outline version: the revised card quotes a new say (`Say now:`), and the owner's tick signs that slide.

Gate: the owner's ok on every card; the review row that leaves every card ticked is the gate row. Before it: no scene
code (the look samples aside), no deck.yaml content.

**Why this gate.** On an earlier deck the presses were not agreed before the scenes were built, so scenes gained
presses and their notes were redone; a split slide took three agent runs, as its picture rulings came mid-build.

## 7. Stage 5: Build

Purpose: a check-clean deck that matches the storyboard, with notes for every hold.

1. The lead writes `deck.yaml` from the outline and the storyboard: classic layouts as in DECK.md (the gallery deck
   shows each one), scene slides wired, one `Hold N:` notes paragraph per hold in press order, from the outline's say
   and don't say. These notes are placeholders (what each hold must say) that the stage 7 draft replaces.
2. The reference scene first: the hardest one, on its own `dev-<scene>.yaml`, judged on its stills. Then one agent
   per remaining scene, in parallel, each on its own scene file and dev deck, with the reference scene as the bar
   (with no yes to agents in the brief, the lead builds them itself, in turn, which is slower).
3. Each agent checks into its own folder, so parallel runs never remove each other's stills:
   `anim deck check project/<name>/dev-<scene>.yaml --out project/<name>/out/check-<scene>`; exit 0, then its stills.
4. The full check, `anim deck check project/<name>/deck.yaml`. Exit 0 is not enough: read `out/check/contact.png`,
   then the stills of every slide that changed ([DECK.md, Check](../../skills/animtool/DECK.md#check)). Warnings count
   too: notes that do not match the holds are fixed now.
5. A critic with a fresh context reads the last hold of every main slide, names the weakest three, and checks crops
   for names first. One fix round. It is an agent: with no yes to agents in the brief, ask for this one run now; on a
   second no, the lead reads the stills itself and the gate row says so, at the cost of a fresh eye.
6. The owner reviews `out/check/contact.png`, `out/check/deck.pdf` and any still they ask for. For editing,
   `anim deck serve project/<name>/deck.yaml` rebuilds and reloads on every change.
7. Freeze the hold counts: from here a press added or removed changes the script.

A gap in core (a layout too small for the content, a false issue, a missing piece) is a [core request](#16-engine-gaps).

Gate: check exits 0; the critic's pass, or the lead's own read after the owner's second no to a critic agent, named in
the gate row; the owner's ok on the sheet; holds frozen. Before it: no script.

**Why this gate.** On an earlier deck two titles overlapped mid-transition, text was shrunk instead of cut, and
layout gaps were patched in the project instead of asked of core: each came back as rework after the owner's review.

## 8. Stage 6: Demo clips (optional)

Purpose: a demo that plays in the deck as recorded clips, when the brief has one.

1. `DEMO-CONTRACT.md`, issued at outline sign-off, gives the prototype's builder the recording rules and the cases
   (their format is in `tools/demo-recorder/README.md`).
2. Agree the playback model with the presenter before wiring: a stop at every step, or a wait on the first frame (an
   intro card says what will play) and one press that plays the case to its result; captions name each spotlight.
3. Record into the project's `media/` with `tools/demo-recorder`, the recorder's today set to the prototype's
   ([DECK.md, Clips from the demo recorder](../../skills/animtool/DECK.md#clips-from-the-demo-recorder)).
4. Wire each case as a video slide ([DECK.md, Video slides](../../skills/animtool/DECK.md#video-slides-layout-video)).
   Choose the frame on a still. In a frame, prototype UI shows at about half size, which is often too small to read;
   then try `frame: bleed`, which fills the stage.
5. Check clean, read every hold still, and play each clip once in a real browser.
6. Put a still of each case's result in the appendix, ready if a clip fails on the day.

Gate: the playback model agreed with the presenter, check clean, the owner has seen the demo frames. Before it: no
script lines for the video slides.

**Why this gate.** On an earlier deck the first wiring stopped at every step: dozens of holds, too many to remember,
all replaced by play-through. The clips had no lead-in, so the audience could not tell what was about to play; the
prototype's text came out about 13 px on the stage, so the clips went full bleed; and a recording made on another
operating system broke lines unlike the reviewed frames and was made again.

## 9. Stage 7: Script

Purpose: a script in the owner's own words before any audio (a real voice) exists. The method is in
[the voice stage, Script for the ear](../stages/voice.md#script-for-the-ear), the format in
[NARRATION.md, The script](../../skills/animtool/NARRATION.md#the-script).

1. The holds are frozen (stage 5). After any scene change, `anim deck check` runs before narrate: a scene's holds are
   counted in the browser, so when the script is the slides' own notes, only the check sees a press gained or lost.
   The script is those notes, or `notes.<speech>.yaml` for another speech language.
2. Narration goes on in every deck, the one its owner speaks included: switch on the scaffold's commented
   `meta.narration` in `deck.yaml`, because `anim deck script-check` needs it (it exits 2 without it). It starts on the
   fake voice, a free test tone that tries the mechanics; a tone is not audio in the gates' sense, and it times
   nothing. For a narrated deck: the voice settings are part of every clip's name, so the real voice renames them all.
3. When the brief says the house pack's owner speaks the deck, live or in its voice, copy the pack's script rules into
   the project, named on the `rules:` line of `meta.narration` (for a narrated deck its lexicon too, on the `lexicon:`
   line), and read its speaker note first.
4. The AI drafts the structure per hold, in press order, from the outline's say and don't say: broad, round figures,
   one idea per hold, within the slide's minutes, a `[tag]` opening every spoken line (the starter notes have none on
   purpose: a deck without narration shows its notes as written). Narration stops on an untagged line and names its
   hold; a cue line `(▸ …)` off a video slide would be dropped like a stage line, so the check calls it an error.
5. `anim deck script-check project/<name>/deck.yaml --times` until no error is left (a starter `<…>` placeholder in a
   spoken line is one); it times each slide against its budget.
6. The owner rewrites it in their own words on the script page, `anim deck script-edit project/<name>/deck.yaml`, or
   in the file. Their wording stands: mismatches with the slide or the sources are reported once, never corrected back.

Gate: the owner's rewrite is done. Rewrite done on the script page writes `# owner-rewrite: <date>` into the script
file's header (or the owner has the line added by hand). For a narrated deck that line is the gate: `anim deck narrate`
refuses a real voice without it, and the owner's words go into `RULINGS.md` too. Before it: no audio, not even a
sample clip.

**A deck the owner speaks** runs these steps on the fake voice and keeps narration on to the end: its spoken lines
carry tags too (the presenter hides them), and its popup shows the narration's control room in MANUAL. Rewrite done
writes the header line too, but no real voice ever reads it: the gate is the `RULINGS.md` row, the owner's words quoted.

**Why this gate.** On an earlier deck the owner reworded holds in their own words only after the full voice run.
Every reworded hold was voiced twice, approved takes were thrown away, and the edits landed the day before the talk.

## 10. Stage 8: Voice (narrated decks)

Purpose: every hold voiced and approved by ear before rehearsal. Method: [the voice stage](../stages/voice.md);
commands: [NARRATION.md](../../skills/animtool/NARRATION.md#from-script-to-talk). Gates, each ok in `RULINGS.md`:

1. `meta.narration` names the voice settings and lexicon (a house pack's if it applies); A/B clips need an open setting.
2. Counts first: `anim deck narrate project/<name>/deck.yaml --dry-run` sends nothing; the owner sees the clips and
   characters before paying. Every slide in a run needs a script; one outside the run only gets a warning.
3. The ear gate on about 4 slides, `anim deck narrate project/<name>/deck.yaml --slide <id>,<id>`, heard on the
   audio folder's `listen.html`: words fixed, the owner's ok.
4. The full run, `anim deck narrate project/<name>/deck.yaml` (the main slides; `--all` adds the appendix, so that a
   scripted appendix keeps no clip of the fake voice): every hold has its clip within its minutes.
5. The full listen, in order with the slides, before the rehearsal, so by D-2 at the latest. No rehearsal before it.

**Why this gate.** On an earlier deck words were fixed after the full run, so approved clips were voiced again; and
the full listen happened on the last day, so its fixes landed after the planned freeze.

## 11. Stage 9: Rehearsal and freeze

Purpose: the deck works on the machine it is presented from, through the real meeting app, before the day.

1. A deck the owner speaks is built with `anim deck build project/<name>/deck.yaml` and presented from the built
   folder, never from serve ([DECK.md, Present](../../skills/animtool/DECK.md#present)). A narrated deck is presented
   with `anim deck present project/<name>/deck.yaml` on the presenting machine, after the last narrate run.
2. Rehearse there, in a real call, with a second viewer on another device: every slide once at full speed; the
   presenter window (P) and fullscreen (F); each demo slide played through, then the reload check after it
   ([DECK.md, Present](../../skills/animtool/DECK.md#present)).
3. Pick the [delivery mode](../../skills/animtool/NARRATION.md#the-three-modes-and-their-keys) and rehearse in it, a
   takeover included, the popup's [control room](../../skills/animtool/NARRATION.md#the-popups-control-room) in view.
4. The [day of the talk](../../skills/animtool/NARRATION.md#the-day-of-the-talk), tried here: the deck window never
   fully covered (Chrome may stop drawing it); a key press in it before any sound; notification sounds off; only that
   window shared, with the computer's sound, its level judged as the audience hears it
   ([voice stage, Full listen](../stages/voice.md#full-listen-before-the-rehearsal)). A script fix on the day is
   `anim deck narrate` with `--slide <id>`, then a restart of `anim deck present` without `--no-build`.
5. Record the result in `PROGRESS.md`: what was tried, on which build, what broke, what was fixed.
6. Freeze at D-1 18:00. After it: no code, only the text fixes the owner asks for. `PROGRESS.md` names one canonical
   build and one way to start it, with `out/check/deck.pdf` and a known-good build folder as fallbacks. A narrated
   deck's build folder, opened from disk, plays silent: its clips play only over http.

Gate: rehearsal passed by D-2; freeze at D-1 18:00; no code on the day. Before it: no presenting to an audience.

**Why this gate.** On an earlier deck the freeze slipped: commits landed late on D-1, and two builds with different
features ran at once until one was named canonical. The rehearsal result was never written down, so nobody could say
which build had been tried.

## 12. Content rules

- **A story, not the tender's structure.** No requirement, section or row ids on screen; the coverage map keeps them.
- **About 45 words at most on a main slide.** The rest goes to the notes and the backup slides. One idea per slide; a
  slide that is too dense splits in two.
- **Proof is a real screenshot in a frame:** an original from the owner, cropped of the logos, faces, names and
  domains that may not appear. Illustration alone reads as unreal where the claim is "this exists": pair it with the
  real picture, or use a diagram for a structure.
- **Truthful and sourced.** Keep delivered, in use, planned and proposed apart. Every figure has its source in the
  outline; an AI inference is flagged for the owner, never shown as fact.
- **Names** of clients, references and people appear only as the brief's rules allow; demo data uses invented ones.
- **Numbers:** one headline number per point on screen; the exact figures go to the backup slides.

## 13. Outside the template

Live Q&A layers (an answering agent, a listening layer) are outside this template: a project's own R&D.

## 14. Verify checklists

- **Before each owner review:** check exits 0 with no warnings; you have read the sheet and the stills of what changed;
  one short list goes with it (what changed, open questions ranked, and the provisional calls of `RULINGS.md` not yet
  listed in this stage, by name, each with its choice); no client content has left the project.
- **On D-1:** the build comes from the frozen commit; every repo is pushed to its private remote; the full check exits
  0 on the presenting machine, its sheet read; the rehearsal result and the start procedure (commands, keys,
  fallbacks) are in `PROGRESS.md`. For a narrated deck, the full listen is done and no hold can show stale: the dry
  run `anim deck narrate project/<name>/deck.yaml --dry-run` (add `--all` when the appendix is voiced) counts every
  clip as an approved take kept, with 0 to send, 0 from the speech cache and 0 entries rebuilt from their mp3; and
  `anim deck present` was started after the last narrate run.

## 15. Pitfalls

The engine's own are in [DECK.md, Check](../../skills/animtool/DECK.md#check) and
[DECK.md, Present](../../skills/animtool/DECK.md#present). The ones that cost most:
- shrinking text to fit (cut it; DECK.md's layout table says what fits), and taking exit 0 as done (stage 5);
- presenting from serve, and covering the deck window whole (stage 9);
- checking only on another operating system: text can render and break differently on the presenting machine;
- a two-line title on a scene that uses the title's second line for its picture: keep it to one line.

## 16. Engine gaps

When core cannot do what a slide needs, write it under "Core requests" in `PROGRESS.md`: the slide, what is needed,
the workaround and its cost. The owner decides whether it is pulled into core before the deck. Never patch around it
in the project: no copied engine code, no theme that overrides a layout's internals, no edited build output.
