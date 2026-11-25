# Outline: {{title}}

> **Status:** v0, draft of {{date}} · signed off: not yet (by the owner, slide by slide; the date and the owner's
> words go into `RULINGS.md`)

The content of the deck, slide by slide. It is the source of record: where this file and `deck.yaml` disagree, this
file wins. Stage 2 of the [playbook](../../core/templates/presentation/PLAYBOOK.md#4-stage-2-outline): until the
owner signs it off, nothing is drawn and `deck.yaml` gets no content. The one exception is the look reference: its
samples, with neutral content in `dev-look.yaml`, may run beside the outline.

## Who reads what

| Reader | Reads | For |
|---|---|---|
| The owner | every slide block, then the change log of each new version | sign-off, slide by slide |
| Check agents | the slide blocks, the sources, the coverage map | the read-only check before the owner reads it |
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
- **layout `<name>`:** data in a classic layout (stats, table, timeline, columns, agenda, figure); bullets on at most
  3 slides of the deck.
- **diagram:** a structure or a flow, drawn flat.
- **clip:** a recorded demo, played between holds.
- **screenshot:** real proof in a frame.

# Main deck

One block per slide, copied from the one below. `NN` is the slide's number, `id` its id in `deck.yaml`, `m:ss` its
minutes, and the form one of the legend's.

## A. Opening

### 01 · `title` · 0:30 · layout title

- **Title:**
- **On screen** (one line per hold, in press order):
  1.
- **Say:**
- **Don't say:**
- **Source:**
- **Changed from:** new in v0

# Backup

Slides after the main deck. In `deck.yaml` they are the `appendix:` slides
([DECK.md, deck.yaml](../../core/skills/animtool/DECK.md#deckyaml)): reached by number or the overview during Q&A,
with no page number.

| NN | id | Title | Jump here when | Source |
|---|---|---|---|---|
|  |  |  |  |  |

# Q&A prep (optional, offline)

Questions the audience may ask, prepared from the sources. Never on screen and never shown in the presenter or the
controller. ★ marks an answer that is in no source: the owner confirms it or drops it.

| Question | Short answer | Source (★ = in no source) | Backup slide |
|---|---|---|---|
|  |  |  |  |

# Coverage map (off-screen)

Each requirement of the brief, or of the tender, to the slide and hold that answers it. Its ids stay here, never on a
slide.

| Requirement | Answered on (slide id, hold) | How |
|---|---|---|
|  |  |  |

# Change log

| Version | Date | Change | Asked by |
|---|---|---|---|
| v0 | {{date}} | first draft | AI |
