# animator-core: repo rules

**Ownership:** Claude maintains this repo. Shin, 2026-11-16: "repo นี้ AI คุมอยู่แล้ว อนุญาตให้เข้า main ได้ถ้าตรวจสอบแล้วเหมาะสม".

**Scope:** these rules cover the `animator-core` repo only (`core/`, `tools/` and the root files). Productions made with core are separate private repos with their own rules (see Layout).

## Committing to `main`

When a commit or push is asked for, Claude may put it straight on `main` (no branch first) when **all** of these hold:

1. **Tests and typecheck pass:**
   - `cd core && bun test` has 0 failures, and `bunx tsc --noEmit -p core` is clean.
   - Some browser tests run only with `ANIMTOOL_E2E=1` and are skipped without it. Set it for this run when the change touches `core/src/deck`.
   - The same holds for every touched package under `tools/` (`bun test` and `bunx tsc --noEmit -p .` inside it).
2. **The staged diff has been read** (`git diff --cached --stat`, plus a look at anything unexpected):
   - Only intended files are staged.
   - No test-run churn. Known cases are `core/test/fixtures/skeleton/.hyperframes/video-state.json` and `history-id` in the same folder, which the skeleton render test rewrites on every run; restore them with `git checkout --` before committing.
   - No secrets. Keys live only in `credential/`; never print or commit them.
3. **Existing projects still build as before.** If the change touches `spec/`, `tts/`, `timing/`, `captions/` or the lexicon, rebuild one existing project with an empty credential dir (`ANIMTOOL_CREDENTIAL_DIR=<empty dir>`). It must succeed with no TTS calls, which proves no cache keys moved.
4. **The change is finished work,** not WIP or an experiment.

Use a **branch** (push it and tell Shin) instead when the work is:
- WIP or experimental
- a breaking change to the `video.yaml` spec, the kit API or the CLI
- anything that fails a check above

**Always:**
- Never force-push `main` and never rewrite pushed history. Fix forward with a new commit.
- Write conventional commit messages (`feat(core): …`, `fix(…)`, `test(…)`, `chore(…)`), with the attribution lines the session gives.

## What is published

The root `.gitignore` is a whitelist: `core/`, `tools/`, `.mcp.json`, this file, and the root `package.json` / `bun.lock` / `README.md`.

**Never publish:** `project/`, `docs/`, `reports/`, `research_notes/`, `credential/`.

`tools/` holds **generic** code only, with no project names, data or client content. Caches stay under `cache/`, which is ignored.

## Layout

- **`core/`**: the engine. Its manual is `core/skills/animtool/SKILL.md`.
- **`tools/sfx-mcp/`**: the evidence-based SFX picker (an MCP server and CLI; see its `README.md`). Run `bun install` inside it after cloning. `.mcp.json` registers it.
- **`project/<name>/`**: where a production's own private repo is cloned when it is worked on beside core; the whitelist ignores it. On the Mac Studio one production repo is checked out under `project/` (the workspace's `registry.yml` says which, and where the others are).
- **`.workspace/`**: the private `animator-workspace` repo, also ignored here. It holds `docs/`, `reports/`, `research_notes/` and `.superpowers/` (they appear at the root as symlinks). Commit and push it with plain git, like the code repos.
  - `.workspace/README.md` maps every repo and says where the current work is.
  - New machine: clone it as `.workspace/` and run `.workspace/bootstrap.sh` (root symlinks, production repos).
  - Its `memory/` folder is an old snapshot from before 2026-12-02, kept for reference only: it is not the live memory.
- **Memory:** Claude Code reads and writes this project's memory automatically in the workspace's project layer (`../../memory/`, set by `autoMemoryDirectory` in the untracked `.claude/settings.local.json`), and a hook commits it. There is no sync step: do not run `.workspace/sync.sh` (its memory copy, which `.workspace/bootstrap.sh` also runs, targets a folder Claude Code no longer reads for this project).

## Productions

Work in this workspace is one of two kinds:

- **Repeat:** a new production in a style that has a template. Follow the template's playbook stage by stage. Do not re-decide what it locks, and do not start a stage before the owner's yes on the gate the playbook puts before it.
- **R&D:** a new style or format. Build, test and fix until the owner accepts it, then graduate it into a template (playbook, scaffold, generic code into core).

One project uses one template. Templates live in `core/templates/<name>/`; stage docs shared by several templates are in `core/templates/stages/`.

| Kind of work | Start with | Then read |
|---|---|---|
| Presentation, pitch or talk (a live deck, narrated or not) | Ask the owner the title, the slide language and the speech language, then `bun core/src/cli/anim.ts new presentation <name> --title <text> --lang <code> --speech <code>` | `core/templates/presentation/PLAYBOOK.md`, then the new project's `CLAUDE.md` |
| Video (explainer, story clip) | no template in core yet | `core/skills/animtool/SKILL.md`; a project's own playbook, when it has one, comes first |

A request for a presentation here means a live deck made with the presentation template, not a .pptx, unless a file is asked for.
