# ADR-041: The worker brief uses the project mutation-probe command

**Status:** Accepted
**Date:** 2026-09-28
**Deciders:** Velklish

## Context

A mutation probe checks that a changed test fails on deliberately broken code.
Each project has its own way to introduce that breakage. Workers need the
actual command and a reminder to report what happened.

## Options

- An invented default may run an unrelated command.
- Project prose alone leaves the orchestrator to copy the command into every brief.
- A config field lets the brief include the command whenever one is available.

## Decision

`probe` is an optional command string in `backslop.json`. Set it in the file.
`validateProbe` and `validateBlockValue` in `src/lib/config.ts` reject blank
or non-string values, line breaks, backticks and managed block markers.

`probeSlots` in `src/lib/templates.ts` renders the command through
`templates/en/agents-probe.md` or its Russian twin. `src/lib/brief.ts`
supplies `probeBullet` under “How to work” and `probeResult` in the requested
report. The bullet tells the worker to commit before running the probe.

Without `probe`, both brief placeholders render as empty strings. `brief`
writes a note to stderr. In `recommended`, `init` also prints a note about
the missing command. Step 6 in `templates/en/agents-section.md` and
`templates/agents-section.md` includes `{{probeRule}}`. The `result.md` template
has no probe placeholder.

## Consequences

- `brief > file` keeps the note out of the brief.
- A project can describe its manual check outside the managed block.
- Overriding a numbered step in `AGENTS.md` leaves the brief unchanged.
