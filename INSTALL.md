# Installing and seeding backslop

This is a one-time setup and seeding guide. Keeping onboarding instructions
here instead of a persistent skill avoids spending context on setup steps in
every agent session.

## 1. Initialise the repository

Use Node.js 26+. Run `init` from the project root:

```bash
npx --yes github:Velklish/backslop#v2.0.0 init
```

Add `--lang ru` for Russian generated files or `--workflow` (`recommended`,
`tracker`, or `docs-only`) to pick a workflow. `init` writes `backslop.json`,
the managed `AGENTS.md` block, and the `docs/` skeleton while preserving project
text outside owned sections. Claude Code users can add `@AGENTS.md` to
`CLAUDE.md` so the standard project instructions load automatically.

## 2. Seed documentation with evidence

Run these steps once after `init` (replace `<cli>` and `<docs>` with the
values from `backslop.json`):

1. Run `<cli> seed --scan` (or `<cli> seed --scan --json`) to inventory gate
   and subsystem candidates. Supplement the scan by reading source, config,
   commands, tests, and existing decisions; preserve authored files.
2. Ask the owner only about missing decisions or boundaries. Do not turn
   guesses into facts.
3. Populate `<docs>/GLOSSARY.md` with 10–30 project-specific terms (skip
   universally known stack names, library names, and one-off words). Use columns
   `Term`, `Code`, `Definition` and `Evidence`. The standard second heading is
   `Code`. `lint` also accepts the Russian equivalent or legacy `EN`. Both
   `Definition` and `Evidence` are required and accept [Russian headings](docs/reference/03-lint.md#glossary-columns).
   Distinguish each concept from its neighbours in at most 280 Unicode code
   points. Cite a file, symbol, command or measurement. In `Evidence`, lint
   treats backticked paths as files and checks identifiers separately.
   Record rejected synonyms in `Retired terms` and use the replacement in prose.
4. Populate `<docs>/README.md`, subsystem pages under `<docs>/reference/`, and
   decision records under `<docs>/adr/adr-NNN-<slug>.md` (`Proposed` until
   accepted, then `Accepted`, linked once from `<docs>/README.md`). In
   `workflow: "docs-only"`, omit task directories and report findings directly
   in the documentation set.
5. Run `<cli> lint` and report evidence, open questions, and checks not run.

## 3. Optional documentation review skill

Install `backslop-writer` from the project root without `-g` or `--global`:

```bash
npx skills add Velklish/backslop
```

Project scope keeps the skill inside repositories that contain `backslop.json`
and prevents it from leaking into unrelated projects. The skill reads `cli`,
`docs`, `prefix`, and `workflow` from `backslop.json`.

## 4. Upgrading from v1 to v2

The v1 `upgrade` flow calls removed `migrate` and `changelog` steps. Run the
v2 command directly:

```bash
npx --yes github:Velklish/backslop#v2.0.0 upgrade --to 2.0.0
```

Legacy `tools` and `hooks` fields in `backslop.json` are tolerated on load and
stripped automatically when `init` writes the config. If v1 already moved the
`cli` pin, restore the previous pin from Git or set `cli` to the command above,
run `upgrade`, inspect the diff, and commit the refreshed layout. After
upgrading, run `<cli> lint`. Replace leftover v1 `` `[TODO]` `` placeholders in
`docs/GLOSSARY.md` and `docs/reference/README.md`, or remove untouched v1
stubs and rerun `init`.
