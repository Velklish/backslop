# 01. Layout and formats

This page is for maintainers who need the exact v2.0.0 project layout. Command
behavior is in [02. CLI](02-cli.md); checks are in [03. Lint gates](03-lint.md).

## What `init` lays down

```text
<project>/
  backslop.json
  AGENTS.md                         managed block
  docs/README.md                    index
  docs/GLOSSARY.md                  terminology and evidence
  docs/reference/README.md          reference map
  docs/ROLES.md                     tracking workflows only
  docs/adr/adr-NNN-<slug>.md        decisions
  docs/backlog/                     task statuses (tracking workflows)
  docs/archive/README.md            archive rules (tracking workflows)
  docs/archive/LOG.md               folded-task journal (tracking workflows)
```

The repository also ships the optional `backslop-writer` documentation review
skill at `skills/backslop-writer/SKILL.md`. Install it from the project root
with `npx skills add Velklish/backslop`, without `-g` or `--global`.
Project scope prevents the skill from leaking into repositories that do not use
backslop. One-time setup and documentation seeding live in
[INSTALL.md](../../INSTALL.md). Claude Code users can add `@AGENTS.md` to
`CLAUDE.md` to load the standard project instructions.

`recommended` is the default workflow. `tracker` keeps records and checks
without the full role procedure. `docs-only` creates docs, ADRs and the glossary
and omits task directories. `docs-only` is a fresh setup option. `init` refuses
to disable existing tracking or convert reserved `backlog/`, `archive/` or
`ROLES.md` paths.

## `backslop.json`

| Field | Default | Meaning |
|---|---|---|
| `prefix` | `BS` | Uppercase task identifier prefix. |
| `docs` | `docs` | In-project documentation directory. |
| `cli` | `npx --yes github:Velklish/backslop#vX.Y.Z` | Exact command stored in generated instructions. |
| `gates` | `["<cli> lint"]` | Always-run strings or `{ "command", "when" }` path-scoped entries. |
| `completionRules` | `[]` | Optional rules for completed single folds. |
| `probe` | absent | Optional mutation-probe command. |
| `writer` | absent | Optional writer path scopes. |
| `version` | absent | Layout stamp written by `init`. |
| `source` | absent | Git source used to resolve release tags. |
| `lang` | `en` on first init | `en` or `ru` for generated files and messages. |
| `workflow` | `recommended` | `recommended`, `tracker` or `docs-only`. |
| `lint.maxDocBytes` | `65536` | Maximum bytes for each living Markdown file. |
| `lint.allowAssets` | `[]` | Globs relative to `docs` for allowed non-Markdown assets. |
| `agents.stepOverrides` | absent | Replacement text for managed steps `"1"` through `"7"`. |

Legacy v1 `tools` and `hooks` fields are tolerated when loading an existing
config. `init` and `saveConfig` strip those fields when they write the config.
Paths must remain inside the project, and `docs` rejects unsafe symlinks.

Numbering uses `backslop-new.lock` while a new task number is chosen. A waiter
retries for 10 seconds; an abandoned lock older than 60 seconds can be claimed
after rechecking its identity.

## Task and archive formats

A task is `<prefix>-N-<slug>.md` in `triage/`, `queue/`, `active/`, `deferred/`
or `minor/`. Its header may contain `Order`, `Previous order`, `Scope`,
`Created`, `Taken`, `Dependencies`, `Parent` and `Cost`, followed by sections
such as `Context`, `Work to do`, `Verification` and `Deferred`.

`archive N` creates `docs/archive/<id>-<slug>/task.md` and `result.md` and
`fold N` removes that directory and appends a journal line to `LOG.md`.

## Ownership and refresh

`init` replaces the managed `AGENTS.md` block between its two markers and
preserves the rest of the file. With tracking enabled, each `init` refreshes
untouched v2 and v1.1.1 renders of `docs/backlog/README.md`,
`docs/archive/README.md`, `docs/ROLES.md` and the `docs/archive/LOG.md` header.
For v1.1.1 the backlog guide must name the current project, and both CLI
commands in the journal header must use the same invocation.
Journal entries survive the refresh. No workflow or language change is required.

In `recommended`, a plain `init` keeps hand-edited guides. An explicit
`--workflow` checks for an untouched render before replacing a guide and
refuses conflicting edits. Keep project policy outside the generated guides.

To enable tracking in a `docs-only` project, run `init --workflow tracker`
or `init --workflow recommended`. `init` adds tracker files and refreshes an
untouched `docs/README.md`. It preserves an authored index and prints a note
to link `ROLES.md` if needed. The glossary, reference and existing ADRs stay
as written.

## v1 to v2 upgrade

The v1 `upgrade` implementation calls removed `migrate` and `changelog` steps.
For an existing v1 project, run the v2 command directly:

```bash
npx --yes github:Velklish/backslop#v2.0.0 upgrade --to 2.0.0
```

If the v1 command already changed the pin, restore the old pin from Git or
temporarily set `cli` to the command above, then run `upgrade`, inspect the
refresh, and commit it. v2 `upgrade` calls `init` itself.
