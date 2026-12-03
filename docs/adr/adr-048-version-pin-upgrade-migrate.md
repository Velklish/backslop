# ADR-048: Version pin, upgrade and migrate

**Status:** Accepted
**Date:** 2026-09-28
**Deciders:** Velklish

## Context

An untagged `npx github:` spec follows the head of the default branch, so every template change would silently change every project that runs the tool. Upgrading therefore has to be one deliberate command, and it has to move every place a project runs the tool from — the config, the gates, the docs, package manifests and CI — while leaving historical records as they were. It has to be performed by the new version, because only the new version knows its own file format and templates. The rules that the AGENTS.md block points to must reach consumers with each upgrade, even when an older version starts it.

## Options

- **No pin** — every project follows the head of the default branch.
- **Auto-update on every run** — updating becomes a side effect of an unrelated command.
- **Upgrade performed by the old version** — it does not know the new file format.
- **A flag on `init` or an environment variable to redraw the rules pair** — a second, forgettable path.
- **A one-shot versioned migration for the rules pair** — later rule changes would not reach consumers.

## Decision

The rules below apply within the stored [workflow selection](adr-060-workflow-selection.md). Tracker guide migration additionally refuses linked guides and requires the ownership paragraph for any guide to be replaced.

- **Pin and stamp.** A new config gets the pinned default `cli` and `version` equal to the tool version (`run` in `lib/init.js`). A repeated `init` restamps `version` but never changes `cli`; `init` and `migrate` refuse a stamp newer than the tool (`stampNewerHead` in `lib/version.js`). A pin is a release form of `cli` carrying a whole `X.Y.Z` (`parseCli`, `pinRe` in `lib/config.js`); the list of release forms belongs to the runtime and delivery ADR.
- **Lint version notes never fail the gate** (`lintVersion` in `lib/lint.js`): a release form without a pin, a missing stamp, a stamp older or newer than the tool, and a pin that differs from the stamp are warnings.
- **The live pin set** (`livePinFiles` in `lib/mdwalk.js`), shared by lint and upgrade: markdown under `<docs>/` and root `*.md`, except root `CHANGELOG.md`, `<docs>/adr/**`, `<docs>/archive/<PREFIX>-N…/` directories and task cards (`liveMarkdown`); every file named exactly `package.json`; the known root CI files (`CI_ROOT_FILES`) and YAML under `.github/workflows`, `.github/actions`, `.circleci` and `.buildkite` (`CI_DIRS`). Never walked: `.git`, `node_modules`, `.claude/worktrees` and harness roots behind a symlink. Journal entry lines of `<docs>/archive/LOG.md` are historical: one rule, `isJournalLine`, excludes them for the lint pin check, the upgrade rewrite and its stale-pin check, while the journal header stays live. A new executable file format is added to `livePinFiles` and to its membership test in `test/mdwalk.test.mjs`; lint and upgrade follow.
- **Lint pin check** (`lintProsePin`). A live pin that differs from the `cli` pin is an error naming the file and line, and so is a pin in a `gates` entry or in `probe` that differs from it; there is no check when `cli` has no exact pin.
- **Local CLI alignment.** With `cli` exactly `npx --no-install backslop` after trimming, lint also checks bare `npx backslop` invocations in the same live-file set and configured gate/probe commands. Literal command text counts, including inline code, fenced blocks and quoted shell text; this check uses token boundaries, including a JSON-escaped closing double quote, rather than a shell parser. A bare call drops the project's explicit installation restriction, so it is an error naming the location and configured command. It is corrected by hand. The pin check still has nothing to compare for this CLI, and neither check resolves a source or inspects installation state.
- **Upgrade: source and target** (`run` in `lib/upgrade.js`). The release source is `source`, resolved from the project root when it is a path, or the GitHub repository of the `cli` form; otherwise upgrade refuses, so an npm-form `cli` needs an explicit `source`. Releases are the `vX.Y.Z` tags from `git ls-remote --tags --refs`, with the login prompt off and a 60-second timeout (`listReleaseTags`). The target is `--to` — which must name an existing tag — or the latest tag. The from-version is the lower of pin and stamp: it labels the plan and starts `changelog --since`. A downgrade is refused, checked against the current version — the pin, or the stamp when `cli` has no pin.
- **Upgrade: the early exit** (`run` in `lib/upgrade.js`). Upgrade stops with "already on" only when `cli` is not a floating release form, the target equals the current version — the pin, or the stamp when `cli` has no pin — `--to` is absent, the stamp equals that version, and no live file, `gates` entry or `probe` holds a stale pin (`hasStaleLivePins`). A floating `cli` — a release form without a pin — never exits early, so it is always moved to an exact pin, even when the stamp already equals the latest tag.
- **Upgrade: the run** (`run` in `lib/upgrade.js`). `--dry-run` prints the plan and writes nothing. Before any write the new version is probed with `<new cli> version`, and a missing or different version line is a refusal with pin and stamp untouched. Then, for a release-form `cli`, `cli`, `gates` and `probe` are saved with the new pin: every pin of the spec inside a command moves, and so does the old `cli` as a whole word (`rewriteCommand`, `rewriteGates`); a scoped gate keeps its `when`. Then `<new cli> migrate` and `<new cli> init` run, then, again for a release-form `cli`, live pins in prose are rewritten (`rewriteProsePins`), skipping with a warning a file behind a symlink or not in UTF-8, and finally `<new cli> changelog --since v<from> --to v<target>` prints the entries. Every step runs through the shell with the 10-minute limit (`exec`, `runShell`). A `cli` that is not a release form is kept with a warning, and the rest of the run proceeds.
- **`--pin-only`** (`run` in `lib/upgrade.js`) saves `cli`, `gates` and `probe` only and prints the recipe to finish by hand: migrate, init, then upgrade again for the live pins. The follow-up upgrade on the same version proceeds while a live pin is stale.
- **Migrate: versioned migrations.** `MIGRATIONS` in `lib/migrate.js` run for a stamp below their `since`, or for no stamp: one creates `<docs>/archive/LOG.md` from the template when it is missing, the other removes an untouched `ROADMAP.md` (see below). A migration that needs a plan gives one (`plan`); every plan, the rules pair's included, is made before the first write of the run, so `--dry-run` prints it and a refusal writes nothing.
- **Migrate: the rules pair.** `<docs>/backlog/README.md`, `<docs>/archive/README.md` and `<docs>/ROLES.md` belong to the tool (`RULES_DOCS`; the name is that of the first two). When the stamp is below the tool version or missing, each is re-rendered from the template of the project language and written if it differs or is missing. At the tool's own version only untouched output is redrawn: a complete render of either language, allowing a valid previous `cli` and a former project name only in their rendered slots (`sameRulesRender`), or a file that differs only in pins of the configured `cli` spec (`samePinned`). The captured command must be non-empty and pass the existing single-line and block-value validation (`validateBlockValue` in `lib/config.js`), so inline approval prose that includes backticks is not mistaken for a command. This recognizes a change of command, including pinned npx to `npx --no-install backslop`, without a version change or a stored previous command. Matching covers the whole file, or only the journal header; journal entries do not supply command slots. Line endings alone do not cause a redraw, and any other edit is kept and named until the next version update (`planRules`). Before any write, `--dry-run` included, a file of the set behind a symlink on any path component is skipped with a warning, and an uncommitted change to a file that would be written refuses the whole run and leaves the stamp; a file whose only change since `HEAD` is a moved `cli` pin is not an edit (`onlyPinMoved`). Without a repository the rewrite proceeds and the output says so; any other git failure is a refusal before the first write. The header of `<docs>/archive/LOG.md`, the text above its first entry line, is redrawn by the same rules, and its entry lines are never touched. A `ROLES.md` that is no render of either language and lacks the paragraph "This file belongs to backslop" is the project's own file and refuses the run before the first write. `migrate` then sets the stamp.
- **Bare `init` does not overwrite existing skeleton files** (the skeleton loop in `run` in `lib/init.js`). Explicit workflow selection can redraw the rules guides after checking them against shipped renders.

## Consequences

- Updating is a deliberate command, never a side effect.
- The old version runs `upgrade`; the new one runs `migrate` and `init`.
- Historical records keep their old pins and stay green.
- A committed local edit to the rules pair is lost on the next upgrade by design: project rules belong outside the pair.
- Running `init` of a new version without `migrate` restamps and skips the migrations and the rules rewrite, so every recipe runs `migrate` before `init`.
- `migrate` without the following `init` can leave links to skeleton files `init` has not created yet; lint gate 1 reports them.
- This repository, whose `cli` has no release source, is not updated through `upgrade`, and a test in `test/templates.test.mjs` keeps its rules pair equal to the templates.
- Network is needed on every run of a `github:` cli: npm 11.6.2 resolves a non-registry spec on every run (`getManifest` in `libnpmexec/lib/index.js`), and pacote resolves a git committish through `git ls-remote` unless it is a 40-hex SHA (`pacote/lib/git.js`).

## ROADMAP.md leaves the layout

**Context.** The tool layout no longer includes a roadmap file, yet a consumer laid out by an earlier version carries `<docs>/ROADMAP.md` and links to it. `<docs>/README.md` belongs to the project and is never redrawn, and its rendered form links the file twice: in the intro sentence of line 3 and in a table row. The redrawn `<docs>/backlog/README.md` links it once.

**Options.**

- **Keep the file** in the layout.
- **Drop only the templates.** A consumer that deletes its copy gets broken links from its `<docs>/README.md`, and lint fails.
- **Drop the templates and add a migration** that deletes only an untouched copy.

**Decision.** The third. `init` no longer lays the file down. The migration (`planRoadmap` in `lib/migrate.js`, with the old texts frozen in `lib/legacy-roadmap.js`) deletes `<docs>/ROADMAP.md` only while it equals the old render of the project language, pins of the `cli` spec and line endings aside (`samePinned`), and while no file of the set lint gate 1 checks links it (`linkGateFiles` in `lib/lint.js`: `<docs>/**`, the archive included, and root `*.md`), read as this run leaves them, a link in code not counting; after a delete, gate 1 has nothing to report about the file. With the file gone it replaces the old intro line of `<docs>/README.md` with the current one and drops the old row, each only where it still equals its old render. The safeguards of the rules pair hold: an uncommitted edit to a file it would delete or edit refuses the run unless only the pin moved, and a path behind a symlink is skipped with a warning.

**Consequences.**

- An edited or still linked copy stays as project content; a warning names it and every file that links it.
- The migration runs once per stamp: a copy kept at that step stays with the project for good.
