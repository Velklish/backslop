# 06. Module map

This map points contributors to the v2.0.0 source seams. Tests are grouped by
the behavior they protect in the `test/` directory.

| Area | Entry points | Responsibility |
|---|---|---|
| CLI dispatch | `bin/backslop.js`, `src/bin/backslop.ts`, `src/lib/cli.ts` | Entrypoint launcher, compiled wrapper and `runCli` |
| Configuration | `src/lib/config.ts` | Defaults, validation and project directories |
| Initialization | `src/lib/init.ts`, `src/lib/rules-docs.ts`, `INSTALL.md` | Skeleton, managed block, owned docs and onboarding guide |
| Templates | `src/lib/templates.ts`, `templates/` | Rendering, placeholders and language twins |
| Skills package | `skills/backslop-writer/SKILL.md` | Static project-scoped documentation review skill |
| Tasks | `src/lib/tasks.ts`, `src/lib/new.ts`, `src/lib/mv.ts` | Records, numbers, statuses and moves |
| Archive | `src/lib/archive.ts`, `src/lib/fold.ts`, `src/lib/log.ts`, `src/lib/show.ts` | Closed records and journal retrieval |
| Decisions | `src/lib/adr.ts`, `src/lib/adr-scan.ts` | ADR numbering and parsing |
| Documentation | `src/lib/mdwalk.ts`, `src/lib/links.ts`, `src/lib/glossary.ts`, `src/lib/lint.ts` | Living-doc walk, links and lint gates |
| Operations | `src/lib/gates.ts`, `src/lib/tracks.ts`, `src/lib/brief.ts`, `src/lib/readiness.ts` | Gates, workers and criteria |
| Release | `src/lib/upgrade.ts`, `scripts/release.mjs` | Version pins and tag release checks |
| Messages | `src/lib/i18n.ts`, `templates/i18n/ru.mjs` | Localized user-facing text |

The build compiles `src/` to `dist/` with strict TypeScript 7. Command modules
`fold`, `lint` and `seed` import link helpers from `links`.

When adding a command, update `src/lib/cli.ts`, its i18n keys, tests and this map.
When adding a lint gate, update `src/lib/lint.ts`, the gate help, tests and the
numbered list in [03. Lint gates](03-lint.md). Keep generated process text in
templates and render the owned project copies in the same change.
