# Brief: {{title}}

Stage 1 of the [playbook](../../core/templates/presentation/PLAYBOOK.md#3-stage-1-brief-intake). Read everything that
came with the brief first: the request, the tender or invitation, the sources, and the owner's past decks as "what I
used before" (a reference, not a look to match). Then ask every "before outline" question in one round, in the
owner's working language (see Languages), most important first, each with a default the owner can accept in one word.

Gate: every "before outline" question has an answer, Q0 included. Before it, no outline. The answers are the gate's
yes: a default counts once the owner has accepted it, an answer read from the sources once the owner has confirmed it. A
question the owner hands over ("you decide") counts as answered: its Answer cell quotes the hand-over and names the
AI's choice with its provisional row in `RULINGS.md`. One gate row in `RULINGS.md` gives the date of the last answer
and lists those provisional rows.

## Must-answer questions

Ranked by the work a late answer would undo. Needed by: "before outline" or "by stage N" (Q0 alone: "before
scaffold"). An answer the AI read from the sources rather than heard from the owner says so, and an ambiguous one is
quoted back before it becomes a ruling in `RULINGS.md`. Question, Why it matters, Default offered and Answer are
written in the owner's working language (the owner's own answer quoted as said); the column labels, the ids and the
notes under the sections below stay in English. Q0 is the title and the two languages, asked before the scaffold
since the scaffold writes them into many files; its Question is written like the others, and its Default offered is
what the scaffold wrote: the AI rewrites that cell's words in the working language, "(as scaffolded)" included, and
keeps the title and the language codes as they stand. When the owner gave them before the scaffold, its Answer quotes
the owner's words with their date; if not, ask Q0 in the round like the rest. The languages of the owner's answer are
also a `confirms #1` row in `RULINGS.md` (`replaces #1` when they differ from the scaffold's); the title is recorded
here alone.

Came with the brief: `<the request, the tender or invitation, the sources>` · round sent: `<date>` · answered: `<date>`

| # | Question | Why it matters | Affects (stage or slide) | Needed by | Default offered | Answer | Date |
|---|---|---|---|---|---|---|---|
| Q0 |  |  | every file | before scaffold | "{{title}}", slides `{{lang}}`, speech `{{speech}}` (as scaffolded) |  |  |
| Q1 |  |  |  | before outline |  |  |  |
| Q2 |  |  |  | before outline |  |  |  |
| Q3 |  |  |  | by stage 3 |  |  |  |

## Occasion

- Title: "{{title}}" (Q0). Once work is in the project, a new title is changed by hand, never by scaffolding again,
  wherever the old one stands: `meta.title` and the `footer:` line (commented out or not) in `deck.yaml`,
  `dev-look.yaml` and `dev-example.yaml`, the comment on the first line of `deck.yaml`, the title slide, and the first
  heading of each `.md` file. A search of the project for the old title finds every one.
- Date, start time and time zone:
- Venue, or the meeting app (and who hosts the call):
- Presenting machine: operating system, browser, whose machine:
- Total time, and how much of it is Q&A:
- Who presents, and who presses the keys:

## Audience and the decision

- Who is in the room, by role:
- The decision they make after the talk, and what it rests on:
- What they already know; what they doubt:

## Languages

Three languages, each settled on its own. The owner's working language is the one the owner reads and answers in,
whatever the slides and the voice use. Ask it at intake; until it is answered, it is the language the owner wrote
the brief in. The questions of this brief and the owner's part of every storyboard card are written in it; the
playbook's file table ([Where things live](../../core/templates/presentation/PLAYBOOK.md#where-things-live)) says
which parts of each file are.

- Slide language: `{{lang}}` (from the scaffold; confirm).
- Speech language: `{{speech}}` (from the scaffold; confirm).
- Owner's working language:
- Register for what the owner reads (formal, polite or casual; default: the register of the owner's own messages in
  the working language, polite until there are any):
- Terms that stay in their original language on screen:

## Delivery mode

- Manual (the owner speaks and presses), narrate (the owner presses, a voice speaks) or auto (the deck plays itself):
- A narrated or auto deck goes through the voice stage; a deck the owner speaks still has the script gate, and uses
  the script check with the fake voice only (playbook, stage 7).

## Paid calls

Nothing is paid without the owner's yes, and agents count as paid calls
([playbook, working rules](../../core/templates/presentation/PLAYBOOK.md#2-working-rules)). Ask now, before outline:

- Agents (the outline's check and recheck, the scene builders, the critic): yes, with a cap (runs or a budget), or
  no. Without a yes, the lead does the check and the scenes itself, in turn, and writes so where it records the
  work. The build's critic is asked for again at stage 5, since its point is a fresh context: on a second no, the
  lead reads the stills itself and the build's gate row says so.
- A real voice (narrated decks): asked at the voice stage, with the counts of a dry run.

## Hard content rules

- Never said:
- Never shown:
- How clients, references and people are named (by name, by kind, not at all):
- Pricing: on screen, in the notes only, or not at all:
- Claims: what is delivered, what is in use, what is planned, what is proposed:

## Sources of record

| Source | What it settles | Wins over |
|---|---|---|
|  |  |  |

## Real assets

- Logo (vector if there is one):
- The owner's past decks, as "what I used before":
- Original screenshots for every proof point (originals, not crops of pictures in a brochure):
- Faces, logos and names that may appear on screen, and which may not:
- Licences for pictures, icons and fonts that are not the owner's:

## Demo

- None, a recorded prototype, or a live product:
- Who builds the prototype, and by when:
- With a recorded prototype, `DEMO-CONTRACT.md` goes to its builder at outline sign-off. With no demo, delete
  `DEMO-CONTRACT.md` and mark stage 6 skipped in `PROGRESS.md`.

## Look

- The default illustrated world, or R&D on a new look (a new look costs a look stage of its own):
- Brand colours: from the house pack (only when the deck is in its name, below), from the brief, or none:

## House pack

Only when one is present (by convention `.workspace/house/`; its README is read at intake). It holds what stays the
same across one owner's decks, so it applies only as far as this deck is that owner's. Ask all three, before outline,
the first one first:

- The pack owner's own talk (is the person briefing this deck the owner the pack's README names?), yes or no:
- In the pack's name (its brand: logo, footer, colours), yes or no:
- Spoken by the pack's owner, live or in the pack's voice (its speaker note and script rules), yes or no:

Default offered for the other two, from the first answer: yes to both for the pack owner's own talk; no to both for a
deck in someone else's name. The pack's voice settings and lexicon come in only on a yes to the third for a narrated
deck: no tool reads them in a deck nobody narrates.

## Schedule

- When the owner can review (outline, look, storyboard, build sheet, script, voice):
- Rehearsal on the presenting machine (by D-2):
- Freeze (default D-1 18:00):
- The talk:

## Project repo

- This project's private remote: where it lives, and who creates it (before outline):
- Once it exists, `PROGRESS.md` (RESUME HERE) names it, with the branch and what is pushed.
