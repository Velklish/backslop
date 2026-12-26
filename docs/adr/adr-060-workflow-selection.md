# ADR-060: Default to the recommended workflow; allow tracker or documentation alone

**Status:** Accepted
**Date:** 2026-12-03
**Deciders:** the project owner

## Context

The tracker stores and checks tasks independently of who moves, reviews or closes them, but `init` has always installed a managed block and guides that prescribe those responsibilities. Projects that already work differently need the tracker without taking on the recommended procedure. Existing projects rely on that procedure not changing implicitly.

Reference, decisions and glossary also have value independently of task tracking. Keeping a dormant tracker in every installation would impose links, lint expectations and filing practices that a documentation reader does not need.

## Options

- Make the procedure opt-in on a fresh install. That would change what bare `init` means and make fresh and legacy defaults differ.
- Keep bare `init` as it is and offer explicit `tracker` and `docs-only` options. One setting selects the layout and its instructions. Do not introduce independent toggles that can disagree about whether tracking exists.

## Decision

`init --workflow recommended|tracker|docs-only` stores the selection in
`backslop.json`. An absent field means `recommended`. Bare `init` and
`upgrade` preserve the project's selection. `upgrade` calls `init` to
refresh the layout after changing the pin.

| Workflow | Generated instructions and layout |
|---|---|
| `recommended` | Worker and approver procedure, tracker guides, task directories and journal. Only this workflow applies `agents.stepOverrides`. |
| `tracker` | Record-keeping procedure, tracker backlog guide and roles document. Task formats, archive guide and journal are shared with `recommended`. |
| `docs-only` | Documentation procedure, index, reference, glossary and decisions. No tracker directories, roles document or journal. |

`src/lib/init.ts` and `src/lib/rules-docs.ts` enforce the
[ownership rules](../reference/01-layout.md#ownership-and-refresh). Each
`init` replaces the managed block and preserves text outside its markers.
With tracking enabled it refreshes untouched v2 and v1.1.1 renders of
`backlog/README.md`, `archive/README.md`, `ROLES.md` and the `archive/LOG.md`
header under the configured docs directory. For v1.1.1, the backlog guide
must contain the current project name and the journal header must use one
valid CLI value throughout. Journal entries survive.
A plain `init` in `recommended` preserves edited guides. An explicit
`--workflow` refuses conflicting guide edits before replacing files.

`docs-only` is a fresh setup option. Existing authored documentation is
allowed. Reserved `backlog/`, `archive/` or `ROLES.md` paths conflict, and
`init` refuses to disable an existing tracker. `src/lib/config.ts` rejects
nonempty `completionRules` in this mode. Documentation lint, gates, ADRs
and `seed --scan` remain available. Task commands and `seed --queue-reference`
refuse.

A `docs-only` project can opt in with `init --workflow tracker` or
`init --workflow recommended`. This adds tracking files and refreshes an
untouched documentation index. For a custom index, `init` keeps the text
and asks the owner to link `ROLES.md` if needed. Existing ADRs, reference
pages and glossary entries stay intact.

## Consequences

- Projects can adopt task tracking without adopting the worker procedure.
- Keep local policy outside generated guides and the managed block.
- In `docs-only`, report findings and unresolved checks directly in the
  documentation. The optional documentation review skill is installed
  separately as described in [INSTALL.md](../../INSTALL.md).
