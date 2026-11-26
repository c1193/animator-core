# {{title}}

This project follows exactly one template, {{template}}. Its method is the
[presentation playbook](../../core/templates/presentation/PLAYBOOK.md): read it before any work and take its stages
in order. No stage starts before the owner's yes on the gate before it, with one exception: the look reference, with
neutral content in `dev-look.yaml`, may run beside the outline.

- **Storyboard before scenes:** the owner signs off every text card of `STORYBOARD.md` before any scene code exists
  (the look samples in `dev-look.yaml` aside).
- **Script before audio:** no real voice is generated before the owner's own rewrite of the script, not even a sample
  clip; the script page's Rewrite done records it in the script file's header. The fake voice's test tone does not
  count: it only tries the mechanics.
- **Where things stand:** `PROGRESS.md`, RESUME HERE first. Every owner decision goes into `RULINGS.md`, dated, with
  the owner's words; the brief's answers stay in `BRIEF.md`, and the header of `RULINGS.md` says which of them get a
  row.
- **House pack:** when one is present (by convention `.workspace/house/` at the animationTool root), read its README
  first, then copy only what `BRIEF.md` (House pack) says applies: its brand at the look stage when the deck is in
  its name; when the pack's owner speaks the deck (live or in the pack's voice), its script rules at the script
  stage and its speaker note before drafting, plus its voice settings and lexicon when the deck is narrated. A
  private reference deck it names may be read in place for look, composition and script quality, never copied from;
  core's gallery deck (`core/test/fixtures/deck/gallery/deck.yaml`, every layout) is the reference every session has.
- **Commands:** run every `bun core/src/cli/anim.ts …` command from the animationTool root, two levels up, for
  example `bun core/src/cli/anim.ts deck check project/{{name}}/deck.yaml`.
- **Private repo:** this folder is its own private git repo. Nothing from it (names, text, screenshots, art, voice
  settings) ever goes into ../../core or ../../tools.
- **Engine gaps** go under "Core requests" in `PROGRESS.md`, never as patches in this project.

Slides in `{{lang}}`, speech in `{{speech}}`; write for the owner in the owner's working language, which
`BRIEF.md` records under Languages. Scaffolded on {{date}}.
