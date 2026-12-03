# BS-263 · Verify folded task bodies before publication

- **Scope:** [CLI reference: fold](../../reference/02-cli.md#fold) and the acceptance recipes
- **Created:** 2026-12-03
- **Dependencies:** none
- **Cost:** —
- **Previous order:** 60
- **Taken:** 2026-12-03

## Context

For a newly folded task whose body is stored only in the acceptance commit message, neither a green `lint` nor a successful `show N` proves that the whole body was saved. [`show`](../../../lib/show.js) can print a title or a partial body. [`lint`](../../reference/03-lint.md) checks journal structure and the reachability of named revisions, not message content.

Evidence: on `f35a4284`, in a disposable repository, a `prepare-commit-msg` fixture removed one line from the folded result. `git commit --cleanup=verbatim -F <draft>` still returned 0. `show 1` returned 0 and printed both headings without a missing-body warning; `lint` returned 0. The line remained in the draft but was absent from the final commit message and from `show 1`. This is a controlled reproduction, not a reported production incident.

## Work to do

- In the shared acceptance instructions (managed block and task skill in both languages) and the CLI reference, require the approver to keep a per-task copy of the fold draft until verification is complete. Have the batch instructions point to the same check.
- Before publication, compare the complete embedded body block of the exact final commit with the saved draft, including the result and all folded minor entries. Ignore only the explicitly allowed subject change and account for the existing message format. If the contents differ, stop publication. Then use `show` to check retrieval for the new entries, not as the source for the comparison.
- Distinguish the existing attachment path: when the journal names a revision, verify that it is reachable and contains the expected archive paths. If that history is unavailable, report the check as unverified, not as data loss.

## Out of scope

- A new CLI command, lint gate, or archive format. Changing legacy `show` behavior or revalidating old journal entries. Changing the attachment workflow or the existing bulk fold policy.

## Verification

- In a disposable repository, apply the documented comparison to a normal commit, a commit with only its subject changed, and a commit whose test hook removes a line while retaining the headings. The first two pass; the third blocks publication even though `show` and `lint` return 0. Cover a folded minor entry and the named-revision attachment path.
- Check that both generated language variants describe the same rule and the CLI reference agrees. Run the existing template and fold tests; record which check fails against the old instructions.
