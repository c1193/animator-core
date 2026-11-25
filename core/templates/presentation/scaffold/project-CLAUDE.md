# {{title}}

This project follows exactly one template, {{template}}. Its method is the
[presentation playbook](../../core/templates/presentation/PLAYBOOK.md): read it before any work and take its stages
in order. No stage starts before the owner's yes on the gate before it, with one exception: the look reference, with
neutral content in `dev-look.yaml`, may run beside the outline.

- **Storyboard before scenes:** the owner signs off every text card of `STORYBOARD.md` before any scene code exists
  (the look samples in `dev-look.yaml` aside).
- **Script before audio:** the owner's own rewrite of the script is done before any audio exists, not even a sample.
- **Where things stand:** `PROGRESS.md`, RESUME HERE first. Every owner decision goes into `RULINGS.md`, dated, with
  the owner's words.
- **House pack:** when one is present (by convention `.workspace/house/` at the animationTool root), read its README
  first; it may name a private reference deck to look at for look, composition and script quality (copy no code or
  content from it). Copy its brand at the look stage, and its voice settings, script rules and lexicon at the script
  and voice stages.
- **Commands:** run every `bun core/src/cli/anim.ts …` command from the animationTool root, two levels up, for
  example `bun core/src/cli/anim.ts deck check project/{{name}}/deck.yaml`.
- **Private repo:** this folder is its own private git repo. Nothing from it (names, text, screenshots, art, voice
  settings) ever goes into ../../core or ../../tools.
- **Engine gaps** go under "Core requests" in `PROGRESS.md`, never as patches in this project.

Slides in `{{lang}}`, speech in `{{speech}}`. Scaffolded on {{date}}.
