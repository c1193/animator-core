# Voice stage: script for the ear, then the voice

A stage shared by every template whose output speaks. It is written once here and linked from each template's
playbook. This file is the method: the order, the gates and what to check. The file formats and the commands are
the narration tools' own: for a live deck, [NARRATION.md](../../skills/animtool/NARRATION.md) is the manual, and
your template's playbook names the commands at its script and voice stages.

Reader: a session at the script or voice stage, with a fresh context. Goal: the owner hears their own words in the
first full run, and a late fix costs a few clips, not a re-voice.

## Order and gates

| # | Step | Gate | Must not exist before the gate |
|---|---|---|---|
| 1 | Script for the ear: the AI drafts, the owner rewrites | the owner says the rewrite is done (a live deck records it in the script file's header) | any real voice, not even a sample clip |
| 2 | Voice settings and lexicon in the project | settings copied (or marked open for A/B), lexicon started | the ear-gate clips |
| 3 | A/B on short clips (only when a setting is open) | the owner's pick by ear | the ear-gate clips |
| 4 | Ear gate on about 4 slides | the owner's ok, words fixed | the full run |
| 5 | Full run | every hold has its clip within time, re-voiced clips listed | the full listen |
| 6 | Full listen, with the slides, before the rehearsal | the owner's ok | the rehearsal |

Steps 1 and 2 run side by side: the house pack's voice side is copied when it applies (below), the speaker note
read and the lexicon started before drafting. Step 3's short A/B clips, made after the owner's rewrite, are the only
real-voice clips allowed before the ear gate (the fake voice's test tone is not audio, below).

A gate held by the owner is an explicit yes, recorded with its date in RULINGS.md. On a live deck the script gate is
also written into the script file (below): that line is what the narration tools check.

**Audio, in this stage,** means a real voice: before the owner's rewrite no real voice is generated, not even a
sample clip. The fake voice's test tone is not audio in this sense. It costs nothing and is used only to try the
mechanics (clips, modes, demo slides); it does not time a script either, since a tone is not speech (the script
check does: Within time, below).

## Script for the ear

The AI drafts the structure, one block per hold, in press order: what the listener must take from this hold, said
in the order the screen reveals it. The draft is a structure, not prose to polish: the owner replaces its wording.

- **Broad, with round figures.** The exact figure, id or long name stays on the slide; the voice says the round one.
  Never read a list, a table or a count row by row: say one headline number.
- **One idea per hold.** The line explains what the screen shows; it does not read the slide out. No lines about
  what is not shown or not covered.
- **Live speech, not a text read aloud.** Short breath groups, connectives between clauses, plain everyday words
  over jargon. A polished written script sounds like someone reading a script.
- **Within time.** Before any real voice, estimate the speech time from the voice's characters per second against
  the outline's minutes for the slide; for a live deck, `anim deck script-check <deck.yaml> --times` prints it per
  slide. Cut words; never plan on speaking faster.
- **Delivery directions** (tags such as `[calm]`) say how a line is spoken. In a live deck's script every spoken
  line opens with one, and narration sends it with the line to whatever voice the deck uses, so pick a model that
  takes such directions. The video pipeline differs: it sends tags only to the models listed in
  `core/src/tts/spoken.ts` and drops them for the rest. Keep tags plain words about manner; one that reads like a
  phrase can be spoken aloud. Flatness is a voice setting, not a tag (see A/B below).
- **Pauses** come from a gap between clips: a new hold, or a cue block on a video slide (the part of its script
  that waits on a caption). A line break inside a hold is joined into the same take, and a pause tag was mostly
  ignored in a measured test.
- **A speaker's own pattern.** When the voice should sound like a particular person, draft from a note of how that
  person talks: made from a recording of them speaking unscripted, transcribed, with their connectives, particles
  and fillers counted. The note lives in the project or a private house pack, never in core.

The owner then rewrites the draft in their own words on the text-first script page (for a live deck,
`anim deck script-edit <deck.yaml>`), or in the file itself.

- **The owner's wording stands.** When it no longer matches the slide or the sources (a rounded figure, a dropped
  detail, a softer commitment), report each mismatch once, as one list, and leave it. Never correct it back to the
  source and never polish it again.
- **The gate:** the owner says the rewrite is done. On a live deck that is recorded as a line in the script file's
  header, `# owner-rewrite: <date>`: the script page's Rewrite done action writes it, once every box is saved and
  no placeholder of the starter script is left, or the owner has it added by hand. `anim deck narrate` refuses a
  real voice while the line is missing. The owner's words go into RULINGS.md as well. For a narrated deck the header
  line is the gate, and only then is a real voice used: no sample clip of a draft line, no test take. For a deck its
  owner speaks, where no real voice is ever used, your template's playbook names the gate.
- **The holds freeze with it.** A scene that gains or loses a press after the script exists puts the script out of
  step. Fix the script, and have the owner read the changed hold, before it is voiced.

Why this gate: on an earlier deck the owner reworded holds in their own words only after the full run. Every
reworded hold was paid for twice, its approved take was thrown away, and the edits landed the day before the talk.

## Where voice settings live

Never in core: no voice id, model pick, clone or stability value, speaker note or client term goes into a core
file (the publish guard checks every published file). They live in one of two places:

- the project's own config, in the project's private repo: for a live deck, a voice file, a narration lexicon and
  a rules file beside deck.yaml, which its `meta.narration` names (`voice`, `lexicon`, `rules`);
- a private house pack: one folder outside core, in a private repo (by convention `.workspace/house/`), that holds
  what stays the same across decks: the voice settings, the script rules, the narration lexicon, the speaker note
  and the brand.

When a house pack is present, read its README first. It holds one owner's settings, so it applies only to a deck
that owner speaks, live or in the pack's voice, which the brief settles at intake. Then, at the start of this stage,
copy its script rules into the project and read its speaker note before drafting; for a narrated deck, copy its
voice settings and lexicon too (no tool reads them in a deck nobody narrates). Otherwise the project starts settings
of its own. The brand goes in at the look stage, not here.

## Lexicon from day one

The lexicon maps a written term to the text the voice is sent. The written form stays everywhere the eye sees it
(slide, notes, captions); only the spoken form changes.

- **Whole terms only.** An entry never rewrites a piece of a longer word.
- **Start it with the script, not after the full run.** Put in the house pack's terms (when it applies), then go
  through the outline's terms (product names, abbreviations, foreign words) and decide each one on purpose: keep it
  as written, respell it, or say a speech-language word instead. An entry added once real clips exist means a new
  take of each clip that says the term.
- **Respell on evidence.** Add an entry for a reading that is known or heard to be wrong. Many foreign terms,
  numbers and dates read right with no entry.
- **Typical entries:** a product name the voice stresses wrongly; an abbreviation the audience says as a word (send
  the word); a short month or unit the voice reads as another word (spell it out); an English plural the voice
  mangles (send the singular); a status word it garbles (a speech-language word instead).
- **Script edits, not entries:** an abbreviation the audience may not know is said in full on its first mention and
  short after that (an entry cannot tell a first mention). One spoken form per name for the whole deck: the name the
  audience itself uses, not a short form it never says.
- **The ear judges pronunciation.** Speech-to-text writes a term as it is spelled, whatever the voice said, and
  hears no tone or accent. A word the owner flagged is confirmed by the owner's ear, in its sentence.
- **One rule, everywhere.** When the owner fixes one word, ask whether the same rule holds for similar words, and
  apply it across the script at once.

## A/B on short clips, by ear

Only when a setting is open: a new voice, a new model, or the owner says the voice sounds wrong. Clips are made from
the rewritten script, never from the draft.

- Short clips of the same passage, one setting changed per clip, named by what changed.
- The owner picks by ear. The owner's words go into RULINGS.md as said, with the clip picked.
- **Measure to turn a word into a parameter.** "Flatter", "less performed", "too loud", "too fast": measure the
  clips against a sample of the owner's real speech (median pitch and pitch spread in semitones from a pitch
  tracker, loudness in LUFS, speech rate in characters per second). Find the setting that moves that number on one
  passage, then offer two or three values for the owner's ear. In one measured case neither the delivery tags nor the
  stability setting moved the pitch, and the setting for how strongly the voice clone is applied did. The
  measurement narrows the choice; the ear decides.
- The chosen values go into the project config, or the house pack when they hold for every deck.

## Ear gate on about 4 slides

Before the full run, voice about 4 slides that cover the hard cases: the opening, a slide with figures, the slide
densest in foreign terms or names, and a video slide if there is one.

- The owner listens on their own machine; a live deck's narration writes a listen page beside its clips that plays
  each one with its sentences. Collect every point in one round: words, names, delivery, fillers, length, loudness.
- Fix words in the lexicon, wording in the script (the rewrite rules above still hold), delivery in the settings.
  Then give the owner the changed words in their sentences, as a short list, not the whole set again.
- The owner's ok is the go for the full run, recorded in RULINGS.md.

Why this gate: a word fixed after the full run re-voices every clip that holds it; at 4 slides it costs a few
clips. On an earlier deck most points at this gate were foreign words read oddly, and each rule then held across
the whole deck.

## Full run

- Before paying, show the counts: clips and characters to be voiced, and the approved clips that would be voiced
  again. For a live deck, `anim deck narrate <deck.yaml> --dry-run` prints them and sends nothing.
- One writer at a time: no full run while the script or the lexicon is being edited.
- The gate: every hold has its clip, and the spoken time fits the slide's minutes.
- Aids, when the project has them: a speech-to-text round trip that looks for every number and id the script says
  (weak on pronunciation, see the lexicon), a search for a tag spoken aloud, and a flag on clips far from the median
  pitch. They point the owner's ear at a clip; they never replace it.
- Hand the owner a list: re-voiced approved clips, flagged clips, and the words only the owner's ear can settle.
- Keep the approved audio. A take is not reproducible: with a low stability setting, the same text voiced again is
  a different read. Back up the audio of a presented deck outside git; core never commits narration audio.

## Full listen, before the rehearsal

The owner listens to the whole narration in order, with the slides, before the rehearsal, so that its fixes are in
the build that is rehearsed; your template's playbook dates the rehearsal. Fixes found here go through the same
steps: script or lexicon, the changed clips only, the owner's ear on the changed clips. Loudness is judged where the
audience hears it: a level that sounds right in the room can be too loud through the meeting app, and the fix is
the playback volume, not the files.

Why this gate: on an earlier deck the full listen happened on the last day, so its fixes and re-voices landed after
the planned freeze.

## Cost of re-voicing

Core's voice cache (`core/src/tts/cache.ts`) keys a take by the exact text sent, the lexicon applied, plus the voice
fields: provider, model, voice, style and options. A live deck's narration also names each clip after that text, the
voice and the processing, and keeps a clip whose name still fits. So:

- a changed line pays for that line only;
- a lexicon entry, new or changed, alters the text sent in each clip where its term stands, and every one of those
  clips becomes a new take; that is why entries are settled at the ear gate, while few clips exist;
- in a live deck's narration a tag is sent with its line, so a tag edit is new text and a new take. Only the video
  pipeline drops tags, for a model outside its list in `core/src/tts/spoken.ts`; there a tag edit voices nothing new;
- a change to any voice setting, the move from the fake voice to the real one included, renames every clip: each is
  voiced again when its slide is, and a run keeps the old clips of the slides it leaves out, so the full run with
  the final voice takes in every narrated slide;
- a retake of a bad clip needs a change to the text sent, since the same text returns the cached take. Changing one
  plain tag is the usual way where tags are sent; elsewhere the words must change, and the owner picks or approves
  that change: the owner's wording stands.

Every fix that lands before the full run costs nothing or a few clips; that is why the gates come in this order.
Re-voiced approved clips always go back to the owner's ear as a list.

## Speech-language notes

The slide language and the speech language can differ; the voice speaks the speech language, also for text that
is on screen in another one. Rules that depend on the speech language are below, one subsection per language. For
a live deck, `anim deck script-check <deck.yaml>` applies the checks core has for the speech language (`en`, `th`);
any other language gets the generic checks, with a one-line notice.

### Thai

- **No `...` in spoken text.** After a word it makes the voice trail off in an overacted, sad tone. A pause comes
  from a gap between clips, not from a line break.
- **Spacing changes the reading.** A title written against a name can be read as one longer word: put a space
  between them (`คุณ สมศรี`, not `คุณสมศรี`).
- **On-screen English is said in Thai.** A whole English sentence inside Thai narration comes out in an English
  accent and sounds odd: say it in Thai and let the slide keep the English. A single English term is fine.
- **Fillers are sparse.** A filler (`เอ่อ`) never sits in a sentence with a number or a commitment. Where else and
  how often is the speaker note's call.
