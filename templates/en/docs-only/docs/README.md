# {{project}} documentation

Start here to find how the project works, why decisions were made, and what its terms mean.

| Document | Topic | Status |
|---|---|---|
| [Reference](reference/README.md) | How the current code works | Living |
| [Glossary](GLOSSARY.md) | One concept, one name | Living |

[Documentation decisions](adr/adr-{{adrNumber}}-process.md) describe how this repository keeps project knowledge. The ADR states its own status.

## Cross-cutting principles

1. **Keep current decisions.** When a decision changes, update the ADR that governs the question. Git keeps the previous text.
2. **Distinguish evidence from assumptions.** Cite the source file, command output or measurement. Label unverified claims as hypotheses.

Create an ADR with `{{cli}} adr <slug>` and add a row with its link above. Run `{{cli}} lint` to check the index, links and quotes. Read claims against their sources separately.
