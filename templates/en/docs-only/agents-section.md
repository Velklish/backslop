<!-- backslop:start -->
## Project documentation — backslop

This project uses `workflow: docs-only` in `backslop.json`. Start at [the documentation index]({{docs}}/README.md) for subsystem reference, decisions and glossary. Use `{{cli}} adr <slug>` for a decision, then link it from the index. Keep evidence with the text: a source path, command output or measurement. Label what you could not verify.{{hooksRule}}

**Agent startup.** Read `tools` and `cli` in `backslop.json`. If your harness is selected, run `{{cli}} lint --require-adapter <tool>` from the project root (`claude`, `cursor` or `codex`). If this adapter's outputs are missing or invalid, use `{{cli}} init` without selection flags, then repeat the check. Report unsafe paths or foreign files; do not overwrite them. Use the configured CLI as written and do not add an unselected adapter.

**Documentation work.** Run `{{cli}} seed --scan` for inventory candidates. If an adapter is selected, use `backslop-seed` to populate the docs and `backslop-writer` to check currency and style. Return a standalone report with evidence, open questions and checks not run. Use `{{cli}} lint` for structural checks; it does not verify claims against code. A documentation fix needs a check that fails on the old text where feasible; say when only a manual check was possible.

**Talking to the owner.** Ask only what the sources do not answer. State the question, why it matters, and what each answer would change.
<!-- backslop:end -->
