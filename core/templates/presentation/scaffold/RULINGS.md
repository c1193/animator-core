# Rulings: {{title}}

Every decision on this deck, dated: the owner's, and the AI's on the owner's behalf. A gate passes only on the owner's
explicit yes, written here with the owner's words; silence is not a yes. See the
[playbook's working rules](../../core/templates/presentation/PLAYBOOK.md#2-working-rules).

- **What gets a row.** The brief's answers stay in `BRIEF.md`. From the brief, this file gets its gate row, one
  provisional row per call handed over, a `confirms #1` row for the languages of the owner's answer to Q0
  (`replaces #1` when they differ from the scaffold's; the title is recorded in `BRIEF.md` alone), and a row for an
  answer that skips a stage. From the outline on, every decision is a row.
- **Where the yes comes from.** The owner answers in chat or edits a file; either way the AI writes the row and
  quotes the owner's reply. A tick the AI sets in a file on the owner's behalf (a storyboard card) records that
  reply; the row here is the evidence.
- **Quote back.** Before an ambiguous answer becomes a ruling, say in one line how you read it and wait for the yes.
  Then write the owner's words as said, and the reading they confirmed.
- **Calls on the owner's behalf** are `provisional`, one row per call, with what they cost if wrong. They are named
  to the owner, each with the choice made, once per stage: in the first message that puts the stage's work before the
  owner, and a call made later in the next one, so no gate's yes comes before its list. Each becomes `firm` on the
  owner's yes, or on a second hand-over as the next point says, and in no other way. That yes is a new row,
  `confirms #N`, with the owner's words; in row N only the Status cell changes, to `firm (#M)`. One reply that says
  yes to several calls, each named, may be one row that confirms them all (`confirms #N, #P`).
- **A call the owner hands over** ("you decide, and note it") is one of these calls: `provisional`, one row per call
  even when one reply hands over several, each row quoting the words that handed it over. A first hand-over is not a
  yes to what was chosen and never makes a call firm: the next stage gate names the choice like any other call. If
  the owner, shown the choice made, hands it over again, it becomes `firm`: a `confirms #N` row that quotes that
  second hand-over, since the owner has now seen the choice.
- **Nothing is edited away.** A changed decision is a new row that says `replaces #N`; the old row gets
  `replaced by #M`. The Status cell is the only cell of an earlier row that ever changes.
- **Gates and verdicts** are rows too, one per gate passed: Who `owner`, Decision `Gate N passed: <what>`, Why the
  owner's words, Status `firm`. They are: the brief answered (the date of the last "before outline" answer, Q0 included,
  since the answers are the owner's words, and the provisional rows of the questions handed over), the outline sign-off
  (version and slides, backup slides included), the look verdict on the pixels, the storyboard ok (one row per
  review: the reply quoted, the cards ticked; the review row that leaves every card ticked is the gate row), the
  build sheet ok (naming the critic's pass, or the lead's own read after the owner's second no to a critic agent),
  the script rewrite done, the ear gate, the full listen, the rehearsal. No gate is passed by a skip row: the look
  verdict is given on the sheet, the default look's too, and a reply given without seeing it leaves the gate open.
  An owner who declines look samples in words gets a choice row (the look chosen); the starter sheet still goes out
  with the outline, and the gate passes on the owner's yes in reply to it. Only a stage the brief rules out is skipped
  (stage 6 with no demo, stage 8 for a deck the owner speaks), marked so in `PROGRESS.md` with the brief's answer.
- **Languages.** The owner's words are quoted as said, in the language they were said in; the rest of every row is
  in English.
- A ruling that would hold for every deck is proposed as a change to the playbook, in core, not only written here.

| # | Date | Who | Decision | Why | If wrong: cost | Affects | Status |
|---|---|---|---|---|---|---|---|
| 1 | {{date}} | AI, for the owner | Slides in `{{lang}}`, speech in `{{speech}}` (the scaffold's settings) | set when the project was made | the notes or the script are redone in another language | all slides, script, voice | provisional |

<!-- A gate row, for example:
| 9 | <date> | owner | Gate 2 passed: outline v3 signed, 01-12 ok, backup 13-14 ok | "<the owner's words, as said>" | the storyboard and the scenes built on it | all slides | firm |
-->
