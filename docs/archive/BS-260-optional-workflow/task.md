# BS-260 · Make the recommended workflow an explicit option

- **Scope:** [Installation and configuration](../../reference/01-layout.md) and [managed instructions](../../reference/05-orchestrator-contract.md)
- **Created:** 2026-10-28
- **Dependencies:** [BS-257 — Purpose and principles](../BS-257-project-purpose-and-principles/task.md)
- **Cost:** —
- **Previous order:** 40
- **Taken:** 2026-12-03

## Context

The owner chose independent tools from which the user assembles a process. The current [init implementation](../../../lib/init.js) installs a documentation/tracker layout and managed instructions. The [managed workflow](../../../templates/en/agents-section.md) and [task skill](../../../templates/en/skills/backslop-task/SKILL.md) prescribe worker/approver steps, closure and commits.

The task is to separate the recommended process from tool usage while preserving existing projects and data safeguards. This is an intentional product change, not a claim that the current documented behavior is a defect.

## Work to do

- Separate the commands, file-format and integrity contracts from the recommended workflow instructions. Provide an explicit choice to adopt the latter.
- Allow tracker use without installing the complete worker/approver procedure, required review cadence or recommended commit strategy. Explain the intrinsic requirements of commands such as fold independently of the optional process.
- Keep the current workflow available as a coherent supported option; avoid leaving conflicting instructions across AGENTS.md, ROLES.md, backlog/archive guides and selected skills.
- Define and document fresh-install and existing-project behavior. Preserve current behavior for existing projects unless the owner explicitly switches; repeated init and upgrade must retain the selected choice.
- Preserve unmanaged instructions, unrelated harness settings, existing data and explicitly configured completion conditions. Disabling a workflow must not disable format/Git safety checks.
- Use a bounded configuration choice rather than a general workflow/schema engine. Record the configuration and generated-file ownership contract in an ADR.
- Update source templates, Russian twins, generated repository material where applicable, and references in the same change.

## Out of scope

- Implementing documentation-only installation; [BS-261 — Standalone documentation](../BS-261-standalone-documentation/task.md) builds on this separation.
- Removing or weakening existing data-integrity safeguards.
- Building an orchestrator, adding adapters or automatically changing consumer configurations.

## Verification

- In a fresh tracker project without the recommended workflow, ordinary task creation, movement and result retrieval work without the complete role/review/commit instructions.
- With the workflow selected, the current documented lifecycle remains usable and its instructions are internally consistent.
- Repeat init and upgrade for both selections and an existing legacy project: the choice persists and no process is added or removed silently.
- Verify ownership boundaries and preservation of unmanaged AGENTS.md content, foreign harness files and existing task/history data.
- Test the actual generated instruction set, not only the configuration flag. Run targeted installation, migration and template checks plus applicable configured gates.
