# ADR-057: Markdown heading anchors use a local contract

**Status:** Accepted
**Date:** 2026-10-09
**Deciders:** Repository maintainer at acceptance

## Context

The generic link checker computes heading anchors locally in [src/lib/links.ts](../../src/lib/links.ts). A deployment-specific renderer measurement cannot define a reproducible product contract, and a claim of full platform compatibility is broader than the fixed named-entity table the implementation supports.

## Options

- **A public renderer contract** would require independently maintained platform fixtures and a demonstrated correspondence for every supported case.
- **A precise local contract** states the current preprocessing, slug filtering, duplicate handling and entity limits and makes them reproducible without an external service. Chosen.
- **Platform selection** would add a mode without a demonstrated behaviour difference; it is not needed.

## Decision

Use the [heading-anchor contract](../reference/03-lint.md#heading-anchor-contract) as the supported rule. Named entities decode only own entries of the fixed table; inherited Object properties do not supply entity values. Keep the other preprocessing, slug filtering and duplicate rules. Keep the generic checker in this product; keep organization-specific renderer measurements in the integration project. [Local tests](../../test/unit/markdown/links.test.mjs) define heading and entity fixtures independently of any deployment.

## Consequences

- `node --test --test-concurrency=1 test/unit/markdown/links.test.mjs` reproduces the heading and entity expectations locally.
- The named-entity table remains deliberately limited. Unknown names retain source text before slug filtering, including `&constructor;` and `&CONSTRUCTOR;`, which yield `constructor`. Link checks accept that fallback fragment and reject a function-derived fragment. Numeric references and code spans retain their existing rules.
- Future compatibility claims need public fixtures or an explicit contract change, rather than a private measurement.
