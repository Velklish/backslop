# backslop — the tool's repository

## Repository

- `src/` holds the CLI. `npm run build` compiles it to `dist/`. `templates/` holds generated process files;
  `test/` holds tests; `docs/` holds project documentation and records.
- The self-hosted command is `node dist/bin/backslop.js`.
- Read [the reference map](docs/reference/README.md) and [the module map](docs/reference/06-module-map.md) for implementation entry points.

## Templates and language

- English templates in `templates/en/**` are the source layer. Russian twins in
  `templates/**` change in the same commit.
- `docs/backlog/README.md`, `docs/archive/README.md`, `docs/ROLES.md` and the
  header of `docs/archive/LOG.md` are rendered from templates.
- Other documentation is project content. Original repository prose is English;
  Russian is limited to Russian templates, translation data and evidence.

## Invariants

- Node >= 26 and standard library only at runtime. Use strict TypeScript 7.
- User-facing CLI text goes through `msg(lang, en, params)` in `src/lib/i18n.ts`.
- Printed paths go through `toPosix` in `src/lib/util.ts`.
- A new template placeholder must be declared in `TEMPLATE_KEYS` in `src/lib/templates.ts`.
- A new command or lint gate is documented in the module map.

## Contract changes

- A command or public behavior change updates the relevant reference page and
  README in the same pass.
- A contract change needs the ADR that owns the question, rewritten in place
  when that question already has a decision.

## Verification protocol

- An unverified finding follows [the verification protocol](docs/reference/04-verification.md).
- Evidence names a path, command or output. Unknown results stay unknown.

## Gates

- `node dist/bin/backslop.js gates` runs `npm run build`, `node dist/bin/backslop.js lint` and `npm test`.
- Confirm a lint gate with a red probe in `test/integration/lint/`.
- With no `probe` field, describe any manual check outside the managed block.

## Comments

- In `bin/`, `src/`, `test/` and `scripts/`, a comment is at most two lines,
  each at most 100 code points.
- Make the code self-explanatory through naming and structure; only public contracts and architectural decisions go to `docs/`.
- No origin notes, review remarks or restatements of the code below.
- `test/contract/validation/comment-length.test.mjs` checks only length and width.

## Release

The default release is Git-only. `--no-publish` remains accepted. Use
`--publish` only to opt in to npm publication.

1. Run `npm run release -- X.Y.Z --bump` to sync the versions in `package.json`
   and `package-lock.json` and refresh the `backslop.json` stamp through `init`.
2. Review the diff and commit it as `Release vX.Y.Z: version bump`.
3. Run `npm run release -- X.Y.Z` from a clean `main` to run gates, create
   the tag and push `refs/heads/main` and `refs/tags/vX.Y.Z` atomically.

## Commits and branches

- `origin` has only `main`; there are no merge requests.
- Workers use local branches or worktrees and do not push or remove them.
- Task acceptance commits start with `BS-N:`; maintenance commits start with
  `BS: …`.

<!-- backslop:start -->
## Tasks and decisions — backslop

Read `cli`, `docs`, and `prefix` in `backslop.json`.

**Startup.** Use the configured CLI and read `docs/GLOSSARY.md`. Keep authored
files and state unknown results instead of guessing.

**Procedure.**

1. Take the first queued task with `node dist/bin/backslop.js status`, or create one with `node dist/bin/backslop.js new`.
2. Name scope, cost, criteria, and evidence.
3. Make the smallest reversible change in the assigned files.
4. Keep public contracts, glossary terms, and adjacent links consistent.
5. Update docs and an ADR when the contract or behavior requires it.
6. Run `node dist/bin/backslop.js gates`; report exit codes and `gates N, green M`.
7. Commit as `BS-N: ...` and report files, checks, and remaining gaps.

Worker boundaries: change only the assigned worktree; do not edit or archive
existing task files, `docs/archive/`, or another worker's files. Do not push,
release, or remove the worktree.
<!-- backslop:end -->
