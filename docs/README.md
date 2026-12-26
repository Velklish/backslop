# backslop documentation

This index is the entry point for the self-hosted documentation. The repository
README covers installation and the short command tour; these pages describe the
current v2.0.0 contracts.

## Product and operating documents

| Document | Purpose |
|---|---|
| [PRODUCT.md](PRODUCT.md) | Product purpose, audience and principles |
| [GLOSSARY.md](GLOSSARY.md) | Normative terminology and code evidence |
| [ROLES.md](ROLES.md) | Worker, approver, orchestrator and owner responsibilities |
| [reference/README.md](reference/README.md) | Reference page map |
| [backlog/README.md](backlog/README.md) | Rules for active task records |
| [archive/README.md](archive/README.md) | Rules for closed records and publication checks |

## Reference

- [01. Layout and formats](reference/01-layout.md)
- [02. CLI](reference/02-cli.md)
- [03. Lint gates](reference/03-lint.md)
- [04. Finding verification](reference/04-verification.md)
- [05. Orchestrator contract](reference/05-orchestrator-contract.md)
- [06. Module map](reference/06-module-map.md)

## Architectural decisions

| ADR | Decision |
|---|---|
| [039](adr/adr-039-node-runtime-delivery-release.md) | Node runtime, zero dependencies and tag delivery |
| [040](adr/adr-040-harness-adapters.md) | Static project-scoped Agent Skills package |
| [041](adr/adr-041-probe-command.md) | Optional mutation probe |
| [042](adr/adr-042-worker-brief.md) | Worker brief rendering |
| [044](adr/adr-044-closed-task-journal.md) | Closed-task journal |
| [045](adr/adr-045-gates-runner.md) | Gate runner and path scopes |
| [046](adr/adr-046-comment-length-gate.md) | Comment-length validation |
| [047](adr/adr-047-findings.md) | Findings and cost labels |
| [048](adr/adr-048-version-pin-upgrade-migrate.md) | Version pins and upgrade |
| [049](adr/adr-049-queue-order.md) | Queue order |
| [050](adr/adr-050-process.md) | File-based process |
| [051](adr/adr-051-localization.md) | English and Russian layers |
| [052](adr/adr-052-step-overrides.md) | Managed-block step overrides |
| [053](adr/adr-053-seed.md) | Documentation seeding |
| [054](adr/adr-054-tracks.md) | Read-only track inventory |
| [055](adr/adr-055-docs-rules-ship-to-projects.md) | Documentation rules |
| [056](adr/adr-056-adr-placeholder-gate.md) | Placeholder rejection |
| [057](adr/adr-057-markdown-heading-anchors.md) | Markdown anchors |
| [058](adr/adr-058-task-outcome-criteria.md) | Outcome criteria |
| [059](adr/adr-059-project-completion-rules.md) | Completion rules |
| [060](adr/adr-060-workflow-selection.md) | Workflow selection |

The table is deliberately a plain link index. Lint follows every living
document from this page and checks the links, anchors and glossary terms.

## Principles

1. Keep project knowledge beside the code in ordinary files.
2. Treat a contract change as a documentation and ADR change in the same pass.
3. Use evidence for claims; state unknown results as unknown.
4. Keep generated process files short, owned and safe to refresh.
