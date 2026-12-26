# ADR-050: Process records

**Status:** Accepted

## Decision

Tasks, decisions and documentation live as ordinary repository files. A task's
directory is its status. The worker implements and verifies; the approver
accepts and closes; an orchestrator assigns tracks. Steps 4–5 of the managed
procedure document only public contracts, CLI/config/schema behavior and
behavior changes.

An ADR is warranted when a choice is hard to reverse, surprising without
context and contains a genuine trade-off. The lightweight `backslop-writer`
checks that current docs match code and applies the technical-writing checklist;
it does not create process ledgers.

## Consequences

Git remains the storage and review boundary. A reader can inspect a task or
decision without a service, while lint enforces the structural parts of the
format.

Numbering is sequential: `new` waits 10 seconds for `backslop-new.lock`, and can
claim a lock older than 60 seconds after rechecking its identity; this is a
stale-lock claim, not an unconditional takeover.
