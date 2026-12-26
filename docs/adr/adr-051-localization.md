# ADR-051: Layout language: the lang field and a second template set

**Status:** Accepted
**Date:** 2026-09-29
**Deciders:** Velklish

## Context

People read the CLI messages and generated Markdown in their project
language. Scripts depend on stable JSON keys. A language switch must keep
authored documents and task history intact.

## Options

Translating files at installation time would make the output depend on an
external translation step. Shipping both sets lets contributors check the
structure of each pair before release.

## Decision

- `backslop.json` requires `lang` to be `en` or `ru` (`src/lib/config.ts`).
  `init --lang` selects it explicitly and a new project without the flag gets `en`.
  Repeated `init` and [upgrade](adr-048-version-pin-upgrade-migrate.md#decision)
  preserve the choice unless the caller changes it with `init --lang`.
- `templates/en/` is the source layer. Russian twins use the same relative
  paths under `templates/`. `renderProjectTemplate` in `src/lib/templates.ts`
  selects the workflow variant and language for generated files and briefs.
  The optional `skills/backslop-writer/` package ships separately.
- `src/lib/lint.ts` checks template parity in the tool repository. Both layers
  must agree on files, placeholders and heading levels in order. The English
  layer must contain no Cyrillic. `TEMPLATE_KEYS` declares the placeholders.
- `msg(lang, en, params)` in `src/lib/i18n.ts` uses the English message as
  the key in `templates/i18n/ru.mjs`. Missing translations fall back to
  English. `src/bin/backslop.ts` delegates to `src/lib/cli.ts`, which selects
  English or Russian help from the project language hint.
- `src/lib/tasks.ts` reads English and Russian task labels together.
  `src/lib/status.ts` emits the same JSON keys for both languages.
- `init` updates the managed block, adds missing files and refreshes
  [untouched guides and the journal header](../reference/01-layout.md#ownership-and-refresh)
  in the selected language. It preserves journal entries and authored content.
  [Workflow selection](adr-060-workflow-selection.md#decision) governs edits
  and the index when a documentation project enables tracking.

## Consequences

Tasks in either language can coexist. Contributors update both template
layers together. Structural parity cannot establish that the translations
mean the same thing.
