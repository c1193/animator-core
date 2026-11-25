# animtool: narrating a deck

A narrated deck is a live deck (DECK.md) that a voice can speak. Its script holds one paragraph per hold; a narrate
run turns each paragraph into a short clip ahead of time; during the talk the deck window plays the clip of each hold
it lands on. The presenter picks who drives at any moment: themselves alone, their own presses with the voice
speaking, or the voice speaking and moving the deck on by itself.

This file is the manual: setting a deck up, the commands in the order a production runs them, the modes and keys,
the control room, credentials, cost, and the day of the talk. Two other files hold the rest, and this one does not
repeat them:
- **The method and its gates** (who drafts the script, when the owner rewrites it, the ear gate, the full listen):
  the shared voice stage, [voice.md](../../templates/stages/voice.md), which a template's playbook links at its
  script and voice stages.
- **The reference:** [DECK.md, Narration](DECK.md#narration): every `meta.narration` field, every error and warning
  of the script check, the rules file, what a narrate run keeps, drops and renames, and how present and serve mount
  the clips.

Truth lives in code; when this file and the code disagree, the code wins:
- settings, script, check, narrate, script page: `core/src/deck/narration/` (`config.ts`, `script.ts`, `check.ts`,
  `narrate.ts`, `script-edit.ts`)
- in the browser: the modes and their keys in `core/src/deck/narration/runtime/modes.ts`, the popup's panel in
  `core/src/deck/narration/runtime/panel.ts`, the clips in `core/src/deck/narration/runtime/player.ts`
- CLI: `anim deck --help`

## Set it up

Narration is one entry in deck.yaml's `meta`, a voice file and, when needed, a lexicon and a rules file beside it.
The three blocks below are the files of one small deck folder (with a clip at `media/booking.mp4`). A test writes
them into a folder, loads the deck and runs the script check on it, which finds nothing to report.

```yaml
# deck.yaml
meta:
  title: Garden water
  aspect: "16:9"
  lang: en
  narration:
    lang: en                          # the script is the slides' own notes
    voice: voice.yaml
    lexicon: narration-lexicon.yaml
slides:
  - id: welcome
    layout: statement
    text: One tap for 40 plots
    budget: 0.5
    notes: |-
      Hold 1: [warm] Welcome. Our 40 plots share a single tap.
      [calm] Here is how we take turns.
  - id: rota
    layout: bullets
    title: The watering rota
    build: each
    items:
      - Every plot has its own slot
      - The slots move on each week
    budget: 1
    notes: |-
      Hold 1: [calm] Every plot has its own slot to water.

      Hold 2: [calm] Each week, every slot moves on by one.
      (Point at the board by the gate.)
      [warm] So nobody keeps the hottest hour for long.

      Do not say: who asked for the change.
  - id: booking
    layout: video
    title: Booking a slot
    src: media/booking.mp4
    marks:
      - { t: 0, hold: true }
      - { t: 1, caption: Pick a free slot }
      - { t: 3.5, caption: The board shows it at once }
    budget: 1
    notes: |-
      Hold 1: [calm] This is how a plot holder books a slot in GardenBoard.

      Hold 2: [calm] They start from the week's table.
      (▸ Pick a free slot)
      [calm] One tap on a free slot books it.
      (▸ The board shows it at once)
      [warm] And the board by the gate shows it straight away.
```

```yaml
# voice.yaml: the fake voice, a test tone (no key, no cost), until the owner has rewritten the script
provider: fake
model: fake-tone
voice: tone
# A real voice takes the same fields. Its file belongs to the project or a private house pack, never to core:
# provider: elevenlabs           # or gemini
# model: <the model id>
# voice: <the voice id>
# style: <how to speak>          # gemini only
# options: { voice_settings: {} }   # the provider's own settings, sent as they are: pick them by ear
```

```yaml
# narration-lexicon.yaml: each term as written, mapped to the spelling the voice gets
GardenBoard: { say: Garden Board, why: written as one word it was read as one long name }
```

- **`lang`** says which notes are the script. Here it is `meta.lang`, so the script is the slides' own `notes`. For
  a talk spoken in another language than the slides, name that language's notes file in `meta.notes`
  (`notes: { th: notes.th.yaml }`) and set `lang: th`. The script is then that file, the presenter shows both
  languages (L switches), and the check compares each hold's figures and ids with the slide's own notes.
- **`voice`** left out means the fake voice, with a one-line notice. Keep it until the owner's rewrite: its tones try
  the mechanics of the deck (clips, modes, demo slides) and nothing is paid, but a tone is not speech, so its length
  times nothing. No voice id or voice setting is ever written into core.
- **`lexicon`** swaps whole terms only. The slide, the notes and the control room keep the written form.
- **`rules`** (not in the example) is the deck's own style for the script check: forbidden phrases, record ids, a
  filler word. Its format is in DECK.md, under "The script check".
- **`charsPerSec`** times a script until a real voice has made its clips, the fake voice's tones included. The script
  is timed with `anim deck script-check <deck.yaml> --times`. The default is a rough figure per language: measure the
  deck's own voice (characters said per second, with no tags, stage lines or spaces counted) and set it.
- `audio`, `processing` and `port` are in the table of [DECK.md, Narration](DECK.md#narration).

## The script

The script uses the notes format of [DECK.md, Present](DECK.md#present). What the voice does with it:

- **A `Hold N:` paragraph** (or `Hold N (label):`) is what the voice says at hold N of the slide. Every hold of the
  slide needs its paragraph, and none may go past them. A scene's holds are known only in the browser, so for a scene
  slide `anim deck check` is what compares them with the notes.
- **A tag opens every spoken line:** lower-case English in square brackets (`[calm]`, `[warm]`) that says how to say
  the line. Narration sends it to the voice with the line, as written, whatever the voice: choose a model that takes
  such directions (the video pipeline's list is `TAG_MODELS` in `core/src/tts/spoken.ts`), as another may read the
  tag out. The presenter hides it. A line with words and no tag stops every run: it is what a note about the whole
  slide becomes once the blank line that kept it apart from the hold is gone.
- **A line wholly in round brackets** is a stage direction for the presenter, never spoken.
- **A cue line** `(▸ <caption>)`, on a video slide only, splits the hold into blocks. The block after it is its own
  clip, which waits until that caption and its spotlight are on screen; while a block is still being said, the
  clip is held still before its next change. Cue lines give the marks' captions exactly, in order. Lines before the
  first cue line are spoken as soon as the hold starts.
- **Any other paragraph** (`Do not say: …`) is about the whole slide: shown to the presenter, never spoken.
- **A pause** comes from a new hold or a new cue block. The lines of one hold are a single take, so a line break adds
  none.
- **Figures** are written with the digits 0-9; a language's own digits are an error, because the voice is sent 0-9.

The owner's rewrite is recorded in the script file's header (the comment lines above its first entry; deck.yaml's
own header when the script is the slides' notes). A narrate run with a voice other than fake refuses until it is
there:

```text
# owner-rewrite: 2026-03-14
```

## From script to talk

From the animationTool root, in this order (`anim deck narrate` is short for `bun core/src/cli/anim.ts deck narrate`):

```
bun core/src/cli/anim.ts deck script-check project/<name>/deck.yaml --times
bun core/src/cli/anim.ts deck script-edit project/<name>/deck.yaml
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml --dry-run
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml --slide <id>,<id>
bun core/src/cli/anim.ts deck narrate project/<name>/deck.yaml
bun core/src/cli/anim.ts deck present project/<name>/deck.yaml
```

1. **Check the draft.** `anim deck script-check` prints each finding, then the totals: the script's Hold paragraphs,
   clips, minutes of speech and the characters a voice would be sent. With `--times` it adds a table per slide
   against its `budget`. Errors (exit 1) block every narrate run; warnings block nothing. A slide with no script yet
   is the one exception: a run that leaves it out only warns about it. Run the check after each edit of the script,
   the lexicon or a slide's holds.
2. **The owner rewrites.** `anim deck script-edit` serves a page at 127.0.0.1, by default on port 4175 (`--port N`
   picks another), and prints its address. The page has one box per slide and needs no audio. Save writes that slide
   back into the script file and checks it again; if the file changed under the page (the AI edited it), the save is
   refused and the newer text is shown under the box. Once every box is saved, the Rewrite done button puts today's
   owner-rewrite line in the header, unless a spoken line still holds a `<…>` placeholder of the starter script.
   Editing the file by hand works too, the line included.
3. **Count.** `anim deck narrate` with `--dry-run` sends and writes nothing. It lists each clip as new, from the
   speech cache or kept, with the characters to be sent. It also says when a real run would refuse for want of the
   owner-rewrite line, and still counts.
4. **Ear gate.** `anim deck narrate` with `--slide` voices only the slides named: a few that hold the hard cases.
   Open `listen.html` in the audio folder (`narration/<lang>/` by default) to hear every clip with its sentences.
   Words go in the lexicon, wording in the script, delivery in the voice settings; then voice the same slides again.
5. **Full run.** `anim deck narrate` alone voices the main slides; `--all` takes in the appendix as well. A clip
   already voiced from today's words is kept, so a second run sends only what changed.
6. **Present.** `anim deck present` builds the deck, then serves it with its clips at `voice/`. Open the
   `http://localhost:<port>/` it prints in Chrome on the same machine (`meta.narration.port`, else 4173). This
   is how a narrated deck is shown: its clips play only over http, so the build folder opened from disk is silent,
   and serve is for editing.

`anim deck narrate` with `--force` skips the owner-rewrite gate and nothing else. Use it only when the owner has
said so.

## The three modes and their keys

Who drives is a mode, and every page load of a narrated deck starts in MANUAL. Each key below works the same in the
deck window and in the presenter popup.

- **MANUAL:** you speak and you press, and the voice stays silent: the deck works as any deck does.
- **NARRATE (n):** you still press, and the voice speaks every hold the deck arrives at. Whatever hold is showing
  when n is pressed stays yours, with no clip.
- **AUTO (a):** the voice speaks each hold and then moves the deck on by itself, with a 0.6 s pause between two holds
  of one slide and 1 s before the next slide. Coming from MANUAL, the hold already showing stays yours and the deck
  moves on half a second later; coming from NARRATE, the voice first finishes the hold it is saying.

While a mode is on and the voice is silent, its key pressed again has the current hold spoken from its start.

**Taking over.** x (or Esc) fades the voice out within 0.15 s and gives the deck back to you in MANUAL, on the slide
you are on, and the control room puts a mark on the cut sentence. With the overview up or the screen black, Esc does
its usual job there and only x takes over. r hands back to the mode you left. When the deck is still on, or back on,
the hold that was cut, the cut sentence is said again from its first word after half a second of silence; on any
other hold the mode starts as it would from its own key.

**K** is the deck's own clip pause. On a video slide it also releases a clip that the voice is holding back.

**Opening the talk with the voice.** The first mode key fetches the list of clips, and a mode key pressed before that
list has arrived is dropped. So: press n and give it a moment; press n again, and the first hold is spoken; then a,
and the voice runs the deck.

**Where AUTO hands back.** AUTO never moves on from the final hold of the last main slide, from an appendix slide, or
during a black screen (B) or with the overview (O) up: it falls back to NARRATE there, and the note line gives the
reason. A key of yours that moves the deck makes it fall back the same way, and a sets it going again. On a hold with
no clip it may play, the note line says so and AUTO moves on after 1.5 s.

**Video slides.** In MANUAL a press plays the clip, as on any deck. With the voice on (NARRATE or AUTO), each cue block
of a hold begins once its caption and spotlight are fully on screen, and the clip waits for the voice: if it gets
within about 0.6 s of its next change while a block is still being said, it stops there until the block is done.
Both K (the mode stays) and x (you take over) let a waiting clip run on.

**Unlocking the sound.** Chrome holds a page silent until that page has had a key press. So each time the deck window
opens or reloads, give it one key press (P will do) before the voice is needed. A clip refused for this leaves the note
`sound blocked until the deck window gets a key press`, and is tried again at the deck window's next key.

**Reloading.** To reload the deck, use the browser's reload button (F5 and Ctrl/Cmd+R are blocked there). The page
comes back on the same hold, silent and in MANUAL: give the deck window a key press, reopen the presenter with P, then
choose n or a once more.

## The popup's control room

In a narrated deck the presenter popup (P) carries the control room at the head of its side panel. Its parts, in the
order they are drawn:

- **Mode:** MANUAL, NARRATE and AUTO with their keys; the one in force is lit.
- **Note line:** the one thing that needs you now, such as a hold with no clip, blocked sound or why AUTO handed back.
  A page opened from its folder, which cannot fetch clips, says `narration needs anim deck present`; a served page
  with no clips yet says `no clips here yet: anim deck narrate makes them`. A note about one clip is cleared once
  the next clip starts.
- **Stale:** shown while the hold being narrated has clips voiced from other words than the build holds. Those clips
  are not played, so the hold stays silent; the last paragraph of this file says how to clear it.
- **Volume:** the voice's level, 0 to 100, starting at 50. The browser stores it per address the deck is opened at
  (`localhost` and `127.0.0.1` count as two), so rehearse at the address you will present from.
- **Sentences:** the clip being played, one row per sentence, the one being said lit, so that you can cut in mid-clip
  and go on in your own words. A sentence cut by a takeover stays marked. Between holds the last clip stays up,
  every row done.
- **Keys:** a short legend.

A popup narrower than 900 px turns into one scrolling column: the mode, the note line and the Stale line stay pinned
along its bottom edge (a note line that only repeats the Stale line is left out there), and the sentence rows scroll
with the notes.

## Credentials

- Only `anim deck narrate` reads a key: with an `elevenlabs` or `gemini` voice, when some clip must be sent to the
  voice, and for `--quota`. A run with nothing to send needs no key; the fake voice never needs one.
- A key is a file at the animationTool root, `credential/.elevenlabs` or `credential/.gemini-key`, holding a line
  `API_KEY=<key>`. `ANIMTOOL_CREDENTIAL_DIR=<folder>` reads the files from that folder instead.
- A missing key stops the run before anything is made, naming the file it looked for.
- The script check, the script page, present and serve read no key, and the deck page never sees one: it fetches
  mp3s and a manifest, nothing else.
- A key is never printed, committed, or copied into a project.

## Cost

- **Count before paying:** `anim deck narrate` with `--dry-run`, every time.
- **An approved take is kept.** A clip whose mp3 and manifest entry match its words is never sent again, speech cache
  or not. The speech cache (`<deck dir>/cache/tts`) also returns any text the same voice has said before.
- **What costs a new take:** new words in a hold (that hold), a lexicon entry (every clip that uses the term), a
  changed tag (the tag is part of the text sent, with every voice), and new voice settings (every clip of the slides
  voiced). The voice stage's [Cost of re-voicing](../../templates/stages/voice.md#cost-of-re-voicing) says the same,
  except that a deck's narration sends its tags to every voice, so a tag edit is always new text.
- **New `processing`** remakes every clip of the slides voiced as well, but from the speech cache, which keys on the
  voice and the text alone: free while the cache holds the speech, paid only once it is gone (a fresh clone, a
  cleared cache).
- **The fake voice is free.** Rehearse the mechanics with it while the owner's rewrite is open. It times nothing, as a
  tone is not speech: the script is timed with `anim deck script-check <deck.yaml> --times`.
- **The account:** `anim deck narrate` with `--quota` prints the characters used this period on ElevenLabs.
- **Files:** mp3s the manifest no longer names move to `<deck dir>/cache/narration-old/`, outside git. The approved
  clips go in the project's own repo, as a take is never made exactly the same way twice. Core commits no narration
  audio.

## The day of the talk

**The presenting machine.**
- Judge the sound in Chrome on the machine you present from, not elsewhere: a browser in a virtual machine, a Linux
  subsystem or a remote session goes through another sound path, which can stutter where the room would not.
- `anim deck present` runs there, started after the last narrate run (which comes after the last change to the script
  or the lexicon), since it builds the deck as it starts.

**The two windows.**
- No window may ever cover the deck window whole: keep the popup beside it or on a second screen. Chrome can stop
  painting a window it takes to be hidden, and the audience then sees a frozen or blank deck while the clips lose
  their timing. On Windows, Chrome started with `--disable-features=CalculateNativeWinOcclusion` keeps painting it.
- Once the deck window is open, give it one key press so that its sound is unlocked.

**The meeting app.**
- Share only the deck window, with the computer's sound included: not the popup, not the whole screen.
- Notification sounds off, since the shared computer sound carries them as well.
- Headphones on, and your microphone muted whenever the voice speaks, or the call hears it twice.
- The volume set as in the rehearsal, judged as the audience hears it: a level that is right in the room can be too
  loud through a meeting app.

**When something slips mid-talk.**
- A demo clip and its voice drift apart: x, then step through the clip by hand.
- The deck window is reloaded: it comes back silent and in MANUAL, so give it a key press, then P, then n or a.

**A script fix on the day.** Voice the slide (`anim deck narrate` with `--slide <id>`), then stop present and start
it again without `--no-build`, so that the page is built from the new script. A narrate run that changed no words
(a clip that was missing, new voice settings) needs no restart: reload the deck page with the browser's reload
button, and it comes back on the same hold with the new clips.

**Stale** in the control room means the hold's clips and the build disagree, whichever of the two is newer: a clip
voiced from older words than the build, or from words newer than the build (narrate ran after present built). The
same two steps clear both: voice the slide, then restart present.
