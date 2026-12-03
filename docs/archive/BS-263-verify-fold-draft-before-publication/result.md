# BS-263 · Result

**Closed 2026-12-03.** Completed: added an exact-commit check of the saved fold draft, including the result and minor bodies. Named revisions are checked for reachability and expected paths. Retrieval through `show` is a separate check. Previous intact generated guides remain recognizable.

**Verification.** Disposable fixtures distinguished intentional subject changes from lost result and minor text, even when `show` and `lint` succeeded. The named-revision attachment fixture passed. The Git Bash recipe was not run on Windows. Integrated candidate `c70509a5a327b990ddfbeb5115dbb5c8e712b2fe`: configured gates 2/2, exit 0; `npm test` 1369/1369, no skips.

**Documentation in the same pass.** Archive guide, managed acceptance instructions, task and batch skills, layout and CLI reference.

For each task reference use one line in the form `- C1: STATE | evidence or reason`, with state `SUPPORTED`, `UNMET` or `UNVERIFIED` and nonempty evidence or reason. An omitted response is unknown.

Record unresolved criteria, checks not run, limitations, workarounds and remaining work, with their effect on the requested outcome; or write `NO_KNOWN_GAPS` on a line of its own. Missing gap information is unknown.

Before folding, use `node bin/backslop.js readiness BS-263` to inspect this record. Only completion rules enabled in `backslop.json` can add a refusal to a single completed fold. The record is not independent proof.

## Outcome criteria

## Unresolved gaps
