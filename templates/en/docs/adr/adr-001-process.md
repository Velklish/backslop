# ADR-{{adrNumber}}: Documentation process

**Status:** Accepted
**Deciders:** owner

## Context

Documentation describes current code and carries evidence. `{{cli}} init` refreshes owned guides and the `LOG.md` header; a living document is at most 64 KB.

## Decision

Document public contract, CLI, config, schema, or behaviour changes in the same pass. Create an ADR only for a hard-to-reverse, surprising choice with a genuine trade-off. `GLOSSARY.md` defines terms, `Code`, definitions <= 280 characters, and unconditional `Retired terms`.

## Consequences

`quote:` checks target source and config; Markdown-to-Markdown is not used. The optional `backslop-writer` skill can be installed at project scope.
