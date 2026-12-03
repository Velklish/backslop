# BS-261 · Support documentation without the task tracker

- **Scope:** [Documentation layout](../../reference/01-layout.md), [seed CLI](../../reference/02-cli.md) and [lint](../../reference/03-lint.md)
- **Created:** 2026-10-28
- **Dependencies:** [BS-260 — Optional workflow](../BS-260-optional-workflow/task.md)
- **Cost:** —
- **Previous order:** 50
- **Taken:** 2026-12-03

## Context

The owner considers current reference documentation, architectural decisions and a glossary an independent value, useful even when a project does not use Backslop task tracking.

The current [init implementation](../../../lib/init.js) prepares both documentation and tracker directories. The [documentation index template](../../../templates/en/docs/README.md) links both sets. The [writer skill](../../../templates/en/skills/backslop-writer/SKILL.md) requires a task for audit mode and files every finding into the tracker. Its existing currency/style checks are capabilities to reuse, not rewrite.

## Work to do

- Provide an explicitly selectable documentation-only setup using the separation established by [BS-260](../BS-260-optional-workflow/task.md).
- Support creating and maintaining ADRs, glossary and subsystem reference, documentation seeding, link checks and currency review without creating a backlog, archive or task-role process.
- Make documentation lint check the selected documentation contract; absence of a tracker in this mode is not an error, while broken links and malformed selected documentation still fail.
- Adapt seed/writer guidance so a project without task tracking can receive a readable report of documentation gaps and findings without a fake task or mandatory filing. Preserve the existing filing behavior when tracking is enabled.
- Keep the existing full setup supported. Define switching and upgrade behavior without deleting existing tasks, results or documentation; enabling tracking later must not overwrite authored documents.
- Preserve source-evidence requirements and the distinction between structural lint and a semantic reading pass. Documentation-only mode must not present unverified statements as established facts.
- Update configuration/command contracts, templates and Russian twins, applicable rendered files and user examples. Record the layout/configuration decision in an ADR.

## Out of scope

- A hosted documentation service, a new wiki, a general specification framework or migration to an external tracker.
- Rewriting existing writing/audit criteria or reducing their evidence requirements.
- Automatically deleting tracker data or converting consumer projects to the new setup.

## Verification

- Initialize a fresh documentation-only fixture, create an ADR, populate reference/glossary, and run documentation checks without tracker directories or workflow requirements.
- A writer/seed walkthrough produces usable documentation and a standalone findings report without a task number. An enabled tracker retains its filing behavior.
- Broken documentation links and invalid ADR data remain detectable in documentation-only mode.
- Repeat init and upgrade, then enable tracking: authored documentation survives, required new links are valid, and existing tracker data is never silently removed when changing selection.
- Cover CLI/template/migration behavior with focused tests and retain a manual or agent walkthrough for semantic skill behavior. Do not claim that generated files alone prove the agent workflow.
