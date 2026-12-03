---
name: backslop-seed
description: "Populate a docs-only Backslop project: inventory evidence, fill the index, glossary, ADRs and subsystem reference, and report gaps without filing tasks. Use for initial documentation or a repeat pass over unfilled sections."
---

# backslop-seed — populate project documentation

Use the configured CLI from the project root and confirm `workflow: docs-only` in `backslop.json`. If the skeleton is not installed, ask the owner before setting it up. Preserve authored documents: link existing material, fill placeholders, and add rows or sections instead of rewriting files.

## Inventory and questions

1. Run `{{cli}} seed --scan` (optionally `--json`) for gate and subsystem candidates with source pointers. Read the actual entry points, tests, configuration and existing documentation. Candidates are not verified facts. Use [the inventory guide](references/inventory.md) for what to read by hand.
2. Ask the owner only for missing decisions: disputed terms, unknown rationale, unclear boundaries, and which safe local commands belong in `gates`. Mark unanswered questions `[ASK]`; mark missing evidence `[TODO]` or a hypothesis. Do not present guesses as project facts.

## Populate and verify

1. Link authoritative documents from `{{docs}}/README.md`. Add glossary terms with source evidence using [the glossary guide](references/glossary.md).
2. Record owner-confirmed decisions with `{{cli}} adr <slug>`, using [the ADR backfill guide](references/adr-backfill.md). Add each ADR to the index. Do not invent historical rationale.
3. Write each confirmed subsystem page in `{{docs}}/reference/`: responsibilities, entry points, actual behaviour and the source of each claim. Add links to `{{docs}}/reference/README.md` only after the pages exist. List unwritten sections in the report, not as broken links.
4. Run `{{cli}} lint`. Check the prose against its evidence separately; green lint does not prove completeness or currency. Search for `[TODO]`, `[ASK]` and `[?]` outside examples and report the remaining gaps.

## Report

Return a readable report to the owner (in the reply, or at an agreed path). List what changed, where its evidence lives, remaining gaps or questions, and the next step for each. Give the commands, exit codes and checks not run. Do not create a task or use `seed --queue-reference`. Repeat only for remaining gaps or newly discovered material.
