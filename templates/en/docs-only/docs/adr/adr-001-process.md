# ADR-{{adrNumber}}: Keep project documentation with the code

**Status:** Accepted
**Date:** {{date}}
**Deciders:** the project owner

## Context

Readers need to find current behaviour, decision rationale and the project's vocabulary without relying on a particular tool or service.

## Decision

Keep the [documentation index](../README.md), [subsystem reference](../reference/README.md), decisions and [glossary](../GLOSSARY.md) in this repository. Cite the source of each claim and distinguish what has not been verified.

## Consequences

- `{{cli}} lint` checks the structure, not the truth of an explanation. Authors check documentation against code and other evidence when behaviour changes.
