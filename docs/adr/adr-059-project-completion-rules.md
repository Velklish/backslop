# ADR-059: Explicit project completion rules

**Status:** Accepted
**Date:** 2026-12-03

## Context

[Task and result files](adr-058-task-outcome-criteria.md) already hold local criteria, responses and gaps. Projects need to see what the record says without mistaking a filled-in result, or the move into the archive, for verified acceptance.

## Options

Always requiring supported criteria would block legacy or intentionally incomplete records. Reporting alone preserves those records but cannot enforce a project's explicit requirements. A rule language or a second evidence store would widen the contract without checking whether the author's claim is true.

## Decision

Inspect the existing Markdown with `readiness N [--json]`, without writes or running checks. Distinguish recorded support, known issues and missing information. A project may enable `require-criterion-responses` to require one valid response per criterion, or `require-supported-criteria` to require `SUPPORTED` for every criterion. Both require at least one valid criterion and reject ambiguous or invalid criteria/response records; gap prose is advisory.

Enforce these rules only when single `fold N` would record an explicitly completed outcome, including its dry run. No rules are enabled by default. `archive`, bulk `fold`, and rejected or merged outcomes do not apply completion rules. Policy refusal occurs before Git index or working tree changes and leaves the archive directory available for correction. The existing result and Git-preservation safeguards still apply.

## Consequences

No migration or rewrite is needed. A project enabling either rule may need to supply missing records before folding a completed legacy directory individually. Readiness is an account of the files, not proof of correctness or a prediction that fold's independent safeguards will pass. The [CLI](../reference/02-cli.md#readiness) and [JSON contract](../reference/05-orchestrator-contract.md#readiness---json) specify the outputs and exits.
