# ADR-056: Placeholder gate

**Status:** Accepted

## Decision

`lint` rejects an unfilled placeholder in living prose. Literal syntax may be
documented in a fenced example:

```text
[TODO: describe the decision]
[ASK: confirm the owner]
```

The fenced example is data about the syntax, not an unfinished ADR.

## Consequences

An ADR must be complete before its link is accepted by the documentation index.
