# BS-257 · Document Backslop purpose, audience and product principles

- **Scope:** [Layout and project instructions](../../reference/01-layout.md)
- **Created:** 2026-10-28
- **Dependencies:** none
- **Cost:** —
- **Previous order:** 10
- **Taken:** 2026-12-03

## Context

The owner approved this product direction on 2026-10-28. Backslop primarily serves a developer who delegates work to coding agents and needs to assess the result behind an agent's claim that work is done. The immediate priorities are fulfillment of the promised outcome and visible unresolved gaps or workarounds. Documentation is an independent product value, useful without the tracker.

The current [README](../../../README.md) describes a task tracker, decision log and process skills. The [layout reference](../../reference/01-layout.md) and [managed instructions](../../../templates/en/agents-section.md) describe the current bundled workflow. The target principles below are an owner decision, not a claim that every capability already exists.

## Work to do

- Establish one concise canonical statement of purpose and principles, linked from README, and align the introductory documentation with it.
- Name the primary audience: a developer working across agent sessions, tools and models. Explain two values: assessing task outcomes and preserving current project knowledge.
- State the four principles: data lives alongside code; ordinary files remain readable and editable without a special UI; data and tools remain useful across agents; individual tools can be used without adopting the complete workflow.
- Make unresolved criteria, missing checks, limitations and workarounds visible. By default, expose gaps; enforce completion conditions only when the project explicitly enables them. Separate structural checks from a human or agent's judgment about truth.
- State that reference, ADRs and glossary are useful independently of task tracking.
- For projects with an external issue tracker, require a duplicate Backslop card containing the full source task statement, including its context, requested work, constraints and acceptance criteria. Retain the external identifier or link for provenance. A link or a short summary alone is not the local task. Agent findings, local detail and outcome can accompany the duplicated statement.
- Explain that duplicating the task does not itself provide automatic synchronization or make Backslop the team's primary tracker.
- Distinguish existing behavior from this target direction. Include examples of tracker use alongside external issues and documentation use without tracking, identifying capabilities still planned.

## Out of scope

- Implementing the planned capabilities, changing installation defaults or applying a new workflow to existing projects.
- External tracker API integrations, automatic synchronization, agent orchestration, a general workflow designer or a complete specification framework.
- Claiming that a CLI can determine semantic correctness from a filled report.

## Verification

- Read the canonical statement and README independently: both identify the audience, the two values and the four principles, without promising unimplemented functionality.
- The external-task example includes the source statement locally and retains its external reference; it does not delegate the task definition to a URL.
- Protect the normative purpose and task-duplication passage with the existing quote lint mechanism in a persistent, linked document outside backlog/archive. Demonstrate a red check when the protected passage is missing or replaced by link-only delegation, then a green check on the corrected text. Do not snapshot the complete document.
- Check documentation links with `node bin/backslop.js lint`. Follow repository rules for any shipped English/Russian template changes and keep unrelated documentation untouched.
