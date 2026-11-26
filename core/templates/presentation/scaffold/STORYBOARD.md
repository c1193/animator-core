# Storyboard: {{title}}

> Built from OUTLINE `<its version line, copied as it stands>` · look reference: `dev-look.yaml` (its sheet
> `out/check-look/contact.png`, the verdict in `RULINGS.md` #`<n>`: no card is written before that row exists) ·
> forms: scene 0 / layout 0 (bullets on at most 3) / diagram 0 / clip 0 / screenshot 0 · status: draft (signed
> `<date>` once every card is ticked)

Stage 4 of the [playbook](../../core/templates/presentation/PLAYBOOK.md#6-stage-4-storyboard): what every key press
will show, in words, before any scene is built. Text cards only, one per slide of the signed outline, the backup
slides included, no pictures. Until the owner has ticked every card: no scene code (the look samples in
`dev-look.yaml` aside) and no `deck.yaml` content.

**For the owner:** the top of each card is yours: the idea, what the audience sees after each press, and any open
question. Tick ok, or write the change on the same line. The block under it, "Builder", is the AI's working notes;
skip it.

**How the ok is recorded.** The owner answers in chat or edits this file. From a chat reply the AI ticks `[x]` on
the owner's behalf, and after each review it writes one row in `RULINGS.md` that quotes the reply and lists the
cards ticked: that row is the gate's evidence, the ticks are its record. The review row that leaves every card
ticked is the gate row, its Decision `Gate 4 passed: …`. An answer to an `Open:` question goes on the card's
`Answer:` line, as said; a question the owner hands over gets the AI's choice there too, with its provisional row.

**Languages.** The owner's part of every card (the idea, the numbered holds, which describe a picture or a move, the
open question, the owner's answer and the AI's choice), the proof-point table's Claim and Original from columns, and
the change log are written in the owner's working language (`BRIEF.md`, Languages), the owner's words quoted as said.
On-screen text quoted inside a hold stays in the slide language, exactly as it will appear, and the lines under
`Say now:` are in the speech language, as the outline has them. Card headings, slide ids, form names (the Shown as
column's among them), the fixed labels (`Idea:`, `Open:`, `Answer:`, `AI:`, `Say now:`, `Owner: [ ] ok [ ] change:`),
the fixed words `none` and `backup`, the Status values, the Asked by values (owner, AI), and the Builder block
stay in English. Of this form's own text, the owner reads the **For the owner** note, so the AI rewrites it in the
working language; the header is labels, paths and fixed values, and the other notes are for the builder, so both
stay in English.

## Proof points

How each claim that needs proof is shown, settled here before the build. Missing originals are asked for now.
Shown as is the form on that slide's card, in the legend's words (`OUTLINE.md`, Form legend): scene, `layout <name>`,
diagram, clip or screenshot, so the header's form counts hold for it too. Status is one of `settled` (the original is
in hand, or the form needs none), `original asked` (asked of the owner, not in yet) or `missing` (there is no
original: the form or the claim changes, with the owner).

| Slide | Claim | Shown as (the card's form) | Original from | Status |
|---|---|---|---|---|
|  |  |  |  |  |

## Card format

Copy one per slide, in deck order, the backup slides last; a backup slide has no minutes, so its `m:ss` is the
word `backup`. One numbered line per hold: the hold count is the press count.

```text
## NN · `slide-id` · m:ss · form
Idea: <the idea or the picture, in one line>
1. <what the audience sees after the first press, in plain words>
2. <after the second press>
Open: <a question for the owner, or none>
Answer: <the owner's answer, as said; empty while the question is open, none when there is no question>
  (a question handed over: Answer: "<the hand-over, as said>" → AI: <the choice> (RULINGS.md #<n>))
Say now: <only on a revised card whose change alters what is said: the slide's new Say, quoted from the outline>
  1. <what is said at the first hold>
  2. <at the second hold>
Owner: [ ] ok [ ] change:

> Builder (AI only)
> - Moves: per hold, what moves to get there; one hero action per step; a camera move ends still
> - Assets: which real screenshot and what to crop | icons | a stand-in named in a manifest | none
> - Reuses: continues slide NN's picture (`transition: cut`) | new
> - Cost: S | M | L
```

A revised card keeps its heading and gets a fresh `Owner:` line; the owner's earlier comment moves into the change
log below. A revision that changes a slide's on-screen text or what is said goes back into `OUTLINE.md` as a new
version with a change-log line, and the header above copies the outline's new version line. The card shows the new
on-screen text in its holds and, when what is said changed, the new Say under its `Say now:` line, one line per hold,
so the owner ticks words already read. That tick signs that slide of the new version; its `RULINGS.md` row says so.

---

<!-- Cards start here. -->

## Change log

| Date | Card | Change | Asked by |
|---|---|---|---|
|  |  |  |  |
