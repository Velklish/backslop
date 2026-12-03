# ADR-058: Task outcome criteria and results

**Status:** Accepted
**Date:** 2026-12-03

## Context

The task and result are preserved together, but work steps and an overall outcome do not account for each promised outcome. The product direction calls for visible gaps and a complete local copy of external task statements.

## Options

Keep prose alone, add a separate report, or put locally referenced criteria and responses in the existing task and result. A separate report duplicates the record and complicates retrieval; prose without references makes omissions harder to see.

## Decision

Use ordinary Markdown in the existing files. The task and result criteria headings are `## Outcome criteria` (English) and `## Критерии результата` (Russian); the result also has `## Unresolved gaps` or `## Нерешённые вопросы`. A section runs until a level-one or level-two heading or end of file, excluding fenced content; the existing Documentation paragraph stays before these sections. Task criteria are single lines `- C1: text`, with nonempty text and IDs formed by ASCII `C` plus a positive decimal without leading zeroes. IDs are unique within the task, stable and not reused for different criteria. Result responses are single lines `- C1: STATE | explanation`, with a matching ID, nonempty evidence or reason, and a shared state: `SUPPORTED`, `UNMET`, or `UNVERIFIED`. A blank or missing response is unknown, not an explicit `UNVERIFIED`; malformed and duplicate references cannot count as fulfilled. A supported claim is not independent proof.

The gaps section records unresolved criteria, not-run checks, limitations, workarounds and remaining work with their effect, or the standalone literal `NO_KNOWN_GAPS`. A blank or absent section is unknown, not that explicit claim. Neither criteria nor gaps supply the result's closing outcome or date; those belong in the opening result paragraph or legacy result heading.

For external tasks retain the identifier or link outside an unindented fenced verbatim copy of the complete source statement in Context; derived criteria are outside the fence. The backtick or tilde fence must be at least three characters and longer than any matching closing fence in the source. Fenced headings and links are not local criteria or links to rewrite. Archive preserves source text; fold's draft strips trailing whitespace, so no raw-byte equality is promised across retrieval. No synchronization is implied.

## Consequences

The format is readable without a service and survives existing archive and retrieval paths. Existing records are not rewritten or interpreted as fulfilled; there is no migration. Existing placeholder and outcome checks remain unchanged. [ADR-059](adr-059-project-completion-rules.md) defines inspection and opt-in enforcement of this format at completion, not an execution evidence store or semantic verification.
