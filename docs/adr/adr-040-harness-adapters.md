# ADR-040: Static skills package

**Status:** Accepted

## Decision

backslop ships no harness-specific adapters, `.mdc` converters, or hook
installers. Core workflow rules live in the standard `AGENTS.md` managed block,
and one-time setup and documentation seeding live in
[INSTALL.md](../../INSTALL.md) so onboarding steps do not occupy a persistent
skill slot in every session.

The static `skills/` package ships only the optional `backslop-writer`
documentation review skill at `skills/backslop-writer/SKILL.md`. Install it
from the project root with:

```bash
npx skills add Velklish/backslop
```

Do not pass `-g` or `--global`: the skill must stay scoped to the repository
and must not leak into projects that do not use backslop. The package can also
be installed with any user skill manager that supports project-scoped Agent
Skills.

## Consequences

The repository has one portable documentation review skill instead of generated
harness outputs or duplicated process skills. A project can add `@AGENTS.md` to
`CLAUDE.md` when Claude Code should load the standard project instructions.
Skill installation is explicit and local to the project checkout.
