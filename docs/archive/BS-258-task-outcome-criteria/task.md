# BS-258 · Connect task outcome criteria to results and unresolved gaps

- **Scope:** [Task and result formats](../../reference/01-layout.md)
- **Created:** 2026-10-28
- **Dependencies:** [BS-257 — Purpose and principles](../BS-257-project-purpose-and-principles/task.md)
- **Cost:** —
- **Previous order:** 20
- **Taken:** 2026-12-03

## Context

The approved priority is to assess fulfillment of the promised outcome and expose gaps and workarounds. The [task template](../../../templates/en/task.md) has Work to do and Verification sections; the [result template](../../../templates/en/result.md) has an overall outcome, verification and documentation paragraphs. They do not define a response to each expected outcome.

The [task skill](../../../templates/en/skills/backslop-task/SKILL.md) already asks workers to report open issues and workarounds. Extend and connect that requirement to the stored task/result formats rather than introducing another independent report.

## Work to do

- Define a small, readable way to state observable outcome criteria in a task and match each criterion to its response in the result. Implementation steps and a list of changed files do not substitute for outcome criteria.
- For each criterion, distinguish a supported fulfillment claim, an unmet outcome and an outcome that remains unverified. Include the supporting reference or explanation; lack of an answer remains unknown.
- Give unresolved criteria, checks not performed, limitations, workarounds and remaining work an explicit place in the result. Explain their effect on the requested outcome. A missing section must not be interpreted as a declaration that no gaps exist.
- Keep the source task statement when the task comes from an external tracker, with its source identifier or link. The local card duplicates the full statement; derived criteria, agent findings and result supplement it. Copying is performed by the author or agent, without a new tracker integration.
- Update the task/result templates and relevant skills in both languages, the affected rendered project files, and the format/CLI documentation. Record the format contract decision in an ADR.
- Preserve reading and retrieval of existing cards and archived results. Missing new fields in legacy records must be represented honestly rather than silently marked fulfilled. Specify compatibility and migration behavior before altering validation.
- Do not require an external service or a separate specification hierarchy to use these formats.

## Out of scope

- Automatically proving semantic correctness, mandatory independent review or a new command-execution evidence store.
- Blocking completion based on new project policies; that is [BS-259 — Project completion rules](../BS-259-project-completion-rules/task.md).
- Changing historical task bodies or treating author-entered claims as independently verified execution results.
- External tracker synchronization or new specification/delta tooling.

## Verification

- A task with three criteria produces a result that accounts for all three; cover fulfilled, unmet, unverified and omitted responses. An omission cannot render as success.
- Show an honest result for a skipped check and for a workaround that affects a criterion. Missing gap data differs from an explicit statement that there are no known gaps.
- An externally sourced example remains understandable from the Backslop card when the tracker cannot be reached; the complete source statement and reference survive into the result/retrieval flow.
- Exercise new records through archive, fold and show, and retain fixtures for reading legacy task/result records without fabricating new evidence.
- Add focused regression checks for changed parsers/renderers and English/Russian template parity; run the applicable configured gates on the implementation commit and record commands, exits and remaining limits.
