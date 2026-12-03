# BS-262 · Remove the task worktree and branch as the last acceptance step

- **Scope:** [Managed instructions](../../reference/05-orchestrator-contract.md) and [tracks](../../reference/02-cli.md#tracks)
- **Created:** 2026-11-14
- **Dependencies:** none
- **Cost:** —
- **Previous order:** 5
- **Taken:** 2026-12-03

## Context

The owner asked to make the removal of a task's worktree and branch part of delivering the task. Today only the [batch skill](../../../templates/en/skills/backslop-batch/SKILL.md) names cleanup, as step 5 of “Integration and acceptance”: `git worktree remove <path>`, `git branch -D <branch>`. The [managed block](../../../templates/en/agents-section.md) and the [task skill](../../../templates/en/skills/backslop-task/SKILL.md) end at the commit, so a single-agent run leaves its worktree and branch behind, and the batch wording deletes a branch with `-D` without any proof that its work reached the main branch.

Why `-d` usually suffices: in the single-agent recipe the acceptance commit is made on the worker's branch (`reset --soft <base>`, commit) and the main branch then advances to it, so the branch head is an ancestor of main and `git branch -d` succeeds. A branch integrated by `merge --squash` or `cherry-pick -n` is not an ancestor and `-d` refuses. `{{cli}} tracks` does not prove such an integration either: it lists a branch's `<prefix>-N` commits whose sha is not in `HEAD`, and a squash gives new shas, so the worker's commits stay listed. The proof for a squash is the line check of step 3 of the batch “Integration and acceptance”, made against the worker head that was integrated.

`git worktree remove` refuses on uncommitted work but does not see a running session: removing the directory under a live agent breaks that agent.

## Work to do

- Add the cleanup to step 7 of the managed block (both layers): once the acceptance commit is on the main branch — for a branch-and-MR flow, once it is merged — and the task's session has ended, remove the task's worktree with `git worktree remove <path>` (never `--force`) and its branch with `git branch -d <branch>`. When `-d` refuses after a squash or cherry-pick integration, `git branch -D` is allowed only when the branch head is still the worker head that passed the step-3 line check of that integration; otherwise the cleanup stops and goes to the owner. When an orchestrator or session bus created the worktree, its own cleanup does this and the step is not repeated.
- Keep the step numbering of the block unchanged: `agents.stepOverrides` addresses steps by number ([05 § What is stable](../../reference/05-orchestrator-contract.md#what-is-stable)), so the cleanup is a sentence of step 7, not a new step 8.
- Mirror the rule in step 7 of the task flow of `backslop-task`, and align step 5 of “Integration and acceptance” in `backslop-batch` with the same safeguards instead of a bare `git branch -D`.
- Update the Russian twins in the same commit, regenerate this repository's rendered files where the block or skills are rendered, adjust the last line of [02 § tracks](../../reference/02-cli.md#tracks) if it still names `git branch -D` as the removal, and add a CHANGELOG entry under `## Unreleased`.
- Add a template test that is red on the old text: step 7 in both layers names `git worktree remove` and `git branch -d`, and the batch step no longer names `git branch -D` without the `tracks` condition.

## Out of scope

- A new CLI command that removes worktrees or branches: `tracks` stays an observer.
- Changing how an orchestrator or session bus cleans up the worktrees it created.
- Pushing, tagging or releasing.

## Verification

- `node bin/backslop.js gates --require-clean --base <base>` green.
- The new template test fails when the cleanup sentence is removed from step 7 of either layer or when the batch step reverts to a bare `git branch -D`; record the manual breakage and the red output in `result.md`.
- A live run in a scratch repository: a worktree branch accepted by the single-agent recipe and fast-forwarded into main is removed by `git worktree remove` and `git branch -d`; a squash-integrated branch is refused by `-d` and removed by `-D` only after the step-3 check against its unchanged head.
- No ADR is required while the step numbering is unchanged and only human text changes; if the work changes numbering or a stable command, stop and write the ADR first.
