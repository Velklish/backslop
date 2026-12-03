# Product purpose and principles

Backslop serves a developer working across agent sessions, tools, and models who needs to assess the outcome behind an agent's claim that work is done. It also preserves current project knowledge independently of task tracking.

## Principles

- **Alongside code:** data lives in the repository with the code it describes.
- **Ordinary files:** data remains readable and editable without a special UI.
- **Across agents:** data and tools remain useful across agents, sessions, tools, and models.
- **Independent use:** individual tools should be usable without adopting the complete workflow.

Expose unresolved criteria, missing checks, limitations, and workarounds by default. Enforce completion conditions only when the project explicitly enables them. Structural checks can verify a record's shape or a link, not whether the record is true or the promised outcome was achieved; a person or agent must judge the evidence.

Reference, ADRs, and a glossary have value on their own, whether or not a project tracks tasks with backslop.

## External tasks

For an external issue, a local backslop card must contain the full source task statement: context, requested work, constraints, and acceptance criteria. Retain the external identifier or link for provenance; a link or short summary alone is not the local task.

Agent findings, local detail, and the outcome can accompany the source statement. Duplication does not automatically synchronize changes and does not make backslop the team's primary tracker. Keep the local statement current deliberately when the source changes.

## Examples

**External tracker alongside backslop.** A team keeps issue `EX-42` in its existing tracker and creates a local card containing this full source statement, with `EX-42` as provenance:

> Context: Readers cannot find archived articles by title.
> Requested work: Add title search to the archive page.
> Constraints: Keep existing article URLs unchanged; do not add a hosted search service.
> Acceptance criteria: A title query finds matching archived articles, and an empty result is clearly shown.

The card can add investigation and verification results locally. No platform integration or automatic synchronization is implied.

**Documentation without tracking.** A developer consults the repository's reference, ADRs, and glossary to understand a service without using its task tracker. These are ordinary files today; a documentation-only installation that omits the bundled tracker is planned direction, not a current setup option.

## Direction and current behavior

`init` lays down a bundled documentation and tracker skeleton. Its recommended workflow is the default, but a project can explicitly [install the tracker without the procedure](../README.md#choose-a-workflow). This does not turn off tracker safeguards or install documentation on its own. See the [reference](reference/README.md) for what the commands check.
