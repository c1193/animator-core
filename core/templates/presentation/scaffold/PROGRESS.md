# Progress: {{title}}

Template: {{template}} ([playbook](../../core/templates/presentation/PLAYBOOK.md#0-pipeline-at-a-glance)) · project
`{{name}}` · scaffolded {{date}} · brief received: `<date>` · outline: `v0 · not signed` · deck built: `<date>` ·
the talk: `<date, time, time zone>`

The "outline:" field is the version line of `OUTLINE.md`'s status, copied as it stands each time it changes.

The state of record, together with git log. A fresh session resumes from this file alone, so RESUME HERE is kept true
at every stop. Dates and times come from the system clock. "Open with the owner" and the WAKE-UP SUMMARY are for the
owner to read, so they are written in the owner's working language (`BRIEF.md`, Languages); the rest of this file is
in English.

## Stages

State: not started, open, waiting on the owner, passed, or skipped (with why). "Gate passed on" is the date of the
owner's yes, with its row in `RULINGS.md`; for stage 1, the date of the last "before outline" answer, Q0 included.
Only two stages are ever skipped, each citing the brief's answer: stage 6 with no demo, and stage 8 for a deck the
owner speaks.

| # | Stage | State | Gate passed on | Evidence |
|---|---|---|---|---|
| 1 | Brief intake | open |  | `BRIEF.md` |
| 2 | Outline | not started |  | `OUTLINE.md` (signed version) |
| 3 | Look reference | not started |  | `dev-look.yaml`, `out/check-look/contact.png`, the verdict's row in `RULINGS.md` |
| 4 | Storyboard | not started |  | `STORYBOARD.md` |
| 5 | Build | not started |  | `deck.yaml`, `out/check/contact.png`, `out/check/deck.pdf` |
| 6 | Demo clips (optional) | not started |  | `DEMO-CONTRACT.md`, `media/` |
| 7 | Script | not started |  | `notes.{{speech}}.yaml`, or the notes in `deck.yaml` |
| 8 | Voice (narrated decks) | not started |  | the project's voice settings, lexicon, clips |
| 9 | Rehearsal and freeze | not started |  | "Rehearsal and the day" below |

## RESUME HERE

Updated: {{date}}

- **Stage now:** 1, brief intake.
- **Next action:** read what came with the brief, then ask the "before outline" questions of `BRIEF.md` in one round.
- **This project's repo:** its private remote (`BRIEF.md`, Project repo), branch, last commit, uncommitted files,
  pushed or not.
- **Core:** the core repo's branch, and any core change this deck waits for (see Core requests).
- **Other repos** (a prototype's, a client's): read-only; what was read, what was asked of their owner.
- **Running in the background:** nothing.
- **Waiting on the owner:** see "Open with the owner".

## Open with the owner

Every question and review waiting on the owner, the decision list of the outline check included (one row per
decision; the findings themselves are in `OUTLINE.md`, Check findings).

| # | Since | Question or review | Blocks | Default offered |
|---|---|---|---|---|
|  |  |  |  |  |

## WAKE-UP SUMMARY

For an unattended run: written last, read first. Each run replaces it; the earlier one moves to the log.

- **Done:**
- **Needs the owner's eyes or ears:**
- **Needs a decision:**
- **Not done, and why:**

## Core requests

What core cannot do yet, asked of core instead of patched here
([playbook, engine gaps](../../core/templates/presentation/PLAYBOOK.md#16-engine-gaps)). The owner decides whether
each is pulled into core before the deck.

| # | Date | Slide | What is needed | Workaround now, and its cost | Owner's call |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## Rehearsal and the day

- **Canonical build:** the commit and the built folder.
- **How to start it:** the commands, the keys, the delivery mode.
- **Fallbacks:** `out/check/deck.pdf`, and a known-good build folder.

| Date | Machine and browser | Meeting app | Build | What was tried | What broke | Fixed |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

## Log

- {{date}}: project scaffolded from the {{template}} template.
