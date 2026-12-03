# BS-259 · Check completion against explicitly enabled project rules

- **Scope:** [CLI behavior](../../reference/02-cli.md) and [orchestrator contract](../../reference/05-orchestrator-contract.md)
- **Created:** 2026-10-28
- **Dependencies:** [BS-258 — Outcome criteria and gaps](../BS-258-task-outcome-criteria/task.md)
- **Cost:** —
- **Previous order:** 30
- **Taken:** 2026-12-03

## Context

The owner selected project-defined completion rules: show missing evidence and gaps by default, and refuse completion only for conditions the project explicitly enables. The outcome/result model is defined by [BS-258](../BS-258-task-outcome-criteria/task.md).

Today [fold preparation](../../../lib/fold.js) checks the result text, outcome and Git preservation conditions. The [gates runner](../../../lib/gates.js) runs configured commands separately. These existing safeguards must not be mistaken for semantic acceptance or removed by the new policy behavior.

## Work to do

- Add a read-only way to inspect completion readiness using the stored criteria, results and unresolved gaps. Define a concise human report and a stable machine-readable result.
- Distinguish known unmet conditions, missing information and recorded supporting claims. Validate only facts available to the tool; do not convert a reference or filled field into proof of correctness.
- Default to reporting new readiness gaps without introducing a universal completion prohibition. Retain existing data-integrity, result-format and Git-preservation safeguards.
- Let a project explicitly enable a small set of completion conditions, such as every criterion having a response or declared unresolved criteria preventing a completed outcome. Document each condition and its limits rather than adding a general rule language.
- Apply enabled completion requirements at the point where the existing lifecycle records a completed outcome. Inspect archive/fold ordering and define the boundary in the contract before implementing it; an earlier archive move is not by itself proof of completion.
- On refusal, explain the task, unmet rule and corrective action; leave task data and the index unchanged by that refused operation.
- Handle rejected and merged outcomes separately so they do not require invented fulfillment evidence. Define behavior for legacy cards and missing information.
- Document configuration, report/exit-code semantics and the effect on existing workflows, with an ADR and the required language twins.

## Out of scope

- Automatic test execution as a side effect of the read-only inspection, changing tests into advisory checks, or reusing old verification across commits.
- Agent identity enforcement, orchestration, signed attestations, external approvals or a general policy engine.
- Automatically deciding whether code satisfies a natural-language requirement.

## Verification

- For the same unresolved criterion, the default configuration reports the gap without a new completion block; an explicitly enabled rule refuses the completed outcome with a precise reason.
- Read-only inspection leaves files and index byte-for-byte unchanged. A refused completion operation does not partially mutate task state.
- Cover fulfilled, unmet, unknown, legacy, rejected and merged cases; malformed policy configuration fails clearly rather than disabling policy silently.
- Existing archive/fold safeguards remain effective with policies disabled. Disabled new rules do not relax existing structural or Git checks.
- Exercise the actual archive/result/fold sequence with enabled rules, and verify human/JSON/exit-code agreement. Run applicable configured gates and retain the exact commands and outcomes.
