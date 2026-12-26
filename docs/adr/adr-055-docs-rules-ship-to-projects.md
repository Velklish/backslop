# ADR-055: Documentation rules ship to projects

**Status:** Accepted

## Decision

The tool ships documentation rules through templates and enforces them with
`lint`: living Markdown is below 64 KiB, non-Markdown files under `docs/` need
`lint.allowAssets`, and every living document is reachable from
`docs/README.md`. Local links may use `#L` line anchors. TODO and ASK markers
are forbidden in non-fenced prose. Literal marker syntax is shown only in the
following fenced example:

```text
[TODO: fill this in]
[ASK: confirm this]
```

Quote checks target source or config files,
never another Markdown file. The glossary gate validates terms, evidence and
definition size.

The managed block in `AGENTS.md` is owned by markers. `init` refreshes the
rules guides and preserves project-specific documentation.

## Consequences

Documentation failures are visible before acceptance and the self-hosted docs
exercise the same limits as consumer projects.
