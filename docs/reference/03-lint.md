# 03. Lint gates

`lint` checks the configured project as a whole. It returns 0 when all required
checks pass and 1 when a check reports an error. Warnings are reported with the
result but do not change that rule.

## Gates

1. **Links.** Local Markdown links, images, HTML links and reference
   declarations resolve inside the project; anchors and line anchors exist.
2. **Config.** `backslop.json` has valid paths, fields, workflow, gates and
   optional lint settings.
3. **Paths.** Documentation roots and status directories are safe directories;
   links leading outside the project are reported.
4. **Task files.** Active task names, numbers, headers, sections, scope and
   evidence follow the task format.
5. **Archive.** Archive directories contain valid `task.md` and `result.md`;
   stray files and incomplete outcomes are errors.
6. **Numbers.** Current task numbers and parent relationships are consistent.
7. **Templates.** Template placeholders are declared and English/Russian files
   remain in parity.
8. **ADR index.** Every ADR is linked exactly once from `docs/README.md` and
   its status line is valid.
9. **Triage.** Findings whose parent is closed and malformed parent references
   are reported for review.
10. **Quotes.** Legacy quote markers, when present, stay inside the repository
    and target source/config files rather than Markdown files.
11. **Living docs.** Root README files and docs Markdown outside task/archive
    records stay within `lint.maxDocBytes` (64 KiB by default). Non-Markdown
    files require a matching `lint.allowAssets` glob.
12. **Glossary.** `GLOSSARY.md` has nonempty short definitions, valid evidence,
    the [required columns](#glossary-columns) and no banned term in living prose.
13. **Placeholders.** TODO and ASK markers are absent from non-code living
    prose. Literal examples belong in inline code or fenced blocks.
14. **Skills package.** Every `skills/*/SKILL.md` has valid YAML frontmatter,
    a matching directory name and JSON-string `description`, no `{{...}}`
    placeholders, a size of at most 7,500 bytes, and resolving local links.
15. **Journal.** Journal entries parse, anchors match numbers, and named
    revisions are reachable from `HEAD`.
16. **Template budgets.** Each managed block is at most 4 KiB.

In the tool repository, lint also checks tracked sources for control bytes
below `0x09`. The check excludes binary `test/**/*.json.gz` fixtures.

The exact implementation is in [src/lib/lint.ts](../../src/lib/lint.ts). `lint --json`
is not a separate contract; callers should use the human diagnostics and exit
code unless the CLI explicitly documents a JSON mode.

## Glossary columns

Use `Term | Code | Definition | Evidence` for the Terms table.

| Column | Accepted headings |
|---|---|
| Second | `Code` (standard), &#1050;&#1086;&#1076; or legacy `EN` |
| Definition (required) | `Definition` or &#1054;&#1087;&#1088;&#1077;&#1076;&#1077;&#1083;&#1077;&#1085;&#1080;&#1077; |
| Evidence (required) | `Evidence` or &#1059;&#1083;&#1080;&#1082;&#1072; |

Each definition must contain 1 to 280 Unicode code points after trimming.
In `Evidence`, lint treats backticked paths as file paths. Markdown links
resolve their `href` relative to `GLOSSARY.md`; filenames inside visible link
labels are not treated as separate root paths. For example,
given `` `src/lib/status.ts`, `collectStatus` ``, lint checks that the file
exists inside the project and searches its contents for the identifier
`collectStatus` only.

## Heading anchor contract

Markdown links use the heading slug produced by the repository's link parser.
Line anchors use `#L<start>` or `#L<start>-L<end>` and must stay within the
target file.
