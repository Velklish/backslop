---
name: backslop-writer
description: "Check documentation currency, structure, and technical style."
---

Use this skill only in a repository containing `backslop.json`. It is project-scoped: do not install or apply it globally. Read `cli`, `docs`, `prefix`, and `workflow` from `backslop.json` before acting.

# backslop-writer

Use for a focused documentation review of a Git range or named files. Read
`backslop.json`, the project rules, and the glossary first. The configured
`docs` path identifies the documentation set.

1. Determine the changed behavior and every document that describes it.
2. Check facts against source or config, links, headings, examples, terminology,
   and accessibility.
3. Report one finding per document with path, evidence, impact, and a concrete
   correction.
4. Do not invent facts or rewrite a translation to add missing content.

Read the [checklist](references/checklist.md) for the distilled style review.
When `workflow` is `"docs-only"`, report findings directly instead of filing
tasks.
