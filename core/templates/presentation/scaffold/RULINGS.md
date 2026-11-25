# Rulings: {{title}}

Every decision on this deck, dated: the owner's, and the AI's on the owner's behalf. A gate passes only on the owner's
explicit yes, written here with the owner's words; silence is not a yes. See the
[playbook's working rules](../../core/templates/presentation/PLAYBOOK.md#2-working-rules).

- **Where the yes comes from.** The owner answers in chat or edits a file; either way the AI writes the row and
  quotes the owner's reply. A tick the AI sets in a file on the owner's behalf (a storyboard card) records that
  reply; the row here is the evidence.
- **Quote back.** Before an ambiguous answer becomes a ruling, say in one line how you read it and wait for the yes.
  Then write the owner's words as said, and the reading they confirmed.
- **Calls on the owner's behalf** are `provisional`, with what they cost if wrong. The next review lists them by name;
  each becomes `firm` only on the owner's yes. That yes is a new row, `confirms #N`, with the owner's words; in row N
  only the Status cell changes, to `firm (#M)`. One reply that says yes to several calls, each named, may be one row
  that confirms them all (`confirms #N, #P`).
- **A call the owner hands over** ("you decide, and note it") is one of these calls: `provisional`, its row quoting
  the words that handed it over. Handing a call over is not a yes to what was chosen, so the next review names the
  choice like any other call, and it becomes `firm` only on its `confirms #N` row.
- **Nothing is edited away.** A changed decision is a new row that says `replaces #N`; the old row gets
  `replaced by #M`. The Status cell is the only cell of an earlier row that ever changes.
- **Gates and verdicts** are rows too, one per gate passed: Who `owner`, Decision `Gate N passed: <what>`, Why the
  owner's words, Status `firm`. They are: the brief answered (the date of the last "before outline" answer, since the
  answers are the owner's words), the outline sign-off (version and slides, backup slides included), the look
  verdict on the pixels, the storyboard ok (one row per review: the reply quoted, the cards ticked), the build sheet
  ok, the script rewrite done, the ear gate, the full listen, the rehearsal. No gate is passed by a skip row: the
  look verdict is given on the sheet, the default look's too, and a reply given without seeing it leaves the gate
  open. Only a stage the brief rules out is skipped (stage 6 with no demo, stage 8 in a deck the owner speaks),
  marked so in `PROGRESS.md` with the brief's answer.
- **Languages.** The owner's words are quoted as said, in the language they were said in; the rest of every row is
  in English.
- A ruling that would hold for every deck is proposed as a change to the playbook, in core, not only written here.

| # | Date | Who | Decision | Why | If wrong: cost | Affects | Status |
|---|---|---|---|---|---|---|---|
| 1 | {{date}} | AI, for the owner | Slides in `{{lang}}`, speech in `{{speech}}` (the scaffold's settings) | set when the project was made | the notes or the script are redone in another language | all slides, script, voice | provisional |

<!-- A gate row, for example:
| 9 | <date> | owner | Gate 2 passed: outline v3 signed, 01-12 ok, backup 13-14 ok | "<the owner's words, as said>" | the storyboard and the scenes built on it | all slides | firm |
-->
