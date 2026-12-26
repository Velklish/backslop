# 02. CLI

This page is for a person or script calling the v2.0.0 CLI. The stable output
channels and JSON shapes are in [05. Orchestrator contract](05-orchestrator-contract.md).

## Invocation

The package entrypoint is `bin/backslop.js`. It imports the compiled
`dist/bin/backslop.js` when present and falls back to `src/bin/backslop.ts` via
Node.js 26 type stripping when installed from Git with `--ignore-scripts`. The
self-hosted binary is `dist/bin/backslop.js`, built from `src/bin/backslop.ts`;
`src/lib/cli.ts` exposes the same dispatch as `runCli(argv, context)`. Unknown commands, flags, malformed config and invalid
task references are refusals: they write a diagnostic to stderr and exit 1.
Success is exit 0. A failed check exits 1. Inconclusive verification exits 2
for `readiness` (`unknown` or `not-applicable`) and `links --external` (at
least one `unverified` URL and none `dead`). Any `dead` URL gives exit 1.
`--help` is available on every command.

Human messages use `lang` from `backslop.json`. JSON modes write one document
and a final newline to stdout. `fold` writes its commit draft to stdout and
diagnostics to stderr. A closed pipe is handled quietly.

## Commands

| Command | Purpose |
|---|---|
| `init [--dir docs] [--prefix BS] [--cli <command>] [--lang ru\|en] [--workflow recommended\|tracker\|docs-only]` | Create or refresh the layout |
| `new <slug> [--title <text>] [--queue] [--parent N[.M]]` | Create a task or finding |
| `mv <N...> <triage\|queue\|active\|deferred\|minor>` | Move tasks or reorder queue entries |
| `archive <N> [--dry-run]` | Close a task directory |
| `fold <N> [--dry-run]` | Fold one archived task |
| `fold [--older-than <date>] [--dry-run]` | Fold eligible archive directories |
| `readiness <N> [--json]` | Inspect outcome criteria without writes |
| `show <N>` | Retrieve a folded task body |
| `adr <slug> [--title <text>]` | Create an ADR |
| `brief <N...> [--track <text>]` | Print a worker brief |
| `seed --scan [--json]` | Inventory documentation candidates |
| `seed --queue-reference` | Queue tasks for missing reference pages |
| `status [--json]` | Summarize tracker state |
| `lint` | Run lint gates |
| `gates [--keep-going] [--json] [--require-clean] [--dry-run] [--base <ref>]` | Run configured gates |
| `tracks [--json]` | List task branches and worktrees |
| `links --external [--json]` | Classify external document links |
| `upgrade [--to X.Y.Z] [--dry-run] [--pin-only]` | Update the release pin and owned files |

`docs-only` refuses task-only commands, including `new`, `mv`, `archive`,
`fold`, `readiness`, `show`, `brief`, `status`, `tracks` and `seed --queue-reference`.
It still permits `init`, `adr`, `seed --scan`, `lint`, `gates`, `links` and `upgrade`.

## Important behavior

- `init` preserves project text outside owned files and managed markers. Repeated
  runs preserve language, workflow, pins, tasks and authored files.
- `new` allocates the next free number, waiting up to 10 seconds for its lock or
  claiming an abandoned lock older than 60 seconds after rechecking identity.
- `new` and `archive` refuse a dangling link at the destination before any move
  or queue change. `archive` also refuses a symlink at the task directory,
  the `minor/` directory used by `--into` or `result.md`.
- `mv` and `archive` require a symlinked card to resolve to the same file
  inside the project before and after the move.
  `mv` and `new` check all cards they need to renumber before changing the queue.
  Single and bulk `fold` reject external or dangling journal symlinks before
  printing a draft or removing archive directories, including in `--dry-run`.
- `lint` checks living docs, links, anchors, placeholders, config, glossary,
  ADR index and tracker structure.
- `gates` runs commands in order and stops at the first failure unless
  `--keep-going` is set. When a changed-path set is available, a scoped
  command runs only if a `when` glob matches. `--dry-run` lists all entries.
- `upgrade` resolves a release tag, updates the pin and invokes `init` to
  refresh owned files. A full tracking upgrade checks the journal header
  before saving the config. On the current release, a stale pin in an
  untouched guide still triggers `init`. Edited guides need manual pin updates
  and do not trigger repeated upgrades. Use `--dry-run` to inspect the plan.

## seed

Choose exactly one mode. `seed --scan [--json]` lists gate and subsystem
candidates with evidence and writes nothing. `seed --queue-reference`
requires tracking and an existing `<docs>/reference/README.md`. It reads
the first link in each table row and creates queue tasks for missing local
pages. It skips external links, existing files and already seeded tasks.
Combining the modes or passing `--json` to `--queue-reference` exits 1.

## readiness

`readiness N` inspects criteria, responses, gaps and completion rules without
writing. With `--json`, the same data is one JSON document on stdout.
`supported` exits 0, `issues` exits 1 and `unknown` or `not-applicable` exits 2.

## Refusals and writes

Commands validate all numbers, paths, status directories, config values and
ownership conditions that can be checked before writing. A refusal leaves the
working tree unchanged. A filesystem failure during a multi-task move is not
rolled back; the command reports the point of failure.

## Repository release script

In the tool repository, `npm run release -- X.Y.Z --bump` synchronizes
`package.json`, `package-lock.json` and the `backslop.json` stamp. Review
and commit the bump before running `npm run release -- X.Y.Z` on clean `main`.
The default Git-only release runs gates and pushes `refs/heads/main` and
`refs/tags/vX.Y.Z` atomically. `--no-publish` remains accepted. Only
`--publish` opts in to npm publication.
