<!-- backslop:start -->
## Tasks and decisions — backslop

This project uses the tracker without the recommended workflow. Read `{{docs}}/backlog/README.md` and `{{docs}}/archive/README.md` for the tracker requirements. Use the exact `cli` in `backslop.json`: `{{cli}} status` lists tasks (prefix `{{prefix}}`), `{{cli}} lint` checks the records, and `{{cli}} gates` runs the configured checks. Use `{{cli}} upgrade` when you decide to update.{{hooksRule}}

**Agent startup.** If `tools` in `backslop.json` selects your harness, run `{{cli}} lint --require-adapter <tool>` at the project root, with `claude`, `cursor` or `codex`. If this adapter's outputs are missing or invalid, run `{{cli}} init` without flags and repeat the check. If they pass, do not reinitialize because another adapter failed; diagnose other adapters separately with `{{cli}} lint --require-adapters`. Fix unrelated lint errors separately. An unselected harness or `tools: []` does not select an adapter.

A missing CLI, denied access, invalid config, unsafe path or foreign-file conflict is a blocker. Report the exact command and refusal; do not substitute another CLI, overwrite foreign files or install globally. Selected adapters install `backslop-seed` to populate documentation. If it is not discovered automatically, read `.claude/skills/backslop-seed/SKILL.md`, `.cursor/rules/backslop-seed.mdc` or `.agents/skills/backslop-seed/SKILL.md` for your harness.

**Talking to the owner.** When asking about a project decision, say what is being decided, why it matters and what each answer changes. When referring to a task, give its number and title together.
<!-- backslop:end -->
