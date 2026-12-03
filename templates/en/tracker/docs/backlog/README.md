# Backlog

The tracker for {{project}} stores one file per task. The directory is its status; `{{cli}} status` lists tasks instead of a separate index file. See the [archive](../archive/README.md) for closed tasks.

This file belongs to backslop: an update (`{{cli}} upgrade`, the `migrate` step) rewrites it from the template of the new version. Keep project instructions outside this file.

## Directories

| Directory | Contents | Commands |
|---|---|---|
| `triage/` | Unreviewed cards and findings | `{{cli}} new <slug> --title "…"`; add `--parent N[.M]` to file a finding with an Evidence field |
| `queue/` | Ordered work; lower Order comes first | `{{cli}} new <slug> --queue`; `{{cli}} mv N queue [--top \| --after M \| --restore]` |
| `active/` | Work in progress with a Taken date | `{{cli}} mv N… active` |
| `deferred/` | Deferred work with a reason and return condition | `{{cli}} mv N deferred` |
| `minor/` | Minor findings and hypotheses with Cost and Evidence | `{{cli}} new <slug> --parent N[.M] --minor --evidence "…" [--cost <level>] [--hypothesis]`; `{{cli}} mv N minor [--evidence "…"]` |
| [`../archive/`](../archive/README.md) | Closed tasks and the [journal](../archive/LOG.md) | `{{cli}} archive N`; fill `result.md`; optionally `{{cli}} fold N` |

## Record requirements

- `new` allocates task numbers across the current tree, local branches and worktrees. It locks allocation in Git; clones and unfetched branches can still allocate the same number. `lint` detects duplicates.
- `mv` rewrites links to moved cards and maintains status fields. For example, queue order must be a unique integer. Leaving the queue records Previous order; `--restore` uses it when returning the card.
- Fill Scope with a [reference](../reference/README.md) link in queue, active and deferred. An empty Scope in minor is a warning. A deferred card needs its reason and return condition. `lint` checks placeholder lines outside triage and an unfilled finding Evidence field once it leaves triage. Minor findings require evidence; `major` or `critical` in minor must be marked `--hypothesis`.
- `quote:<path>` guards a current invariant; `quote:before:<path>` keeps a snapshot without checking for content drift. Both forms require the target and a closing marker.
- Keep `result.md` with the outcome, evidence and known gaps. `{{cli}} readiness N` reports what's recorded. Only enabled `completionRules` can block a single completed fold for missing or unsupported criteria. Before folding, preserve attachments in Git or move them outside the directory. If you fold, keep the draft when the journal has no body revision and [verify the fold before publication](../archive/README.md#verify-before-publication). Close a minor entry into an archived batch with `{{cli}} archive N.k --into M`.
- Project checks are the `gates` list in `backslop.json`; run them with `{{cli}} gates`. `{{cli}} lint` checks tracker records and documentation in either workflow.
