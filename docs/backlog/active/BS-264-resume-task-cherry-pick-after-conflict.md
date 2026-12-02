# BS-264 · Account for remaining task commits after a cherry-pick conflict

- **Scope:** Integration and acceptance in the [English](../../../templates/en/skills/backslop-batch/SKILL.md) and [Russian](../../../templates/skills/backslop-batch/SKILL.md) batch skills
- **Created:** 2026-12-03
- **Dependencies:** none
- **Cost:** —
- **Previous order:** 70
- **Taken:** 2026-12-03

## Context

The batch recipe shows `git cherry-pick -n <task commits>` and tells the approver to resolve conflicts and verify the final diff. It does not say how to account for the commits that were still pending when the conflict occurred.

Evidence: on `f35a4284`, a disposable repository had two task commits, A and B. `git cherry-pick -n A B` returned 1 on A. After resolving A and running `git cherry-pick --quit`, the staged diff contained only A's file. Applying B separately returned 0 and added the second file. This is expected Git behavior after `--quit`; the existing final diff check can catch the omission if run against the right scope.

## Work to do

- In both batch skill templates, say to check the sequencer state after a conflict and account for each remaining task commit before acceptance. If the sequence is abandoned with `--quit`, handle the remaining commits explicitly rather than assuming they were applied.
- Keep the final comparison against the intended worker changes and the requirement to name intentional omissions.

## Out of scope

- Automating Git integration, changing the CLI, or prescribing one continuation command for every conflict.

## Verification

- Exercise the written instructions in a disposable repository with at least two task commits and a conflict in the first. Show that the second commit's change is staged before acceptance and that the final comparison catches it if omitted.
- Render both language variants and check that they give equivalent guidance. Run the existing template checks and the applicable repository gates.
