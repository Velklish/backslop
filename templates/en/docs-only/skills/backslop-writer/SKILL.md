---
name: backslop-writer
description: "Review docs-only Backslop documentation for currency and style. Return evidence and findings as a standalone report without a task. Use for documentation audits or review after behaviour changes, not initial population."
---

# backslop-writer — review documentation without filing tasks

Use with `workflow: docs-only`. Take the requested documents or a Git range. For a range, identify behaviour changes and read every surface describing them, even unchanged files. The default scope is the root README files, the unreleased CHANGELOG, and `{{docs}}/`. Include configured `writer.style` and `writer.currency` paths in their respective passes. Skills, prompts and agent instructions enter only the currency pass, and only when configured.

## Local Rules

Follow the project's own rules first. The rules below take precedence over `backslop-techdoc` and `backslop-humanizer` where they differ.

- An inanimate subject is allowed: "The command exits with code 2".
- Reference text keeps uniform sentences.
- Use bold only for a flag, a UI string or a run-in heading.
- Write English without contractions.
- Do not add a "What's next" tail to a procedure.
- Keep the dash style the file already uses.
- Never change a behavioural statement before checking it against the code.

## Read and check

1. Apply the project's own instructions, glossary and style guide first. Read `references/audit-checklist.md` from `backslop-techdoc` before reporting findings and cite only rule IDs you have read. For English passages also use `backslop-humanizer`; for other languages record the `[EN]` checks you skipped. Check a translated README against the original and the code; report omissions rather than adding them or restyling the translation.
2. Check commands, flags and behavioural claims against code, tests, config or a reproducible measurement. An unsupported claim about the project is a confirmed Blocking documentation gap, not proof that the claim is false. An external claim you cannot verify remains an assumption. Keep an ADR's decision intact during style edits; take changes to the decision back to the owner.
3. Run `{{cli}} lint` for structural failures and record the outcome separately. In an audit, do not fix findings, even one-word ones. In an editing pass, make only requested, evidence-backed corrections.

## Return the report

Write one audit report per document in the reply or at a path agreed with the owner, not in a task result. Use the `backslop-techdoc` audit format, including these fields:

- `Score` — Quick Diagnostic rows passed, out of 10, with no partial credit;
- `Shippable` — `yes` or `no`, decided by the Blocking findings alone and never by the score: one Blocking finding makes a 9/10 document `no`;
- `Blocking` — wrong or unverifiable facts, a procedure that cannot be completed, information carried only by an image; `none` when there are none;
- `Language` and `Local style guide` — the rules skipped and the file honored;
- `Findings` — one row per hit: location, rule ID and name, before, after, severity (Blocking, High, Medium or Low).

Include the scope or Git range, checks run with their exits, and checks not run. Add source evidence (`file:line` and code, a command or output) and a `Regression check` column to `Findings`. Keep unverified assumptions distinct from confirmed findings. Raise blockers promptly.

## Regression Check

Every audit finding must name a `Regression check` that fails on the old text and where it will live. The report precedes the fix; add the check with the fix. For an assumption, also say what evidence is missing and how to verify it. If the check or evidence is not yet available, mark it unresolved; do not count a next step or a manual review as a passing check. The regression check is one of:

- a test that asserts the corrected statement;
- a lint rule;
- a live `<!-- quote:<path> -->` block in another checked document, quoting the corrected text. Use `<!-- quote:before:<path> -->` for a pre-edit snapshot; it does not guard the corrected text.

A check that also passes on the old text, or that cannot fail, is not a check.

For a currency pass, also list each behaviour-changing commit and where its contract is documented now, or why no update was needed. Do not create a task, assign a task number, or claim a green lint run was a semantic review.
