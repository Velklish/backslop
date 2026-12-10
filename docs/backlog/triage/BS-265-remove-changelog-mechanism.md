# BS-265 · Remove the CHANGELOG mechanism, rely on git tags and history

- **Scope:** [02. CLI](../../reference/02-cli.md) § changelog, merge-changelog
- **Created:** 2026-12-11
- **Dependencies:** none
- **Cost:** —

## Context

CHANGELOG.md duplicates git history. The release already records the version and date as a lightweight tag `git tag vX.Y.Z` (`scripts/release.mjs`), and the version is triple-mirrored: `package.json` is canonical, with the `backslop.json` stamp and a `## vX.Y.Z` CHANGELOG section kept in sync by lint gate 11. The only role git does not already cover is a curated "what changed for users" summary (`changelog --since X --to Y`, printed by `upgrade`), and it is not consumed. Remove the CHANGELOG mechanism and rely on git tags and history as the release record.

For an external task, put its identifier or link outside a fenced verbatim copy of the complete source statement here: context, requested work, constraints and acceptance criteria. Use an unindented Markdown fence longer than any matching fence in the source; keep derived criteria outside it. Update the copy deliberately when the source changes.

Write each observable outcome below as `- C1: text`, with a stable task-unique ID: `C` and a positive decimal without leading zeroes. An empty section leaves the criteria unknown.

## Outcome criteria

- C1: `changelog` is no longer a command: removed from the command list, the dispatch and the help, and `lib/changelog.js` with `lib/changelog-format.js` are gone.
- C2: `merge-changelog` is no longer a command: removed from the command list, the dispatch and the help, and `lib/merge-changelog.js` is gone.
- C3: `release --bump` no longer renames a CHANGELOG section; it stamps `package.json` and the `backslop.json` stamp, and the tag remains the release record.
- C4: Lint does not read `CHANGELOG.md`: gates 7 and 15 lose their CHANGELOG parts, and gate 11 checks the version against `package.json` and the stamp without a CHANGELOG section.
- C5: No shipped template, skill or `templates/agents-section.md` prose names CHANGELOG.
- C6: `CHANGELOG.md` is dropped from `package.json` `files`, and the repository CHANGELOG.md is removed.
- C7: The contract change is recorded in an ADR, and the affected reference pages and README are updated.

## Work to do

- Remove `changelog` and `merge-changelog` from the COMMANDS list and dispatch in `bin/backslop.js`; delete `lib/changelog.js`, `lib/merge-changelog.js` and `lib/changelog-format.js`.
- Rewrite `scripts/release.mjs` `--bump` to skip the CHANGELOG rename; keep `package.json`, the stamp and the tag.
- Strip CHANGELOG handling from `lib/lint.js` (gates 7, 11, 15), `lib/upgrade.js` (the changelog excerpt step), `lib/archive.js` (the touched-file list) and `lib/mdwalk.js` (the changelog exclusion in `liveMarkdown`).
- Remove CHANGELOG references from `templates/agents-section.md` and the `templates/*/skills/**` prose (backslop-task, backslop-batch, backslop-writer).
- Drop `CHANGELOG.md` from `package.json` `files`; delete the repository `CHANGELOG.md`.
- Update `docs/reference/02-cli.md`, `03-lint.md`, `05-orchestrator-contract.md`, `06-module-map.md` and README, and write the ADR (or rewrite the ADR that decided the CHANGELOG).
- Remove or adjust the tests: `changelog.test.mjs`, `merge-changelog.test.mjs`, `changelog-quotes.test.mjs`, and the CHANGELOG parts of `lint.test.mjs`, `release.test.mjs`, `init.test.mjs`, `upgrade.test.mjs`.

## Out of scope

- The git-tag release mechanics (tag creation and the atomic push) stay unchanged.
- No migration of the repository's CHANGELOG history into any file: it remains recoverable from git.
- CHANGELOG.md files already written in other projects are not touched by this change.

## Verification

- `node bin/backslop.js gates` is green (lint and npm test).
- `node bin/backslop.js changelog` and `node bin/backslop.js merge-changelog` refuse as unknown commands.
- `npm run release -- X.Y.Z --bump` then `--no-publish` on a clean tree still stamp the version and create the tag without touching CHANGELOG.md.
