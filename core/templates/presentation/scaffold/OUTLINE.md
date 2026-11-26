# Outline: {{title}}

> **Status:** v0 · not signed
>
> Draft of {{date}}. Signed off by the owner, slide by slide; the date and the owner's words go into `RULINGS.md`.

<!-- v0 is the first draft the owner reads; each change the owner asks for makes the next version, with a change-log
     line. The status's first line is the version line. The header of STORYBOARD.md and the "outline:" field of
     PROGRESS.md copy it as it stands, so it has one fixed form (#<n> is a row of RULINGS.md):
       v0 · not signed
       v<N> · not signed
       v<N> · signed v<N> <date> (#<n>)
       v<N+1> · signed v<N> <date> (#<n>) · 04 of v<N+1> on its card, not signed
       v<N+1> · signed v<N> <date> (#<n>) · 04 of v<N+1> signed on its card <date> (#<m>)
     The second is a later draft the owner has not signed yet. The last two are a version made from a storyboard
     comment, before and after the owner signs its changed slide by ticking that card (several slides of one review:
     "04, 07 of v<N+1> signed on their cards"). Each further version made from a storyboard comment adds one more such
     part at the end, so with two (here v2 signed, then v3 and v4 from the storyboard) the line reads:
       v4 · signed v2 <date> (#9) · 04 of v3 signed on its card <date> (#12) · 07 of v4 signed on its card <date> (#15)
     Once the outline is signed, the line under the version line reads, with the same in one gate row of RULINGS.md:
       signed v<N> <date>: 01 ok, 02 ok, … · backup: 13 ok, … · owner: "<the owner's words, as said>"
     Backup slides are signed like the main ones: the gate waits until every slide, backup included, is ok. -->

The content of the deck, slide by slide. It is the source of record: where this file and `deck.yaml` disagree, this
file wins. Stage 2 of the [playbook](../../core/templates/presentation/PLAYBOOK.md#4-stage-2-outline): until the
owner signs it off, nothing is drawn and `deck.yaml` gets no content. The one exception is the look reference: its
samples, with neutral content in `dev-look.yaml`, may run beside the outline.

**Languages** (`BRIEF.md`, Languages). The slide language: **Title**, and the screen text that **On screen** quotes,
exactly as it will appear. The speech language: **Say**. The owner's working language: a picture or a move that
**On screen** describes, **Don't say**, **Source**, **Changed from**, the backup table's Jump here when, the Q&A prep,
the coverage map, the check findings (Claim, Evidence, Suggestion, Recheck) and the change log, the owner's words
quoted as said. The content rules: word for word as `BRIEF.md` has them. English: headings and section names (the
time table's too), labels, slide ids, form names and the fixed values (Severity: high, medium, low; Outcome: applied,
to the owner, dropped; Asked by: owner, AI). Of this form's own text, the owner reads the banner's `Draft of …` line
and the Who reads what table, so the AI rewrites them in the working language; the version line and the `signed vN …`
line under it keep the fixed form the comment gives, since other files copy them as they stand. The notes under the
headings, and the comment, are for the builder and stay in English.

## Who reads what

| Reader | Reads | For |
|---|---|---|
| The owner | every slide block, then the change log of each new version | sign-off, slide by slide |
| Check agents (or the lead, with no yes to agents) | the slide blocks, the sources, the coverage map | the read-only check before the owner reads it |
| Storyboard and scene agents | the signed version only | cards, scenes, notes |
| The prototype's builder (with a demo) | `DEMO-CONTRACT.md` and the demo slides | the cases to build |

## Content rules (never slip)

- The brief's hard rules, copied here word for word from `BRIEF.md`:
- The [playbook's content rules](../../core/templates/presentation/PLAYBOOK.md#12-content-rules): a story, not the
  tender's structure; about 45 words at most on a main slide; proof is a real screenshot in a frame; truthful and
  sourced; names only as the brief allows; one headline number per point.

## Decisions

Every decision is in `RULINGS.md`, dated, with who made it. This file holds the content that follows from them, not a
table of its own.

## Time

A running clock against the slot. Minutes per slide are the `budget` of its slide in `deck.yaml`.

| Section | Slides | Minutes | Clock at its end |
|---|---|---|---|
| A. Opening | 01-02 | m:ss | m:ss |
| Q&A |  | m:ss | m:ss |
| **Total** |  | m:ss | the slot: m:ss |

## Form legend

- **scene:** a picture that tells a story across presses.
- **layout `<name>`:** any classic layout of DECK.md but video (title, statement, bullets, agenda, columns, stats,
  table, timeline, figure, end); bullets on at most 3 slides of the deck.
- **diagram:** a structure or a flow, drawn flat.
- **clip:** a recorded demo (`layout: video`), played between holds.
- **screenshot:** real proof in a frame: a `figure` of real proof, or a framed print in a scene.

# Main deck

One block per slide, copied from the one below. `NN` is the slide's place in the current version: renumber after a
drop or an insert, and the change log gives the old and the new number. `id` is its id in `deck.yaml` and never
changes; `m:ss` is its minutes, and the form one of the legend's.

## A. Opening

### 01 · `title` · 0:30 · layout title

- **Title:**
- **On screen** (one line per hold, in press order: screen text quoted in the slide language, a picture or a move
  described in the working language):
  1.
- **Say** (one line per hold, in press order):
  1.
- **Don't say:**
- **Source:**
- **Changed from:** `<new in vN, or what changed from the version before, written in the owner's working language>`

# Backup

Slides after the main deck. In `deck.yaml` they are the `appendix:` slides
([DECK.md, deck.yaml](../../core/skills/animtool/DECK.md#deckyaml)): reached by number or the overview during Q&A,
with no page number. They are signed off like the main slides and get a storyboard card each.

| NN | id | Title | Jump here when | Source |
|---|---|---|---|---|
|  |  |  |  |  |

Under the table, one block per backup slide in the main deck's format (`### NN · id · backup · form`, then the same
lines), its `m:ss` written `backup`.

# Q&A prep (optional, offline)

Questions the audience may ask, prepared from the sources. Never on screen and never shown in the presenter's
window. ★ marks an answer that is in no source: the owner confirms it or drops it.

| Question | Short answer | Source (★ = in no source) | Backup slide |
|---|---|---|---|
|  |  |  |  |

# Coverage map (off-screen)

Each requirement of the brief, or of the tender, to the slide and hold that answers it. Its ids stay here, never on a
slide.

| Requirement | Answered on (slide id, hold) | How |
|---|---|---|
|  |  |  |

# Check findings

The read-only check of each version before the owner reads it
([playbook, stage 2](../../core/templates/presentation/PLAYBOOK.md#4-stage-2-outline)). With the owner's yes to
agents (`BRIEF.md`, Paid calls): one agent per angle, and a second agent rechecks each finding before it is applied.
Without it, the lead runs every angle itself, in turn, and writes "checked by the lead, no agents" under the
version. The findings that need the owner go to "Open with the owner" in `PROGRESS.md`, as one decision list.

## v0

| Slide | Severity | Claim | Evidence | Suggestion | Recheck | Outcome (applied, to the owner, dropped) |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

# Change log

A version made from a storyboard comment (a change to a slide's on-screen text or what is said) is logged here
too; the revised card shows the change (a new Say under its `Say now:` line), the owner's tick on it signs that slide
of the new version, and the status's version line gains its "signed on its card" part.

| Version | Date | Change | Asked by |
|---|---|---|---|
| v0 | {{date}} | `<first draft, written in the owner's working language>` | AI |
